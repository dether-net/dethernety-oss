// Integration coverage for HeldEvaluationService: findings about data a component or boundary holds, on the engine
// DT_TEST_ENGINE names (Memgraph by default, Neo4j on the other leg).
//
// Strategy: the real HeldEvaluationService and SetInstantiationAttributesService against a real database, a fake
// module registry whose data class answers held rules a test sets and which serves one judged link field (how a copy is
// kept), which those rules read. The graph is seeded as the platform holds it: a model containing a root
// boundary, holders under it, items the model contains, HANDLES edges from holders (and a flow) to items.
//
// Covers: the write (one finding per name, related to its items with their count, its marking, the stamps on every
// parallel edge) and the delete; a held finding surviving the holder's own save and class sweep; the boundary scenario
// (a pair that leaves the unit and comes back is evaluated again); another model's holder never written; concurrent
// evaluations of one holder and of two holders sharing an item; reconcile repairing a deleted finding, an old input, a
// deleted item; the removal of orphaned findings (class or every item gone), and a finding kept, with its decision
// flagged, while its holder holds another item of its class, with the judged gate closed and open; a flow's findings,
// which name no items; the judged link fields and the gate.

import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { DtFileOpaModule, HELD_EVALUATION_REVISION } from '@dethernety/dt-module';
import type { HeldInput } from '@dethernety/dt-module';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { SetInstantiationAttributesService } from '../../src/gql/resolver-services/set-instantiation-attributes.service';
import { HeldEvaluationService } from '../../src/gql/resolver-services/held-evaluation.service';
import { ElementBindingService } from '../../src/gql/resolver-services/element-binding.service';
import { DispositionResolverService } from '../../src/gql/resolver-services/disposition-resolver.service';
import { HeldFindingsResolverService } from '../../src/gql/resolver-services/held-findings-resolver.service';
import { heldEvaluatorPart, heldStampEntry, parseHeldStampEntry } from '../../src/gql/resolver-services/held/held-stamp';
import { judgedDeclarations, judgedDeclarationsHash } from '../../src/gql/resolver-services/held/held-judged';

jest.setTimeout(120_000);

const MODULE = 'mod-1';
const DATA_CLASS = 'dc-pii';
const STORE_CLASS = 'cc-db';
const FLOW_CLASS = 'fc-http';

function config(): ConfigService {
  return {
    get: (key: string) => {
      if (key === 'database.name') return undefined;
      if (key === 'gql') return { maxQueryDepth: 10, maxQueryComplexity: 1000, queryTimeout: 30000, enableIntrospection: false, enableAuthentication: true };
      return undefined;
    },
  } as unknown as ConfigService;
}

type HeldRule = (input: HeldInput) => any[];

/** One judged link field, how a copy is kept: in clear, sealed, or not stored, which means no finding. */
const COPY = 'dtx_heldtest_copy';
const LINK_FIELDS: any[] = [
  {
    prefix: 'heldtest',
    contribution: {
      target: 'dataItemHolder',
      label: 'Copy',
      properties: { [COPY]: { type: 'string', title: 'Copy', oneOf: ['clear', 'sealed', 'not_stored'].map((v) => ({ const: v, title: v })) } },
      columns: [COPY],
      shortLabels: { [COPY]: { clear: 'Clear', sealed: 'Sealed', not_stored: 'Not stored' } },
      gapHolderTypes: ['STORE'],
      weakestFirst: { [COPY]: ['clear', 'sealed', 'not_stored'] },
      judged: [COPY],
      noFinding: { [COPY]: ['not_stored'] },
    },
  },
];

class FakeRegistry {
  heldRule: HeldRule = () => [];
  flowExposures: any[] = [];
  heldCalls = 0;
  /** The version the loaded module reports; the seeded :Module node records the same. */
  loadedVersion: string | undefined = '1.0.0';
  /** A real module to serve in place of the fake, by name. */
  real = new Map<string, any>();
  getLoadedModuleVersion(name: string): string | undefined {
    if (this.real.has(name)) return this.real.get(name).version;
    return name === MODULE ? this.loadedVersion : undefined;
  }
  getModuleByName(name: string): any {
    if (this.real.has(name)) return this.real.get(name).instance;
    if (name !== MODULE) return undefined;
    return {
      getHeldExposures: async (input: HeldInput) => {
        this.heldCalls++;
        return this.heldRule(input);
      },
      getExposures: async (_id: string, classId: string) => (classId === FLOW_CLASS ? this.flowExposures : []),
      getCountermeasures: async () => [],
    };
  }
  getAllModules(): Map<string, any> {
    return new Map([[MODULE, this.getModuleByName(MODULE)]]);
  }
  /** The loaded link contributions, judged fields among them. */
  linkFields: any[] = LINK_FIELDS;
  getLinkFieldContributions(): any[] {
    return this.linkFields;
  }
  /** The modules whose contributions were rejected. */
  rejected = new Set<string>();
  contributionAccepted(name: string): boolean {
    return !this.rejected.has(name);
  }
}

async function run(driver: any, cypher: string, params: any = {}): Promise<any> {
  const session = driver.session();
  try {
    return await session.run(cypher, params);
  } finally {
    await session.close();
  }
}

const readable = (input: HeldInput) =>
  input.holding.heldtest.copy === 'unrecorded' || input.holding.heldtest.copy === 'clear'
    ? [{ name: 'Readable through the holder', type: 'weakness', category: 'data', score: 5 }]
    : [];

/** Model m-1: root boundary, store db and boundary zone under it, items d-1 and d-2 of the data class. */
async function seed(driver: any): Promise<void> {
  await run(driver, `CREATE (:Module {id: 'mod-1-id', name: $m, version: '1.0.0'})`, { m: MODULE });
  await run(
    driver,
    `MATCH (m:Module {name: $m})
     CREATE (m)-[:HAS_CLASS]->(:DataClass {id: $dc, name: $dc, policyHash: 'p1'}),
            (m)-[:HAS_CLASS]->(:ComponentClass {id: $cc, name: $cc, policyHash: 'c1'}),
            (m)-[:HAS_CLASS]->(:DataFlowClass {id: $fc, name: $fc, policyHash: 'f1', path: 'mod-1/dataFlow/fc-http'})`,
    { m: MODULE, dc: DATA_CLASS, cc: STORE_CLASS, fc: FLOW_CLASS },
  );
  await run(
    driver,
    `CREATE (model:Model {id: 'm-1'})-[:CONTAINS]->(root:SecurityBoundary {id: 'root'})
     CREATE (zone:SecurityBoundary {id: 'zone'})-[:BELONGS_TO]->(root)
     CREATE (db:Component {id: 'db', type: 'STORE'})-[:BELONGS_TO]->(root)
     CREATE (model)-[:CONTAINS]->(:Data {id: 'd-1', sensitivity: 'CONFIDENTIAL'})
     CREATE (model)-[:CONTAINS]->(:Data {id: 'd-2', sensitivity: 'INTERNAL'})`,
  );
  await run(
    driver,
    `MATCH (db:Component {id: 'db'}), (cc:ComponentClass {id: $cc}) CREATE (db)-[:IS_INSTANCE_OF {tier: 'silver'}]->(cc)
     WITH 1 AS one
     MATCH (d:Data), (dc:DataClass {id: $dc}) CREATE (d)-[:IS_INSTANCE_OF {contains_pii: true}]->(dc)`,
    { cc: STORE_CLASS, dc: DATA_CLASS },
  );
}

const handles = (driver: any, holderId: string, itemId: string, props: Record<string, unknown> = {}) =>
  run(driver, `MATCH (h {id: $holderId}), (d:Data {id: $itemId}) CREATE (h)-[r:HANDLES]->(d) SET r += $props`, { holderId, itemId, props });

/** The holder's held findings with a class, each with the items it is related to. */
async function heldFindings(driver: any, holderId: string) {
  const r = await run(
    driver,
    `MATCH (h {id: $holderId})-[:HAS_EXPOSURE]->(e:Exposure)-[:IS_EXPOSURE_OF]->(k)
     WHERE coalesce(e.heldData, false)
     OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)
     WITH e, k, collect(d.id) AS about
     RETURN e.name AS name, k.id AS classId, about, e.dispositionStale AS stale`,
    { holderId },
  );
  return r.records.map((rec: any) => ({ name: rec.get('name'), classId: rec.get('classId'), about: [...(rec.get('about') ?? [])].sort(), stale: rec.get('stale') ?? null }));
}

/** What a held finding stores beside its relations: the count of items it was written for, and no list of them. */
async function heldStorage(driver: any, holderId: string) {
  const r = await run(
    driver,
    `MATCH ({id: $holderId})-[:HAS_EXPOSURE]->(e:Exposure) WHERE coalesce(e.heldData, false)
     RETURN e.name AS name, e.aboutDataCount AS count, e.aboutDataIds AS list, e.questionKey AS key`,
    { holderId },
  );
  const n = (v: any) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());
  return r.records.map((rec: any) => ({ name: rec.get('name'), count: n(rec.get('count')), list: rec.get('list') ?? null, key: rec.get('key') ?? null }));
}

/** Count the held findings left on a holder, with or without a class. */
async function heldCount(driver: any, holderId: string): Promise<number> {
  const r = await run(driver, `MATCH ({id: $holderId})-[:HAS_EXPOSURE]->(e:Exposure) WHERE coalesce(e.heldData, false) RETURN count(e) AS n`, { holderId });
  const v = r.records[0].get('n');
  return typeof v === 'number' ? v : v.toNumber();
}

async function stamps(driver: any, holderId: string, itemId: string): Promise<unknown[]> {
  const r = await run(driver, `MATCH ({id: $holderId})-[r:HANDLES]->(:Data {id: $itemId}) RETURN r.dethernety_held_stamp AS s`, { holderId, itemId });
  return r.records.map((rec: any) => rec.get('s'));
}

describe('HeldEvaluationService (e2e)', () => {
  let mg: MemgraphHandle;
  let registry: FakeRegistry;
  let save: SetInstantiationAttributesService;
  let held: HeldEvaluationService;

  const newSave = (): SetInstantiationAttributesService => {
    const s = new SetInstantiationAttributesService(
      mg.driver,
      config(),
      registry as any,
      { extractAuthContext: () => ({}), checkAuthorization: async () => ({ allowed: true }) } as any,
      { recordOperation: () => {} } as any,
    );
    for (const level of ['log', 'warn', 'debug', 'error'] as const) jest.spyOn((s as any).logger, level).mockImplementation(() => {});
    return s;
  };

  /** A held service on its own save service, so its in-process exclusion is its own, as another instance's would be. */
  const service = (onSave: SetInstantiationAttributesService = save): HeldEvaluationService => {
    const s = new HeldEvaluationService(mg.driver, config(), registry as any, onSave, { onModulesInstalled: () => {} } as any);
    for (const level of ['log', 'warn', 'debug'] as const) jest.spyOn((s as any).logger, level).mockImplementation(() => {});
    return s;
  };

  beforeAll(async () => {
    mg = await startMemgraph();
  }, 90_000);

  afterAll(async () => {
    if (mg) await mg.stop();
  });

  beforeEach(async () => {
    await clearGraph(mg.driver);
    registry = new FakeRegistry();
    save = newSave();
    held = service();
    await seed(mg.driver);
  });

  afterEach(() => jest.restoreAllMocks());

  it('writes one finding per name about the items that returned it, stamps every parallel edge, and deletes it when no item returns it', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-2');
    expect(await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 2, findingsWritten: 1, findingsDeleted: 0 });
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-1', 'd-2'], stale: null }]);
    const edges = await stamps(mg.driver, 'db', 'd-1');
    expect(edges).toHaveLength(2);
    for (const s of edges) expect((s as string[]).length).toBe(1);
    expect(edges[0]).toEqual(edges[1]);

    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data) SET r.dtx_heldtest_copy = 'sealed'`);
    expect((await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }])).findingsDeleted).toBe(1);
    expect(await heldFindings(mg.driver, 'db')).toEqual([]);
  });

  // ── A held finding's items, as relations ─────────────────────────────────────────────────────────────

  it('relates a held finding to its items with their count and no list, and unlinks an item it is no longer about', async () => {
    registry.heldRule = (input: HeldInput) =>
      readable(input).map((f) => ({ ...f, questionKey: COPY }));
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-2');
    // A finding written before the relation: its list property goes with the first write.
    await held.reconcileModel('m-1');
    await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) SET e.aboutDataIds = ['d-1', 'd-2']`);
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-2'}) SET r.dtx_heldtest_copy = 'sealed'`);
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-2' }]);
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-1'], stale: null }]);
    expect(await heldStorage(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', count: 1, list: null, key: COPY }]);

    // The rule names no question now: the stored key goes.
    registry.heldRule = readable;
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-2'}) SET r.dtx_heldtest_copy = 'clear'`);
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-2' }]);
    expect(await heldStorage(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', count: 2, list: null, key: null }]);
    expect((await heldFindings(mg.driver, 'db'))[0].about).toEqual(['d-1', 'd-2']);
    // Served through the relation, and found by it.
    const about = await run(mg.driver, `MATCH (:Data {id: 'd-2'})<-[:AFFECTS_DATA]-(e:Exposure) RETURN count(e) AS n`);
    expect(Number(about.records[0].get('n'))).toBe(1);
  });

  it('keeps a finding whose items are gone while its holder holds another item of its class: the evaluation decides, and its disposition stays, flagged', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-2');
    await run(mg.driver, `MATCH (d:Data {id: 'd-2'}) SET d.secrecyPeriod = 'not_secret'`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-1'], stale: null }]);
    await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) SET e.dispositionKind = 'ACCEPTED', e.dispositionStale = false`);
    const id = (await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) RETURN e.id AS id`)).records[0].get('id');

    // d-1 deleted, and d-2, of the same class, now secret. With the gate closed nothing is removed or evaluated.
    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) DETACH DELETE d`);
    await run(mg.driver, `MATCH (d:Data {id: 'd-2'}) SET d.secrecyPeriod = 'up_to_1y'`);
    await run(mg.driver, `MERGE (m:Module {name: 'absent-judge'}) SET m.declaresJudgedFields = true, m.version = '1.0.0'`);
    const sweep = jest.spyOn(held, 'requestSweep').mockResolvedValue();
    expect(await held.reconcileModel('m-1')).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    expect(await heldCount(mg.driver, 'db')).toBe(1);

    // The gate opens: the same finding, now about d-2, keeps its decision and is flagged for review.
    await run(mg.driver, `MATCH (m:Module {name: 'absent-judge'}) DETACH DELETE m`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-2'], stale: true }]);
    const after = (await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) RETURN e.id AS id, e.dispositionKind AS kind`)).records[0];
    expect([after.get('id'), after.get('kind')]).toEqual([id, 'ACCEPTED']);
    expect(sweep).toHaveBeenCalledWith('all');
  });

  it('on reconcile, removes a finding whose last item was deleted and rewrites one with an item left, also with the gate closed and once it opens', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-2');
    await handles(mg.driver, 'zone', 'd-1');
    await held.reconcileModel('m-1');
    expect((await heldFindings(mg.driver, 'db'))[0].about).toEqual(['d-1', 'd-2']);
    expect((await heldFindings(mg.driver, 'zone'))[0].about).toEqual(['d-1']);
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[:HAS_EXPOSURE]->(e:Exposure) SET e.dispositionKind = 'ACCEPTED', e.dispositionStale = false`);

    // The judged gate closed: a module the graph marks as declaring judged fields is not loaded.
    await run(mg.driver, `MERGE (m:Module {name: 'absent-judge'}) SET m.declaresJudgedFields = true, m.version = '1.0.0'`);
    const sweep = jest.spyOn(held, 'requestSweep').mockResolvedValue();
    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) DETACH DELETE d`);
    const calls = registry.heldCalls;
    expect(await held.reconcileModel('m-1')).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 1 });
    expect(registry.heldCalls).toBe(calls);
    // The boundary's finding was about d-1 alone, and the boundary holds nothing else: removed. The store's keeps d-2
    // and its decision, out of date, until the gate opens.
    expect(await heldCount(mg.driver, 'zone')).toBe(0);
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-2'], stale: false }]);
    // Written for two items, related to one: out of date. (While the gate is closed no holder reads as stale.)
    expect(await heldStorage(mg.driver, 'db')).toEqual([expect.objectContaining({ count: 2 })]);
    expect(await (held as any).holderIsStale('m-1', 'db')).toBe(false);

    // The gate opens: rewritten about d-2, and its decision flagged, since it lost an item.
    await run(mg.driver, `MATCH (m:Module {name: 'absent-judge'}) DETACH DELETE m`);
    expect((await held.reconcileModel('m-1')).pairsEvaluated).toBe(1);
    expect(await heldStorage(mg.driver, 'db')).toEqual([expect.objectContaining({ count: 1 })]);
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-2'], stale: true }]);
    expect(await (held as any).holderIsStale('m-1', 'db')).toBe(false);
    expect(sweep).toHaveBeenCalledWith('all');
  });

  it('removes a finding whose data class was deleted, with no module loaded, and keeps one of an orphaned class and a shared one', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'zone', 'd-1');
    await held.reconcileModel('m-1');
    expect(await heldCount(mg.driver, 'db')).toBe(1);
    expect(await heldCount(mg.driver, 'zone')).toBe(1);
    // The zone's finding is shared with another element.
    await run(mg.driver, `MATCH (root:SecurityBoundary {id: 'root'}) CREATE (:Component {id: 'other', type: 'PROCESS'})-[:BELONGS_TO]->(root)`);
    await run(mg.driver, `MATCH (o:Component {id: 'other'}), (:SecurityBoundary {id: 'zone'})-[:HAS_EXPOSURE]->(e:Exposure) CREATE (o)-[:HAS_EXPOSURE]->(e)`);

    // Orphaned: its module no longer ships it. The class stays, and so do its findings.
    await run(mg.driver, `MATCH (m:Module {name: $m})-[r:HAS_CLASS]->(dc:DataClass {id: $dc}) DELETE r CREATE (m)-[:HAS_ORPHANED_CLASS]->(dc)`, { m: MODULE, dc: DATA_CLASS });
    registry.loadedVersion = undefined;
    await held.reconcileModel('m-1');
    expect(await heldCount(mg.driver, 'db')).toBe(1);

    // Deleted: the store's finding goes; the shared one stays.
    await run(mg.driver, `MATCH (dc:DataClass {id: $dc}) DETACH DELETE dc`, { dc: DATA_CLASS });
    expect((await held.reconcileModel('m-1')).findingsDeleted).toBe(1);
    expect(await heldCount(mg.driver, 'db')).toBe(0);
    expect(await heldCount(mg.driver, 'zone')).toBe(1);
  });

  it('judges a module\'s judged link field: a finding from its value, none for its no-finding answer, and every unit held back while the module is missing', async () => {
    registry.heldRule = (input) => (input.holding.heldtest.copy === 'clear' ? [{ name: 'Kept in clear', type: 'weakness', category: 'Test' }] : []);
    await handles(mg.driver, 'db', 'd-1');
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-1'}) SET r.dtx_heldtest_copy = 'clear'`);
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]);
    expect((await heldFindings(mg.driver, 'db')).map((f: any) => f.name)).toEqual(['Kept in clear']);

    // The no-finding answer: the rules are not asked, and the finding goes.
    const calls = registry.heldCalls;
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-1'}) SET r.dtx_heldtest_copy = 'not_stored'`);
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]);
    expect(registry.heldCalls).toBe(calls);
    expect(await heldFindings(mg.driver, 'db')).toEqual([]);

    // The finding back, with a disposition.
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-1'}) SET r.dtx_heldtest_copy = 'clear'`);
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]);
    await run(mg.driver, `MATCH (e:Exposure {name: 'Kept in clear'}) SET e.dispositionKind = 'ACCEPTED', e.dispositionStale = false`);

    // A module the graph marks as declaring judged fields, not loaded here: nothing is evaluated or written, so the
    // finding and its disposition stay, even though the copy is now recorded as not stored.
    await run(mg.driver, `MERGE (m:Module {name: 'absent-judge'}) SET m.declaresJudgedFields = true, m.version = '1.0.0'`);
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-1'}) SET r.dtx_heldtest_copy = 'not_stored'`);
    expect(await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    expect(await heldFindings(mg.driver, 'db')).toEqual([expect.objectContaining({ name: 'Kept in clear', stale: false })]);
    const kept = await run(mg.driver, `MATCH (e:Exposure {name: 'Kept in clear'}) RETURN e.dispositionKind AS k`);
    expect(kept.records[0].get('k')).toBe('ACCEPTED');

    // Its node gone (the module uninstalled), the gate opens: the copy is not stored, so the finding goes. The opening
    // asks for a sweep of every model, which this test leaves out.
    const sweep = jest.spyOn(held, 'requestSweep').mockResolvedValue();
    await run(mg.driver, `MATCH (m:Module {name: 'absent-judge'}) DETACH DELETE m`);
    expect((await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }])).findingsDeleted).toBe(1);
    expect(sweep).toHaveBeenCalledWith('all');
  });

  it('keeps a held finding through the holder\'s own save and its class sweep, and never flags it from the holder\'s answers', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]);
    await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) SET e.dispositionKind = 'ACCEPTED', e.dispositionStale = false`);
    expect((await save.setAttributes({ componentId: 'db', classId: STORE_CLASS, attributes: { tier: 'gold' } })).success).toBe(true);
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-1'], stale: false }]);
    const session = mg.driver.session();
    try {
      await session.executeWrite((tx: any) => (ElementBindingService.prototype as any).deleteDerivedExposuresSingleClass.call({}, tx, 'db', 'cc-other'));
    } finally {
      await session.close();
    }
    expect(await heldFindings(mg.driver, 'db')).toHaveLength(1);
  });

  it('evaluates a boundary pair again after it left the unit and came back', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'zone', 'd-1');
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'zone')).toHaveLength(1);
    // A component inside the boundary holds the same item: the boundary's copy is the component's.
    await run(mg.driver, `MATCH (zone:SecurityBoundary {id: 'zone'}) CREATE (:Component {id: 'inner', type: 'STORE'})-[:BELONGS_TO]->(zone)`);
    await handles(mg.driver, 'inner', 'd-1');
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'zone')).toEqual([]);
    // It stops holding it: the boundary's finding comes back.
    await run(mg.driver, `MATCH (:Component {id: 'inner'})-[r:HANDLES]->() DELETE r`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'zone')).toHaveLength(1);
  });

  it('removes a holder\'s held findings with it, and counts the boundary\'s copy again once the inner holder is deleted', async () => {
    registry.heldRule = readable;
    await run(mg.driver, `MATCH (zone:SecurityBoundary {id: 'zone'}) CREATE (:Component {id: 'inner', type: 'STORE'})-[:BELONGS_TO]->(zone)`);
    await handles(mg.driver, 'zone', 'd-1');
    await handles(mg.driver, 'inner', 'd-1');
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'inner')).toHaveLength(1);
    expect(await heldFindings(mg.driver, 'zone')).toEqual([]);
    // What the component delete runs: its exposures (held ones included, over the same edge), then the component.
    await run(mg.driver, `MATCH (:Component {id: 'inner'})-[:HAS_EXPOSURE]->(e:Exposure) DETACH DELETE e`);
    await run(mg.driver, `MATCH (c:Component {id: 'inner'}) DETACH DELETE c`);
    const left = (await run(mg.driver, `MATCH (e:Exposure) WHERE coalesce(e.heldData, false) RETURN count(e) AS n`)).records[0].get('n');
    expect(typeof left === 'number' ? left : left.toNumber()).toBe(0);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'zone')).toHaveLength(1);
  });

  it('never evaluates a holder in two models\' trees, from either model', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toHaveLength(1);
    // The holder is connected into a second model's tree too.
    await run(mg.driver, `CREATE (:Model {id: 'm-2'})-[:CONTAINS]->(:SecurityBoundary {id: 'root-2'})`);
    await run(mg.driver, `MATCH (db:Component {id: 'db'}), (r:SecurityBoundary {id: 'root-2'}) CREATE (db)-[:BELONGS_TO]->(r)`);
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->() SET r.dtx_heldtest_copy = 'sealed'`);
    const calls = registry.heldCalls;
    await held.reconcileModel('m-1');
    await held.reconcileModel('m-2');
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]);
    // Left as it was: neither model's evaluation may delete or rewrite it.
    expect(await heldFindings(mg.driver, 'db')).toHaveLength(1);
    expect(registry.heldCalls).toBe(calls);
  });

  it('never deletes or rewrites a held finding connected to a second element', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-2');
    await held.reconcileModel('m-1');
    await run(mg.driver, `MATCH (root:SecurityBoundary {id: 'root'}) CREATE (:Component {id: 'other', type: 'PROCESS'})-[:BELONGS_TO]->(root)`);
    await run(mg.driver, `MATCH (o:Component {id: 'other'}), (e:Exposure {name: 'Readable through the holder'}) CREATE (o)-[:HAS_EXPOSURE]->(e)`);
    // The rules no longer return it for d-2, and not at all for d-1.
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->() SET r.dtx_heldtest_copy = 'sealed'`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-1', 'd-2'], stale: null }]);
  });

  it('restores a renamed held finding with one reconcile, and then has nothing left to do', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await held.reconcileModel('m-1');
    await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) SET e.name = 'Renamed by hand'`);
    await held.reconcileModel('m-1');
    expect((await heldFindings(mg.driver, 'db')).map((f: any) => f.name)).toEqual(['Readable through the holder']);
    const calls = registry.heldCalls;
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(calls);
  });

  it('settles after a finding the rules return could not be stored: a second reconcile evaluates nothing', async () => {
    registry.heldRule = (input) => [
      ...readable(input),
      { name: { not: 'a name' } as any, type: 'weakness', category: 'data' },
    ];
    await handles(mg.driver, 'db', 'd-1');
    await held.reconcileModel('m-1');
    expect((await heldFindings(mg.driver, 'db')).map((f: any) => f.name)).toEqual(['Readable through the holder']);
    const calls = registry.heldCalls;
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(calls);
  });

  it('never evaluates or writes on a holder of another model linked to this model\'s item', async () => {
    registry.heldRule = readable;
    await run(mg.driver, `CREATE (:Model {id: 'm-2'})-[:CONTAINS]->(:SecurityBoundary {id: 'root-2'})<-[:BELONGS_TO]-(:Component {id: 'other', type: 'STORE'})`);
    await handles(mg.driver, 'other', 'd-1');
    await held.reevaluatePairs('m-1', [{ holderId: 'other', dataItemId: 'd-1' }]);
    await held.reconcileModel('m-1');
    await held.reevaluateElement('d-1');
    expect(await heldFindings(mg.driver, 'other')).toEqual([]);
    expect(registry.heldCalls).toBe(0);
  });

  it('never duplicates a finding when two instances evaluate one holder at once, nor when two holders share an item', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await run(mg.driver, `MATCH (root:SecurityBoundary {id: 'root'}) CREATE (:Component {id: 'cache', type: 'STORE'})-[:BELONGS_TO]->(root)`);
    await handles(mg.driver, 'cache', 'd-1');
    // Another instance: its own save service, so its in-process exclusion is separate and only the database serialises.
    const other = service(newSave());
    await Promise.all([
      held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]),
      other.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]),
      other.reevaluatePairs('m-1', [{ holderId: 'cache', dataItemId: 'd-1' }]),
    ]);
    // Never two: the locks and the re-read under them keep one writer's plan from overwriting the other's.
    expect((await heldFindings(mg.driver, 'db')).length).toBeLessThanOrEqual(1);
    expect((await heldFindings(mg.driver, 'cache')).length).toBeLessThanOrEqual(1);
    // A writer whose conflicts outlived its attempts left its holder for the reconcile, which completes it.
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toHaveLength(1);
    expect(await heldFindings(mg.driver, 'cache')).toHaveLength(1);
  });

  it('repairs on reconcile a deleted finding, an input changed without a trigger, and a deleted item', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-2');
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(2);
    // Nothing changed: nothing is evaluated.
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(2);

    await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) DETACH DELETE e`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toHaveLength(1);

    await run(mg.driver, `MATCH (e:Exposure {name: 'Readable through the holder'}) SET e.dispositionKind = 'ACCEPTED', e.dispositionStale = false`);
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-2'}) SET r.dtx_heldtest_copy = 'sealed'`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([{ name: 'Readable through the holder', classId: DATA_CLASS, about: ['d-1'], stale: true }]);

    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) DETACH DELETE d`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([]);
  });

  it('stores a flow\'s findings with their question key and no item list, and a carried item\'s change leaves them alone', async () => {
    await run(
      mg.driver,
      `MATCH (db:Component {id: 'db'})
       CREATE (f:DataFlow {id: 'flow'})-[:FLOWS]->(db)
       WITH f MATCH (fc:DataFlowClass {id: $fc}) CREATE (f)-[:IS_INSTANCE_OF]->(fc)`,
      { fc: FLOW_CLASS },
    );
    await handles(mg.driver, 'flow', 'd-1');
    registry.flowExposures = [
      { name: 'Cleartext', type: 'weakness', category: 'transit', questionKey: 'dtx_general_transport' },
      { name: 'Weak cipher', type: 'weakness', category: 'transit' },
    ];
    expect((await save.setAttributes({ componentId: 'flow', classId: FLOW_CLASS, attributes: {} })).success).toBe(true);
    const stored = async () => {
      const r = await run(
        mg.driver,
        `MATCH (:DataFlow {id: 'flow'})-[:HAS_EXPOSURE]->(e) RETURN e.name AS name, e.questionKey AS key, e.aboutDataIds AS about, e.dispositionStale AS stale`,
      );
      return Object.fromEntries(r.records.map((rec: any) => [rec.get('name'), { key: rec.get('key'), about: rec.get('about'), stale: rec.get('stale') ?? null }]));
    };
    const expected = {
      Cleartext: { key: 'dtx_general_transport', about: null, stale: null },
      'Weak cipher': { key: null, about: null, stale: null },
    };
    expect(await stored()).toEqual(expected);

    await run(mg.driver, `MATCH (e:Exposure {name: 'Cleartext'}) SET e.dispositionKind = 'ACCEPTED', e.dispositionStale = false`);
    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) SET d.secrecyPeriod = 'not_secret'`);
    await held.reevaluateElement('d-1');
    expect((await stored()).Cleartext).toEqual({ ...expected.Cleartext, stale: false });
  });

  // ── Evaluator, sweeps, flow ends, supersede, evaluation context ─────────────────────────────────────

  const USER = { user: { sub: 'u-1' } } as any;
  const allow = { extractAuthContext: (ctx: any) => ({ user: ctx?.user }), checkAuthorization: async () => ({ allowed: true }) };
  const resolver = () => {
    const r = new HeldFindingsResolverService(mg.driver, config(), allow as any, held);
    for (const level of ['log', 'warn', 'debug'] as const) jest.spyOn((r as any).logger, level).mockImplementation(() => {});
    return r;
  };
  const findingId = async (holderId: string, name: string): Promise<string> =>
    (await run(mg.driver, `MATCH ({id: $holderId})-[:HAS_EXPOSURE]->(e:Exposure {name: $name}) RETURN e.id AS id`, { holderId, name })).records[0].get('id');

  it('gives no finding, without asking the module, for a not-secret item or a copy that is not stored, and follows the fact back and forth', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) SET d.secrecyPeriod = 'not_secret'`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([]);
    expect(registry.heldCalls).toBe(0);

    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) SET d.secrecyPeriod = 'up_to_1y'`);
    await held.reconcileModel('m-1');
    expect((await heldFindings(mg.driver, 'db')).map((f: any) => [f.name, f.about])).toEqual([['Readable through the holder', ['d-1']]]);

    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) SET d.secrecyPeriod = 'not_secret'`);
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([]);

    // Secret again, but the copy is not stored.
    await run(mg.driver, `MATCH (d:Data {id: 'd-1'}) SET d.secrecyPeriod = 'up_to_1y'`);
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-1'}) SET r.dtx_heldtest_copy = 'not_stored'`);
    const calls = registry.heldCalls;
    await held.reconcileModel('m-1');
    expect(await heldFindings(mg.driver, 'db')).toEqual([]);
    expect(registry.heldCalls).toBe(calls);
    // Settled: the next reconcile has nothing to do.
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(calls);
  });

  it('re-stamps entries of the earlier format once, then has nothing left to do', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await held.reconcileModel('m-1');
    // The earlier format named the policy hash alone.
    const edge = `MATCH (:Component {id: 'db'})-[r:HANDLES]->(:Data {id: 'd-1'})`;
    const [current] = await stamps(mg.driver, 'db', 'd-1');
    expect(parseHeldStampEntry((current as string[])[0])!.policyHash).toBe(
      heldEvaluatorPart('p1', '1.0.0', '1.0.0', judgedDeclarationsHash(judgedDeclarations(LINK_FIELDS)), HELD_EVALUATION_REVISION),
    );
    const old = (current as string[]).map((e) => {
      const p = parseHeldStampEntry(e)!;
      return heldStampEntry(p.classId, 'p1', p.inputHash, p.namesHash);
    });
    await run(mg.driver, `${edge} SET r.dethernety_held_stamp = $old`, { old });
    const calls = registry.heldCalls;
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(calls + 1);
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(calls + 1);
    expect(await heldFindings(mg.driver, 'db')).toHaveLength(1);
  });

  it('re-evaluates once the loaded module and the graph agree on a new version, and leaves the unit alone before', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await held.reconcileModel('m-1');
    const settled = registry.heldCalls;
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(settled);
    // The graph moves on while this instance still runs the old version: it neither evaluates nor writes.
    await run(mg.driver, `MATCH (m:Module {name: $m}) SET m.version = '1.1.0'`, { m: MODULE });
    const [before1] = await stamps(mg.driver, 'db', 'd-1');
    await held.reconcileModel('m-1');
    await held.reevaluatePairs('m-1', [{ holderId: 'db', dataItemId: 'd-1' }]);
    expect(registry.heldCalls).toBe(settled);
    expect((await stamps(mg.driver, 'db', 'd-1'))[0]).toEqual(before1);
    expect(await heldFindings(mg.driver, 'db')).toHaveLength(1);
    registry.loadedVersion = '1.1.0';
    const before = registry.heldCalls;
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(before + 1);
    await held.reconcileModel('m-1');
    expect(registry.heldCalls).toBe(before + 1);
  });

  it('sweeps after an install only the models the installed module\'s data classes reach, and every model at start', async () => {
    await run(mg.driver, `CREATE (:Module {id: 'mod-2-id', name: 'mod-2', version: '1.0.0'})-[:HAS_CLASS]->(:DataClass {id: 'dc-2'})`);
    await run(
      mg.driver,
      `CREATE (m:Model {id: 'm-2'})-[:CONTAINS]->(:SecurityBoundary {id: 'root-2'})
       CREATE (m)-[:CONTAINS]->(d:Data {id: 'd-9'})
       WITH d MATCH (k:DataClass {id: 'dc-2'}) CREATE (d)-[:IS_INSTANCE_OF]->(k)`,
    );
    await run(mg.driver, `CREATE (:Model {id: 'm-3'})`);
    const seen: string[] = [];
    jest.spyOn(held, 'reconcileModel').mockImplementation(async (modelId: string) => {
      seen.push(modelId);
      return { pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 };
    });
    await held.requestSweep([MODULE]);
    expect(seen).toEqual(['m-1']);
    seen.length = 0;
    await held.requestSweep(['mod-2']);
    expect(seen).toEqual(['m-2']);
    seen.length = 0;
    await held.requestSweep('all');
    expect(seen).toEqual(['m-1', 'm-2', 'm-3']);
  });

  it('gives the context of a flow reached only through its source, and none once its ends are in two models', async () => {
    registry.flowExposures = [{ name: 'Cleartext', type: 'weakness', category: 'transit' }];
    await run(
      mg.driver,
      `MATCH (db:Component {id: 'db'}) CREATE (db)-[:FLOWS]->(f:DataFlow {id: 'out'})
       WITH f MATCH (fc:DataFlowClass {id: $fc}) CREATE (f)-[:IS_INSTANCE_OF]->(fc)`,
      { fc: FLOW_CLASS },
    );
    await handles(mg.driver, 'out', 'd-1');
    expect((await save.setAttributes({ componentId: 'out', classId: FLOW_CLASS, attributes: {} })).success).toBe(true);
    const id = await findingId('out', 'Cleartext');
    expect(await resolver().findingEvaluationContext(id, USER)).toMatchObject({ kind: 'element', classId: FLOW_CLASS });

    // Its other end joins a second model's tree.
    await run(mg.driver, `CREATE (:Model {id: 'm-2'})-[:CONTAINS]->(:SecurityBoundary {id: 'root-2'})<-[:BELONGS_TO]-(:Component {id: 'far', type: 'PROCESS'})`);
    await run(mg.driver, `MATCH (f:DataFlow {id: 'out'}), (far:Component {id: 'far'}) CREATE (f)-[:FLOWS]->(far)`);
    expect((await save.setAttributes({ componentId: 'out', classId: FLOW_CLASS, attributes: {} })).success).toBe(true);
    expect(await resolver().findingEvaluationContext(id, USER)).toBeNull();
  });

  it('refuses to supersede a held finding, and never supersedes one a reconcile deletes meanwhile', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await held.reconcileModel('m-1');
    const id = await findingId('db', 'Readable through the holder');
    const dispositions = new DispositionResolverService(mg.driver, config(), allow as any, { recordOperation: () => {} } as any);
    jest.spyOn((dispositions as any).logger, 'log').mockImplementation(() => {});
    jest.spyOn((dispositions as any).logger, 'warn').mockImplementation(() => {});
    const supersede = () => dispositions.disposeExposure({ exposureId: id, kind: 'SUPERSEDED', reason: 'replaced' }, USER);
    const refused = await supersede();
    expect([refused.success, refused.errorCode]).toEqual([false, 'VALIDATION_ERROR']);
    const kind = async () => (await run(mg.driver, `MATCH (e:Exposure {id: $id}) RETURN e.dispositionKind AS k`, { id })).records.map((r: any) => r.get('k') ?? null);
    expect(await kind()).toEqual([null]);

    // The rules stop returning it. The held write deletes it and holds its lock, uncommitted, while a supersede is
    // asked: the supersede waits (Neo4j) or retries (Memgraph), and then finds no finding.
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:HANDLES]->() SET r.dtx_heldtest_copy = 'sealed'`);
    let reached!: () => void;
    const atBarrier = new Promise<void>((resolve) => (reached = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const writePlan = (held as any).writePlan.bind(held);
    jest.spyOn(held as any, 'writePlan').mockImplementation(async (...args: unknown[]) => {
      const written = await writePlan(...args);
      reached();
      await gate;
      return written;
    });
    const reconciling = held.reconcileModel('m-1');
    await atBarrier;
    const racing = supersede();
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    const [raced] = await Promise.all([racing, reconciling]);
    expect([raced.success, raced.errorCode]).toEqual([false, 'EXPOSURE_NOT_FOUND']);
    const superseded = (await run(mg.driver, `MATCH (e:Exposure) WHERE e.dispositionKind = 'SUPERSEDED' RETURN count(e) AS n`)).records[0].get('n');
    expect(typeof superseded === 'number' ? superseded : superseded.toNumber()).toBe(0);
    // Once deleted and committed, a supersede is answered as not found.
    const after = await supersede();
    expect([after.success, after.errorCode]).toEqual([false, 'EXPOSURE_NOT_FOUND']);
  });

  it('gives a held finding\'s evaluation context against its real stamps, and null where there is no single one', async () => {
    registry.heldRule = readable;
    await handles(mg.driver, 'db', 'd-1');
    await handles(mg.driver, 'db', 'd-2');
    await held.reconcileModel('m-1');
    const id = await findingId('db', 'Readable through the holder');
    const context = await resolver().findingEvaluationContext(id, USER);
    expect(context).toMatchObject({ kind: 'held', classId: DATA_CLASS, classPolicyHash: 'p1' });
    expect(context!.inputs.map((i) => i.dataItemId)).toEqual(['d-1', 'd-2']);
    for (const input of context!.inputs) {
      const [stamp] = await stamps(mg.driver, 'db', input.dataItemId!);
      expect(input.stampedHash).toBe(parseHeldStampEntry((stamp as string[])[0])!.inputHash);
    }

    // Shared by a second element: no single context.
    await run(mg.driver, `MATCH (root:SecurityBoundary {id: 'root'}) CREATE (:Component {id: 'other', type: 'PROCESS'})-[:BELONGS_TO]->(root)`);
    await run(mg.driver, `MATCH (o:Component {id: 'other'}), (e:Exposure {id: $id}) CREATE (o)-[:HAS_EXPOSURE]->(e)`, { id });
    expect(await resolver().findingEvaluationContext(id, USER)).toBeNull();
    await run(mg.driver, `MATCH (:Component {id: 'other'})-[r:HAS_EXPOSURE]->() DELETE r`);

    // No class.
    await run(mg.driver, `MATCH (e:Exposure {id: $id})-[r:IS_EXPOSURE_OF]->() DELETE r`, { id });
    expect(await resolver().findingEvaluationContext(id, USER)).toBeNull();
    await run(mg.driver, `MATCH (e:Exposure {id: $id}), (k:DataClass {id: $dc}) CREATE (e)-[:IS_EXPOSURE_OF]->(k)`, { id, dc: DATA_CLASS });

    // The holder in two models.
    await run(mg.driver, `CREATE (:Model {id: 'm-2'})-[:CONTAINS]->(:SecurityBoundary {id: 'root-2'})`);
    await run(mg.driver, `MATCH (db:Component {id: 'db'}), (r:SecurityBoundary {id: 'root-2'}) CREATE (db)-[:BELONGS_TO]->(r)`);
    expect(await resolver().findingEvaluationContext(id, USER)).toBeNull();

    // In no model.
    await run(mg.driver, `MATCH (:Component {id: 'db'})-[r:BELONGS_TO]->() DELETE r`);
    expect(await resolver().findingEvaluationContext(id, USER)).toBeNull();
  });

  it('evaluates the lab test module\'s rules end to end through the real file module', async () => {
    const quiet = { log: () => {}, warn: () => {}, error: () => {}, debug: () => {}, verbose: () => {} };
    const mod = new DtFileOpaModule(path.resolve(__dirname, '../fixtures/held-test-module/data'), 'held-rules-test', mg.driver, quiet as any);
    try {
      await mod.getMetadata();
      registry.real.set('held-rules-test', { instance: mod, version: '0.1.0' });
      // The link field the module itself declares, as the registry serves it.
      const answer = (await mod.getAttributeContributions())!;
      registry.linkFields = (answer.linkContributions ?? []).map((contribution: any) => ({ prefix: answer.prefix, contribution }));
      await run(
        mg.driver,
        `CREATE (m:Module {id: 'hrt-id', name: 'held-rules-test', version: '0.1.0'})
         CREATE (m)-[:HAS_CLASS]->(:DataClass {id: 'hrt-data', name: 'hrt-data', path: 'held-rules-test/data/held-rules-test-data'})
         CREATE (m)-[:HAS_CLASS]->(:DataFlowClass {id: 'hrt-flow', name: 'hrt-flow', path: 'held-rules-test/dataFlow/held-rules-test-flow'})`,
      );
      // The policy hashes the install records: the ones the module evaluates with.
      for (const classId of ['hrt-data', 'hrt-flow']) {
        await run(mg.driver, `MATCH (k {id: $classId}) SET k.policyHash = $hash`, { classId, hash: await mod.getPolicyHash(classId) });
      }
      await run(
        mg.driver,
        `MATCH (model:Model {id: 'm-1'}), (k:DataClass {id: 'hrt-data'})
         CREATE (model)-[:CONTAINS]->(d3:Data {id: 'd-3', secrecyPeriod: 'up_to_5y'})-[:IS_INSTANCE_OF {test_secret: true}]->(k)
         CREATE (model)-[:CONTAINS]->(d4:Data {id: 'd-4', secrecyPeriod: 'up_to_5y'})-[:IS_INSTANCE_OF]->(k)
         CREATE (model)-[:CONTAINS]->(d5:Data {id: 'd-5', secrecyPeriod: 'not_secret'})-[:IS_INSTANCE_OF]->(k)`,
      );
      await handles(mg.driver, 'db', 'd-3', { [COPY]: 'clear' });
      await handles(mg.driver, 'db', 'd-4');
      await handles(mg.driver, 'db', 'd-5', { [COPY]: 'clear' });
      await held.reconcileModel('m-1');
      expect((await heldFindings(mg.driver, 'db')).filter((f: any) => f.classId === 'hrt-data').map((f: any) => [f.name, f.about]).sort()).toEqual([
        ['Test: copy readable through the holder', ['d-3']],
        ['Test: copy state not recorded', ['d-4']],
      ]);
      const settled = (await stamps(mg.driver, 'db', 'd-3'))[0];
      await held.reconcileModel('m-1');
      expect((await stamps(mg.driver, 'db', 'd-3'))[0]).toEqual(settled);

      await run(
        mg.driver,
        `MATCH (db:Component {id: 'db'}), (k:DataFlowClass {id: 'hrt-flow'})
         CREATE (f:DataFlow {id: 'hf'})-[:FLOWS]->(db)
         CREATE (f)-[:IS_INSTANCE_OF]->(k)`,
      );
      await handles(mg.driver, 'hf', 'd-3');
      await handles(mg.driver, 'hf', 'd-5');
      expect((await save.setAttributes({ componentId: 'hf', classId: 'hrt-flow', attributes: { test_encrypted: false } })).success).toBe(true);
      // The flow's finding is its own: it names none of the items the flow carries.
      const flow = await run(
        mg.driver,
        `MATCH (:DataFlow {id: 'hf'})-[:HAS_EXPOSURE]->(e:Exposure)
         OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)
         RETURN e.name AS name, e.aboutDataIds AS list, count(d) AS related`,
      );
      expect(flow.records.map((r: any) => [r.get('name'), r.get('list'), Number(r.get('related'))])).toEqual([
        ['Test: payload sent in clear', null, 0],
      ]);
    } finally {
      registry.real.delete('held-rules-test');
      mod.dispose();
    }
  });
});
