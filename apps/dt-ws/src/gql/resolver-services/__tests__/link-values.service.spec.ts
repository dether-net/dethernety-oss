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
import type { HeldEvaluationPort } from '../held-evaluation.port';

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
const CONTRIBUTIONS = registry.map((field) => field.contribution);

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
      CONTRIBUTIONS,
    );
    expect(plan).toEqual({
      refusals: [],
      writes: [
        { i: 0, holderId: 'c1', dataItemId: 'd1', set: { [LEVEL]: 'high', [recordedAtKey(LEVEL)]: NOW }, edges: 1 },
      ],
    });
  });

  it('writes nothing for a link whose values are all as stored', () => {
    const plan = planLinkWrites([checkedOne({ [LEVEL]: 'low' })], [row([edge({ [LEVEL]: 'low' })])], NOW, CONTRIBUTIONS);
    expect(plan).toEqual({ refusals: [], writes: [] });
  });

  it.each([['low'], ['high']])('writes every edge of a conflicted key, even when the value equals one of them (%s)', (level) => {
    const plan = planLinkWrites(
      [checkedOne({ [LEVEL]: level })],
      [row([edge({ [LEVEL]: 'low', [recordedAtKey(LEVEL)]: BEFORE }), edge({ [LEVEL]: 'high' })])],
      NOW,
      CONTRIBUTIONS,
    );
    expect(plan.writes).toEqual([
      { i: 0, holderId: 'c1', dataItemId: 'd1', set: { [LEVEL]: level, [recordedAtKey(LEVEL)]: NOW }, edges: 2 },
    ]);
  });

  it('counts a value missing on one edge as changed', () => {
    const plan = planLinkWrites([checkedOne({ [LEVEL]: 'low' })], [row([edge({ [LEVEL]: 'low' }), edge({})])], NOW, CONTRIBUTIONS);
    expect(plan.writes[0].set).toEqual({ [LEVEL]: 'low', [recordedAtKey(LEVEL)]: NOW });
  });

  it('clears a declared key and its time with a null', () => {
    const plan = planLinkWrites(
      [checkedOne({ [LEVEL]: null })],
      [row([edge({ [LEVEL]: 'low', [recordedAtKey(LEVEL)]: BEFORE })])],
      NOW,
      CONTRIBUTIONS,
    );
    expect(plan.writes[0].set).toEqual({ [LEVEL]: null, [recordedAtKey(LEVEL)]: null });
  });

  it('counts a null for a key no edge holds as no change', () => {
    const plan = planLinkWrites([checkedOne({ [LEVEL]: null })], [row([edge({}), edge({ [NOTE]: 'x' })])], NOW, CONTRIBUTIONS);
    expect(plan).toEqual({ refusals: [], writes: [] });
  });

  it('clears an undeclared key one edge stores, and refuses the same null on a link that stores it nowhere', () => {
    const checked = checkedOne({ [GONE]: null });
    const stored = planLinkWrites([checked], [row([edge({ [GONE]: 'low' }), edge({})])], NOW, CONTRIBUTIONS);
    expect(stored.writes[0].set).toEqual({ [GONE]: null, [recordedAtKey(GONE)]: null });

    const nowhere = planLinkWrites([checked], [row([edge({ [GONE]: null }), edge({})])], NOW, CONTRIBUTIONS);
    expect(nowhere).toEqual({ refusals: [{ index: 0, code: 'UNREGISTERED_KEY', keys: [GONE] }], writes: [] });
  });

  it('clears a stored text sent as only invisible characters, so no empty text with a fresh time is left', () => {
    const plan = planLinkWrites(
      [checkedOne({ [NOTE]: String.fromCodePoint(0x200b, 0x200b) })],
      [row([edge({ [NOTE]: 'real', [recordedAtKey(NOTE)]: BEFORE })])],
      NOW,
      CONTRIBUTIONS,
    );
    expect(plan.writes[0].set).toEqual({ [NOTE]: null, [recordedAtKey(NOTE)]: null });
  });

  it('compares the normalised text, so a resent line break is no change', () => {
    const plan = planLinkWrites([checkedOne({ [NOTE]: 'a\nb' })], [row([edge({ [NOTE]: 'a b' })])], NOW, CONTRIBUTIONS);
    expect(plan.writes).toEqual([]);
  });

  it('reads a stored driver integer as the number it is', () => {
    const plan = planLinkWrites([checkedOne({ [SIZE]: 3 })], [row([edge({ [SIZE]: neo4j.int(3) })])], NOW, CONTRIBUTIONS);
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
    const plan = planLinkWrites(second, [refused, row([edge({})], true, 1)], NOW, CONTRIBUTIONS);
    expect(plan).toEqual({ refusals: [{ index: 0, code, keys: [] }], writes: [] });
  });

  it('throws when the read returned no row for a link', () => {
    expect(() => planLinkWrites([checkedOne({ [LEVEL]: 'low' })], [], NOW, CONTRIBUTIONS)).toThrow(/no row/);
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
  portFails = false,
  fields = registry,
}: {
  /** Whether the held-evaluation port's re-evaluation throws. */
  portFails?: boolean;
  /** The link contributions the registry serves. */
  fields?: LinkFieldContribution[];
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
  const moduleRegistry: any = { getLinkFieldContributions: () => fields, getLinkItemFields: () => holding };
  // Records each re-evaluation with the transaction outcomes seen when it was called, so a test can tell it came after
  // the commit.
  const reevaluated: { modelId: string; pairs: unknown; outcomesSoFar: string[] }[] = [];
  const port: HeldEvaluationPort = {
    reevaluatePairs: jest.fn(async (modelId: string, pairs: unknown) => {
      reevaluated.push({ modelId, pairs, outcomesSoFar: [...outcomes] });
      if (portFails) throw new Error('evaluation failed for dtx_judge_note hidden-text');
    }),
    reconcileModel: jest.fn(async () => undefined),
  };
  const svc = new LinkValuesService(neo4jDriver, configService, authorizationService, moduleRegistry, port);
  return { svc, asked, session, neo4jDriver, authorizationService, outcomes, port, reevaluated };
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

describe('checkLinkValues: keys of another shape', () => {
  it.each([
    'dethernety_held_stamp',
    `dethernety_recorded__${LEVEL}`,
    'level',
    'protection_level',
    'DTX_example_level',
    `${String.fromCodePoint(0xff44)}tx_example_level`,
    `d${String.fromCodePoint(0x0442)}x_example_level`,
  ])('refuses %j as BAD_KEY: no edge state of the platform can be written through it', (key) => {
    for (const value of ['low', null]) {
      const { refusals } = checkLinkValues([link({ [key]: value })], declared);
      expect(refusals).toEqual([{ index: 0, code: 'BAD_KEY', keys: [expect.any(String)] }]);
    }
  });
});

describe('planLinkWrites: the cross-field rules of contributed keys', () => {
  const KIND = 'dtx_rules_kind';
  const KEY_TYPE = 'dtx_rules_key_type';
  const KEY_PLACE = 'dtx_rules_key_place';
  const enumOf = (...values: string[]) => ({ type: 'string', title: 'T', oneOf: values.map((value) => ({ const: value, title: value })) });
  // Two dependents of one key: rules are one level deep.
  const rules: LinkFieldContribution[] = [
    ...registry,
    {
      prefix: 'rules',
      contribution: {
        target: 'dataItemHolder',
        label: 'Rules',
        properties: { [KIND]: enumOf('none', 'storage', 'application'), [KEY_TYPE]: enumOf('weak', 'strong'), [KEY_PLACE]: enumOf('with_data', 'separate') },
        columns: [KIND],
        shortLabels: { [KIND]: { none: 'None', storage: 'Storage', application: 'Application' } },
        gapHolderTypes: ['STORE'],
        weakestFirst: { [KIND]: ['none', 'storage', 'application'], [KEY_TYPE]: ['weak', 'strong'], [KEY_PLACE]: ['with_data', 'separate'] },
        showWhen: { [KEY_TYPE]: { key: KIND, equals: ['storage', 'application'] }, [KEY_PLACE]: { key: KIND, equals: ['application'] } },
      },
    },
  ];
  const contributions = rules.map((field) => field.contribution);
  const plan = (values: Record<string, unknown>, edges: ReturnType<typeof edge>[]) => {
    const { refusals, links } = checkLinkValues([link(values)], declaredLinkFields(rules));
    expect(refusals).toEqual([]);
    return planLinkWrites(links, [row(edges)], NOW, contributions);
  };
  const ALL = { [KIND]: 'application', [KEY_TYPE]: 'strong', [KEY_PLACE]: 'separate' };

  it.each([
    ['a dependent against a stored value that hides it', { [KEY_TYPE]: 'strong' }, [edge({ [KIND]: 'none' })], KEY_TYPE],
    ['a dependent against no stored value', { [KEY_TYPE]: 'strong' }, [edge({})], KEY_TYPE],
    ['a dependent with the request hiding it', { [KIND]: 'none', [KEY_TYPE]: 'strong' }, [edge({ [KIND]: 'storage' })], KEY_TYPE],
    ['a dependent whose own rule is unmet while its sibling\'s is met', { [KEY_PLACE]: 'separate' }, [edge({ [KIND]: 'storage' })], KEY_PLACE],
    // The later value would show if the edges were read by time: the contribution's order shows the weakest instead.
    [
      'a dependent against edges that disagree, read weakest first',
      { [KEY_TYPE]: 'strong' },
      [edge({ [KIND]: 'storage', [recordedAtKey(KIND)]: NOW }), edge({ [KIND]: 'none', [recordedAtKey(KIND)]: BEFORE })],
      KEY_TYPE,
    ],
  ])('refuses %s as INCONSISTENT_VALUE, writing nothing', (_name, values, edges, key) => {
    expect(plan(values, edges)).toEqual({ refusals: [{ index: 0, code: 'INCONSISTENT_VALUE', keys: [key] }], writes: [] });
  });

  it.each([
    ['a dependent with the request showing it', { [KIND]: 'storage', [KEY_TYPE]: 'strong' }, [edge({ [KIND]: 'none' })]],
    ['every field set at once', ALL, [edge({})]],
    ['a dependent against a stored value that shows it', { [KEY_PLACE]: 'with_data' }, [edge({ [KIND]: 'application' })]],
    ['a clear of a hidden dependent', { [KEY_TYPE]: null }, [edge({ [KIND]: 'none', [KEY_TYPE]: 'strong' })]],
  ])('writes %s', (_name, values, edges) => {
    const result = plan(values, edges);
    expect(result.refusals).toEqual([]);
    expect(result.writes).toHaveLength(1);
  });

  it('clears every stored dependent the changed value hides, with the recorded times', () => {
    const { writes } = plan({ [KIND]: 'none' }, [edge(ALL), edge(ALL)]);
    expect(writes[0].set).toEqual({
      [KIND]: 'none',
      [recordedAtKey(KIND)]: NOW,
      [KEY_TYPE]: null,
      [recordedAtKey(KEY_TYPE)]: null,
      [KEY_PLACE]: null,
      [recordedAtKey(KEY_PLACE)]: null,
    });
  });

  it('clears every stored dependent when the request clears the value', () => {
    const { writes } = plan({ [KIND]: null }, [edge({ [KIND]: 'storage', [KEY_TYPE]: 'strong' })]);
    expect(writes[0].set).toMatchObject({ [KIND]: null, [KEY_TYPE]: null });
    // A dependent no edge stores is not written.
    expect(Object.keys(writes[0].set)).not.toContain(KEY_PLACE);
  });

  it('applies no rule to a key that has none', () => {
    expect(plan({ [NOTE]: 'x' }, [edge({ [KIND]: 'none' })]).refusals).toEqual([]);
  });

  it('clears only the dependents the changed value hides', () => {
    const { writes } = plan({ [KIND]: 'storage' }, [edge(ALL)]);
    expect(writes[0].set).toEqual({ [KIND]: 'storage', [recordedAtKey(KIND)]: NOW, [KEY_PLACE]: null, [recordedAtKey(KEY_PLACE)]: null });
  });

  it('clears nothing when the request does not name the rule key, even over an inconsistent stored state', () => {
    const { writes } = plan({ [LEVEL]: 'high' }, [edge({ [KIND]: 'none', [KEY_TYPE]: 'strong' })]);
    expect(writes[0].set).toEqual({ [LEVEL]: 'high', [recordedAtKey(LEVEL)]: NOW });
  });

  it('is applied by setLinkValues with the loaded contributions, refusing in the transaction and writing nothing', async () => {
    const { svc, asked } = makeService({ fields: rules, edgeRows: [row([edge({ [KIND]: 'none' })])] });
    const result = await svc.setLinkValues('m1', [link({ [KEY_TYPE]: 'strong' })], auth);
    expect(result.refusals).toEqual([{ index: 0, code: 'INCONSISTENT_VALUE', keys: [KEY_TYPE] }]);
    expect(asked.map((a) => a.query)).toEqual([LOCK_LINK_HOLDERS, READ_LINK_EDGES]);
  });
});

describe('setLinkValues: re-evaluation after the commit', () => {
  const KIND = 'dtx_judge_kind';
  const KEY = 'dtx_judge_key';
  const NOTE_J = 'dtx_judge_note';
  const enumOf = (...values: string[]) => ({ type: 'string', title: 'T', oneOf: values.map((value) => ({ const: value, title: value })) });
  const fields: LinkFieldContribution[] = [
    ...registry,
    {
      prefix: 'judge',
      contribution: {
        target: 'dataItemHolder',
        label: 'Judge',
        properties: { [KIND]: enumOf('none', 'storage'), [KEY]: enumOf('weak', 'strong'), [NOTE_J]: { type: 'string', title: 'Note', maxLength: 40 } },
        columns: [KIND],
        shortLabels: { [KIND]: { none: 'None', storage: 'Storage' } },
        gapHolderTypes: ['STORE'],
        weakestFirst: { [KIND]: ['none', 'storage'], [KEY]: ['weak', 'strong'] },
        showWhen: { [KEY]: { key: KIND, equals: ['storage'] } },
        judged: [KIND, KEY],
      },
    },
  ];

  it('re-evaluates the pairs that changed a judged key, after the commit', async () => {
    const { svc, reevaluated, port } = makeService({ fields, edgeRows: [row([edge({})])] });
    const result = await svc.setLinkValues('m1', [link({ [KIND]: 'none' })], auth);
    expect(result).toMatchObject({ success: true, written: 1 });
    expect(port.reevaluatePairs).toHaveBeenCalledTimes(1);
    expect(reevaluated).toEqual([{ modelId: 'm1', pairs: [{ holderId: 'c1', dataItemId: 'd1' }], outcomesSoFar: ['committed'] }]);
  });

  it('passes only the pairs whose write holds a judged key', async () => {
    const { svc, reevaluated } = makeService({ fields, edgeRows: [row([edge({})], true, 0), row([edge({})], true, 1)] });
    await svc.setLinkValues('m1', [link({ [LEVEL]: 'high' }), link({ [KIND]: 'storage' }, 'c2')], auth);
    expect(reevaluated.map((r) => r.pairs)).toEqual([[{ holderId: 'c2', dataItemId: 'd1' }]]);
  });

  it('re-evaluates a pair whose only change is a judged dependent the write clears', async () => {
    // The value is named unchanged, so only the stale answer it no longer asks for is written, as a clear.
    const { svc, reevaluated } = makeService({ fields, edgeRows: [row([edge({ [KIND]: 'none', [KEY]: 'strong' })])] });
    expect((await svc.setLinkValues('m1', [link({ [KIND]: 'none' })], auth)).written).toBe(1);
    expect(reevaluated.map((r) => r.pairs)).toEqual([[{ holderId: 'c1', dataItemId: 'd1' }]]);
  });

  it.each([
    ['a key of a module with nothing judged', { [LEVEL]: 'high' }, [edge({})]],
    ['a judged value already stored', { [KIND]: 'none' }, [edge({ [KIND]: 'none' })]],
    ['a refused request', { [KEY]: 'strong' }, [edge({ [KIND]: 'none' })]],
    ['a key of the judged module that is not judged', { [NOTE_J]: 'now explained' }, [edge({ [KIND]: 'none', [NOTE_J]: 'old' })]],
  ])('re-evaluates nothing for %s', async (_name, values, edges) => {
    const { svc, port } = makeService({ fields, edgeRows: [row(edges)] });
    await svc.setLinkValues('m1', [link(values)], auth);
    expect(port.reevaluatePairs).not.toHaveBeenCalled();
  });

  it('passes the pairs once, from the attempt that committed, when the transaction runs again', async () => {
    // The first attempt's work completes, pairs included, and then fails at commit: the second attempt commits.
    const { svc, reevaluated, outcomes } = makeService({ fields, edgeRows: [row([edge({})])], commitFailures: 1 });
    await svc.setLinkValues('m1', [link({ [KIND]: 'none' })], auth);
    expect(outcomes).toEqual(['rolled back', 'committed']);
    expect(reevaluated).toHaveLength(1);
    expect(reevaluated[0].pairs).toEqual([{ holderId: 'c1', dataItemId: 'd1' }]);
  });

  it('answers success when the re-evaluation fails, and logs a warning with no value', async () => {
    const { svc } = makeService({ fields, edgeRows: [row([edge({})])], portFails: true });
    const result = await svc.setLinkValues('m1', [link({ [KIND]: 'none', [NOTE_J]: 'secret-note-text' })], auth);
    expect(result).toEqual({ success: true, written: 1, refusals: [], errorCode: null, errorMessage: null });
    const warned = JSON.stringify(logs[1].mock.calls);
    expect(warned).toContain('m1');
    expect(warned).not.toContain('secret-note-text');
    expect(warned).not.toContain('hidden-text');
    expect(JSON.stringify(logs[2].mock.calls)).not.toContain('Failed to set link values');
  });
});
