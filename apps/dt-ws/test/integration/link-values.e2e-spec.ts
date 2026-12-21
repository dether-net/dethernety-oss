// Integration coverage for LinkValuesService on a real graph.
//
// The service runs directly against the test database with a real driver; the production schema (no-auth variant)
// runs the generated disconnect and deletes. The graph is seeded with Cypher.
//
// Coverage:
//   - write and read on one edge and on two parallel edges;
//   - refusals, each writing nothing: a pair with no link, an item of another model, an unknown item, a data-flow link,
//     a holder of another model;
//   - only holders in the model's tree are read or written: a holder of another model linked to this model's item is
//     neither read nor written, the root boundary itself is, and an unknown model reads nothing;
//   - the holder lock takes only holders with a link to an item of the model;
//   - an edge added between the read and the write rolls the whole write back;
//   - a clear removes the key and its recorded time from every edge (read through keys(r)), and so does a text of
//     only invisible characters;
//   - an integer round-trips: written once, then no change, then read as the same number;
//   - a valued edge beside a fresh empty one: the value shows, flagged; choosing it writes both edges; nothing clears it;
//   - a key of a module that is not loaded: read, cleared by a null where stored, refused where not, never set;
//   - lifecycle: an unlink removes the edge and its values; a holder or item delete leaves no value behind;
//   - concurrent writes to one holder all land.
//
// The clears, the integer and the concurrent case run again on Neo4j in every run (the last suite), since what makes them hold
// differs per engine. The whole suite also runs on Neo4j in the neo4j-leg workflow. A rebind keeping the values is
// covered in element-binding.e2e-spec.ts, and a model delete in delete-model.e2e-spec.ts. The checks before the
// transaction and the write plan are covered without a database in
// src/gql/resolver-services/__tests__/link-values.service.spec.ts.

import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { graphql, GraphQLSchema } from 'graphql';
import type { Driver } from 'neo4j-driver';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { startNeo4j, Neo4jHandle } from './neo4j-container';
import { describeWithNeo4j, TEST_ENGINE } from './test-engine';
import { buildProductionSchema, MEMGRAPH_CONTEXT } from './production-schema';
import {
  LinkValuesService,
  LOCK_LINK_HOLDERS,
  WRITE_LINK_VALUES,
} from '../../src/gql/resolver-services/link-values.service';
import { NO_HELD_EVALUATION, type HeldEvaluationPort } from '../../src/gql/resolver-services/held-evaluation.port';

/** A held-evaluation port that records the pairs each write asks to re-evaluate. */
const reevaluated: { modelId: string; pairs: unknown }[] = [];
const recordingPort: HeldEvaluationPort = {
  ...NO_HELD_EVALUATION,
  reevaluatePairs: async (modelId, pairs) => {
    reevaluated.push({ modelId, pairs: [...pairs] });
  },
};
// A judged field with two dependents, each asked only while the state is skipped.
const AT = 'dtx_example_state';
const CODE = 'dtx_example_reason_code';
const REASON = 'dtx_example_reason';

jest.setTimeout(120_000);

const LEVEL = 'dtx_example_level';
const NOTE = 'dtx_example_note';
const SIZE = 'dtx_example_size';
const GONE = 'dtx_gone_level';
const rec = (key: string) => `dethernety_recorded__${key}`;
const BEFORE = '2026-12-01T10:00:00.000Z';

const configService = {
  get: (key: string) => (key === 'database.name' ? 'memgraph' : key === 'gql' ? { enableNoauth: false } : undefined),
} as unknown as ConfigService;
const authorizationService: any = {
  extractAuthContext: (ctx: any) => ({ user: ctx?.user }),
  checkAuthorization: async () => ({ allowed: true }),
};
const UNTIL = 'dtx_example_until';
const registry: any = {
  getLinkItemFields: () => [
    { prefix: 'example', key: UNTIL, schema: { type: 'integer', title: 'Until', minimum: 2000, maximum: 2100 }, label: 'Example holding' },
  ],
  getLinkFieldContributions: () => [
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
          [NOTE]: { type: 'string', title: 'Note', maxLength: 200 },
          [SIZE]: { type: 'integer', title: 'Size', minimum: 1, maximum: 10 },
          [AT]: { type: 'string', title: 'State', oneOf: ['off', 'on', 'skipped'].map((v) => ({ const: v, title: v })) },
          [CODE]: { type: 'string', title: 'Reason code', oneOf: ['other', 'elsewhere'].map((v) => ({ const: v, title: v })) },
          [REASON]: { type: 'string', title: 'Reason', maxLength: 200 },
        },
        columns: [LEVEL],
        shortLabels: { [LEVEL]: { low: 'Low', high: 'High' } },
        gapHolderTypes: ['STORE'],
        weakestFirst: { [LEVEL]: ['low', 'high'], [AT]: ['off', 'on', 'skipped'], [CODE]: ['other', 'elsewhere'] },
        showWhen: { [CODE]: { key: AT, equals: ['skipped'] }, [REASON]: { key: AT, equals: ['skipped'] } },
        judged: [AT],
      },
    },
  ],
};
const auth = { user: { id: 'u-1', email: 'u@example.com', roles: [], permissions: [] } } as any;

async function cypher(driver: any, query: string, params: Record<string, unknown> = {}): Promise<any[]> {
  const session = driver.session();
  try {
    const result = await session.run(query, params);
    return result.records.map((record: any) => record.toObject());
  } finally {
    await session.close();
  }
}

/** Every edge from the holder to the item: its property names, sorted, and the two values the cases set. */
async function edgesOf(driver: any, holderId: string, dataItemId: string) {
  const rows = await cypher(
    driver,
    `MATCH (h {id: $holderId})-[r:HANDLES]->(:Data {id: $dataItemId})
     RETURN keys(r) AS keys, r.${LEVEL} AS level, r.${NOTE} AS note`,
    { holderId, dataItemId },
  );
  return rows.map((row) => ({ keys: [...row.keys].sort(), level: row.level, note: row.note }));
}

// c1 and b1 hold d1, c1 holds d2, f1 is a data flow through d1, and c2 holds only dx, an item of the other model. The
// tree: root (the model's boundary) holds b1 and c2, and b1 holds c1. cx sits in the other model's tree and holds d1.
const SEED = `
CREATE (m:Model {id: 'm1', name: 'Shop'})
CREATE (m2:Model {id: 'm2', name: 'Other'})
CREATE (c1:Component {id: 'c1', name: 'API', type: 'PROCESS'})
CREATE (c2:Component {id: 'c2', name: 'Worker', type: 'PROCESS'})
CREATE (cx:Component {id: 'cx', name: 'Elsewhere API', type: 'PROCESS'})
CREATE (root:SecurityBoundary {id: 'root', name: 'Shop'})
CREATE (root2:SecurityBoundary {id: 'root2', name: 'Other'})
CREATE (b1:SecurityBoundary {id: 'b1', name: 'DMZ'})
CREATE (f1:DataFlow {id: 'f1', name: 'Flow'})
CREATE (d1:Data {id: 'd1', name: 'Cards'})
CREATE (d2:Data {id: 'd2', name: 'Sessions'})
CREATE (dx:Data {id: 'dx', name: 'Elsewhere'})
CREATE (m)-[:CONTAINS]->(root)
CREATE (m2)-[:CONTAINS]->(root2)
CREATE (b1)-[:BELONGS_TO]->(root)
CREATE (c1)-[:BELONGS_TO]->(b1)
CREATE (c2)-[:BELONGS_TO]->(root)
CREATE (cx)-[:BELONGS_TO]->(root2)
CREATE (cx)-[:HANDLES]->(d1)
CREATE (m)-[:CONTAINS]->(d1)
CREATE (m)-[:CONTAINS]->(d2)
CREATE (m2)-[:CONTAINS]->(dx)
CREATE (c1)-[:HANDLES]->(d1)
CREATE (c1)-[:HANDLES]->(d2)
CREATE (b1)-[:HANDLES]->(d1)
CREATE (f1)-[:HANDLES]->(d1)
CREATE (c1)-[:HANDLES {${LEVEL}: 'high', ${rec(LEVEL)}: '${BEFORE}'}]->(dx)
CREATE (c2)-[:HANDLES {${LEVEL}: 'high', ${rec(LEVEL)}: '${BEFORE}'}]->(dx)`;

/** A holder link as `holder>item`, from a row with `h` and `d`. */
const linkOf = (row: { h: string; d: string }) => `${row.h}>${row.d}`;

/** A second, empty edge for the pair, as a concurrent connect can leave. */
const addParallelEdge = (driver: any, holderId: string, dataItemId: string, props: Record<string, unknown> = {}) =>
  cypher(driver, `MATCH (h {id: $holderId}), (d:Data {id: $dataItemId}) CREATE (h)-[r:HANDLES]->(d) SET r = $props`, {
    holderId,
    dataItemId,
    props,
  });

// The cases whose meaning differs per engine: a null removes the property, a number sent from JS comes back as the
// same number, and two writers to one holder both land (on Neo4j the second waits at the lock, on Memgraph it
// conflicts and the managed transaction retries).
function engineCases(driver: () => Driver, service: () => LinkValuesService): void {
  const one = (values: Record<string, unknown>) =>
    service().setLinkValues('m1', [{ holderId: 'c1', dataItemId: 'd1', values }], auth);

  it('clears a stored text sent again as only invisible characters, leaving no empty text behind', async () => {
    expect((await one({ [NOTE]: 'real' })).written).toBe(1);
    expect(await one({ [NOTE]: String.fromCodePoint(0x200b, 0x200b) })).toEqual({
      success: true,
      written: 1,
      refusals: [],
      errorCode: null,
      errorMessage: null,
    });
    expect(await edgesOf(driver(), 'c1', 'd1')).toEqual([{ keys: [], level: null, note: null }]);
  });

  it('writes an integer once, finds the same integer no change, and reads it back as that number', async () => {
    expect((await one({ [SIZE]: 3 })).written).toBe(1);
    expect((await one({ [SIZE]: 3 })).written).toBe(0);
    const [link] = (await service().linkValues('m1', 'c1', auth)).filter((l) => l.dataItemId === 'd1');
    expect(link.values).toEqual({ [SIZE]: 3 });
  });

  it('clears a key and its recorded time from every edge of the link', async () => {
    await addParallelEdge(driver(), 'c1', 'd1', { [LEVEL]: 'high', [rec(LEVEL)]: BEFORE, [NOTE]: 'kept' });
    await cypher(driver(), `MATCH (:Component {id: 'c1'})-[r:HANDLES]->(:Data {id: 'd1'}) SET r.${LEVEL} = 'low'`);

    const result = await service().setLinkValues('m1', [{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: null } }], auth);
    expect(result).toEqual({ success: true, written: 1, refusals: [], errorCode: null, errorMessage: null });

    const edges = await edgesOf(driver(), 'c1', 'd1');
    expect(edges).toHaveLength(2);
    for (const edge of edges) {
      expect(edge.keys).not.toContain(LEVEL);
      expect(edge.keys).not.toContain(rec(LEVEL));
    }
    expect(edges.map((edge) => edge.note).sort()).toEqual(['kept', null]);
  });

  it('clears the two dependents, with their recorded times, from every edge when the value that asks for them changes', async () => {
    const stored = { [AT]: 'skipped', [rec(AT)]: BEFORE, [REASON]: 'memory only', [rec(REASON)]: BEFORE, [CODE]: 'elsewhere', [rec(CODE)]: BEFORE };
    await cypher(driver(), `MATCH (:Component {id: 'c1'})-[r:HANDLES]->(:Data {id: 'd1'}) SET r = $stored`, { stored });
    await addParallelEdge(driver(), 'c1', 'd1', stored);

    expect(await one({ [AT]: 'off' })).toEqual({ success: true, written: 1, refusals: [], errorCode: null, errorMessage: null });
    const edges = await edgesOf(driver(), 'c1', 'd1');
    expect(edges.map((edge) => edge.keys)).toEqual([[AT, rec(AT)].sort(), [AT, rec(AT)].sort()]);
  });

  it('lets concurrent writes to one holder all land', async () => {
    const writes = ['d1', 'd2'].flatMap((dataItemId) =>
      ['low', 'high'].map((level) =>
        service().setLinkValues('m1', [{ holderId: 'c1', dataItemId, values: { [NOTE]: `${dataItemId} ${level}` } }], auth),
      ),
    );
    const results = await Promise.all(writes);
    for (const result of results) expect(result.success).toBe(true);
    const notes = [...(await edgesOf(driver(), 'c1', 'd1')), ...(await edgesOf(driver(), 'c1', 'd2'))].map((e) => e.note);
    expect(notes).toHaveLength(2);
    expect(['d1 low', 'd1 high']).toContain(notes[0]);
    expect(['d2 low', 'd2 high']).toContain(notes[1]);
  });
}

describe('link values (e2e)', () => {
  let mg: MemgraphHandle;
  let svc: LinkValuesService;
  let schema: GraphQLSchema;

  const gql = async (source: string) => {
    const result = await graphql({ schema, source, contextValue: { ...MEMGRAPH_CONTEXT } });
    if (result.errors) throw new Error(result.errors.map(String).join('; '));
    return result.data as any;
  };
  const set = (links: { holderId: string; dataItemId: string; values: Record<string, unknown> }[]) =>
    svc.setLinkValues('m1', links, auth);
  const read = async (holderId?: string) => svc.linkValues('m1', holderId, auth);
  const valuedEdges = async () =>
    Number(
      (
        await cypher(
          mg.driver,
          `MATCH ()-[r:HANDLES]->() WHERE r.${LEVEL} IS NOT NULL OR r.${NOTE} IS NOT NULL OR r.${rec(LEVEL)} IS NOT NULL
           RETURN count(r) AS n`,
        )
      )[0].n,
    );

  beforeAll(async () => {
    mg = await startMemgraph();
    svc = new LinkValuesService(mg.driver, configService, authorizationService, registry, recordingPort);
    schema = await buildProductionSchema('noauth', mg.driver);
  });

  afterAll(async () => {
    await mg?.stop();
  });

  beforeEach(async () => {
    await clearGraph(mg.driver);
    await cypher(mg.driver, SEED);
  });

  it('writes and reads a value on one edge, with its recorded time', async () => {
    const result = await set([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low', [NOTE]: 'a\nb' } }]);
    expect(result).toEqual({ success: true, written: 1, refusals: [], errorCode: null, errorMessage: null });

    const [link] = (await read('c1')).filter((l) => l.dataItemId === 'd1');
    expect(link.values).toEqual({ [LEVEL]: 'low', [NOTE]: 'a b' });
    expect(Object.keys(link.recordedAt).sort()).toEqual([LEVEL, NOTE]);
    expect(link.conflicts).toEqual({});
    expect(link.edgeCount).toBe(1);

    // The same request again is no change.
    expect((await set([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low', [NOTE]: 'a\nb' } }])).written).toBe(0);
  });

  it('reads the model\'s items\' holding fields: one binding writable, a class two modules hold still one, a retired class read-only', async () => {
    await cypher(
      mg.driver,
      `MATCH (d1:Data {id: 'd1'}), (d2:Data {id: 'd2'}), (dx:Data {id: 'dx'})
       CREATE (k1:DataClass {id: 'k1'}), (k2:DataClass {id: 'k2'})
       CREATE (:Module {id: 'mod-a'})-[:HAS_CLASS]->(k1), (:Module {id: 'mod-b'})-[:HAS_CLASS]->(k1)
       CREATE (d1)-[:IS_INSTANCE_OF {${UNTIL}: 2040, dtx_other_x: 'y'}]->(k1)
       CREATE (d2)-[:IS_INSTANCE_OF]->(k2)
       CREATE (dx)-[:IS_INSTANCE_OF {${UNTIL}: 2050}]->(k1)`,
    );
    const out = await svc.linkItemFieldValues('m1', auth);
    expect(out.fields.map((f) => f.key)).toEqual([UNTIL]);
    expect([...out.items].sort((a, b) => a.dataItemId.localeCompare(b.dataItemId))).toEqual([
      { dataItemId: 'd1', classId: 'k1', values: { [UNTIL]: 2040 }, writable: true },
      { dataItemId: 'd2', classId: 'k2', values: {}, writable: false },
    ]);
  });

  it('writes a judged key and its dependents on every parallel edge, reads them weakest first, and re-evaluates the pair', async () => {
    reevaluated.length = 0;
    await addParallelEdge(mg.driver, 'c1', 'd1');
    const result = await set([{ holderId: 'c1', dataItemId: 'd1', values: { [AT]: 'skipped', [CODE]: 'elsewhere', [REASON]: 'memory only' } }]);
    expect(result).toEqual({ success: true, written: 1, refusals: [], errorCode: null, errorMessage: null });
    const [link] = (await read('c1')).filter((l) => l.dataItemId === 'd1');
    expect(link).toMatchObject({ values: { [AT]: 'skipped', [CODE]: 'elsewhere', [REASON]: 'memory only' }, conflicts: {}, edgeCount: 2 });
    expect(Object.keys(link.recordedAt).sort()).toEqual([AT, CODE, REASON].sort());
    expect(reevaluated).toEqual([{ modelId: 'm1', pairs: [{ holderId: 'c1', dataItemId: 'd1' }] }]);

    // One edge weaker than the other: the link shows the weaker value, and lists the conflict.
    await cypher(mg.driver, `MATCH (:Component {id: 'c1'})-[r:HANDLES]->(:Data {id: 'd1'}) WITH r LIMIT 1 SET r.${AT} = 'off'`);
    const [after] = (await read('c1')).filter((l) => l.dataItemId === 'd1');
    expect(after.values[AT]).toBe('off');
    expect(after.conflicts[AT]).toMatchObject({ recorded: ['off', 'skipped'] });
  });

  it('refuses a reason the stored value does not allow, writing nothing and re-evaluating nothing', async () => {
    reevaluated.length = 0;
    await set([{ holderId: 'c1', dataItemId: 'd1', values: { [AT]: 'on' } }]);
    reevaluated.length = 0;
    const result = await set([{ holderId: 'c1', dataItemId: 'd1', values: { [REASON]: 'memory only' } }]);
    expect(result).toEqual({
      success: false,
      written: 0,
      refusals: [{ index: 0, code: 'INCONSISTENT_VALUE', keys: [REASON] }],
      errorCode: null,
      errorMessage: null,
    });
    expect((await edgesOf(mg.driver, 'c1', 'd1'))[0].keys).not.toContain(REASON);
    expect(reevaluated).toEqual([]);
  });

  it('re-evaluates nothing for a write of keys that are not judged', async () => {
    reevaluated.length = 0;
    expect((await set([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }])).written).toBe(1);
    expect(reevaluated).toEqual([]);
  });

  it('reads every holder link of the model, values or not, and only those', async () => {
    const pairs = (await read()).map((l) => `${l.holderId}>${l.dataItemId}`).sort();
    expect(pairs).toEqual(['b1>d1', 'c1>d1', 'c1>d2']);
  });

  it('writes every edge of a link with two parallel edges', async () => {
    await addParallelEdge(mg.driver, 'c1', 'd1');
    expect((await set([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'high' } }])).written).toBe(1);
    expect((await edgesOf(mg.driver, 'c1', 'd1')).map((e) => e.level)).toEqual(['high', 'high']);
    const [link] = (await read('c1')).filter((l) => l.dataItemId === 'd1');
    expect(link).toMatchObject({ values: { [LEVEL]: 'high' }, conflicts: {}, edgeCount: 2 });
  });

  it.each([
    ['a pair with no link', { holderId: 'c2', dataItemId: 'd1' }, 'NO_LINK'],
    ['an item of another model', { holderId: 'c1', dataItemId: 'dx' }, 'NOT_IN_MODEL'],
    ['an unknown item', { holderId: 'c1', dataItemId: 'nope' }, 'NOT_IN_MODEL'],
    ['a data-flow link', { holderId: 'f1', dataItemId: 'd1' }, 'NOT_A_HOLDER'],
    ['a holder of another model linked to this model\'s item', { holderId: 'cx', dataItemId: 'd1' }, 'NOT_IN_MODEL'],
  ])('refuses %s, and writes nothing for any link of the request', async (_name, pair, code) => {
    const result = await set([
      { holderId: 'c1', dataItemId: 'd2', values: { [LEVEL]: 'low' } },
      { ...pair, values: { [LEVEL]: 'low' } },
    ]);
    expect(result).toEqual({ success: false, written: 0, refusals: [{ index: 1, code, keys: [] }], errorCode: null, errorMessage: null });
    expect((await edgesOf(mg.driver, 'c1', 'd2'))[0].level).toBeNull();
    expect((await edgesOf(mg.driver, 'c1', 'dx'))[0].level).toBe('high');
    expect((await edgesOf(mg.driver, 'c2', 'dx'))[0].level).toBe('high');
    expect((await edgesOf(mg.driver, 'f1', 'd1'))[0].keys).toEqual([]);
  });

  it('never reads a holder of another model, though it is linked to this model\'s item', async () => {
    expect((await read()).map((l) => l.holderId)).not.toContain('cx');
    expect(await read('cx')).toEqual([]);
  });

  it('writes the rest once a refused holder of another model is left out', async () => {
    const refused = await set([
      { holderId: 'c1', dataItemId: 'd2', values: { [LEVEL]: 'low' } },
      { holderId: 'cx', dataItemId: 'd1', values: { [LEVEL]: 'low' } },
    ]);
    expect(refused.refusals).toEqual([{ index: 1, code: 'NOT_IN_MODEL', keys: [] }]);
    expect(await set([{ holderId: 'c1', dataItemId: 'd2', values: { [LEVEL]: 'low' } }])).toMatchObject({ success: true, written: 1 });
    expect((await edgesOf(mg.driver, 'cx', 'd1'))[0].keys).toEqual([]);
  });

  it('reads and writes the model\'s own boundary as a holder', async () => {
    await cypher(mg.driver, "MATCH (r:SecurityBoundary {id: 'root'}), (d:Data {id: 'd2'}) CREATE (r)-[:HANDLES]->(d)");
    expect(await set([{ holderId: 'root', dataItemId: 'd2', values: { [LEVEL]: 'high' } }])).toMatchObject({ success: true, written: 1 });
    expect((await read('root')).map((l) => [l.dataItemId, l.values[LEVEL]])).toEqual([['d2', 'high']]);
  });

  it('reads nothing for an unknown model, and refuses an empty model id before any read', async () => {
    expect(await svc.linkValues('nope', null, auth)).toEqual([]);
    await expect(svc.linkValues('', null, auth)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('locks only the holders with a link to an item of the model', async () => {
    const session = mg.driver.session();
    try {
      const locked = await session.executeWrite((tx: any) => tx.run(LOCK_LINK_HOLDERS, { modelId: 'm1', holderIds: ['b1', 'c1', 'c2', 'f1'] }));
      expect(locked.records.map((r: any) => r.get('hid')).sort()).toEqual(['b1', 'c1']);
    } finally {
      await session.close();
    }
  });

  it('rolls the whole write back when the link gains an edge between the read and the write', async () => {
    // Every statement runs in the service's own transaction; just before the write, one more edge appears in it.
    const driver: any = {
      session: (config: unknown) => {
        const session = mg.driver.session(config as any);
        return {
          executeWrite: (work: (tx: unknown) => unknown) =>
            session.executeWrite((tx: any) =>
              work({
                run: async (query: string, params: Record<string, unknown>) => {
                  if (query === WRITE_LINK_VALUES) {
                    await tx.run(`MATCH (c:Component {id: 'c1'}), (d:Data {id: 'd1'}) CREATE (c)-[:HANDLES]->(d)`);
                  }
                  return tx.run(query, params);
                },
              }),
            ),
          close: () => session.close(),
        };
      },
    };
    const racing = new LinkValuesService(driver, configService, authorizationService, registry, NO_HELD_EVALUATION);
    const result = await racing.setLinkValues(
      'm1',
      [
        { holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } },
        { holderId: 'c1', dataItemId: 'd2', values: { [LEVEL]: 'low' } },
      ],
      auth,
    );
    expect(result).toMatchObject({ success: false, written: 0, refusals: [], errorCode: 'WRITE_MISMATCH' });
    expect(await edgesOf(mg.driver, 'c1', 'd1')).toEqual([{ keys: [], level: null, note: null }]);
    expect(await edgesOf(mg.driver, 'c1', 'd2')).toEqual([{ keys: [], level: null, note: null }]);
  });

  it('shows a value beside a fresh empty edge, flagged; choosing it writes both edges; nothing in that clears it', async () => {
    await cypher(mg.driver, `MATCH (:Component {id: 'c1'})-[r:HANDLES]->(:Data {id: 'd1'}) SET r.${LEVEL} = 'high', r.${rec(LEVEL)} = '${BEFORE}'`);
    await addParallelEdge(mg.driver, 'c1', 'd1');

    const [before] = (await read('c1')).filter((l) => l.dataItemId === 'd1');
    expect(before.values[LEVEL]).toBe('high');
    expect(before.conflicts).toEqual({ [LEVEL]: { recorded: ['high'], missingOnSome: true } });

    expect((await set([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'high' } }])).written).toBe(1);
    expect((await edgesOf(mg.driver, 'c1', 'd1')).map((e) => e.level)).toEqual(['high', 'high']);
    const [after] = (await read('c1')).filter((l) => l.dataItemId === 'd1');
    expect(after).toMatchObject({ values: { [LEVEL]: 'high' }, conflicts: {}, edgeCount: 2 });
  });

  it('reads a key of a module that is not loaded, clears it with a null where stored, and never sets it', async () => {
    await cypher(mg.driver, `MATCH (:Component {id: 'c1'})-[r:HANDLES]->(:Data {id: 'd1'}) SET r.${GONE} = 'old', r.${rec(GONE)} = '${BEFORE}'`);
    const [link] = (await read('c1')).filter((l) => l.dataItemId === 'd1');
    expect(link.values).toEqual({ [GONE]: 'old' });

    expect((await set([{ holderId: 'c1', dataItemId: 'd1', values: { [GONE]: 'new' } }])).refusals).toEqual([
      { index: 0, code: 'UNREGISTERED_KEY', keys: [GONE] },
    ]);
    expect((await set([{ holderId: 'c1', dataItemId: 'd2', values: { [GONE]: null } }])).refusals).toEqual([
      { index: 0, code: 'UNREGISTERED_KEY', keys: [GONE] },
    ]);
    expect((await edgesOf(mg.driver, 'c1', 'd1'))[0].keys).toEqual([GONE, rec(GONE)].sort());

    expect((await set([{ holderId: 'c1', dataItemId: 'd1', values: { [GONE]: null } }])).written).toBe(1);
    expect((await edgesOf(mg.driver, 'c1', 'd1'))[0].keys).toEqual([]);
  });

  it('removes the edge and its values when the link is undone', async () => {
    await set([{ holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } }]);
    await gql(
      `mutation { updateComponents(where: { id: { eq: "c1" } }, update: {
         dataItems: { disconnect: [{ where: { node: { id: { in: ["d1"] } } } }] }
       }) { components { id } } }`,
    );
    expect(await edgesOf(mg.driver, 'c1', 'd1')).toEqual([]);
    expect(await valuedEdges()).toBe(2); // only the other model's two edges
  });

  // A holder delete also takes its link to the other model's item; an item delete leaves that one.
  it.each([
    ['the holder', `mutation { deleteComponents(where: { id: { eq: "c1" } }) { nodesDeleted } }`, ['b1>d1', 'c2>dx']],
    ['the item', `mutation { deleteData(where: { id: { eq: "d1" } }) { nodesDeleted } }`, ['c1>dx', 'c2>dx']],
  ])('leaves no value behind when %s is deleted', async (_name, mutation, expected) => {
    await set([
      { holderId: 'c1', dataItemId: 'd1', values: { [LEVEL]: 'low' } },
      { holderId: 'b1', dataItemId: 'd1', values: { [LEVEL]: 'high' } },
    ]);
    await gql(mutation);
    const left = await cypher(
      mg.driver,
      `MATCH (h)-[r:HANDLES]->(d:Data) WHERE r.${LEVEL} IS NOT NULL RETURN h.id AS h, d.id AS d ORDER BY h, d`,
    );
    expect(left.map(linkOf)).toEqual(expected);
  });

  engineCases(
    () => mg.driver,
    () => svc,
  );
});

// On the neo4j leg the suite above already runs on Neo4j.
(TEST_ENGINE === 'neo4j' ? describe.skip : describeWithNeo4j)('link values: clears, integers and concurrent writes on Neo4j (e2e)', () => {
  let neo: Neo4jHandle;
  let svc: LinkValuesService;

  beforeAll(async () => {
    neo = await startNeo4j();
    svc = new LinkValuesService(neo.driver, configService, authorizationService, registry, recordingPort);
  });

  afterAll(async () => {
    await neo?.stop();
  });

  beforeEach(async () => {
    await clearGraph(neo.driver);
    await cypher(neo.driver, SEED);
  });

  engineCases(
    () => neo.driver,
    () => svc,
  );
});
