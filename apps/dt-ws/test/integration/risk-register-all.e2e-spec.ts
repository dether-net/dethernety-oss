// The cross-model read against a real database (Memgraph or Neo4j, DT_TEST_ENGINE): risks of the given models, or of
// every model, each with an evidence summary in place of its evidence; unknown ids dropped; the row cap and its
// `truncated` flag; and the plans of both statements: the one with ids starts from the Model id index, the other from
// the risk id index, and both cap the risks before the evidence is expanded.

import { ConfigService } from '@nestjs/config';
import neo4j, { Driver } from 'neo4j-driver';
import { RISK_ERROR_CODES } from '@dethernety/dt-module';
import { DatabaseService } from '../../src/database/database.service';
import { EnsureIndexesService } from '../../src/bootstrap/ensure-indexes.service';
import { EnsureConstraintsService } from '../../src/bootstrap/ensure-constraints.service';
import { RISK_REGISTER_ALL, RISK_REGISTER_ALL_BY_MODELS } from '../../src/gql/resolver-services/shared/risk-register/cypher';
import { RiskRegisterStore } from '../../src/gql/resolver-services/shared/risk-register/store';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { TEST_ENGINE } from './test-engine';
import { CTX, RISK, RegisterHarness, evidence, quietLogger, refusalCode, registerHarness, run } from './risk-register-harness';

jest.setTimeout(120_000);

let mg: MemgraphHandle;
let driver: Driver;
let h: RegisterHarness;

beforeAll(async () => {
  quietLogger();
  mg = await startMemgraph();
  driver = mg.driver;
}, 180_000);

afterAll(async () => {
  jest.restoreAllMocks();
  await mg?.stop();
});

const readAll = async (args: Record<string, unknown> = {}) =>
  JSON.parse((await (h.service.getResolvers() as any).Query.riskRegisterAll(null, args, CTX)) as string);

/** Sets a risk's creation time, so the cross-model order is fixed. */
const createdAt = (riskId: string, iso: string) => run(driver, 'MATCH (r:AnalyzedRisk {riskId: $riskId}) SET r.createdAt = $iso', { riskId, iso });

describe('riskRegisterAll', () => {
  let ids: Record<string, string>;

  beforeAll(async () => {
    await clearGraph(driver);
    h = registerHarness(driver);
    await run(
      driver,
      `CREATE (m1:Model {id: 'm1', name: 'Cloud Shop'}), (m2:Model {id: 'm2', name: 'Payments'}), (:Model {id: 'm3', name: 'Empty'}),
         (m1)-[:CONTAINS]->(b1:SecurityBoundary {id: 'b1'}),
         (c1:Component {id: 'c1', name: 'Order service'})-[:BELONGS_TO]->(b1),
         (c1)-[:HAS_EXPOSURE]->(:Exposure {id: 'x1', name: 'Weak TLS', score: 7.5}),
         (c1)-[:HAS_EXPOSURE]->(:Exposure {id: 'x2', name: 'Debug port', score: 4.0}),
         (c1)-[:HAS_EXPOSURE]->(:Exposure {id: 'x3', name: 'Open bucket', score: 9.0}),
         (:Component {id: 'c_gone', name: 'Retired'})-[:BELONGS_TO]->(b1),
         (c_orph:Component {id: 'c_orph', name: 'Orphaning'})-[:BELONGS_TO]->(b1),
         (c_orph)-[:HAS_EXPOSURE]->(:Exposure {id: 'x4', name: 'Left behind', score: 3.0}),
         (m2)-[:CONTAINS]->(b2:SecurityBoundary {id: 'b2'}),
         (:Component {id: 'c2', name: 'Ledger'})-[:BELONGS_TO]->(b2)`,
    );
    // m1/a: native element (present), native element (gone), exposure present, exposure dispositioned, exposure gone,
    //       exposure whose element is gone (the exposure stays), module evidence twice, and an edge stored without a
    //       source.
    const a = await h.createRisk({ ...RISK, evidence: { evidenceKey: 'element:c1' } }, 'm1');
    for (const evidenceKey of ['element:c_gone', 'exposure:c1:x1', 'exposure:c1:x2', 'exposure:c1:x3', 'exposure:c_orph:x4']) {
      expect(await h.mutate('riskRegisterLink', { riskId: a, evidence: { evidenceKey } })).toBe(true);
    }
    await h.mutate('riskRegisterLink', { riskId: a, evidence: evidence('ex:item-1', [{ label: 'Component', id: 'c1' }]) });
    await h.mutate('riskRegisterLink', { riskId: a, evidence: evidence('ex:item-2', [{ label: 'Model', id: 'm1' }]) });
    await run(
      driver,
      `MATCH (r:AnalyzedRisk {riskId: $a}), (m:Model {id: 'm1'})
       CREATE (r)-[:EVIDENCED_BY {evidenceKey: 'legacy:1', label: 'stored before sources'}]->(m)`,
      { a },
    );
    await run(driver, "MATCH (c:Component {id: 'c_gone'}) DETACH DELETE c");
    await run(driver, "MATCH (c:Component {id: 'c_orph'}) DETACH DELETE c");
    await run(driver, "MATCH (x:Exposure {id: 'x2'}) SET x.dispositionKind = 'WAIVED', x.dispositionedBy = 'bob'");
    await run(driver, "MATCH (x:Exposure {id: 'x3'}) DETACH DELETE x");
    // m1/b: no evidence. m2/c: a closed risk.
    const b = await h.createRisk(RISK, 'm1');
    const c = await h.createRisk({ ...RISK, origin: 'element', evidence: { evidenceKey: 'element:c2' } }, 'm2');
    await h.mutate('riskRegisterSetStatus', { riskId: c, status: 'closed', expectedRev: 0 });
    await createdAt(a, '2026-12-01T00:00:00.000Z');
    await createdAt(b, '2026-12-03T00:00:00.000Z');
    await createdAt(c, '2026-12-02T00:00:00.000Z');
    ids = { a, b, c };
  });

  it('without ids reads every model, in creation order, each risk with its model and an evidence summary', async () => {
    const all = await readAll();
    expect(all).toMatchObject({ truncated: false, limit: 2000 });
    expect(all.risks.map((r: any) => [r.riskId, r.modelId, r.modelName])).toEqual([
      [ids.a, 'm1', 'Cloud Shop'],
      [ids.c, 'm2', 'Payments'],
      [ids.b, 'm1', 'Cloud Shop'],
    ]);
    const [a, c, b] = all.risks;
    expect('evidence' in a).toBe(false);
    expect(a.evidenceSummary).toEqual({
      total: 9,
      bySource: { 'example-judge': 2, platform: 6 },
      unknownSource: 1,
      live: { present: 2, gone: 3, dispositioned: 1 },
    });
    expect(b.evidenceSummary).toEqual({ total: 0, bySource: {}, unknownSource: 0, live: { present: 0, gone: 0, dispositioned: 0 } });
    expect(c).toMatchObject({ status: 'closed', rev: 1, evidenceSummary: { total: 1, bySource: { platform: 1 }, live: { present: 1 } } });
    // Every risk field the per-model read gives, but the evidence.
    const [full] = await h.readRegister('m1');
    const { evidence: _e, ...risk } = full;
    const { evidenceSummary: _s, ...summaryRisk } = a;
    expect(summaryRisk).toEqual(risk);
  });

  it('the summary counts what the per-model read shows', async () => {
    const [full] = await h.readRegister('m1');
    const live = full.evidence.filter((e: any) => e.live).map((e: any) => e.live.state).sort();
    expect(live).toEqual(['dispositioned', 'gone', 'gone', 'gone', 'present', 'present']);
    expect(full.evidence.find((e: any) => e.evidenceKey === 'exposure:c_orph:x4')).toMatchObject({ anchorIds: ['x4'], live: { state: 'gone' } });
  });

  it('with ids reads those models only; an id that names no model drops out; duplicates count once', async () => {
    const m2 = await readAll({ modelIds: ['m2', 'nope', 'm2'] });
    expect(m2.risks.map((r: any) => r.riskId)).toEqual([ids.c]);
    const both = await readAll({ modelIds: ['m1', 'm2', 'm3'] });
    expect(both.risks.map((r: any) => r.riskId)).toEqual([ids.a, ids.c, ids.b]);
    expect(await readAll({ modelIds: ['nope'] })).toEqual({ risks: [], truncated: false, limit: 2000 });
  });

  it('an empty list reads nothing; null reads everything; more than 500 ids is refused', async () => {
    expect(await readAll({ modelIds: [] })).toEqual({ risks: [], truncated: false, limit: 2000 });
    expect((await readAll({ modelIds: null })).risks).toHaveLength(3);
    const many = Array.from({ length: 501 }, (_, i) => `m${i}`);
    expect(await refusalCode(readAll({ modelIds: many }))).toBe(RISK_ERROR_CODES.inputInvalid);
  });

  it('the cap keeps the first risks in creation order and says it truncated', async () => {
    const service = h.service as any;
    const original = service.store;
    service.store = new RiskRegisterStore(
      { judgeOf: (kind) => h.registry.getRiskEvidenceJudge(kind), origins: () => h.registry.getRiskOrigins() },
      { warn: () => undefined },
      { allLimit: 2 },
    );
    try {
      const capped = await readAll();
      expect(capped.truncated).toBe(true);
      expect(capped.limit).toBe(2);
      expect(capped.risks.map((r: any) => r.riskId)).toEqual([ids.a, ids.c]);
      const exact = await readAll({ modelIds: ['m1'] });
      expect(exact).toMatchObject({ truncated: false, limit: 2 });
      expect(exact.risks.map((r: any) => r.riskId)).toEqual([ids.a, ids.b]);
    } finally {
      service.store = original;
    }
  });
});

/** The operators of a plan, top down, with their details: Neo4j's summary plan, or Memgraph's QUERY PLAN rows. */
async function planOf(cypher: string, params: Record<string, unknown>): Promise<string[]> {
  const session = driver.session();
  try {
    const result = await session.run(`EXPLAIN ${cypher}`, params);
    if (TEST_ENGINE === 'memgraph') return result.records.map((r) => String(r.get('QUERY PLAN')));
    const lines: string[] = [];
    const walk = (plan: any): void => {
      if (!plan) return;
      lines.push(`${plan.operatorType} ${String(plan.arguments?.Details ?? plan.arguments?.details ?? '')}`);
      for (const child of plan.children ?? []) walk(child);
    };
    walk(result.summary.plan);
    return lines;
  } finally {
    await session.close();
  }
}

describe('the plans', () => {
  let database: DatabaseService;

  beforeAll(async () => {
    const config = {
      get: (key: string) =>
        key === 'database'
          ? {
              uri: mg.uri,
              username: '',
              password: '',
              name: undefined,
              maxConnectionPoolSize: 10,
              connectionAcquisitionTimeout: 30000,
              connectionTimeout: 5000,
              maxConnectionLifetime: 3600000,
              maxTransactionRetryTime: 30000,
              encrypted: false,
              trustSelfSignedCerts: false,
              enableMetrics: false,
              enableLogging: false,
              healthCheckInterval: 60000,
              enableDebug: false,
            }
          : undefined,
    } as unknown as ConfigService;
    database = new DatabaseService(config);
    await database.ensureInitialized();
    await new EnsureConstraintsService(database).onApplicationBootstrap();
    await new EnsureIndexesService(database, { whenBootstrapped: async () => {} } as any).onApplicationBootstrap();
    // A populating index is ignored by the planner.
    if (TEST_ENGINE === 'neo4j') await run(driver, 'CALL db.awaitIndexes(60)');
  }, 180_000);

  afterAll(async () => {
    await database?.onModuleDestroy();
  });

  const limit = neo4j.int(2001);
  const seek = TEST_ENGINE === 'memgraph' ? /ScanAllByLabelPropert/ : /IndexSeek/;
  // The operator that caps the rows: Memgraph's Limit; Neo4j's Limit, or Top when it folds ORDER BY and LIMIT together.
  const cap = TEST_ENGINE === 'memgraph' ? /^\s*\*?\s*Limit\b/ : /^(Limit|Top|PartialTop)\b/;
  // The evidence expansion, which reads the anchor's labels: Memgraph's Optional branch, Neo4j's OptionalExpand or Apply.
  const expansion = TEST_ENGINE === 'memgraph' ? /^\s*\*?\s*Optional\b/ : /^(OptionalExpand|Optional|Apply)\b/;

  it('with ids, the statement starts from the Model id index', async () => {
    const plan = await planOf(RISK_REGISTER_ALL_BY_MODELS, { modelIds: ['m1'], limit });
    const seeks = plan.filter((line) => seek.test(line));
    expect({ plan, model: seeks.some((line) => line.includes(':Model') && line.includes('id')) }).toMatchObject({ model: true });
    expect(plan.join('\n')).not.toMatch(TEST_ENGINE === 'memgraph' ? /\* ScanAll \(/ : /AllNodesScan/);
  });

  it('every model: the statement starts from the risk id index, not a scan of every node', async () => {
    const plan = await planOf(RISK_REGISTER_ALL, { limit });
    const byIndex = TEST_ENGINE === 'memgraph' ? /ScanAllByLabelPropert/ : /NodeIndexScan|IndexSeek/;
    const starts = plan.filter((line) => byIndex.test(line) && line.includes(':AnalyzedRisk') && line.includes('riskId'));
    expect({ plan, risk: starts.length > 0 }).toMatchObject({ risk: true });
  });

  it.each([
    ['with ids', RISK_REGISTER_ALL_BY_MODELS, { modelIds: ['m1'], limit }],
    ['every model', RISK_REGISTER_ALL, { limit }],
  ])('%s: the risks are capped before their evidence is expanded, and no node is found by a full scan', async (_name, cypher, params) => {
    const plan = await planOf(cypher, params);
    const capAt = plan.findIndex((line) => cap.test(line));
    const expandAt = plan.findIndex((line) => expansion.test(line));
    // Top down: the expansion runs on the capped rows, so it is listed above the cap.
    expect({ plan, capAt: capAt >= 0, expandAt: expandAt >= 0, order: expandAt < capAt }).toMatchObject({ capAt: true, expandAt: true, order: true });
    expect(plan.join('\n')).not.toMatch(TEST_ENGINE === 'memgraph' ? /\* ScanAll \(/ : /AllNodesScan/);
  });
});
