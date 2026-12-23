// The issue service's writes under concurrency, against a real database (Memgraph or Neo4j, DT_TEST_ENGINE): writers at
// once, and fixed orderings where a held transaction changes something a write waits for. On Neo4j the second writer
// waits for the lock; on Memgraph it conflicts and the driver retries it. The outcome asserted is the same.
//
// DT_TEST_WITHOUT_LOCKS=1 removes the lock clause from the service's statements, not from the held ones, for the run
// that shows which of these tests fail without it.

import { Driver, Session, Transaction } from 'neo4j-driver';
import { LOCK_MODEL_FOR_DELETE } from '../../src/gql/resolver-services/model-resolver.service';
import { deleteIssuesOnlyInModel } from '../../src/gql/resolver-services/shared/issues/delete';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { IssueHarness, issueHarness, seedTargets } from './issue-harness';
import { num, quietLogger, refusalCode, run } from './risk-register-harness';
import { TEST_ENGINE } from './test-engine';

jest.mock('@dethernety/dt-module', () => {
  const actual = jest.requireActual('@dethernety/dt-module');
  return process.env.DT_TEST_WITHOUT_LOCKS ? { ...actual, writeLockClause: () => '' } : actual;
});
/** The clause the held transactions lock with, in every run. */
const { writeLockClause } = jest.requireActual<typeof import('@dethernety/dt-module')>('@dethernety/dt-module');

const N = 8;
jest.setTimeout(120_000);

let mg: MemgraphHandle;
let driver: Driver;
let h: IssueHarness;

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
  await seedTargets(driver);
  h = issueHarness(driver);
});

const opened = new Set<Session>();
afterEach(async () => {
  for (const session of opened) await session.close().catch(() => undefined);
  opened.clear();
});

const count = async (pattern: string) => num((await run(driver, `MATCH ${pattern} RETURN count(*) AS c`))[0].c);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const atOnce = <T>(write: (i: number) => Promise<T>) => Promise.all(Array.from({ length: N }, (_, i) => write(i)));

type Holder = string[] | ((tx: Transaction) => Promise<unknown>);

/**
 * Runs the holder's statements without committing, starts the write, checks it waits (unless `waits` is false: it may),
 * commits, and gives its answer.
 */
async function behindAHolder<T>(holder: Holder, params: Record<string, unknown>, write: () => Promise<T>, waits = true): Promise<T> {
  const session = driver.session();
  opened.add(session);
  const tx = session.beginTransaction();
  if (typeof holder === 'function') await holder(tx);
  else for (const cypher of holder) await tx.run(cypher, params);
  const pending = write();
  pending.catch(() => undefined); // asserted by the caller
  const early = await Promise.race([pending.then(() => 'answered', () => 'answered'), sleep(1500).then(() => 'waiting')]);
  if (waits) expect(early).toBe('waiting');
  await tx.commit();
  return pending;
}

describe('writers at once', () => {
  it(`${N} edits from one revision: one lands, the others answer false`, async () => {
    const id = await h.create();
    const answers = await atOnce((i) => h.mutate('issueUpdate', { id, expectedRev: 0, input: { name: `writer ${i}` } }));
    expect(answers.filter((a) => a === true)).toHaveLength(1);
    expect(answers.filter((a) => a === false)).toHaveLength(N - 1);
    const { issue, entries } = (await h.detail(id))!;
    expect(issue).toMatchObject({ rev: 1, name: `writer ${answers.indexOf(true)}` });
    expect(entries.filter((e) => e.kind === 'edited')).toHaveLength(1);
  });

  const close = (id: string, closeReason: string) => h.mutate('issueSetStatus', { id, expectedRev: 0, status: 'closed', closeReason, note: closeReason });

  it('two status changes from one revision: one lands', async () => {
    const id = await h.create();
    const answers = await Promise.all([close(id, 'fixed'), close(id, 'wont_do')]);
    expect([...answers].sort()).toEqual([false, true]);
    const { issue, entries } = (await h.detail(id))!;
    expect(issue).toMatchObject({ rev: 1, status: 'closed', closeReason: answers[0] ? 'fixed' : 'wont_do' });
    expect(entries.filter((e) => e.kind === 'status')).toHaveLength(1);
  });

  it('a status change and an edit from one revision: one lands', async () => {
    const id = await h.create();
    const answers = await Promise.all([close(id, 'fixed'), h.mutate('issueUpdate', { id, expectedRev: 0, input: { name: 'edited' } })]);
    expect([...answers].sort()).toEqual([false, true]);
    const { issue, entries } = (await h.detail(id))!;
    expect(issue).toMatchObject(answers[0] ? { rev: 1, status: 'closed', name: 'An issue' } : { rev: 1, status: 'open', name: 'edited' });
    expect(entries).toHaveLength(2);
  });

  it(`${N} links of one target leave one link`, async () => {
    const id = await h.create();
    expect(await atOnce(() => h.mutate('issueLink', { id, targetIds: ['d_shared'] }))).toEqual(Array(N).fill(true));
    const { issue, entries } = (await h.detail(id))!;
    expect(issue.links).toHaveLength(1);
    expect(await count('(:IssueLink)-[:IN_MODEL]->(:Model)')).toBe(2);
    expect(entries.filter((e) => e.kind === 'linked')).toHaveLength(1);
  });

  it(`${N} unlinks of one link: one removes it`, async () => {
    const id = await h.create({ targetIds: ['a_two'] });
    const linkId = (await h.detail(id))!.issue.links[0].id;
    const answers = await atOnce(() => h.mutate('issueUnlink', { id, linkId }));
    expect(answers.filter((a) => a === true)).toHaveLength(1);
    expect((await h.detail(id))!.entries.filter((e) => e.kind === 'unlinked')).toHaveLength(1);
  });

  it('notes and an edit all land: a note does not make the edit stale', async () => {
    const id = await h.create();
    const answers = await Promise.all([
      h.mutate('issueUpdate', { id, expectedRev: 0, input: { name: 'edited' } }),
      ...Array.from({ length: 4 }, (_, i) => h.mutate('issueAddNote', { id, text: `note ${i}` })),
    ]);
    expect(answers).toEqual([true, ...Array(4).fill(expect.any(String))]);
    expect((await h.detail(id))!.issue).toMatchObject({ name: 'edited', rev: 1, noteCount: 4 });
  });

  it('links and unlinks of targets in shared models all land', async () => {
    const id = await h.create({ targetIds: ['d_shared', 'a_two'] });
    const [first, second] = (await h.detail(id))!.issue.links.map((l) => l.id);
    const answers = await Promise.all([
      h.mutate('issueUnlink', { id, linkId: first }),
      h.mutate('issueLink', { id, targetIds: ['c_api', 'c_ledger'] }),
      h.mutate('issueUnlink', { id, linkId: second }),
      h.mutate('issueLink', { id, targetIds: ['c_db'] }),
    ]);
    expect(answers).toEqual([true, true, true, true]);
    expect((await h.detail(id))!.issue.links.map((l) => l.targetId).sort()).toEqual(['c_api', 'c_db', 'c_ledger']);
  });

  it(`${N} creates on one model all land`, async () => {
    const ids = await atOnce(() => h.create({ targetIds: ['c_api'] }));
    expect(new Set(ids).size).toBe(N);
    expect((await h.list('m1')).issues).toHaveLength(N);
  });
});

const noIssueIsLeft = async () =>
  expect([await count('(:Issue)'), await count('(:IssueLink)'), await count('(:IssueEntry)')]).toEqual([0, 0, 0]);
/** The answer, or the code of the refusal. */
const settled = (work: Promise<unknown>) => work.catch((e) => refusalCode(Promise.reject(e)));
const closeInto = (survivorId: string, ...ids: string[]) =>
  settled(h.mutate('issueCloseAsDuplicates', { survivorId, duplicates: ids.map((id) => ({ id, expectedRev: 0 })) }));

describe('closing duplicates and deleting, at once', () => {
  it('A into B and B into A: one lands, and there is no circle', async () => {
    for (let round = 0; round < 5; round++) {
      const [a, b] = [await h.create({ name: 'A' }), await h.create({ name: 'B' })];
      const answers = await Promise.all([closeInto(b, a), closeInto(a, b)]);
      expect([...answers].sort()).toEqual(['ISSUE_DUPLICATE_INVALID', true]);
      expect(await count(`(:Issue {id: '${a}'})-[:DUPLICATE_OF]-(:Issue {id: '${b}'})`)).toBe(1);
    }
  });

  it('creates on a model and its delete: no issue of it is left, nor any part of one', async () => {
    const creates = Array.from({ length: N }, () => settled(h.create({ targetIds: ['c_api'] })));
    const [stats, ...answers] = await Promise.all([h.deleteModel('m1'), ...creates]);
    expect(stats).toMatchObject({ nodesDeleted: expect.any(Number) });
    for (const answer of answers) expect(answer).toMatch(/^(ISSUE_TARGET_NOT_FOUND|[0-9a-f-]{36})$/);
    await noIssueIsLeft();
  });

  it('the deletes of two models that share one issue leave nothing of it', async () => {
    for (let round = 0; round < 5; round++) {
      await h.create({ targetIds: ['c_api', 'c_ledger'] });
      await Promise.all([h.deleteModel('m1'), h.deleteModel('m2')]);
      expect(await count('(:Model)')).toBe(0);
      await noIssueIsLeft();
      await clearGraph(driver);
      await seedTargets(driver);
    }
  });

  it(`${N} deletes from one revision: one answers true`, async () => {
    const id = await h.create({ targetIds: ['c_api', 'a_two'] });
    const answers = await atOnce(() => h.mutate('issueDelete', { id, expectedRev: 0 }));
    expect(answers.filter((a) => a === true)).toHaveLength(1);
    expect(answers.filter((a) => a === false)).toHaveLength(N - 1);
    await noIssueIsLeft();
  });
});

describe('a class delete and an instance created meanwhile', () => {
  const KINDS = ['AnalysisClass', 'ComponentClass', 'ControlClass', 'DataFlowClass', 'DataClass', 'SecurityBoundaryClass', 'IssueClass'];
  const CREATE = (kind: string) => `MATCH (c:${kind} {id: 'k'}) CREATE (:Instance {id: 'new'})-[:IS_INSTANCE_OF]->(c)`;
  const seed = (kind: string) => run(driver, `CREATE (:Module {name: 'mod'})-[:HAS_ORPHANED_CLASS]->(:${kind} {id: 'k', name: 'Retired'})`);

  it.each(KINDS)('%s: an instance created first is counted, and the delete refused', async (kind) => {
    await seed(kind);
    const answer = await behindAHolder([CREATE(kind)], {}, () => h.deleteClass('k', kind, false).catch((e: Error) => e.message));
    expect(answer).toContain('has 1 incoming :IS_INSTANCE_OF edge(s)');
    expect(await count(`(:Instance {id: 'new'})-[:IS_INSTANCE_OF]->(:${kind} {id: 'k'})`)).toBe(1);
  });

  it.each(KINDS)('%s: an instance created behind the delete is not created', async (kind) => {
    await seed(kind);
    const held = `MATCH (c:${kind} {id: 'k'}) ${writeLockClause('c')} WITH c DETACH DELETE c`;
    const create = async () => {
      const session = driver.session();
      opened.add(session);
      await session.executeWrite((tx) => tx.run(CREATE(kind)));
    };
    // Neo4j fails the create on the class that is gone; on Memgraph its retry finds no class.
    await behindAHolder([held], {}, () => create().catch(() => undefined));
    expect(await count('(:Instance)')).toBe(0);
  });

  it.each([1, 100])('two deletes of one class at once, with %d instances: one deletes it, the other finds none', async (instances) => {
    await seed('ComponentClass');
    await run(driver, `MATCH (c:ComponentClass {id: 'k'}) UNWIND range(1, ${instances}) AS n CREATE (:Instance {id: 'i' + toString(n)})-[:IS_INSTANCE_OF]->(c)`);
    const remove = () => h.deleteClass('k', 'ComponentClass', true).catch((e: Error) => e.message);
    const answers = await Promise.all([remove(), remove()]);
    expect(answers).toContain(true);
    expect(answers).toContain('No orphaned ComponentClass with id "k" found');
    expect(await count('(:Instance)')).toBe(0);
  });

  // On Neo4j a node with more than about 50 relationships is dense: a relationship of a type it already has is created
  // on it without waiting for the node's lock. One of a type it has none of still waits, so with no instance left, or
  // for a revive, these tests hold by the lock.
  describe('on a dense class', () => {
    const FILL = 100;
    const ARRIVE = (kind: string) =>
      kind === 'IssueClass'
        ? `MATCH (c:IssueClass {id: 'k'}) CREATE (i:Issue:Instance {id: 'new', rev: 0})-[:IS_INSTANCE_OF]->(c),
             (i)-[:HAS_LINK]->(:IssueLink {id: 'new-link'}), (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'new-entry'}) RETURN i.id AS id`
        : `${CREATE(kind)} RETURN c.id AS id`;
    const REVIVE = `MATCH (m:Module {name: 'mod'})-[r:HAS_ORPHANED_CLASS]->(c {id: 'k'}) DELETE r CREATE (m)-[:HAS_CLASS]->(c) RETURN c.id AS id`;

    /** With `cascade` the class keeps its instances; without, it had them and lost them. */
    async function seedDense(kind: string, cascade: boolean): Promise<void> {
      await seed(kind);
      const labels = kind === 'IssueClass' ? 'Issue:Instance' : 'Instance';
      await run(driver, `MATCH (c:${kind} {id: 'k'}) UNWIND range(1, ${FILL}) AS n CREATE (:${labels} {id: 'i' + toString(n), rev: 0})-[:IS_INSTANCE_OF]->(c)`);
      if (!cascade) await run(driver, 'MATCH (i:Instance) DETACH DELETE i');
    }

    /**
     * Deletes the class while `arriving` runs on a connection of its own, at one point between the delete's statements.
     * Gives the answer, and whether what arrived was committed.
     */
    async function deleteWhile(
      kind: string,
      cascade: boolean,
      at: { before?: RegExp; after?: RegExp },
      arriving: string,
    ): Promise<{ answer: unknown; arrived: boolean }> {
      let arrival: Promise<boolean> | undefined;
      const arrive = async (point: RegExp | undefined, cypher: string) => {
        if (arrival || !point?.test(cypher)) return;
        arrival = run(driver, arriving).then((rows) => rows.length > 0, () => false);
        await Promise.race([arrival, sleep(1500)]);
      };
      const session = driver.session();
      opened.add(session);
      const stepped = {
        close: () => session.close(),
        executeWrite: (work: (tx: unknown) => Promise<unknown>) =>
          session.executeWrite((tx) =>
            work({
              run: async (cypher: string, params: Record<string, unknown>) => {
                await arrive(at.before, cypher);
                const result = await tx.run(cypher, params);
                await arrive(at.after, cypher);
                return result;
              },
            }),
          ),
      };
      const answer = await issueHarness(driver, () => stepped).deleteClass('k', kind, cascade).catch((e: Error) => e.message);
      expect(arrival).toBeDefined();
      return { answer, arrived: (await arrival)! };
    }

    /** Either the class went with every instance and all they hold, or nothing did. */
    async function allOrNothing(kind: string, answer: unknown, instances: number): Promise<void> {
      const left = [await count(`(:${kind} {id: 'k'})`), await count('(:Instance)'), await count('(:IssueLink)'), await count('(:IssueEntry)')];
      if (answer === true) return expect(left).toEqual([0, 0, 0, 0]);
      expect(answer).toMatch(/changed while it was being deleted; try again|Refusing to delete|is currently active/);
      const parts = kind === 'IssueClass' && instances % FILL === 1 ? 1 : 0;
      expect(left).toEqual([1, instances, parts, parts]);
      expect(await count(`(:Instance)-[:IS_INSTANCE_OF]->(:${kind} {id: 'k'})`)).toBe(instances);
      expect(await count(`(:Module)-[:HAS_CLASS|HAS_ORPHANED_CLASS]->(:${kind} {id: 'k'})`)).toBe(1);
    }

    const LAST = /\bDELETE c\b/;
    const COUNT = /sampleIds/;

    describe.each([true, false])('cascade %s', (cascade) => {
      const before = cascade ? FILL : 0;
      /** Without cascade, no instance that was created may be deleted. */
      const checkCreate = async (kind: string, { answer, arrived }: { answer: unknown; arrived: boolean }) => {
        if (arrived && !cascade) expect(answer).not.toBe(true);
        await allOrNothing(kind, answer, before + 1);
      };

      it.each(KINDS)('%s: an instance created first', async (kind) => {
        await seedDense(kind, cascade);
        const answer = await behindAHolder([ARRIVE(kind)], {}, () => h.deleteClass('k', kind, cascade).catch((e: Error) => e.message), false);
        await checkCreate(kind, { answer, arrived: true });
      });

      it.each(KINDS)('%s: an instance created before the last statement', async (kind) => {
        await seedDense(kind, cascade);
        const { answer, arrived } = await deleteWhile(kind, cascade, { before: LAST }, ARRIVE(kind));
        // Neo4j lets it in on a dense class, and then refuses to delete the class.
        if (TEST_ENGINE === 'neo4j' && cascade) {
          expect(arrived).toBe(true);
          expect(answer).toBe(`${kind} "k" changed while it was being deleted; try again`);
        }
        await checkCreate(kind, { answer, arrived });
      });

      it.each(KINDS)('%s: an instance created behind the last statement', async (kind) => {
        await seedDense(kind, cascade);
        await checkCreate(kind, await deleteWhile(kind, cascade, { after: LAST }, ARRIVE(kind)));
      });

      it.each(['ComponentClass', 'IssueClass'])('%s: an instance created after the count', async (kind) => {
        await seedDense(kind, cascade);
        await checkCreate(kind, await deleteWhile(kind, cascade, { after: COUNT }, ARRIVE(kind)));
      });

      it.each([['after the count', { after: COUNT }], ['before the last statement', { before: LAST }]])('a revive %s', async (_name, at) => {
        await seedDense('ComponentClass', cascade);
        const { answer, arrived } = await deleteWhile('ComponentClass', cascade, at, REVIVE);
        // A class that was revived is active, and is not deleted.
        if (arrived) expect(answer).not.toBe(true);
        await allOrNothing('ComponentClass', answer, before);
        if (answer !== true) expect(await count("(:Module)-[:HAS_CLASS]->(:ComponentClass {id: 'k'})")).toBe(1);
      });
    });
  });
});

describe('fixed orderings', () => {
  const LOCKED = `MATCH (i:Issue {id: $id}) ${writeLockClause('i')}`;

  it('an edit behind a held edit reads the revision committed before it, and loses', async () => {
    const id = await h.create();
    const answer = await behindAHolder([`${LOCKED} SET i.rev = i.rev + 1, i.name = 'held'`], { id }, () =>
      h.mutate('issueUpdate', { id, expectedRev: 0, input: { name: 'late' } }),
    );
    expect(answer).toBe(false);
    expect((await h.detail(id))!.issue.name).toBe('held');
  });

  it('a note behind a held edit lands', async () => {
    const id = await h.create();
    const answer = await behindAHolder([`${LOCKED} SET i.rev = i.rev + 1`], { id }, () => h.mutate('issueAddNote', { id, text: 'n' }));
    expect(answer).toEqual(expect.any(String));
    expect((await h.detail(id))!.issue).toMatchObject({ rev: 1, noteCount: 1 });
  });

  it('a write that waited is stamped after the one it waited for', async () => {
    const id = await h.create();
    const started = Date.now();
    await behindAHolder([LOCKED], { id }, () => h.mutate('issueAddNote', { id, text: 'n' }));
    const { issue, entries } = (await h.detail(id))!;
    expect(entries[0]).toMatchObject({ kind: 'note', at: issue.updatedAt });
    // The holder committed after 1.5 s of waiting.
    expect(Date.parse(issue.updatedAt)).toBeGreaterThanOrEqual(started + 1400);
  });

  it('a note behind the one that reaches the cap is refused', async () => {
    const id = await h.create();
    const seed = `MATCH (i:Issue {id: $id}) UNWIND range(1, 499) AS n
      CREATE (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'e' + toString(n), kind: 'note', by: 'a', at: '2020', seq: n})`;
    await run(driver, seed, { id });
    const held = `${LOCKED} CREATE (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'e500', kind: 'note', by: 'a', at: '2020', seq: 500})`;
    const answer = await behindAHolder([held], { id }, () => refusalCode(h.mutate('issueAddNote', { id, text: 'one more' })));
    expect(answer).toBe('ISSUE_INPUT_INVALID');
    expect((await h.detail(id))!.issue.noteCount).toBe(500);
  });

  it('a link behind a write that puts its target into another model records both models', async () => {
    const id = await h.create();
    await run(driver, "MATCH (m:Model {id: 'm1'}) CREATE (m)-[:CONTAINS]->(:Data {id: 'd_one', name: 'Invoice'})");
    const holder = [
      `MATCH (m:Model {id: 'm1'}) ${writeLockClause('m')}`,
      "MATCH (m:Model {id: 'm2'}), (d:Data {id: 'd_one'}) CREATE (m)-[:CONTAINS]->(d)",
    ];
    expect(await behindAHolder(holder, {}, () => h.mutate('issueLink', { id, targetIds: ['d_one'] }))).toBe(true);
    expect((await h.detail(id))!.issue.links).toMatchObject([{ targetId: 'd_one', modelIds: ['m1', 'm2'] }]);
  });

  it('a link behind a held link of the same target changes nothing', async () => {
    const id = await h.create();
    const held = `${LOCKED} CREATE (i)-[:HAS_LINK]->(:IssueLink {id: 'held', kind: 'control', targetId: 'k_waf', name: 'WAF'})`;
    expect(await behindAHolder([held], { id }, () => h.mutate('issueLink', { id, targetIds: ['k_waf'] }))).toBe(true);
    expect((await h.detail(id))!.issue.links.map((l) => l.id)).toEqual(['held']);
  });

  it('a link behind a held delete of its issue answers false', async () => {
    const id = await h.create();
    const answer = await behindAHolder([`${LOCKED} WITH i OPTIONAL MATCH (i)-[:HAS_ENTRY]->(e) DETACH DELETE e, i`], { id }, () =>
      h.mutate('issueLink', { id, targetIds: ['c_api'] }),
    );
    expect(answer).toBe(false);
    expect(await count('(l:IssueLink)')).toBe(0);
  });

  it('closing duplicates behind a held edit of one of them answers false and changes none', async () => {
    const [survivor, first, second] = [await h.create(), await h.create({ targetIds: ['c_api'] }), await h.create()];
    expect(await behindAHolder([`${LOCKED} SET i.rev = i.rev + 1`], { id: second }, () => closeInto(survivor, first, second))).toBe(false);
    expect((await h.detail(first))!.issue).toMatchObject({ status: 'open', rev: 0 });
    expect((await h.detail(survivor))!.issue.links).toEqual([]);
  });

  it('closing A into B behind a held close of B into A is refused', async () => {
    const [a, b] = [await h.create(), await h.create()];
    const held = `${LOCKED} WITH i MATCH (s:Issue {id: $survivor}) CREATE (i)-[:DUPLICATE_OF]->(s)
      SET i.status = 'closed', i.closeReason = 'duplicate', i.duplicateOfName = s.name, i.rev = i.rev + 1`;
    expect(await behindAHolder([held], { id: b, survivor: a }, () => closeInto(b, a))).toBe('ISSUE_DUPLICATE_INVALID');
    expect((await h.detail(a))!.issue.status).toBe('open');
  });

  it('closing a duplicate behind a held link that fills the one that stays is refused whole', async () => {
    const [survivor, id] = [await h.create(), await h.create({ targetIds: ['c_api'] })];
    const link = (linkId: string) => `CREATE (i)-[:HAS_LINK]->(:IssueLink {id: ${linkId}, kind: 'control', targetId: ${linkId}, name: 'gone', linkedAt: '2020'})`;
    await run(driver, `MATCH (i:Issue {id: $id}) UNWIND range(1, 255) AS n ${link("'l' + toString(n)")}`, { id: survivor });
    expect(await behindAHolder([`${LOCKED} ${link("'l256'")}`], { id: survivor }, () => closeInto(survivor, id))).toBe('ISSUE_INPUT_INVALID');
    expect((await h.detail(survivor))!.issue.links).toHaveLength(256);
    expect((await h.detail(id))!.issue.status).toBe('open');
  });

  const HELD_CREATE = [
    `MATCH (m:Model {id: 'm1'}) ${writeLockClause('m')}`,
    `MATCH (c:IssueClass {id: 'ic'}), (m:Model {id: 'm1'}), (t:Component {id: 'c_api'})
     CREATE (i:Issue {id: 'held', name: 'Held', status: 'open', rev: 0})-[:IS_INSTANCE_OF]->(c),
       (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'held-entry', kind: 'created'}),
       (i)-[:HAS_LINK]->(l:IssueLink {id: 'held-link', kind: 'component', targetId: 'c_api', name: 'x'})-[:LINKS_TO]->(t), (l)-[:IN_MODEL]->(m)`,
  ];

  // The models and the issues are locked by both sides, so these hold on a dense model too.
  it.each([0, 100])('a model delete behind a held create on it deletes the new issue too, with %d links in the model', async (links) => {
    if (links > 0) await run(driver, `MATCH (m:Model {id: 'm1'}) UNWIND range(1, ${links}) AS n CREATE (:Filler)-[:IN_MODEL]->(m)`);
    await behindAHolder(HELD_CREATE, {}, () => h.deleteModel('m1'));
    expect(await count("(:Model {id: 'm1'})")).toBe(0);
    await noIssueIsLeft();
  });

  it('a class delete behind a held create on it deletes the new issue with its link and its log', async () => {
    await run(driver, "MATCH (c:IssueClass {id: 'ic'}) CREATE (:Module {name: 'mod'})-[:HAS_ORPHANED_CLASS]->(c)");
    expect(await behindAHolder(HELD_CREATE, {}, () => h.deleteClass('ic', 'IssueClass', true))).toBe(true);
    await noIssueIsLeft();
  });

  it('a model delete behind a held link into another model keeps the issue', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    const holder = [
      `MATCH (m:Model {id: 'm2'}) ${writeLockClause('m')}`,
      `${LOCKED} WITH i MATCH (m:Model {id: 'm2'}), (t:Component {id: 'c_ledger'})
       CREATE (i)-[:HAS_LINK]->(l:IssueLink {id: 'held', kind: 'component', targetId: 'c_ledger', name: 'Ledger', linkedAt: '2020'})-[:LINKS_TO]->(t), (l)-[:IN_MODEL]->(m)
       SET i.updatedBy = 'held'`,
    ];
    await behindAHolder(holder, { id }, () => h.deleteModel('m1'));
    expect((await h.detail(id))!.issue).toMatchObject({ models: [{ id: 'm2' }], links: { length: 2 } });
  });

  it('a link into another model behind a held model delete finds the issue gone', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    const holder = async (tx: Transaction) => {
      await tx.run(LOCK_MODEL_FOR_DELETE, { modelId: 'm1' });
      await deleteIssuesOnlyInModel(tx as any, 'm1');
    };
    expect(await behindAHolder(holder, {}, () => h.mutate('issueLink', { id, targetIds: ['c_ledger'] }))).toBe(false);
    await noIssueIsLeft();
  });

  const DELETE_CONTROL = `MATCH (k:Control {id: 'k_waf'}) ${writeLockClause('k')} WITH k DETACH DELETE k`;

  it('a create behind a held delete of its target is refused with the code', async () => {
    expect(await behindAHolder([DELETE_CONTROL], {}, () => refusalCode(h.create({ targetIds: ['k_waf'] })))).toBe('ISSUE_TARGET_NOT_FOUND');
    expect(await count('(i:Issue)')).toBe(0);
  });

  it('a link behind a held delete of its target is refused with the code', async () => {
    const id = await h.create();
    const answer = await behindAHolder([DELETE_CONTROL], {}, () => refusalCode(h.mutate('issueLink', { id, targetIds: ['k_waf'] })));
    expect(answer).toBe('ISSUE_TARGET_NOT_FOUND');
    expect(await count('(l:IssueLink)')).toBe(0);
  });

  it('a create behind a held delete of its class is refused with the code', async () => {
    const held = `MATCH (c:IssueClass {id: 'ic'}) ${writeLockClause('c')} WITH c DETACH DELETE c`;
    expect(await behindAHolder([held], {}, () => refusalCode(h.create()))).toBe('ISSUE_CLASS_NOT_FOUND');
  });

  const DELETE_MODEL = [LOCK_MODEL_FOR_DELETE, "MATCH (m:Model {id: 'm1'}) DETACH DELETE m"];

  it('an unlink behind a held delete of the link\'s model removes the link', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    const linkId = (await h.detail(id))!.issue.links[0].id;
    expect(await behindAHolder(DELETE_MODEL, { modelId: 'm1' }, () => h.mutate('issueUnlink', { id, linkId }))).toBe(true);
    expect((await h.detail(id))!.issue).toMatchObject({ links: [], models: [] });
  });

  // The model is the target itself, so this refusal does not depend on the lock of the models.
  it('a create linked to a model behind a held delete of that model is refused, and leaves no issue', async () => {
    const answer = await behindAHolder(DELETE_MODEL, { modelId: 'm1' }, () => refusalCode(h.create({ targetIds: ['m1'] })));
    expect(answer).toBe('ISSUE_TARGET_NOT_FOUND');
    expect(await count('(i:Issue)')).toBe(0);
  });

  it.each([0, 100])('a create on an element that left its model meanwhile records no model that is gone, with %d links in the model', async (links) => {
    if (links > 0) await run(driver, `MATCH (m:Model {id: 'm1'}) UNWIND range(1, ${links}) AS n CREATE (:Filler)-[:IN_MODEL]->(m)`);
    const id = await behindAHolder(DELETE_MODEL, { modelId: 'm1' }, () => h.create({ targetIds: ['c_api'] }));
    expect((await h.detail(id))!.issue).toMatchObject({ models: [], links: [{ targetId: 'c_api', state: 'present' }] });
  });
});
