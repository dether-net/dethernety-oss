// Evidence anchors against a real database (Memgraph or Neo4j, DT_TEST_ENGINE): every route by which an element
// belongs to a risk's model is accepted, an element of another model or of none is refused with nothing linked, and
// each label's link statement finds its anchor and its risk through the indexes the platform's bootstrap installs.

import { ConfigService } from '@nestjs/config';
import { Driver } from 'neo4j-driver';
import { RISK_ANCHOR_LABELS, RISK_ERROR_CODES } from '@dethernety/dt-module';
import { DatabaseService } from '../../src/database/database.service';
import { EnsureIndexesService } from '../../src/bootstrap/ensure-indexes.service';
import { EnsureConstraintsService } from '../../src/bootstrap/ensure-constraints.service';
import { anchorLinkStatement } from '../../src/gql/resolver-services/shared/risk-register/cypher';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { TEST_ENGINE } from './test-engine';
import { RISK, RegisterHarness, evidence, quietLogger, refusalCode, registerHarness, run } from './risk-register-harness';

jest.setTimeout(120_000);

let mg: MemgraphHandle;
let driver: Driver;
let h: RegisterHarness;

/**
 * Model m1, with one element on every route:
 *   m1 ─CONTAINS▶ b_root ◀BELONGS_TO─ b_mid ◀BELONGS_TO─ b_deep ; c_api ─BELONGS_TO▶ b_deep ; c_db ─BELONGS_TO▶ b_root
 *   c_api ─FLOWS▶ f_q ─FLOWS▶ c_db
 *   m1 ─CONTAINS▶ d_m ; b_mid ─HANDLES▶ d_b ; c_api ─HANDLES▶ d_c ; f_q ─HANDLES▶ d_f
 *   an exposure on the model and on each of those: x_m, x_b, x_c, x_f, x_dm, x_db, x_dc, x_df
 * Model m2 with its own boundary, component, flow, data and exposure, and elements no model holds.
 */
async function seed(): Promise<void> {
  await run(
    driver,
    `CREATE (m:Model {id: 'm1', name: 'One'}), (m2:Model {id: 'm2', name: 'Two'}),
       (m)-[:CONTAINS]->(root:SecurityBoundary {id: 'b_root'}),
       (mid:SecurityBoundary {id: 'b_mid'})-[:BELONGS_TO]->(root),
       (deep:SecurityBoundary {id: 'b_deep'})-[:BELONGS_TO]->(mid),
       (api:Component {id: 'c_api'})-[:BELONGS_TO]->(deep),
       (db:Component {id: 'c_db'})-[:BELONGS_TO]->(root),
       (api)-[:FLOWS]->(q:DataFlow {id: 'f_q'})-[:FLOWS]->(db),
       (m)-[:CONTAINS]->(dm:Data {id: 'd_m'}),
       (mid)-[:HANDLES]->(db_:Data {id: 'd_b'}),
       (api)-[:HANDLES]->(dc:Data {id: 'd_c'}),
       (q)-[:HANDLES]->(df:Data {id: 'd_f'}),
       (m)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_m'}),
       (mid)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_b'}),
       (api)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_c'}),
       (q)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_f'}),
       (dm)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_dm'}),
       (db_)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_db'}),
       (dc)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_dc'}),
       (df)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_df'}),
       (m2)-[:CONTAINS]->(b2:SecurityBoundary {id: 'b_two'}),
       (c2:Component {id: 'c_two'})-[:BELONGS_TO]->(b2),
       (c2)-[:FLOWS]->(flow2:DataFlow {id: 'f_two'}),
       (c2)-[:HANDLES]->(:Data {id: 'd_two'}),
       (m2)-[:CONTAINS]->(:Data {id: 'd_two_m'}),
       (c2)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_two'}),
       (flow2)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_two_f'}),
       (:SecurityBoundary {id: 'b_loose'}),
       (:Component {id: 'c_loose'}),
       (:DataFlow {id: 'f_loose'}),
       (:Data {id: 'd_loose'}),
       (:Exposure {id: 'x_loose'})`,
  );
}

const ACCEPTED: Array<[string, string]> = [
  ['Model', 'm1'],
  ['SecurityBoundary', 'b_root'],
  ['SecurityBoundary', 'b_deep'],
  ['Component', 'c_api'],
  ['Component', 'c_db'],
  ['DataFlow', 'f_q'],
  ['Data', 'd_m'],
  ['Data', 'd_b'],
  ['Data', 'd_c'],
  ['Data', 'd_f'],
  ...['x_m', 'x_b', 'x_c', 'x_f', 'x_dm', 'x_db', 'x_dc', 'x_df'].map((id): [string, string] => ['Exposure', id]),
];

const REFUSED: Array<[string, string]> = [
  ['Model', 'm2'],
  ['SecurityBoundary', 'b_two'],
  ['SecurityBoundary', 'b_loose'],
  ['Component', 'c_two'],
  ['Component', 'c_loose'],
  ['DataFlow', 'f_two'],
  ['DataFlow', 'f_loose'],
  ['Data', 'd_two'],
  ['Data', 'd_two_m'],
  ['Data', 'd_loose'],
  ['Exposure', 'x_two'],
  ['Exposure', 'x_two_f'],
  ['Exposure', 'x_loose'],
  // A real element under the wrong label is not found either.
  ['Component', 'b_root'],
  ['Exposure', 'c_api'],
];

beforeAll(async () => {
  quietLogger();
  mg = await startMemgraph();
  driver = mg.driver;
  await clearGraph(driver);
  h = registerHarness(driver);
  await seed();
}, 180_000);

afterAll(async () => {
  jest.restoreAllMocks();
  await mg?.stop();
});

const edgeCount = async (riskId: string) =>
  Number((await run(driver, 'MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY]->() RETURN count(e) AS c', { riskId }))[0].c);

describe('anchor routes', () => {
  let riskId: string;
  beforeAll(async () => {
    riskId = await h.createRisk(RISK);
  });

  it.each(ACCEPTED)('accepts the %s %s of the risk’s model', async (label, id) => {
    const key = `ex:${label}-${id}`;
    expect(await h.mutate('riskRegisterLink', { riskId, evidence: evidence(key, [{ label, id }]) })).toBe(true);
    const linked = await run(
      driver,
      `MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY {evidenceKey: $key}]->(a) RETURN a.id AS id`,
      { riskId, key },
    );
    expect(linked).toEqual([{ id }]);
  });

  it.each(REFUSED)('refuses the %s %s, linking nothing', async (label, id) => {
    const before = await edgeCount(riskId);
    const code = await refusalCode(
      h.mutate('riskRegisterLink', { riskId, evidence: evidence('ex:refused', [{ label: 'Component', id: 'c_api' }, { label, id }]) }),
    );
    expect(code).toBe(RISK_ERROR_CODES.anchorNotFound);
    expect(await edgeCount(riskId)).toBe(before);
  });

  it('eight anchors of every label in one link, all linked; a ninth is too many', async () => {
    const pick = ['m1', 'b_deep', 'c_api', 'f_q', 'd_f', 'd_b', 'x_df', 'x_m'];
    const anchors = ACCEPTED.filter(([, id]) => pick.includes(id)).map(([label, id]) => ({ label, id }));
    expect(anchors).toHaveLength(8);
    expect(await h.mutate('riskRegisterLink', { riskId, evidence: evidence('ex:all', anchors) })).toBe(true);
    const n = await run(driver, `MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY {evidenceKey: 'ex:all'}]->() RETURN count(e) AS c`, {
      riskId,
    });
    expect(Number(n[0].c)).toBe(8);
    const nine = [...anchors, { label: 'Component', id: 'c_db' }];
    expect(await refusalCode(h.mutate('riskRegisterLink', { riskId, evidence: evidence('ex:nine', nine) }))).toBe(RISK_ERROR_CODES.inputInvalid);
  });
});

/** The operators of a plan, with their details, as text: Neo4j's summary plan, or Memgraph's QUERY PLAN rows. */
async function planOf(cypher: string, params: Record<string, unknown>): Promise<string> {
  const session = driver.session();
  try {
    const result = await session.run(`EXPLAIN ${cypher}`, params);
    if (TEST_ENGINE === 'memgraph') return result.records.map((r) => String(r.get('QUERY PLAN'))).join('\n');
    const lines: string[] = [];
    const walk = (plan: any): void => {
      if (!plan) return;
      lines.push(`${plan.operatorType} ${String(plan.arguments?.Details ?? plan.arguments?.details ?? '')}`);
      for (const child of plan.children ?? []) walk(child);
    };
    walk(result.summary.plan);
    return lines.join('\n');
  } finally {
    await session.close();
  }
}

describe('index use', () => {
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

  it.each(RISK_ANCHOR_LABELS.map((label) => [label]))('the %s link statement seeks the risk and the anchor by index', async (label) => {
    const plan = await planOf(anchorLinkStatement(label), {
      riskId: 'r',
      ids: ['x'],
      evidenceKey: 'ex:1',
      props: { evidenceKey: 'ex:1' },
    });
    const seeks =
      TEST_ENGINE === 'memgraph'
        ? plan.split('\n').filter((line) => /ScanAllByLabelPropert/.test(line))
        : plan.split('\n').filter((line) => /IndexSeek/.test(line));
    const seekOf = (l: string, property: string) =>
      seeks.some((line) => line.includes(`:${l}`) && line.includes(property));
    expect({ label, plan, risk: seekOf('AnalyzedRisk', 'riskId') }).toMatchObject({ risk: true });
    if (label !== 'Model') expect({ label, plan, anchor: seekOf(label, 'id') }).toMatchObject({ anchor: true });
    // No label scan of the anchors: every node the statement starts from is found by an index.
    expect(plan).not.toMatch(TEST_ENGINE === 'memgraph' ? /ScanAllByLabel\s*\(/ : /NodeByLabelScan/);
  });
});
