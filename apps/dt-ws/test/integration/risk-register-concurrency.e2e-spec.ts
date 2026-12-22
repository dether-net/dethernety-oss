// The risk register's writes under concurrency, against a real database (Memgraph or Neo4j, DT_TEST_ENGINE): N
// writers at once per verb, and fixed two-transaction orderings that force the interleavings the write locks exist for.
//
// Every write takes a lock first (writeLockClause): on Neo4j a second writer waits for the first and then reads what it
// committed; on Memgraph it conflicts and the driver retries it. The outcome asserted is the same on both engines:
// exactly one writer wins where one must, every loser answers false, nothing is lost or duplicated, refIds stay unique.
//
// DT_TEST_WITHOUT_LOCKS=1 removes the lock clause, for the run that shows these tests fail without it (on Neo4j the
// fixed orderings fail deterministically; the N-writer tests fail when the writers overlap).

import { Driver, Session, Transaction } from 'neo4j-driver';
import { writeLockClause } from '@dethernety/dt-module';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { RISK, RegisterHarness, evidence, num, quietLogger, registerHarness, run } from './risk-register-harness';
import { LOCK_MODEL_FOR_DELETE, ModelResolverService } from '../../src/gql/resolver-services/model-resolver.service';
import { CREATE_RISK, MINT_REFID_READ } from '../../src/gql/resolver-services/shared/risk-register/cypher';

jest.mock('@dethernety/dt-module', () => {
  const actual = jest.requireActual('@dethernety/dt-module');
  return process.env.DT_TEST_WITHOUT_LOCKS ? { ...actual, writeLockClause: () => '' } : actual;
});

const N = 8;
const TIMEOUT = 120_000;
jest.setTimeout(TIMEOUT);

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
    `CREATE (m:Model {id: 'm1', name: 'Cloud Shop'}),
       (m)-[:CONTAINS]->(b:SecurityBoundary {id: 'b_root'}),
       (:Component {id: 'c_api'})-[:BELONGS_TO]->(b),
       (:Component {id: 'c_db'})-[:BELONGS_TO]->(b)`,
  );
});

const riskRow = async (riskId: string) =>
  (await run(driver, 'MATCH (r:AnalyzedRisk {riskId: $riskId}) RETURN r.rev AS rev, r.causeText AS cause, r.refId AS refId', { riskId }))[0];
const edgesWithKey = async (riskId: string, evidenceKey: string) =>
  num(
    (await run(driver, 'MATCH (:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->() RETURN count(e) AS c', { riskId, evidenceKey }))[0]
      .c,
  );

type Result<T> = { value?: T; error?: string };
/** Settles every writer; a throw is kept with its message. */
async function race<T>(writers: Array<() => Promise<T>>): Promise<Result<T>[]> {
  const settled = await Promise.allSettled(writers.map((w) => w()));
  return settled.map((s) => (s.status === 'fulfilled' ? { value: s.value } : { error: String((s.reason as Error)?.message ?? s.reason) }));
}
/** Exactly one writer won, and every other answered false: a raw error is a defect, not a lost race. */
function oneWinnerRestFalse(results: Result<unknown>[]): void {
  expect(results.filter((r) => r.value === true)).toHaveLength(1);
  expect(results.filter((r) => r.value !== true)).toEqual(Array(results.length - 1).fill({ value: false }));
}

describe('the run without locks', () => {
  (process.env.DT_TEST_WITHOUT_LOCKS ? it : it.skip)('has the lock clause removed', () => {
    expect(writeLockClause('r')).toBe('');
  });
});

describe('N writers at once', () => {
  it(`create: ${N} creates on one model all land, with unique refIds`, async () => {
    const results = await race(Array.from({ length: N }, () => () => h.createRisk()));
    expect(results.filter((r) => r.error)).toEqual([]);
    const refIds = (await h.readRegister()).map((r) => r.refId);
    expect(refIds).toHaveLength(N);
    expect(new Set(refIds).size).toBe(N);
  });

  it(`create after deletes: ${N} creates never mint a refId of a deleted risk or one edited away`, async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push(await h.createRisk());
    const retired = [(await riskRow(ids[2])).refId as string, (await riskRow(ids[1])).refId as string];
    const stem = retired[0].replace(/\d+$/, ''); // `<prefix>-<day>-`
    // The day's newest risk is deleted, and the one before it gets a hand-edited handle.
    expect(await h.mutate('riskRegisterDelete', { riskId: ids[2], expectedRev: 0 })).toBe(true);
    expect(await h.mutate('riskRegisterUpdate', { riskId: ids[1], expectedRev: 0, input: { refId: 'GRC-1' } })).toBe(true);
    const results = await race(Array.from({ length: N }, () => () => h.createRisk()));
    expect(results.filter((r) => r.error)).toEqual([]);
    const refIds = (await h.readRegister()).map((r) => r.refId as string);
    expect(refIds).toHaveLength(N + 2);
    expect(new Set(refIds).size).toBe(N + 2);
    for (const gone of retired) expect(refIds).not.toContain(gone);
    const [stored] = await run(driver, `MATCH (m:Model {id: 'm1'}) RETURN m.riskRefIdMarks AS marks`);
    // Every racing mint wrote its mark behind the model lock: none was lost, so the mark is the last of them.
    expect(stored.marks).toEqual([`${stem}${3 + N}`]);
  });

  it(`update: ${N} edits from one rev, exactly one lands and none is lost`, async () => {
    const id = await h.createRisk();
    const results = await race(
      Array.from({ length: N }, (_, i) => () => h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: { causeText: `cause from writer ${i}` } })),
    );
    oneWinnerRestFalse(results);
    const row = await riskRow(id);
    expect(num(row.rev)).toBe(1);
    expect(row.cause).toBe(`cause from writer ${results.findIndex((r) => r.value === true)}`);
  });

  it(`setStatus: ${N} status changes from one rev, exactly one lands`, async () => {
    const id = await h.createRisk();
    oneWinnerRestFalse(
      await race(
        Array.from({ length: N }, (_, i) => () => h.mutate('riskRegisterSetStatus', { riskId: id, status: i % 2 ? 'closed' : 'open', expectedRev: 0 })),
      ),
    );
    expect(num((await riskRow(id)).rev)).toBe(1);
  });

  it(`delete: ${N} deletes from one rev, exactly one answers true`, async () => {
    const id = await h.createRisk();
    oneWinnerRestFalse(await race(Array.from({ length: N }, () => () => h.mutate('riskRegisterDelete', { riskId: id, expectedRev: 0 }))));
    expect(await riskRow(id)).toBeUndefined();
  });

  it(`refId edit: ${N} risks claiming one refId, exactly one gets it`, async () => {
    const ids: string[] = [];
    for (let i = 0; i < N; i++) ids.push(await h.createRisk());
    const wanted = 'GRC-999';
    const results = await race(ids.map((id) => () => h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: { refId: wanted } })));
    expect(results.filter((r) => r.value === true)).toHaveLength(1);
    // The losers answer false (a conflict) or the collision refusal (the pre-check saw the winner); nothing else.
    for (const r of results.filter((x) => x.value !== true)) {
      expect(r.value === false || /refId already used in this register/.test(r.error ?? '')).toBe(true);
    }
    expect((await h.readRegister()).filter((r) => r.refId === wanted)).toHaveLength(1);
  });

  it(`link: ${N} links of one evidence key leave one edge per anchor`, async () => {
    const id = await h.createRisk();
    const results = await race(Array.from({ length: N }, () => () => h.mutate('riskRegisterLink', { riskId: id, evidence: evidence() })));
    expect(results).toEqual(Array(N).fill({ value: true }));
    expect(await edgesWithKey(id, 'ex:item-1')).toBe(1);
  });

  it(`unlink: ${N} unlinks of one key, exactly one removes it`, async () => {
    const id = await h.createRisk({ ...RISK, evidence: evidence('ex:item-1', [{ label: 'Component', id: 'c_api' }, { label: 'Component', id: 'c_db' }]) });
    oneWinnerRestFalse(await race(Array.from({ length: N }, () => () => h.mutate('riskRegisterUnlink', { riskId: id, evidenceKey: 'ex:item-1' }))));
    expect(await edgesWithKey(id, 'ex:item-1')).toBe(0);
  });

  it(`relink: ${N} relinks of one key never leave a mix of them`, async () => {
    const id = await h.createRisk({ ...RISK, evidence: evidence() });
    const anchorsOf = (i: number) => (i % 2 ? [{ label: 'Component', id: 'c_db' }] : [{ label: 'Component', id: 'c_api' }, { label: 'Component', id: 'c_db' }]);
    const results = await race(
      Array.from({ length: N }, (_, i) => () => h.mutate('riskRegisterRelink', { riskId: id, evidence: evidence('ex:item-1', anchorsOf(i), { weight: i }) })),
    );
    expect(results.filter((r) => r.error)).toEqual([]);
    expect(results.filter((r) => r.value === true).length).toBeGreaterThanOrEqual(1);
    // The key's edges are one relink's, whole: its anchors, each with its weight.
    const edges = await run(
      driver,
      `MATCH (:AnalyzedRisk {riskId: $id})-[e:EVIDENCED_BY {evidenceKey: 'ex:item-1'}]->(a) RETURN a.id AS anchor, e.weight AS weight ORDER BY anchor`,
      { id },
    );
    const weights = new Set(edges.map((e) => num(e.weight)));
    expect(weights.size).toBe(1);
    const [winner] = [...weights];
    expect(results[winner].value).toBe(true);
    expect(edges.map((e) => e.anchor)).toEqual(anchorsOf(winner).map((a) => a.id).sort());
  });
});

// ── Fixed orderings ──────────────────────────────────────────────────────────────────────────────────────────────
//
// A holder transaction takes the risk's lock and changes it without committing; the register's write starts behind
// it and must still be waiting after a while (on Neo4j blocked on the lock, on Memgraph retrying its conflict). The
// holder then commits, and the write must see what it committed.

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sessions an ordering opened; afterEach closes any a failed test left open. */
const opened = new Set<Session>();
function holdTransaction(): { session: Session; tx: Transaction } {
  const session = driver.session();
  opened.add(session);
  return { session, tx: session.beginTransaction() };
}
afterEach(async () => {
  for (const session of opened) await session.close().catch(() => undefined);
  opened.clear();
});

/** The write, checked to be still waiting after 1.5 s; returned wrapped so the caller commits before awaiting it. */
async function startedBehind<T>(write: Promise<T>): Promise<{ pending: Promise<T> }> {
  write.catch(() => undefined); // the caller asserts its outcome
  const early = await Promise.race([write.then(() => 'answered', () => 'answered'), sleep(1500).then(() => 'waiting')]);
  expect(early).toBe('waiting');
  return { pending: write };
}

async function behindAHolder(holderCypher: string, params: Record<string, unknown>, write: () => Promise<unknown>): Promise<unknown> {
  const held = holdTransaction();
  await held.tx.run(holderCypher, params);
  const { pending } = await startedBehind(write());
  await held.tx.commit();
  await held.session.close();
  opened.delete(held.session);
  return pending;
}

const EDIT = `MATCH (r:AnalyzedRisk {riskId: $riskId}) SET r._lock = true REMOVE r._lock SET r.rev = r.rev + 1, r.causeText = 'held'`;

describe('fixed orderings', () => {
  it('an update behind a held edit reads the rev committed before it, and loses', async () => {
    const id = await h.createRisk();
    expect(await behindAHolder(EDIT, { riskId: id }, () => h.mutate('riskRegisterUpdate', { riskId: id, expectedRev: 0, input: { causeText: 'late' } }))).toBe(false);
    expect(await riskRow(id)).toMatchObject({ cause: 'held' });
  });

  it('a delete behind a held edit it has not seen loses, and the risk stays', async () => {
    const id = await h.createRisk();
    expect(await behindAHolder(EDIT, { riskId: id }, () => h.mutate('riskRegisterDelete', { riskId: id, expectedRev: 0 }))).toBe(false);
    expect(await riskRow(id)).toBeDefined();
  });

  it('a relink behind a held change to the key’s edges loses: the judge saw other values', async () => {
    const id = await h.createRisk({ ...RISK, evidence: evidence() });
    const change = `MATCH (r:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY {evidenceKey: 'ex:item-1'}]->()
                    SET r._lock = true REMOVE r._lock SET e.weight = 9`;
    expect(await behindAHolder(change, { riskId: id }, () => h.mutate('riskRegisterRelink', { riskId: id, evidence: evidence('ex:item-1', undefined, { weight: 5 }) }))).toBe(
      false,
    );
    const [edge] = await run(driver, `MATCH (:AnalyzedRisk {riskId: $id})-[e:EVIDENCED_BY]->() RETURN e.weight AS weight`, { id });
    expect(num(edge.weight)).toBe(9);
  });

  it('a create behind a held refId claim mints past it', async () => {
    const first = await h.createRisk();
    const minted = (await riskRow(first)).refId as string;
    const claimed = minted.replace(/-\d+$/, '-7');
    const claim = `MATCH (m:Model {id: 'm1'})-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
                   SET m._lock = true REMOVE m._lock SET r._lock = true REMOVE r._lock SET r.refId = $claimed, r.rev = r.rev + 1`;
    const id = await behindAHolder(claim, { riskId: first, claimed }, () => h.mutate('riskRegisterCreate', { modelId: 'm1', input: RISK }));
    expect(typeof id).toBe('string');
    expect((await riskRow(id as string)).refId).toBe(minted.replace(/-\d+$/, '-8'));
  });

  it('a link behind a held delete of its risk answers false', async () => {
    const id = await h.createRisk();
    expect(
      await behindAHolder(
        'MATCH (r:AnalyzedRisk {riskId: $riskId}) SET r._lock = true REMOVE r._lock WITH r DETACH DELETE r',
        { riskId: id },
        () => h.mutate('riskRegisterLink', { riskId: id, evidence: evidence() }),
      ),
    ).toBe(false);
    expect(await run(driver, 'MATCH ()-[e:EVIDENCED_BY]->() RETURN e')).toHaveLength(0);
  });
});

describe('a risk create and a delete of its model', () => {
  const models = (): ModelResolverService =>
    new ModelResolverService(
      driver,
      { get: () => undefined } as any,
      { getAllModules: () => new Map() } as any,
      { checkAuthorization: async () => ({ allowed: true }) } as any,
    );
  const riskCount = async () => num((await run(driver, 'MATCH (r:AnalyzedRisk) RETURN count(r) AS c'))[0].c);
  const modelCount = async () => num((await run(driver, "MATCH (m:Model {id: 'm1'}) RETURN count(m) AS c"))[0].c);

  it('a model delete behind a held create deletes the risk the create commits: no risk is orphaned', async () => {
    // The create's own statements, held open: the mint (behind the model lock), then the risk.
    const held = holdTransaction();
    await held.tx.run(MINT_REFID_READ, { modelId: 'm1' });
    const fields = { ...RISK, treatment: 'undecided' };
    const refId = 'CS-261218-1';
    await held.tx.run(CREATE_RISK, { modelId: 'm1', riskId: 'held-risk', refId, marks: [refId], fields, actor: 'a', iso: '2026-12-18T00:00:00.000Z' });
    const { pending } = await startedBehind(models().deleteModel('m1', {} as any));
    await held.tx.commit();
    await expect(pending).resolves.toEqual(expect.objectContaining({ nodesDeleted: expect.any(Number) }));
    expect(await modelCount()).toBe(0);
    expect(await riskCount()).toBe(0);
  });

  it('a create behind a held model delete finds no model, and creates nothing', async () => {
    const held = holdTransaction();
    await held.tx.run(LOCK_MODEL_FOR_DELETE, { modelId: 'm1' });
    await held.tx.run("MATCH (m:Model {id: 'm1'}) DETACH DELETE m");
    const { pending } = await startedBehind(h.mutate('riskRegisterCreate', { modelId: 'm1', input: RISK }));
    await held.tx.commit();
    await expect(pending).resolves.toBeNull();
    expect(await riskCount()).toBe(0);
  });
});
