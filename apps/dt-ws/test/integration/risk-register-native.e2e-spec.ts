// Native evidence against a real database (Memgraph or Neo4j, DT_TEST_ENGINE): element and exposure evidence the
// platform judges itself. The client sends the key alone; the server reads the name, the sentence, the score and the
// anchors from the model at link time, and the read gives each row its live state from what its edges still point
// at. No module is loaded in this suite: native evidence never consults one.

import { Driver, int as neo4jInt } from 'neo4j-driver';
import { RISK_CAPS, RISK_ERROR_CODES } from '@dethernety/dt-module';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { ACTOR, RISK, RegisterHarness, quietLogger, refusalCode, registerHarness, run } from './risk-register-harness';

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

/**
 * m1 'Cloud Shop': boundary b_root, component c_api 'Order service' with exposure x_api 'Weak TLS' (score 7.5) and
 * x_noscore 'Debug port' (no score), flow f_q, data d_m; exposure x_model 'Open admin' (score 9.5) on the model.
 * m2 'Other': component c_other with exposure x_other, and exposure x_m2 on the model.
 */
beforeEach(async () => {
  await clearGraph(driver);
  h = registerHarness(driver);
  h.registry.judgeLoaded = false;
  await run(
    driver,
    `CREATE (m:Model {id: 'm1', name: 'Cloud Shop'}), (other:Model {id: 'm2', name: 'Other'}),
       (m)-[:CONTAINS]->(b:SecurityBoundary {id: 'b_root', name: 'Production'}),
       (c:Component {id: 'c_api', name: 'Order service'})-[:BELONGS_TO]->(b),
       (db:Component {id: 'c_db', name: 'Orders DB'})-[:BELONGS_TO]->(b),
       (c)-[:FLOWS]->(:DataFlow {id: 'f_q', name: 'Order write'})-[:FLOWS]->(db),
       (m)-[:CONTAINS]->(:Data {id: 'd_m', name: 'Card data'}),
       (c)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_api', name: 'Weak TLS', score: 7.5}),
       (c)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_noscore', name: 'Debug port'}),
       (m)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_model', name: 'Open admin', score: 9.5}),
       (other)-[:CONTAINS]->(b2:SecurityBoundary {id: 'b_other'}),
       (co:Component {id: 'c_other', name: 'Elsewhere'})-[:BELONGS_TO]->(b2),
       (co)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_other', name: 'Other finding', score: 5.0}),
       (other)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_m2', name: 'Elsewhere admin'})`,
  );
});

const link = (riskId: string, evidence: Record<string, unknown>) => h.mutate('riskRegisterLink', { riskId, evidence });
const relink = (riskId: string, evidence: Record<string, unknown>) => h.mutate('riskRegisterRelink', { riskId, evidence });
const rowOf = async (evidenceKey: string, modelId = 'm1') => {
  const [risk] = await h.readRegister(modelId);
  return risk.evidence.find((e: any) => e.evidenceKey === evidenceKey);
};
const edgesOf = async (riskId: string, evidenceKey: string) =>
  run(
    driver,
    `MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->(a)
     RETURN properties(e) AS p, a.id AS anchor ORDER BY anchor`,
    { riskId, evidenceKey },
  );
const edgeCount = async (riskId: string) =>
  Number((await run(driver, 'MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY]->() RETURN count(e) AS n', { riskId }))[0].n);

describe('linking native evidence', () => {
  it('element: the server reads its name and anchors it on the element and the model', async () => {
    const riskId = await h.createRisk();
    expect(await link(riskId, { evidenceKey: 'element:c_api' })).toBe(true);
    const edges = await edgesOf(riskId, 'element:c_api');
    expect(edges.map((e) => e.anchor)).toEqual(['c_api', 'm1']);
    for (const { p } of edges) {
      expect(p).toEqual({
        evidenceKey: 'element:c_api',
        source: 'platform',
        label: 'Order service',
        evidenceSentence: '',
        linkedBy: ACTOR,
        linkedAt: expect.stringMatching(/Z$/),
      });
    }
    expect(await rowOf('element:c_api')).toEqual({
      evidenceKey: 'element:c_api',
      kind: 'element',
      source: 'platform',
      label: 'Order service',
      evidenceSentence: '',
      linkedBy: ACTOR,
      linkedAt: expect.stringMatching(/Z$/),
      anchorIds: ['c_api'],
      live: { state: 'present', disposition: null },
    });
  });

  it.each([
    ['SecurityBoundary', 'b_root', 'Production'],
    ['DataFlow', 'f_q', 'Order write'],
    ['Data', 'd_m', 'Card data'],
  ])('element: a %s of the model is linked under its own label', async (label, id, name) => {
    const riskId = await h.createRisk();
    expect(await link(riskId, { evidenceKey: `element:${id}` })).toBe(true);
    const labels = await run(
      driver,
      `MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY]->(a) WHERE NOT a:Model RETURN labels(a) AS labels, e.label AS name`,
      { riskId },
    );
    expect(labels).toEqual([{ labels: [label], name }]);
  });

  it('exposure: name, sentence and score read from the model, anchored on the exposure, its element and the model', async () => {
    const riskId = await h.createRisk();
    expect(await link(riskId, { evidenceKey: 'exposure:c_api:x_api', source: 'platform' })).toBe(true);
    const edges = await edgesOf(riskId, 'exposure:c_api:x_api');
    expect(edges.map((e) => e.anchor)).toEqual(['c_api', 'm1', 'x_api']);
    expect(edges[0].p).toMatchObject({ label: 'Weak TLS', evidenceSentence: 'Weak TLS on Order service', scoreAtLink: 7.5, source: 'platform' });
    expect(await rowOf('exposure:c_api:x_api')).toEqual({
      evidenceKey: 'exposure:c_api:x_api',
      kind: 'exposure',
      source: 'platform',
      label: 'Weak TLS',
      evidenceSentence: 'Weak TLS on Order service',
      linkedBy: ACTOR,
      linkedAt: expect.stringMatching(/Z$/),
      anchorIds: ['c_api', 'x_api'],
      scoreAtLink: 7.5,
      live: { state: 'present', disposition: null },
    });
  });

  it('exposure on the model: anchored on the exposure and the model', async () => {
    const riskId = await h.createRisk();
    expect(await link(riskId, { evidenceKey: 'exposure:m1:x_model' })).toBe(true);
    expect((await edgesOf(riskId, 'exposure:m1:x_model')).map((e) => e.anchor)).toEqual(['m1', 'x_model']);
    expect(await rowOf('exposure:m1:x_model')).toMatchObject({
      label: 'Open admin',
      evidenceSentence: 'Open admin on Cloud Shop',
      scoreAtLink: 9.5,
      anchorIds: ['x_model'],
      live: { state: 'present' },
    });
  });

  it('an exposure with no score reads scoreAtLink null', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'exposure:c_api:x_noscore' });
    expect((await edgesOf(riskId, 'exposure:c_api:x_noscore'))[0].p.scoreAtLink).toBeUndefined();
    expect((await rowOf('exposure:c_api:x_noscore')).scoreAtLink).toBeNull();
  });

  it('create seeds native evidence in the same transaction', async () => {
    const riskId = await h.createRisk({ ...RISK, origin: 'exposure', evidence: { evidenceKey: 'exposure:c_api:x_api' } });
    expect(await edgeCount(riskId)).toBe(3);
    expect(await rowOf('exposure:c_api:x_api')).toMatchObject({ label: 'Weak TLS', live: { state: 'present' } });
  });

  it('a linked native key links again as true with nothing written', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'element:c_api' });
    const before = await edgesOf(riskId, 'element:c_api');
    await run(driver, "MATCH (c:Component {id: 'c_api'}) SET c.name = 'Renamed'");
    expect(await link(riskId, { evidenceKey: 'element:c_api' })).toBe(true);
    expect(await edgesOf(riskId, 'element:c_api')).toEqual(before);
  });
});

describe('refusals', () => {
  it('a sent label, sentence, anchors or value is refused: the server reads them', async () => {
    const riskId = await h.createRisk();
    for (const extra of [{ label: 'forged' }, { evidenceSentence: 's' }, { anchors: [{ label: 'Component', id: 'c_api' }] }, { weight: 1 }]) {
      expect(await refusalCode(link(riskId, { evidenceKey: 'element:c_api', ...extra }))).toBe(RISK_ERROR_CODES.inputInvalid);
    }
    expect(await refusalCode(link(riskId, { evidenceKey: 'element:c_api', source: 'example-judge' }))).toBe(RISK_ERROR_CODES.inputInvalid);
    expect(await edgeCount(riskId)).toBe(0);
  });

  it.each([
    ['an element of another model', 'element:c_other'],
    ['an element that does not exist', 'element:c_missing'],
    ['an exposure of another model', 'exposure:c_other:x_other'],
    ['an exposure under the wrong element', 'exposure:c_db:x_api'],
    ['another model’s exposure named under this model', 'exposure:m1:x_other'],
    ['an exposure on another model itself', 'exposure:m2:x_m2'],
  ])('%s is not found in the risk’s model, and nothing is written', async (_name, evidenceKey) => {
    const riskId = await h.createRisk();
    expect(await refusalCode(link(riskId, { evidenceKey }))).toBe(RISK_ERROR_CODES.anchorNotFound);
    expect(await edgeCount(riskId)).toBe(0);
  });

  it('an element of another model and one that does not exist get one message', async () => {
    const riskId = await h.createRisk();
    const messageOf = (evidenceKey: string) => link(riskId, { evidenceKey }).catch((e: any) => e.message);
    const message = "riskRegisterLink: the element of this evidence was not found in the risk's model";
    expect(await messageOf('element:c_other')).toBe(message);
    expect(await messageOf('element:c_missing')).toBe(message);
  });

  it('a risk carries at most RISK_CAPS.evidenceKeys distinct keys: a link past it is refused, a carried key still links', async () => {
    const riskId = await h.createRisk();
    const fill = (n: number) =>
      run(
        driver,
        `MATCH (r:AnalyzedRisk {riskId: $riskId}), (m:Model {id: 'm1'})
         UNWIND range(1, $n) AS i
         CREATE (r)-[:EVIDENCED_BY {evidenceKey: 'filler:' + toString(i), source: 'platform'}]->(m)`,
        { riskId, n: neo4jInt(n) },
      );
    await fill(RISK_CAPS.evidenceKeys - 1);
    expect(await link(riskId, { evidenceKey: 'element:c_api' })).toBe(true);
    expect(await refusalCode(link(riskId, { evidenceKey: 'element:c_db' }))).toBe(RISK_ERROR_CODES.inputInvalid);
    expect(await edgesOf(riskId, 'element:c_db')).toEqual([]);
    // A key it already carries is not a new one.
    expect(await link(riskId, { evidenceKey: 'element:c_api' })).toBe(true);
    expect(await relink(riskId, { evidenceKey: 'element:c_api' })).toBe(true);
  });

  it('a create whose native evidence is not found creates nothing', async () => {
    expect(await refusalCode(h.mutate('riskRegisterCreate', { modelId: 'm1', input: { ...RISK, evidence: { evidenceKey: 'element:c_other' } } }))).toBe(
      RISK_ERROR_CODES.anchorNotFound,
    );
    expect(await h.readRegister()).toEqual([]);
  });

  it("native evidence does not satisfy a module's origin", async () => {
    h.registry.judgeLoaded = true;
    expect(await refusalCode(h.mutate('riskRegisterCreate', { modelId: 'm1', input: { ...RISK, origin: 'sample', evidence: { evidenceKey: 'element:c_api' } } }))).toBe(
      RISK_ERROR_CODES.inputInvalid,
    );
  });
});

describe('live state', () => {
  it('element deleted: the row stays on its model edge and reads gone', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'element:c_api' });
    await run(driver, "MATCH (c:Component {id: 'c_api'}) DETACH DELETE c");
    expect(await rowOf('element:c_api')).toMatchObject({
      label: 'Order service',
      anchorIds: [],
      live: { state: 'gone', disposition: null },
    });
  });

  it('exposure deleted: gone', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'exposure:c_api:x_api' });
    await run(driver, "MATCH (x:Exposure {id: 'x_api'}) DETACH DELETE x");
    expect(await rowOf('exposure:c_api:x_api')).toMatchObject({ scoreAtLink: 7.5, anchorIds: ['c_api'], live: { state: 'gone', disposition: null } });
  });

  it('element of the exposure deleted, the exposure left behind with its edge: gone, and a relink is refused', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'exposure:c_api:x_api' });
    await run(driver, "MATCH (x:Exposure {id: 'x_api'}) SET x.dispositionKind = 'WAIVED'");
    await run(driver, "MATCH (c:Component {id: 'c_api'}) DETACH DELETE c");
    expect(await rowOf('exposure:c_api:x_api')).toMatchObject({ anchorIds: ['x_api'], live: { state: 'gone', disposition: null } });
    expect(await refusalCode(relink(riskId, { evidenceKey: 'exposure:c_api:x_api' }))).toBe(RISK_ERROR_CODES.anchorNotFound);
    // An exposure on the model has no element to lose: present while the exposure stays.
    await link(riskId, { evidenceKey: 'exposure:m1:x_model' });
    expect((await rowOf('exposure:m1:x_model')).live).toEqual({ state: 'present', disposition: null });
  });

  it('dispositioned, affirmed, cleared', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'exposure:c_api:x_api' });
    const dispose = (kind: string | null) =>
      run(
        driver,
        `MATCH (x:Exposure {id: 'x_api'})
         SET x.dispositionKind = $kind, x.dispositionedBy = $by, x.dispositionedAt = $at`,
        kind === null ? { kind: null, by: null, at: null } : { kind, by: 'bob', at: '2026-12-18T09:00:00.000Z' },
      );

    await dispose('FALSE_POSITIVE');
    expect((await rowOf('exposure:c_api:x_api')).live).toEqual({
      state: 'dispositioned',
      disposition: { kind: 'FALSE_POSITIVE', by: 'bob', at: '2026-12-18T09:00:00.000Z' },
    });

    await dispose('AFFIRMED');
    expect((await rowOf('exposure:c_api:x_api')).live).toEqual({
      state: 'present',
      disposition: { kind: 'AFFIRMED', by: 'bob', at: '2026-12-18T09:00:00.000Z' },
    });

    await dispose(null);
    expect((await rowOf('exposure:c_api:x_api')).live).toEqual({ state: 'present', disposition: null });
  });
});

describe('relinking native evidence', () => {
  it('takes the current name and score', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'exposure:c_api:x_api' });
    await run(driver, "MATCH (x:Exposure {id: 'x_api'}) SET x.name = 'Weak TLS 1.0', x.score = 8.25");
    await run(driver, "MATCH (c:Component {id: 'c_api'}) SET c.name = 'Checkout service'");
    expect(await relink(riskId, { evidenceKey: 'exposure:c_api:x_api' })).toBe(true);
    expect(await rowOf('exposure:c_api:x_api')).toMatchObject({
      label: 'Weak TLS 1.0',
      evidenceSentence: 'Weak TLS 1.0 on Checkout service',
      scoreAtLink: 8.25,
      anchorIds: ['c_api', 'x_api'],
    });
    expect(await edgeCount(riskId)).toBe(3);
  });

  it('an anchor that is gone refuses the relink and keeps the stored evidence', async () => {
    const riskId = await h.createRisk();
    await link(riskId, { evidenceKey: 'element:c_api' });
    await run(driver, "MATCH (c:Component {id: 'c_api'}) DETACH DELETE c");
    expect(await refusalCode(relink(riskId, { evidenceKey: 'element:c_api' }))).toBe(RISK_ERROR_CODES.anchorNotFound);
    expect(await rowOf('element:c_api')).toMatchObject({ label: 'Order service', live: { state: 'gone' } });
  });

  it('never adds: a key the risk does not carry answers false', async () => {
    const riskId = await h.createRisk();
    expect(await relink(riskId, { evidenceKey: 'element:c_api' })).toBe(false);
    expect(await edgeCount(riskId)).toBe(0);
  });
});
