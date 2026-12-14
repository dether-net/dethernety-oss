import { BadRequestException, Logger } from '@nestjs/common';
import neo4j from 'neo4j-driver';
import { recordedAtKey, writeLockClause } from '@dethernety/dt-module';
import type { LinkFieldContribution } from '../../module-management-services/attribute-contributions';
import {
  CheckedLink,
  LinkEdgeRow,
  LinkValuesService,
  LOCK_LINK_HOLDERS,
  MAX_ID_LENGTH,
  MAX_KEYS_PER_LINK,
  MAX_LINKS,
  READ_LINK_EDGES,
  READ_LINK_ITEM_FIELDS,
  READ_LINK_VALUES,
  WRITE_LINK_VALUES,
  checkLinkValues,
  declaredLinkFields,
  planLinkWrites,
} from '../link-values.service';

/**
 * Link values without a database: the checks before the transaction, the write plan built from what the transaction
 * read, and the service's order of statements through a fake transaction. The same on a real graph:
 * test/integration/link-values.e2e-spec.ts.
 */

const LEVEL = 'dtx_example_level';
const NOTE = 'dtx_example_note';
const SIZE = 'dtx_example_size';
const RATIO = 'dtx_example_ratio';
const SHARED = 'dtx_example_shared';
const GONE = 'dtx_gone_level';
const NOW = '2026-12-09T12:00:00.000Z';
const BEFORE = '2026-12-01T10:00:00.000Z';

const registry: LinkFieldContribution[] = [
  {
    prefix: 'example',
    contribution: {
      target: 'dataItemHolder',
      label: 'Example',
      properties: {
        [LEVEL]: {
          type: 'string',
          title: 'Level',
          oneOf: [
            { const: 'low', title: 'Low' },
            { const: 'high', title: 'High' },
          ],
        },
        [NOTE]: { type: 'string', title: 'Note', maxLength: 5 },
        [SIZE]: { type: 'integer', title: 'Size', minimum: 1, maximum: 10 },
        [RATIO]: { type: 'number', title: 'Ratio', minimum: 0, maximum: 1 },
        [SHARED]: { type: 'boolean', title: 'Shared' },
      },
      columns: [LEVEL],
      shortLabels: { [LEVEL]: { low: 'Low', high: 'High' } },
      gapHolderTypes: ['STORE'],
      weakestFirst: { [LEVEL]: ['low', 'high'] },
    },
  },
];
const declared = declaredLinkFields(registry);

const link = (values: Record<string, unknown>, holderId = 'c1', dataItemId = 'd1') => ({ holderId, dataItemId, values });

/** The one checked link of a request that passed. */
function checkedOne(values: Record<string, unknown>): CheckedLink {
  const { refusals, links } = checkLinkValues([link(values)], declared);
  expect(refusals).toEqual([]);
  return links[0];
}

const edge = (props: Record<string, unknown>, holder = true) => ({ holder, props });
const row = (edges: ReturnType<typeof edge>[], itemInModel = true, i = 0, holderInModel = true): LinkEdgeRow => ({
  i,
  itemInModel,
  holderInModel,
  edges,
});

describe('checkLinkValues', () => {
  it('passes a request within every rule, with its values normalised', () => {
    const { refusals, links } = checkLinkValues(
      [link({ [LEVEL]: 'low', [NOTE]: 'a\nb', [SIZE]: 3, [RATIO]: 0.5, [SHARED]: true })],
      declared,
    );
    expect(refusals).toEqual([]);
    expect(links).toEqual([
      {
        index: 0,
        holderId: 'c1',
        dataItemId: 'd1',
        values: { [LEVEL]: 'low', [NOTE]: 'a b', [SIZE]: 3, [RATIO]: 0.5, [SHARED]: true },
        clearIfStored: [],
      },
    ]);
  });

  it('refuses more links than the cap as a whole request, and more keys than the cap in one link', () => {
    const many = Array.from({ length: MAX_LINKS + 1 }, (_, i) => link({ [LEVEL]: 'low' }, `c${i}`));
    expect(checkLinkValues(many, declared).refusals).toEqual([{ index: -1, code: 'TOO_MANY', keys: [] }]);
    expect(checkLinkValues(many.slice(0, MAX_LINKS), declared).refusals).toEqual([]);

    const keys = Object.fromEntries(Array.from({ length: MAX_KEYS_PER_LINK + 1 }, (_, i) => [`dtx_example_k${i}`, null]));
    expect(checkLinkValues([link({}), link(keys, 'c2')], declared).refusals).toEqual([
      { index: 1, code: 'TOO_MANY', keys: [] },
    ]);
  });

  it.each([
    ['an empty holder id', { holderId: '', dataItemId: 'd1', values: {} }],
    ['an empty item id', { holderId: 'c1', dataItemId: '', values: {} }],
    ['an id over the cap', { holderId: 'c'.repeat(MAX_ID_LENGTH + 1), dataItemId: 'd1', values: {} }],
    ['a non-string id', { holderId: 7, dataItemId: 'd1', values: {} }],
    ['values that are a list', { holderId: 'c1', dataItemId: 'd1', values: [] }],
    ['values that are null', { holderId: 'c1', dataItemId: 'd1', values: null }],
    ['values that are a class instance', { holderId: 'c1', dataItemId: 'd1', values: new Date() }],
    ['a link that is not an object', 'c1'],
  ])('refuses %s as invalid input', (_name, input) => {
    expect(checkLinkValues([link({}), input], declared).refusals).toEqual([{ index: 1, code: 'INVALID_INPUT', keys: [] }]);
  });

  it('takes an id at the cap, and values as a null-prototype object, as GraphQL JSON literals arrive', () => {
    const values = Object.create(null);
    values[LEVEL] = 'high';
    const { refusals, links } = checkLinkValues(
      [{ holderId: 'c'.repeat(MAX_ID_LENGTH), dataItemId: 'd1', values }],
      declared,
    );
    expect(refusals).toEqual([]);
    expect(links[0].values).toEqual({ [LEVEL]: 'high' });
  });

  it('refuses a pair given twice, at both indexes', () => {
    const refusals = checkLinkValues([link({}), link({}, 'c2'), link({ [LEVEL]: 'low' })], declared).refusals;
    expect(refusals).toEqual([
      { index: 0, code: 'DUPLICATE_PAIR', keys: [] },
      { index: 2, code: 'DUPLICATE_PAIR', keys: [] },
    ]);
  });

  it('refuses a key of the wrong shape before looking it up', () => {
    const get = jest.fn((key: string) => declared.get(key));
    const has = jest.fn((key: string) => declared.has(key));
    const spy = { get, has } as unknown as ReadonlyMap<string, Readonly<Record<string, unknown>>>;
    const bad = ['__proto__', 'constructor', 'dtx_', 'dtx_example_', recordedAtKey(LEVEL), 'toString'];
    const values = JSON.parse(`{${bad.map((key) => `${JSON.stringify(key)}: "low"`).join(', ')}}`);

    const { refusals } = checkLinkValues([link(values)], spy);
    expect(refusals).toEqual([{ index: 0, code: 'BAD_KEY', keys: bad }]);
    for (const key of bad) {
      expect(get).not.toHaveBeenCalledWith(key);
      expect(has).not.toHaveBeenCalledWith(key);
    }
  });

  it('keeps the declared fields in a Map, so a key is never found on a prototype', () => {
    expect(declared).toBeInstanceOf(Map);
    expect([...declared.keys()].sort()).toEqual([LEVEL, NOTE, RATIO, SHARED, SIZE]);
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(declared.has(name)).toBe(false);
      expect(declared.get(name)).toBeUndefined();
    }
  });

  it('refuses a value for a key no loaded module declares', () => {
    expect(checkLinkValues([link({ [GONE]: 'low', [LEVEL]: 'low' })], declared).refusals).toEqual([
      { index: 0, code: 'UNREGISTERED_KEY', keys: [GONE] },
    ]);
  });

  it('holds a null for an undeclared key until the transaction sees whether the link stores it', () => {
    expect(checkedOne({ [GONE]: null, [LEVEL]: null })).toMatchObject({ values: { [LEVEL]: null }, clearIfStored: [GONE] });
  });

  it.each([
    ['an enum value outside its consts', { [LEVEL]: 'mid' }],
    ['an enum value that is not a string', { [LEVEL]: 1 }],
    ['a text over its length in code points', { [NOTE]: String.fromCodePoint(0x1f600).repeat(6) }],
    ['NaN', { [RATIO]: Number.NaN }],
    ['Infinity', { [RATIO]: Number.POSITIVE_INFINITY }],
    ['a number below its minimum', { [RATIO]: -0.1 }],
    ['a number above its maximum', { [RATIO]: 1.5 }],
    ['a fraction for an integer', { [SIZE]: 2.5 }],
    ['an integer below its minimum', { [SIZE]: 0 }],
    ['a text for a boolean', { [SHARED]: 'true' }],
    ['a list', { [NOTE]: ['a'] }],
    ['an object', { [NOTE]: { a: 1 } }],
  ])('refuses %s', (_name, values) => {
    const key = Object.keys(values)[0];
    expect(checkLinkValues([link(values)], declared).refusals).toEqual([{ index: 0, code: 'INVALID_VALUE', keys: [key] }]);
  });

  it('counts a text in code points, so an emoji text at the cap passes', () => {
    expect(checkedOne({ [NOTE]: String.fromCodePoint(0x1f600).repeat(5) }).values[NOTE]).toHaveLength(10);
  });

  it('takes an integer within its bounds', () => {
    expect(checkedOne({ [SIZE]: 3 }).values[SIZE]).toBe(3);
  });

  it('refuses a key whose declared schema gives no kind', () => {
    const odd = new Map(declared);
    odd.set('dtx_example_odd', { type: 'array', title: 'Odd' });
    odd.set('dtx_example_oddenum', { type: 'number', title: 'Odd', oneOf: [{ const: 1, title: 'One' }] });
    expect(checkLinkValues([link({ dtx_example_odd: 'x', dtx_example_oddenum: 1 })], odd).refusals).toEqual([
      { index: 0, code: 'INVALID_VALUE', keys: ['dtx_example_odd', 'dtx_example_oddenum'] },
    ]);
  });

  it('normalises before checking: line breaks become spaces, and a soft hyphen is removed before the length counts', () => {
    expect(checkedOne({ [NOTE]: 'a\r\nb' }).values[NOTE]).toBe('a b');
    expect(checkedOne({ [NOTE]: `ab${String.fromCodePoint(0xad)}cde` }).values[NOTE]).toBe('abcde');
    expect(checkedOne({ [LEVEL]: `lo${String.fromCodePoint(0x200b)}w` }).values[LEVEL]).toBe('low');
  });

  it('takes a text that normalisation and trimming empty as a clear of its key, whatever the kind', () => {
    const zeroWidth = String.fromCodePoint(0x200b, 0x20, 0xad);
    expect(checkedOne({ [NOTE]: zeroWidth, [LEVEL]: '  ', [SIZE]: '', [GONE]: zeroWidth })).toMatchObject({
      values: { [NOTE]: null, [LEVEL]: null, [SIZE]: null },
      clearIfStored: [GONE],
    });
  });

  it('lists every problem of every link, and only those links', () => {
    const refusals = checkLinkValues(
      [link({ [LEVEL]: 'low' }), link({ [LEVEL]: 'mid', [GONE]: 'x', bad: 1 }, 'c2'), link({ [NOTE]: 'ok' }, 'c3')],
      declared,
    ).refusals;
    expect(refusals).toEqual([
      { index: 1, code: 'INVALID_VALUE', keys: [LEVEL] },
      { index: 1, code: 'UNREGISTERED_KEY', keys: [GONE] },
      { index: 1, code: 'BAD_KEY', keys: ['bad'] },
    ]);
  });

  it('returns a refused key masked and capped, never as it was sent', () => {
    const hidden = `dtx_${String.fromCodePoint(0xad)}x\ny`;
    const long = `dtx_example_${'a'.repeat(80)}`;
    const refusals = checkLinkValues([link({ [hidden]: 1, [long]: 1 })], declared).refusals;
    expect(refusals).toEqual([{ index: 0, code: 'BAD_KEY', keys: ['dtx_?x?y', long.slice(0, 64)] }]);
  });

  it('never puts a refused value into a refusal', () => {
    const secret = 'value-that-must-not-leak';
    const refusals = checkLinkValues([link({ [LEVEL]: secret, [GONE]: secret })], declared).refusals;
    expect(JSON.stringify(refusals)).not.toContain(secret);
  });
});

describe('planLinkWrites', () => {
  it('writes a changed value with its time, and leaves an equal one out', () => {
    const plan = planLinkWrites(
      [checkedOne({ [LEVEL]: 'high', [NOTE]: 'same' })],
      [row([edge({ [LEVEL]: 'low', [NOTE]: 'same' })])],
      NOW,
    );
    expect(plan).toEqual({
      refusals: [],
      writes: [
        { i: 0, holderId: 'c1', dataItemId: 'd1', set: { [LEVEL]: 'high', [recordedAtKey(LEVEL)]: NOW }, edges: 1 },
      ],
    });
  });

  it('writes nothing for a link whose values are all as stored', () => {
    const plan = planLinkWrites([checkedOne({ [LEVEL]: 'low' })], [row([edge({ [LEVEL]: 'low' })])], NOW);
    expect(plan).toEqual({ refusals: [], writes: [] });
  });

  it.each([['low'], ['high']])('writes every edge of a conflicted key, even when the value equals one of them (%s)', (level) => {
    const plan = planLinkWrites(
      [checkedOne({ [LEVEL]: level })],
      [row([edge({ [LEVEL]: 'low', [recordedAtKey(LEVEL)]: BEFORE }), edge({ [LEVEL]: 'high' })])],
      NOW,
    );
    expect(plan.writes).toEqual([
      { i: 0, holderId: 'c1', dataItemId: 'd1', set: { [LEVEL]: level, [recordedAtKey(LEVEL)]: NOW }, edges: 2 },
    ]);
  });

  it('counts a value missing on one edge as changed', () => {
    const plan = planLinkWrites([checkedOne({ [LEVEL]: 'low' })], [row([edge({ [LEVEL]: 'low' }), edge({})])], NOW);
    expect(plan.writes[0].set).toEqual({ [LEVEL]: 'low', [recordedAtKey(LEVEL)]: NOW });
  });

  it('clears a declared key and its time with a null', () => {
    const plan = planLinkWrites(
      [checkedOne({ [LEVEL]: null })],
      [row([edge({ [LEVEL]: 'low', [recordedAtKey(LEVEL)]: BEFORE })])],
      NOW,
    );
    expect(plan.writes[0].set).toEqual({ [LEVEL]: null, [recordedAtKey(LEVEL)]: null });
  });

  it('counts a null for a key no edge holds as no change', () => {
    const plan = planLinkWrites([checkedOne({ [LEVEL]: null })], [row([edge({}), edge({ [NOTE]: 'x' })])], NOW);
    expect(plan).toEqual({ refusals: [], writes: [] });
  });

  it('clears an undeclared key one edge stores, and refuses the same null on a link that stores it nowhere', () => {
    const checked = checkedOne({ [GONE]: null });
    const stored = planLinkWrites([checked], [row([edge({ [GONE]: 'low' }), edge({})])], NOW);
    expect(stored.writes[0].set).toEqual({ [GONE]: null, [recordedAtKey(GONE)]: null });

    const nowhere = planLinkWrites([checked], [row([edge({ [GONE]: null }), edge({})])], NOW);
    expect(nowhere).toEqual({ refusals: [{ index: 0, code: 'UNREGISTERED_KEY', keys: [GONE] }], writes: [] });
  });

  it('clears a stored text sent as only invisible characters, so no empty text with a fresh time is left', () => {
    const plan = planLinkWrites(
      [checkedOne({ [NOTE]: String.fromCodePoint(0x200b, 0x200b) })],
      [row([edge({ [NOTE]: 'real', [recordedAtKey(NOTE)]: BEFORE })])],
      NOW,
    );
    expect(plan.writes[0].set).toEqual({ [NOTE]: null, [recordedAtKey(NOTE)]: null });
  });

  it('compares the normalised text, so a resent line break is no change', () => {
    const plan = planLinkWrites([checkedOne({ [NOTE]: 'a\nb' })], [row([edge({ [NOTE]: 'a b' })])], NOW);
    expect(plan.writes).toEqual([]);
  });

  it('reads a stored driver integer as the number it is', () => {
    const plan = planLinkWrites([checkedOne({ [SIZE]: 3 })], [row([edge({ [SIZE]: neo4j.int(3) })])], NOW);
    expect(plan.writes).toEqual([]);
  });

  it.each([
    ['an item outside the model', row([], false), 'NOT_IN_MODEL'],
    ['a holder outside the model', row([edge({})], true, 0, false), 'NOT_IN_MODEL'],
    ['an item and a holder both outside the model, once', row([], false, 0, false), 'NOT_IN_MODEL'],
    ['a non-holder edge before a holder outside the model', row([edge({}), edge({}, false)], true, 0, false), 'NOT_A_HOLDER'],
    ['a pair with no link before a holder outside the model', row([], true, 0, false), 'NO_LINK'],
    ['a pair with no link', row([]), 'NO_LINK'],
    ['a link that is not a holder link', row([edge({}), edge({}, false)]), 'NOT_A_HOLDER'],
  ])('refuses %s, and plans no write for any link', (_name, refused, code) => {
    const second = checkLinkValues([link({ [LEVEL]: 'low' }), link({ [LEVEL]: 'low' }, 'c2')], declared).links;
    const plan = planLinkWrites(second, [refused, row([edge({})], true, 1)], NOW);
    expect(plan).toEqual({ refusals: [{ index: 0, code, keys: [] }], writes: [] });
  });

  it('throws when the read returned no row for a link', () => {
    expect(() => planLinkWrites([checkedOne({ [LEVEL]: 'low' })], [], NOW)).toThrow(/no row/);
  });
});

/** A fake transaction: answers each statement from the given rows, and records what it was asked. */
function makeService({
  edgeRows = [row([edge({ [LEVEL]: 'low' })])] as LinkEdgeRow[],
  writeRows = (writes: { i: number }[]) => writes.map((w) => ({ i: w.i, edges: 1 })),
  commitFailures = 0,
  failWriteOnce = false,
  readRows = [] as Record<string, unknown>[],
  itemRows = [] as Record<string, unknown>[],
  holding = [] as { prefix: string, key: string, schema: object, label: string }[],
  gql = {} as Record<string, unknown>,
  allowed = true,
  failOn,
}: {
  /** The rows the read of linkItemFieldValues returns, and the holding fields the registry serves. */
  itemRows?: Record<string, unknown>[];
  holding?: { prefix: string, key: string, schema: object, label: string }[];
  edgeRows?: LinkEdgeRow[];
  writeRows?: (writes: { i: number }[]) => { i: unknown; edges: unknown }[];
  /** The rows the read of linkValues returns. */
  readRows?: Record<string, unknown>[];
  /** How many attempts fail at commit, after their work returned, before one commits. */
  commitFailures?: number;
  /** Whether the first attempt's write statement fails with a transient error. */
  failWriteOnce?: boolean;
  gql?: Record<string, unknown>;
  allowed?: boolean;
  failOn?: { query: string; error: unknown };
} = {}) {
  const asked: { query: string; params: Record<string, any> }[] = [];
  const outcomes: ('committed' | 'rolled back')[] = [];
  let attempt = 0;
  const transient = Object.assign(new Error('conflict'), { code: 'Neo.TransientError.Transaction.ConflictDetected' });
  const records = (rows: Record<string, unknown>[]) => ({
    records: rows.map((r) => ({ get: (key: string) => r[key] })),
  });
  const tx = {
    run: jest.fn(async (query: string, params: Record<string, any>) => {
      asked.push({ query, params });
      if (failOn && query === failOn.query) throw failOn.error;
      if (query === LOCK_LINK_HOLDERS) return records(params.holderIds.map((hid: string) => ({ hid })));
      if (query === READ_LINK_EDGES) return records(edgeRows as unknown as Record<string, unknown>[]);
      if (query === WRITE_LINK_VALUES) {
        if (failWriteOnce && attempt === 1) throw transient;
        return records(writeRows(params.writes));
      }
      if (query === READ_LINK_VALUES) return records(readRows);
      if (query === READ_LINK_ITEM_FIELDS) return records(itemRows);
      return records([]);
    }),
  };
  const session = {
    // A managed transaction: work that returns commits, work that throws rolls back, and a transient failure (in the
    // work or at commit) runs the work again.
    executeWrite: jest.fn(async (work: (t: unknown) => unknown) => {
      for (;;) {
        attempt++;
        let result: unknown;
        try {
          result = await work(tx);
        } catch (error) {
          outcomes.push('rolled back');
          if (error === transient) continue;
          throw error;
        }
        if (attempt <= commitFailures) {
          outcomes.push('rolled back');
          continue;
        }
        outcomes.push('committed');
        return result;
      }
    }),
    executeRead: jest.fn(async (work: (t: unknown) => unknown) => work(tx)),
    close: jest.fn(),
  };
  const neo4jDriver: any = { session: jest.fn(() => session) };
  const configService: any = { get: jest.fn((key: string) => (key === 'gql' ? gql : 'memgraph')) };
  const authorizationService: any = {
    checkAuthorization: jest.fn().mockResolvedValue(allowed ? { allowed: true } : { allowed: false, reason: 'no' }),
  };
  const moduleRegistry: any = { getLinkFieldContributions: () => registry, getLinkItemFields: () => holding };
  const svc = new LinkValuesService(neo4jDriver, configService, authorizationService, moduleRegistry);
  return { svc, asked, session, neo4jDriver, authorizationService, outcomes };
}

const auth = { user: { id: 'u-1' } } as any;
const collapsed = (cypher: string) => cypher.replace(/\s+/g, ' ');

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => jest.restoreAllMocks());

describe('the statements', () => {
  it('reads each edge as a holder link only when its holder is a component or a boundary', () => {
    expect(collapsed(READ_LINK_EDGES)).toContain('holder: (h:Component OR h:SecurityBoundary)');
  });

  it('reads only the holders in the model\'s tree, each once: up from the holder to a boundary the model contains', () => {
    const text = collapsed(READ_LINK_VALUES);
    expect(text).toContain('WITH DISTINCT h');
    expect(text).toContain('OPTIONAL MATCH p = (h)-[:BELONGS_TO*0..]->(:SecurityBoundary)<-[:CONTAINS]-(:Model {id: $modelId})');
    expect(text).toContain('WITH h, count(p) AS paths WHERE paths > 0');
    expect(text.indexOf('WHERE paths > 0')).toBeLessThan(text.indexOf('collect(properties(r))'));
  });

  it('tells whether each link\'s holder is in the model\'s tree, found by its id under a holder label, before the edges are collected', () => {
    const text = collapsed(READ_LINK_EDGES);
    expect(text).toContain('OPTIONAL MATCH (c:Component {id: link.holderId})');
    expect(text).toContain('OPTIONAL MATCH (b:SecurityBoundary {id: link.holderId})');
    expect(text).toContain('OPTIONAL MATCH p = (mh)-[:BELONGS_TO*0..]->(:SecurityBoundary)<-[:CONTAINS]-(:Model {id: $modelId})');
    const flag = text.indexOf('count(p) > 0 AS holderInModel');
    expect(flag).toBeGreaterThan(-1);
    expect(flag).toBeLessThan(text.indexOf('OPTIONAL MATCH (h)-[r:HANDLES]->(d)'));
    expect(text).toMatch(/RETURN i, d IS NOT NULL AS itemInModel, holderInModel, edges$/);
  });

  it('writes only edges whose holder is a component or a boundary', () => {
    expect(collapsed(WRITE_LINK_VALUES)).toMatch(/WHERE h\.id = w\.holderId AND \(h:Component OR h:SecurityBoundary\)/);
  });

  it('locks only holders with a link to an item of this model, before the lock clause', () => {
    const text = collapsed(LOCK_LINK_HOLDERS);
    const anchor = text.indexOf('MATCH (h)-[:HANDLES]->(:Data)<-[:CONTAINS]-(:Model {id: $modelId})');
    expect(anchor).toBeGreaterThan(-1);
    expect(text.indexOf(writeLockClause('h'))).toBeGreaterThan(anchor);
  });

  it('never holds a contributed key: keys travel only in parameters', () => {
    for (const statement of [LOCK_LINK_HOLDERS, READ_LINK_EDGES, WRITE_LINK_VALUES, READ_LINK_VALUES, READ_LINK_ITEM_FIELDS]) {
      expect(statement).not.toContain('dtx_');
    }
  });

  it('reads one row per class binding of the model\'s items, a class held by two modules counted once', () => {
    const text = collapsed(READ_LINK_ITEM_FIELDS);
    expect(text).toContain('MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data)-[r:IS_INSTANCE_OF]->(t)');
    expect(text).toContain('OPTIONAL MATCH (t)<-[:HAS_CLASS]-(mod:Module)');
    expect(text).toContain('WITH d, r, t, count(mod) AS mods');
    expect(text).toContain('mods > 0 AS live');
    expect(text).toContain('properties(r) AS props');
  });

  it('orders the bindings, so an item bound twice shows the same values on every read', () => {
    expect(collapsed(READ_LINK_ITEM_FIELDS).trim()).toMatch(/ORDER BY dataItemId, classId$/);
  });
});

describe('linkItemFieldValues', () => {
  const UNTIL = 'dtx_example_until';
  const PERIOD = 'dtx_example_period';
  const holding = [
    { prefix: 'example', key: PERIOD, schema: { type: 'string', title: 'Period', oneOf: [{ const: 'short', title: 'Short' }] }, label: 'Example holding' },
    { prefix: 'example', key: UNTIL, schema: { type: 'integer', title: 'Until', minimum: 2000, maximum: 2100 }, label: 'Example holding' },
  ];

  it('serves the declared fields, and each classified item\'s declared values only, as plain values', async () => {
    const { svc, asked } = makeService({
      holding,
      itemRows: [
        { dataItemId: 'd1', classId: 'k1', props: { [PERIOD]: 'short', [UNTIL]: neo4j.int(2040), dtx_other_x: 'y', plain: 1 }, live: true },
        { dataItemId: 'd2', classId: 'k1', props: {}, live: true },
      ],
    });
    const out = await svc.linkItemFieldValues('m1', auth);
    expect(asked).toEqual([{ query: READ_LINK_ITEM_FIELDS, params: { modelId: 'm1' } }]);
    expect(out).toEqual({
      fields: holding.map(({ key, schema, label }) => ({ key, schema, label })),
      items: [
        { dataItemId: 'd1', classId: 'k1', values: { [PERIOD]: 'short', [UNTIL]: 2040 }, writable: true },
        { dataItemId: 'd2', classId: 'k1', values: {}, writable: true },
      ],
    });
  });

  it('keeps only a value that is a string, a finite number or a boolean', async () => {
    const { svc } = makeService({
      holding,
      itemRows: [{ dataItemId: 'd1', classId: 'k1', props: { [PERIOD]: ['short'], [UNTIL]: Number.NaN }, live: true }],
    });
    expect((await svc.linkItemFieldValues('m1', auth)).items[0].values).toEqual({});
    const { svc: other } = makeService({
      holding,
      itemRows: [{ dataItemId: 'd1', classId: 'k1', props: { [PERIOD]: { a: 1 }, [UNTIL]: true }, live: true }],
    });
    expect((await other.linkItemFieldValues('m1', auth)).items[0].values).toEqual({ [UNTIL]: true });
  });

  it('drops a driver integer too large to be a safe number', async () => {
    const { svc } = makeService({
      holding,
      itemRows: [{ dataItemId: 'd1', classId: 'k1', props: { [UNTIL]: neo4j.int(2 ** 60), [PERIOD]: 'short' }, live: true }],
    });
    expect((await svc.linkItemFieldValues('m1', auth)).items[0].values).toEqual({ [PERIOD]: 'short' });
  });

  it('shows an item bound twice, or bound to a retired class, read-only', async () => {
    const { svc } = makeService({
      holding,
      itemRows: [
        { dataItemId: 'd1', classId: 'k1', props: { [UNTIL]: 2040 }, live: true },
        { dataItemId: 'd1', classId: 'k2', props: { [UNTIL]: 2050 }, live: true },
        { dataItemId: 'd2', classId: 'k3', props: { [UNTIL]: 2060 }, live: false },
      ],
    });
    const { items } = await svc.linkItemFieldValues('m1', auth);
    expect(items).toEqual([
      { dataItemId: 'd1', classId: 'k1', values: { [UNTIL]: 2040 }, writable: false },
      { dataItemId: 'd2', classId: 'k3', values: { [UNTIL]: 2060 }, writable: false },
    ]);
  });

  it('answers no fields and no items, with no session, when no module declares holding fields', async () => {
    const { svc, neo4jDriver } = makeService({ holding: [] });
    expect(await svc.linkItemFieldValues('m1', auth)).toEqual({ fields: [], items: [] });
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it.each([
    ['a model id over the cap', 'm'.repeat(MAX_ID_LENGTH + 1)],
    ['an empty model id', ''],
  ])('refuses %s as bad input before authorization, without a session', async (_name, modelId) => {
    const { svc, neo4jDriver, authorizationService } = makeService({ holding });
    await expect(svc.linkItemFieldValues(modelId, auth)).rejects.toBeInstanceOf(BadRequestException);
    expect(authorizationService.checkAuthorization).not.toHaveBeenCalled();
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it('asks for the model, and stops on a denial before any session', async () => {
    const { svc, neo4jDriver, authorizationService } = makeService({ holding, allowed: false });
    await expect(svc.linkItemFieldValues('m1', auth)).rejects.toThrow();
    expect(authorizationService.checkAuthorization).toHaveBeenCalledWith(auth, {
      operationType: 'query',
      operationName: 'linkItemFieldValues',
      resourceType: 'Model',
      resourceId: 'm1',
    });
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated call when a user is required, before any session', async () => {
    const { svc, neo4jDriver } = makeService({ holding, gql: { oidcJwksUri: 'https://jwks.invalid' } });
    await expect(svc.linkItemFieldValues('m1', {} as any)).rejects.toThrow();
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });
});

describe('setLinkValues', () => {
  it('locks, reads and writes in one transaction, sending only checked keys', async () => {
    const { svc, asked, session } = makeService();
    const result = await svc.setLinkValues('m1', [link({ [LEVEL]: 'high' })], auth);

    expect(result).toEqual({ success: true, written: 1, refusals: [], errorCode: null, errorMessage: null });
    expect(session.executeWrite).toHaveBeenCalledTimes(1);
    expect(asked.map((a) => a.query)).toEqual([LOCK_LINK_HOLDERS, READ_LINK_EDGES, WRITE_LINK_VALUES]);
    expect(asked[1].params).toEqual({ modelId: 'm1', links: [{ i: 0, holderId: 'c1', dataItemId: 'd1' }] });
    const [write] = asked[2].params.writes;
    expect(Object.keys(write.set).sort()).toEqual([LEVEL, recordedAtKey(LEVEL)].sort());
  });

  it('refuses a link whose holder the read does not find in the model, unless the read says true', async () => {
    const { svc, asked } = makeService({
      edgeRows: [{ i: 0, itemInModel: true, holderInModel: 'true', edges: [edge({})] } as unknown as LinkEdgeRow],
    });
    const result = await svc.setLinkValues('m1', [link({ [LEVEL]: 'high' })], auth);
    expect(result).toEqual({
      success: false,
      written: 0,
      refusals: [{ index: 0, code: 'NOT_IN_MODEL', keys: [] }],
      errorCode: null,
      errorMessage: null,
    });
    expect(asked.map((a) => a.query)).toEqual([LOCK_LINK_HOLDERS, READ_LINK_EDGES]);
  });

  it('passes the holder ids to the lock sorted and without repeats', async () => {
    const { svc, asked } = makeService({
      edgeRows: [row([edge({})], true, 0), row([edge({})], true, 1), row([edge({})], true, 2)],
    });
    await svc.setLinkValues(
      'm1',
      [link({ [LEVEL]: 'low' }, 'c2'), link({ [LEVEL]: 'low' }, 'c1', 'd2'), link({ [LEVEL]: 'low' }, 'c2', 'd2')],
      auth,
    );
    expect(asked[0].params).toEqual({ modelId: 'm1', holderIds: ['c1', 'c2'] });
  });

  it('opens no session for a request the checks refuse', async () => {
    const { svc, neo4jDriver } = makeService();
    const result = await svc.setLinkValues('m1', [link({ [LEVEL]: 'mid' })], auth);
    expect(result).toEqual({
      success: false,
      written: 0,
      refusals: [{ index: 0, code: 'INVALID_VALUE', keys: [LEVEL] }],
      errorCode: null,
      errorMessage: null,
    });
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it.each([
    ['over the cap', 'm'.repeat(MAX_ID_LENGTH + 1)],
    ['empty', ''],
  ])('refuses a model id %s before authorization, without a session', async (_name, modelId) => {
    const { svc, neo4jDriver, authorizationService } = makeService();
    const result = await svc.setLinkValues(modelId, [link({ [LEVEL]: 'low' })], auth);
    expect(result).toMatchObject({ success: false, errorCode: 'INVALID_INPUT' });
    expect(authorizationService.checkAuthorization).not.toHaveBeenCalled();
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it('writes nothing for a refusal found in the read', async () => {
    const { svc, asked } = makeService({ edgeRows: [row([])] });
    const result = await svc.setLinkValues('m1', [link({ [LEVEL]: 'low' })], auth);
    expect(result.refusals).toEqual([{ index: 0, code: 'NO_LINK', keys: [] }]);
    expect(asked.map((a) => a.query)).not.toContain(WRITE_LINK_VALUES);
  });

  it('builds each attempt from its own reads, so a retried transaction answers once', async () => {
    // The first attempt reads, refuses, and fails at commit; the second commits.
    const refused = makeService({ edgeRows: [row([])], commitFailures: 1 });
    const result = await refused.svc.setLinkValues('m1', [link({ [LEVEL]: 'low' })], auth);
    expect(result.refusals).toEqual([{ index: 0, code: 'NO_LINK', keys: [] }]);
    expect(refused.outcomes).toEqual(['rolled back', 'committed']);

    // The first attempt's write fails with a transient error after the read; the second writes and commits.
    const written = makeService({ failWriteOnce: true });
    const done = await written.svc.setLinkValues('m1', [link({ [LEVEL]: 'high' })], auth);
    expect(done).toEqual({ success: true, written: 1, refusals: [], errorCode: null, errorMessage: null });
    expect(written.outcomes).toEqual(['rolled back', 'committed']);
    const stamps = written.asked
      .filter((a) => a.query === WRITE_LINK_VALUES)
      .map((a) => a.params.writes[0].set[recordedAtKey(LEVEL)]);
    expect(stamps).toHaveLength(2);
    expect(stamps[1]).toBe(stamps[0]);
  });

  it.each([
    ['an edge count unlike the read', () => [{ i: 0, edges: neo4j.int(2) }]],
    ['a missing row', () => []],
  ])('fails with WRITE_MISMATCH on %s, rolling the transaction back', async (_name, writeRows) => {
    const { svc, outcomes } = makeService({ writeRows });
    const result = await svc.setLinkValues('m1', [link({ [LEVEL]: 'high' })], auth);
    expect(result).toMatchObject({ success: false, written: 0, refusals: [], errorCode: 'WRITE_MISMATCH' });
    expect(outcomes).toEqual(['rolled back']);
  });

  it('takes a driver integer for the row index and the edge count', async () => {
    const { svc } = makeService({ writeRows: (writes) => writes.map((w) => ({ i: neo4j.int(w.i), edges: neo4j.int(1) })) });
    expect((await svc.setLinkValues('m1', [link({ [LEVEL]: 'high' })], auth)).written).toBe(1);
  });

  it('writes nothing and opens no session for an empty request', async () => {
    const { svc, neo4jDriver } = makeService();
    expect(await svc.setLinkValues('m1', [], auth)).toEqual({
      success: true,
      written: 0,
      refusals: [],
      errorCode: null,
      errorMessage: null,
    });
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it('logs no value, on a database failure or on a refusal', async () => {
    // A valid note (at most 5 code points here) that reaches the database before it fails.
    const sent = 'x7Q!z';
    const failing = makeService({ failOn: { query: READ_LINK_EDGES, error: new Error('boom') } });
    await expect(failing.svc.setLinkValues('m1', [link({ [NOTE]: sent })], auth)).rejects.toThrow('boom');
    expect(failing.outcomes).toEqual(['rolled back']);

    const secret = 'value-that-must-not-leak';
    const refused = makeService();
    await refused.svc.setLinkValues('m1', [link({ [LEVEL]: secret })], auth);

    const logged = logs.map((spy) => JSON.stringify(spy.mock.calls)).join('\n');
    expect(logged).toContain('Failed to set link values');
    expect(logged).not.toContain(sent);
    expect(logged).not.toContain(secret);
  });
});

describe('linkValues', () => {
  it('reads every link of the model, aggregated with the loaded contributions', async () => {
    const { svc, asked } = makeService({
      readRows: [
        {
          holderId: 'c1',
          dataItemId: 'd1',
          edges: [
            { [LEVEL]: 'high', [SIZE]: neo4j.int(4), [recordedAtKey(LEVEL)]: BEFORE },
            { [LEVEL]: 'low', [SIZE]: neo4j.int(4) },
          ],
        },
      ],
    });

    const out = await svc.linkValues('m1', undefined, auth);
    expect(asked).toEqual([{ query: READ_LINK_VALUES, params: { modelId: 'm1', holderId: null } }]);
    expect(out).toEqual([
      {
        holderId: 'c1',
        dataItemId: 'd1',
        values: { [LEVEL]: 'low', [SIZE]: 4 },
        recordedAt: {},
        conflicts: { [LEVEL]: { recorded: ['low', 'high'], missingOnSome: false } },
        edgeCount: 2,
      },
    ]);
  });

  it('reads one holder when a holder id is given', async () => {
    const { svc, asked } = makeService();
    expect(await svc.linkValues('m1', 'c1', auth)).toEqual([]);
    expect(asked).toEqual([{ query: READ_LINK_VALUES, params: { modelId: 'm1', holderId: 'c1' } }]);
  });

  it.each([
    ['a model id over the cap', 'm'.repeat(MAX_ID_LENGTH + 1), null],
    ['an empty model id', '', null],
    ['a holder id over the cap', 'm1', 'c'.repeat(MAX_ID_LENGTH + 1)],
    ['an empty holder id', 'm1', ''],
  ])('refuses %s as bad input before authorization, without a session', async (_name, modelId, holderId) => {
    const { svc, neo4jDriver, authorizationService } = makeService();
    await expect(svc.linkValues(modelId, holderId, auth)).rejects.toBeInstanceOf(BadRequestException);
    expect(authorizationService.checkAuthorization).not.toHaveBeenCalled();
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });
});

describe('authorization', () => {
  it.each([
    ['setLinkValues', (svc: LinkValuesService, a: any) => svc.setLinkValues('m1', [link({ [LEVEL]: 'low' })], a)],
    ['linkValues', (svc: LinkValuesService, a: any) => svc.linkValues('m1', null, a)],
  ])('%s refuses an unauthenticated call when a user is required, before any session', async (_name, call) => {
    const { svc, neo4jDriver } = makeService({ gql: { oidcJwksUri: 'https://jwks.invalid' } });
    await expect(call(svc, {})).rejects.toThrow();
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it.each([
    ['setLinkValues', 'mutation', (svc: LinkValuesService) => svc.setLinkValues('m1', [link({ [LEVEL]: 'low' })], auth)],
    ['linkValues', 'query', (svc: LinkValuesService) => svc.linkValues('m1', 'c1', auth)],
  ])('%s asks for the model, and stops on a denial before any session', async (name, operationType, call) => {
    const { svc, neo4jDriver, authorizationService } = makeService({ allowed: false });
    await expect(call(svc)).rejects.toThrow();
    expect(authorizationService.checkAuthorization).toHaveBeenCalledWith(auth, {
      operationType,
      operationName: name,
      resourceType: 'Model',
      resourceId: 'm1',
    });
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });
});
