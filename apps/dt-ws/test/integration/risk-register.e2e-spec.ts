// The platform's risk register against a real database (Memgraph or Neo4j, DT_TEST_ENGINE), through the real
// resolvers: what a unit test cannot reach. The create's statements rolling back together, the rev guard against
// real graph state, MERGE idempotency, the null-removal of `SET r += map`, integers stored as integers, and a module
// judge's values stored flat on the evidence edge. The judge is the generic example module (kind `ex`).

import neo4j, { Driver } from 'neo4j-driver';
import { RISK_ERROR_CODES, RISK_REFID_COLLISION_MESSAGE } from '@dethernety/dt-module';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { ACTOR, CTX, RISK, RegisterHarness, evidence, num, quietLogger, refusalCode, registerHarness, run } from './risk-register-harness';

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

beforeEach(async () => {
  await clearGraph(driver);
  h = registerHarness(driver);
  await run(
    driver,
    `CREATE (m:Model {id: 'm1', name: 'Cloud Shop'}), (other:Model {id: 'm2', name: 'Other'}),
       (m)-[:CONTAINS]->(b:SecurityBoundary {id: 'b_root'}),
       (c:Component {id: 'c_api'})-[:BELONGS_TO]->(b),
       (c)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_api', dispositionKind: 'accepted', dispositionedBy: 'bob'}),
       (other)-[:CONTAINS]->(b2:SecurityBoundary {id: 'b_other'}),
       (:Component {id: 'c_other'})-[:BELONGS_TO]->(b2)`,
  );
});

const riskNode = async (riskId: string) =>
  (await run(driver, 'MATCH (r:AnalyzedRisk {riskId: $riskId}) RETURN properties(r) AS p', { riskId }))[0]?.p;
const edgesOf = async (riskId: string, evidenceKey?: string) =>
  run(
    driver,
    `MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY]->(a)
     WHERE $evidenceKey IS NULL OR e.evidenceKey = $evidenceKey
     RETURN properties(e) AS p, a.id AS anchor ORDER BY anchor`,
    { riskId, evidenceKey: evidenceKey ?? null },
  );

describe('riskRegisterCreate', () => {
  it('mints a UUID and a refId, stamps the actor, and seeds the evidence with the judge’s values', async () => {
    const riskId = await h.createRisk({ ...RISK, evidence: evidence() });
    expect(riskId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    const [row] = await h.readRegister();
    expect(row).toMatchObject({
      ...RISK,
      riskId,
      modelId: 'm1',
      modelName: 'Cloud Shop',
      treatment: 'undecided',
      status: 'open',
      rev: 0,
      createdBy: ACTOR,
      updatedBy: ACTOR,
    });
    expect(row.refId).toMatch(/^DT-CS-\d{6}-1$/);
    expect(row.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(row.evidence).toEqual([
      {
        evidenceKey: 'ex:item-1',
        kind: 'ex',
        source: 'example-judge',
        label: 'Item 1',
        evidenceSentence: 'The item grounds the risk.',
        linkedBy: ACTOR,
        linkedAt: expect.stringMatching(/Z$/),
        anchorIds: ['c_api'],
        // The judge answered note: null, which is not stored, so the read leaves it out.
        weight: 3,
        pinned: false,
        scale: 10,
      },
    ]);
  });

  it('stores integers as integers: the rev and a module value', async () => {
    const riskId = await h.createRisk({ ...RISK, evidence: evidence() });
    const s = driver.session();
    try {
      const rec = (
        await s.run(
          `MATCH (r:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY]->() RETURN r.rev AS rev, e.weight AS weight, e.scale AS scale`,
          { riskId },
        )
      ).records[0];
      // The driver answers a stored integer as an Integer and a stored float as a JS number.
      for (const key of ['rev', 'weight', 'scale']) expect(neo4j.isInt(rec.get(key))).toBe(true);
    } finally {
      await s.close();
    }
  });

  it('a refused seed rolls the whole create back: no risk node remains', async () => {
    const code = await refusalCode(
      h.mutate('riskRegisterCreate', { modelId: 'm1', input: { ...RISK, evidence: evidence('ex:item-1', [{ label: 'Component', id: 'c_other' }]) } }),
    );
    expect(code).toBe(RISK_ERROR_CODES.anchorNotFound);
    expect(await run(driver, 'MATCH (r:AnalyzedRisk) RETURN r')).toHaveLength(0);
  });

  it('a module origin needs the module’s evidence, and the hook’s own rule applies', async () => {
    expect(await refusalCode(h.mutate('riskRegisterCreate', { modelId: 'm1', input: { ...RISK, origin: 'sample' } }))).toBe(
      RISK_ERROR_CODES.inputInvalid,
    );
    expect(
      await refusalCode(
        h.mutate('riskRegisterCreate', { modelId: 'm1', input: { ...RISK, origin: 'sample', treatment: 'accept', evidence: evidence() } }),
      ),
    ).toBe(RISK_ERROR_CODES.evidenceRefused);
    expect(await h.createRisk({ ...RISK, origin: 'sample', evidence: evidence() })).toBeTruthy();
    expect(await run(driver, 'MATCH (r:AnalyzedRisk) RETURN r')).toHaveLength(1);
  });

  it('an unknown model answers null; mints count on per prefix and day', async () => {
    expect(await h.mutate('riskRegisterCreate', { modelId: 'nope', input: RISK })).toBeNull();
    await h.createRisk();
    await h.createRisk();
    const refIds = (await h.readRegister()).map((r) => r.refId);
    expect(refIds.map((r: string) => r.replace(/^DT-CS-\d{6}-/, ''))).toEqual(['1', '2']);
  });

  it('a write without a user is refused before any work', async () => {
    expect(await refusalCode(h.mutate('riskRegisterCreate', { modelId: 'm1', input: RISK }, {}))).toBe('UNAUTHENTICATED');
    expect(await run(driver, 'MATCH (r:AnalyzedRisk) RETURN r')).toHaveLength(0);
  });
});

describe('riskRegisterUpdate and riskRegisterSetStatus', () => {
  it('the rev guard refuses a stale write against the stored rev', async () => {
    const id = await h.createRisk();
    expect(await h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: { owner: 'carol' } })).toBe(true);
    expect(await h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: { owner: 'dave' } })).toBe(false);
    expect(await riskNode(id)).toMatchObject({ owner: 'carol' });
    expect(num((await riskNode(id)).rev)).toBe(1);
    expect(await h.mutate('riskRegisterSetStatus', { riskId: id, status: 'closed', expectedRev: 0 })).toBe(false);
    expect(await h.mutate('riskRegisterSetStatus', { riskId: id, status: 'closed', expectedRev: 1 })).toBe(true);
    expect((await h.readRegister())[0]).toMatchObject({ status: 'closed', rev: 2 });
  });

  it('null removes an optional field; a treatment is stamped', async () => {
    const id = await h.createRisk();
    await h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: { owner: 'carol', treatment: 'mitigate', treatmentPlan: 'patch' } });
    expect(await h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 1, input: { owner: null } })).toBe(true);
    const p = await riskNode(id);
    expect('owner' in p).toBe(false);
    expect(p).toMatchObject({ treatment: 'mitigate', treatmentPlan: 'patch', treatmentSetBy: ACTOR });
  });

  it('a refId another risk of the model holds is refused with the collision code; another model’s is free', async () => {
    const a = await h.createRisk();
    const b = await h.createRisk();
    const taken = (await riskNode(a)).refId;
    const error: any = await h.mutate('riskRegisterUpdate', { riskId: b, expectedRev: 0, input: { refId: taken } }).catch((e: any) => e as any);
    expect(error.extensions.code).toBe(RISK_ERROR_CODES.refIdCollision);
    expect(error.message).toBe(RISK_REFID_COLLISION_MESSAGE);
    const c = await h.createRisk(RISK, 'm2');
    expect(await h.mutate('riskRegisterUpdate', { riskId: c, expectedRev: 0, input: { refId: taken } })).toBe(true);
  });

  it('an empty update is refused as changing nothing', async () => {
    const id = await h.createRisk();
    expect(await refusalCode(h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: {} }))).toBe(RISK_ERROR_CODES.inputInvalid);
  });
});

describe('evidence', () => {
  it('link is idempotent per key and anchor, and spans an exposure and the model', async () => {
    const id = await h.createRisk();
    const anchors = [
      { label: 'Component', id: 'c_api' },
      { label: 'Exposure', id: 'x_api' },
      { label: 'Model', id: 'm1' },
    ];
    expect(await h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-1', anchors) })).toBe(true);
    expect(await h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-1', anchors, { weight: 9 }) })).toBe(true);
    const edges = await edgesOf(id);
    expect(edges.map((e) => e.anchor)).toEqual(['c_api', 'm1', 'x_api']);
    // ON CREATE: the second link did not overwrite the first.
    expect(edges.map((e) => num(e.p.weight))).toEqual([3, 3, 3]);
    expect((await h.readRegister())[0].evidence).toHaveLength(1);
  });

  it('a link of a carried key on other anchors is refused, and nothing changes: a relink changes it', async () => {
    const id = await h.createRisk();
    const one = [{ label: 'Component', id: 'c_api' }];
    expect(await h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-1', one) })).toBe(true);
    for (const anchors of [[...one, { label: 'Exposure', id: 'x_api' }], [{ label: 'Exposure', id: 'x_api' }]]) {
      expect(await refusalCode(h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-1', anchors, { weight: 9 }) }))).toBe(
        RISK_ERROR_CODES.inputInvalid,
      );
    }
    const edges = await edgesOf(id);
    expect(edges.map((e) => [e.anchor, num(e.p.weight)])).toEqual([['c_api', 3]]);
  });

  it('an anchor outside the risk’s model is refused, and nothing is linked', async () => {
    const id = await h.createRisk();
    const anchors = [
      { label: 'Component', id: 'c_api' },
      { label: 'Component', id: 'c_other' },
    ];
    expect(await refusalCode(h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-1', anchors) }))).toBe(
      RISK_ERROR_CODES.anchorNotFound,
    );
    expect(await refusalCode(h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-1', [{ label: 'Model', id: 'm2' }]) }))).toBe(
      RISK_ERROR_CODES.anchorNotFound,
    );
    expect(await edgesOf(id)).toEqual([]);
  });

  it('relink replaces the key’s edges with the judge’s new values; the judge’s stored-value rule holds', async () => {
    const id = await h.createRisk({ ...RISK, evidence: evidence('ex:item-1', [{ label: 'Component', id: 'c_api' }], { weight: 3, pinned: true }) });
    expect(
      await h.mutate('riskRegisterRelink', { riskId: id, evidence: evidence('ex:item-1', [{ label: 'Exposure', id: 'x_api' }], { weight: 7, pinned: true }) }),
    ).toBe(true);
    const edges = await edgesOf(id, 'ex:item-1');
    expect(edges.map((e) => [e.anchor, num(e.p.weight), e.p.pinned])).toEqual([['x_api', 7, true]]);
    expect(
      await refusalCode(h.mutate('riskRegisterRelink', { riskId: id, evidence: evidence('ex:item-1', [{ label: 'Exposure', id: 'x_api' }], { weight: 7 }) })),
    ).toBe(RISK_ERROR_CODES.evidenceRefused);
    // relink never adds a key the risk does not carry
    expect(await h.mutate('riskRegisterRelink', { riskId: id, evidence: evidence('ex:item-2') })).toBe(false);
    expect(await edgesOf(id, 'ex:item-2')).toEqual([]);
  });

  it('the read carries an exposure anchor’s disposition', async () => {
    const id = await h.createRisk();
    await h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-1', [{ label: 'Exposure', id: 'x_api' }]) });
    expect(await h.readRegister()).toHaveLength(1);
    const [edge] = await run(
      driver,
      `MATCH (:AnalyzedRisk {riskId: $id})-[e:EVIDENCED_BY]->(x:Exposure) RETURN x.dispositionKind AS kind`,
      { id },
    );
    expect(edge.kind).toBe('accepted');
  });

  it('unlink removes every edge of the key once', async () => {
    const id = await h.createRisk({ ...RISK, evidence: evidence('ex:item-1', [{ label: 'Component', id: 'c_api' }, { label: 'Model', id: 'm1' }]) });
    expect(await h.mutate('riskRegisterUnlink', { riskId: id, evidenceKey: 'ex:item-1' })).toBe(true);
    expect(await h.mutate('riskRegisterUnlink', { riskId: id, evidenceKey: 'ex:item-1' })).toBe(false);
    expect(await edgesOf(id)).toEqual([]);
  });

  it('native kinds are the platform’s: linked with no module consulted (the native suite covers them in full)', async () => {
    const id = await h.createRisk();
    h.registry.judgeLoaded = false;
    for (const evidenceKey of ['element:c_api', 'exposure:c_api:x_api']) {
      expect(await h.mutate('riskRegisterLink', { riskId: id, evidence: { evidenceKey } })).toBe(true);
    }
    const [row] = await h.readRegister();
    expect(row.evidence.map((e: any) => [e.evidenceKey, e.source])).toEqual([
      ['element:c_api', 'platform'],
      ['exposure:c_api:x_api', 'platform'],
    ]);
  });
});

describe('with the judging module unloaded', () => {
  it('its evidence cannot be linked, created or relinked; unlink, delete and the read still work', async () => {
    const id = await h.createRisk({ ...RISK, evidence: evidence() });
    h.registry.judgeLoaded = false;

    expect(await refusalCode(h.mutate('riskRegisterCreate', { modelId: 'm1', input: { ...RISK, evidence: evidence() } }))).toBe(
      RISK_ERROR_CODES.evidenceUnjudged,
    );
    expect(await refusalCode(h.mutate('riskRegisterLink', { riskId: id, evidence: evidence('ex:item-2') }))).toBe(RISK_ERROR_CODES.evidenceUnjudged);
    expect(await refusalCode(h.mutate('riskRegisterRelink', { riskId: id, evidence: evidence() }))).toBe(RISK_ERROR_CODES.evidenceUnjudged);

    const [row] = await h.readRegister();
    expect(row.evidence[0]).toMatchObject({ evidenceKey: 'ex:item-1', source: 'example-judge', weight: 3 });
    expect(await h.mutate('riskRegisterUnlink', { riskId: id, evidenceKey: 'ex:item-1' })).toBe(true);
    expect(await h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: { owner: 'x' } })).toBe(true);
    expect(await h.mutate('riskRegisterDelete', { riskId: id, expectedRev: 1 })).toBe(true);
    expect(await h.readRegister()).toEqual([]);
  });
});

describe('riskRegisterDelete', () => {
  it('needs the current rev, and removes the risk with its edges', async () => {
    const id = await h.createRisk({ ...RISK, evidence: evidence() });
    expect(await h.mutate('riskRegisterDelete', { riskId: id, expectedRev: 5 })).toBe(false);
    expect(await h.mutate('riskRegisterDelete', { riskId: id, expectedRev: 0 })).toBe(true);
    expect(await riskNode(id)).toBeUndefined();
    expect(await run(driver, 'MATCH ()-[e:EVIDENCED_BY]->() RETURN e')).toHaveLength(0);
    expect(await run(driver, "MATCH (c:Component {id: 'c_api'}) RETURN c")).toHaveLength(1);
    expect(await h.mutate('riskRegisterDelete', { riskId: id, expectedRev: 0 })).toBe(false);
  });

  it('a risk of another model reads only on its own', async () => {
    await h.createRisk(RISK, 'm2');
    expect(await h.readRegister('m1')).toEqual([]);
    expect(await h.readRegister('m2')).toHaveLength(1);
    expect(CTX.user.sub).toBe(ACTOR);
  });
});
