// Closing issues as duplicates, and everything that deletes one, against a real database (Memgraph or Neo4j,
// DT_TEST_ENGINE): its own delete, the delete of its model and the count shown before it, and the delete of its class.

import { Logger } from '@nestjs/common';
import { Driver } from 'neo4j-driver';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { IssueHarness, OTHER_CTX, issueHarness, seedTargets } from './issue-harness';
import { ACTOR, num, quietLogger, refusalCode, run } from './risk-register-harness';

jest.setTimeout(120_000);

let mg: MemgraphHandle;
let driver: Driver;
let h: IssueHarness;

beforeAll(async () => {
  mg = await startMemgraph();
  driver = mg.driver;
}, 180_000);

afterAll(async () => {
  await mg?.stop();
});

beforeEach(async () => {
  quietLogger();
  await clearGraph(driver);
  await seedTargets(driver);
  h = issueHarness(driver);
});

afterEach(() => jest.restoreAllMocks());

const count = async (pattern: string) => num((await run(driver, `MATCH ${pattern} RETURN count(*) AS c`))[0].c);
const exists = async (id: string) => (await h.detail(id)) !== null;
const issueOf = async (id: string) => (await h.detail(id))!.issue;
const entriesOf = async (id: string, kind: string) => (await h.detail(id))!.entries.filter((e) => e.kind === kind);
const targetsOf = async (id: string) => (await issueOf(id)).links.map((l) => l.targetId).sort();
const snapshot = async () => ({ nodes: await count('(n)'), edges: await count('()-[r]->()') });
/** Links and log entries that no issue holds. */
const orphans = async () =>
  (await count('(x:IssueLink)')) + (await count('(x:IssueEntry)')) - (await count('(:Issue)-[:HAS_LINK]->(:IssueLink)')) - (await count('(:Issue)-[:HAS_ENTRY]->(:IssueEntry)'));
const close = (survivorId: string, duplicates: [string, number][], context?: unknown) =>
  h.mutate('issueCloseAsDuplicates', { survivorId, duplicates: duplicates.map(([id, expectedRev]) => ({ id, expectedRev })) }, context);

describe('closing as duplicates', () => {
  it('closes each, and gives the one that stays the links it lacks as they were made', async () => {
    const survivor = await h.create({ name: 'Stays', targetIds: ['c_api'] });
    const first = await h.create({ name: 'First', targetIds: ['c_api', 'd_shared'] });
    const second = await h.create({ name: 'Second', targetIds: ['d_shared', 'k_waf'] });
    const made = (await issueOf(first)).links.find((l) => l.targetId === 'd_shared')!;

    expect(await close(survivor, [[first, 0], [second, 0]], OTHER_CTX)).toBe(true);

    const bob = OTHER_CTX.user.sub;
    for (const id of [first, second]) {
      expect(await issueOf(id)).toMatchObject({
        status: 'closed',
        closeReason: 'duplicate',
        statusNote: null,
        closedBy: bob,
        rev: 1,
        duplicateOf: { id: survivor, name: 'Stays' },
        links: { length: 2 },
      });
      expect(await entriesOf(id, 'status')).toMatchObject([{ from: 'open', to: 'closed', field: 'duplicate', items: ['Stays'], by: bob }]);
    }
    const { issue, duplicates } = (await h.detail(survivor))!;
    expect(issue).toMatchObject({ rev: 0, status: 'open', updatedBy: bob });
    expect(duplicates.map((d) => d.name).sort()).toEqual(['First', 'Second']);
    expect(await targetsOf(survivor)).toEqual(['c_api', 'd_shared', 'k_waf']);
    const copy = issue.links.find((l) => l.targetId === 'd_shared')!;
    expect(copy.id).not.toBe(made.id);
    expect({ ...copy, id: made.id }).toEqual(made);
    expect(copy.linkedBy).toBe(ACTOR);
    expect([...copy.modelIds].sort()).toEqual(['m1', 'm2']);
    expect(await entriesOf(survivor, 'duplicates')).toMatchObject([{ items: ['First', 'Second'] }]);
  });

  const bindToM2 = () => run(driver, "MATCH (m:Model {id: 'm2'}), (a:Analysis {id: 'a_one'}) CREATE (m)-[:ANALYZED_BY]->(a)");
  const modelsOf = async (id: string) => (await issueOf(id)).links.map((l) => [l.targetId, [...l.modelIds].sort()]);

  it('a link the one that stays has already gains the models it lacks, so it does not go with the first one', async () => {
    await run(driver, "MATCH (c:Component {id: 'c_api'}) CREATE (c)-[:ANALYZED_BY]->(:Analysis {id: 'a_one', name: 'One'})");
    const survivor = await h.create({ targetIds: ['a_one'] });
    await bindToM2();
    const id = await h.create({ targetIds: ['a_one'] });
    expect(await modelsOf(survivor)).toEqual([['a_one', ['m1']]]);

    expect(await close(survivor, [[id, 0]])).toBe(true);
    expect(await modelsOf(survivor)).toEqual([['a_one', ['m1', 'm2']]]);
    await run(driver, "MATCH (a:Analysis {id: 'a_one'}) DETACH DELETE a");
    await h.deleteModel('m1');
    expect(await issueOf(survivor)).toMatchObject({ status: 'open', models: [{ id: 'm2' }] });
  });

  it('a copied link is in the models of every duplicate that has it, under the first one made', async () => {
    await run(driver, "MATCH (c:Component {id: 'c_api'}) CREATE (c)-[:ANALYZED_BY]->(:Analysis {id: 'a_one', name: 'One'})");
    const [survivor, first] = [await h.create(), await h.create({ targetIds: ['a_one'] })];
    await bindToM2();
    const second = await h.create({ targetIds: ['a_one'] });
    expect(await close(survivor, [[second, 0], [first, 0]])).toBe(true);
    expect(await modelsOf(survivor)).toEqual([['a_one', ['m1', 'm2']]]);
    expect((await issueOf(survivor)).links[0].linkedAt).toBe((await issueOf(first)).links[0].linkedAt);
  });

  it('a call that only adds models is a change, stamped on the one that stays; the next is none', async () => {
    const [survivor, id] = [await h.create({ targetIds: ['c_api'] }), await h.create({ targetIds: ['c_api'] })];
    expect(await close(survivor, [[id, 0]])).toBe(true);
    await run(driver, "MATCH (:Issue {id: $id})-[:HAS_LINK]->(l:IssueLink), (m:Model {id: 'm2'}) CREATE (l)-[:IN_MODEL]->(m)", { id });
    expect(await close(survivor, [[id, 1]], OTHER_CTX)).toBe(true);
    const read = await h.detail(survivor);
    expect(read!.issue).toMatchObject({ updatedBy: OTHER_CTX.user.sub, rev: 0 });
    expect([...read!.issue.links[0].modelIds].sort()).toEqual(['m1', 'm2']);
    expect(await issueOf(id)).toMatchObject({ rev: 1 });
    expect(await close(survivor, [[id, 1]])).toBe(true);
    expect(await h.detail(survivor)).toEqual(read);
  });

  it('a link whose target is gone is copied under the name it had', async () => {
    const [survivor, id] = [await h.create(), await h.create({ targetIds: ['k_waf'] })];
    await run(driver, "MATCH (k:Control {id: 'k_waf'}) DETACH DELETE k");
    expect(await close(survivor, [[id, 0]])).toBe(true);
    expect((await issueOf(survivor)).links).toMatchObject([{ targetId: 'k_waf', name: 'WAF', state: 'gone' }]);
  });

  it('an issue moves from the one it duplicated to the new one; the same call again changes nothing', async () => {
    const [before, after, id] = [await h.create({ name: 'Before' }), await h.create({ name: 'After' }), await h.create()];
    expect(await close(before, [[id, 0]])).toBe(true);
    expect(await close(after, [[id, 1]])).toBe(true);
    expect((await issueOf(id)).duplicateOf).toEqual({ id: after, name: 'After' });
    expect((await h.detail(before))!.duplicates).toEqual([]);
    expect(await count('(:Issue)-[:DUPLICATE_OF]->(:Issue)')).toBe(1);
    const read = await h.detail(id);
    expect(await close(after, [[id, 2]])).toBe(true);
    expect(await h.detail(id)).toEqual(read);
    expect(await entriesOf(after, 'duplicates')).toHaveLength(1);
  });

  it('is all or nothing: a stale revision or an unknown issue answers false', async () => {
    const [survivor, id, other] = [await h.create(), await h.create({ targetIds: ['c_api'] }), await h.create()];
    expect(await close(survivor, [[id, 0], [other, 7]])).toBe(false);
    expect(await close(survivor, [[id, 0], ['nope', 0]])).toBe(false);
    expect(await issueOf(id)).toMatchObject({ status: 'open', rev: 0 });
    expect(await targetsOf(survivor)).toEqual([]);
  });

  it('refuses one to stay that does not exist, is in the list or is a duplicate itself', async () => {
    const [survivor, id, third] = [await h.create(), await h.create(), await h.create()];
    expect(await refusalCode(close('nope', [[id, 0]]))).toBe('ISSUE_DUPLICATE_INVALID');
    expect(await refusalCode(close(id, [[id, 0]]))).toBe('ISSUE_DUPLICATE_INVALID');
    expect(await close(survivor, [[third, 0]])).toBe(true);
    expect(await refusalCode(close(third, [[id, 0]]))).toBe('ISSUE_DUPLICATE_INVALID');
    expect(await issueOf(id)).toMatchObject({ status: 'open', rev: 0 });
  });

  it('refuses the whole call when the one that stays would hold more than 256 links', async () => {
    const [survivor, id] = [await h.create(), await h.create({ targetIds: ['c_api'] })];
    await run(
      driver,
      `MATCH (i:Issue {id: $survivor}) UNWIND range(1, 256) AS n
       CREATE (i)-[:HAS_LINK]->(:IssueLink {id: 'l' + toString(n), kind: 'control', targetId: 't' + toString(n), name: 'gone', linkedAt: '2020'})`,
      { survivor },
    );
    expect(await refusalCode(close(survivor, [[id, 0]]))).toBe('ISSUE_INPUT_INVALID');
    expect(await issueOf(id)).toMatchObject({ status: 'open', rev: 0 });
    await run(driver, "MATCH (l:IssueLink {id: 'l256'}) DETACH DELETE l");
    expect(await close(survivor, [[id, 0]])).toBe(true);
    expect((await issueOf(survivor)).links).toHaveLength(256);
  });
});

describe('deleting an issue', () => {
  it('takes its links and its log, leaves what it was linked to, and is logged without its text', async () => {
    const other = await h.create({ name: 'Other', targetIds: ['c_api'] });
    const id = await h.create({ name: 'Private name', targetIds: ['c_api', 'k_waf'] });
    expect(await close(id, [[other, 0]])).toBe(true);
    expect(await h.mutate('issueDelete', { id, expectedRev: 4 })).toBe(false);
    expect(await exists(id)).toBe(true);

    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    log.mockClear();
    expect(await h.mutate('issueDelete', { id, expectedRev: 0 })).toBe(true);
    expect(log.mock.calls).toEqual([['Issue deleted', { actor: ACTOR, issueId: id }]]);
    expect(await exists(id)).toBe(false);
    expect(await orphans()).toBe(0);
    expect(await count("(:Component {id: 'c_api'})")).toBe(1);
    expect(await count("(:Control {id: 'k_waf'})")).toBe(1);
    expect(await issueOf(other)).toMatchObject({ status: 'closed', duplicateOf: { id: null, name: 'Private name' }, links: { length: 1 } });
    expect(await h.mutate('issueDelete', { id, expectedRev: 0 })).toBe(false);
  });
});

describe('deleting a model', () => {
  it('takes the issues of this model alone, as counted before, and says what it deleted', async () => {
    const alone = await h.create({ targetIds: ['c_api', 'x_tls', 'r_1', 'm1'] });
    const withControl = await h.create({ targetIds: ['c_db', 'k_waf'] });
    const finished = await h.create({ targetIds: ['f_sql'] });
    const both = await h.create({ targetIds: ['c_api', 'c_ledger'] });
    const shared = await h.create({ targetIds: ['d_shared'] });
    const noModel = await h.create({ targetIds: ['k_waf'] });
    const noLink = await h.create();
    expect(await close(alone, [[finished, 0]])).toBe(true);

    expect(await h.deleteCount('m1')).toEqual({ total: 3, unfinished: 2 });
    expect(await h.deleteCount('m2')).toEqual({ total: 0, unfinished: 0 });
    expect(await h.deleteCount('nope')).toEqual({ total: 0, unfinished: 0 });
    const before = await snapshot();
    const stats = await h.deleteModel('m1');
    const after = await snapshot();
    expect(stats).toEqual({ nodesDeleted: before.nodes - after.nodes, relationshipsDeleted: before.edges - after.edges });
    for (const id of [alone, withControl, finished]) expect(await exists(id)).toBe(false);
    for (const id of [both, shared, noModel, noLink]) expect(await exists(id)).toBe(true);
    expect((await issueOf(both)).models.map((m) => m.id)).toEqual(['m2']);
    expect(await count("(:Control {id: 'k_waf'})")).toBe(1);
    expect(await orphans()).toBe(0);
  });

  it('keeps an issue whose analysis was bound to a second model after it was linked', async () => {
    await run(driver, "MATCH (c:Component {id: 'c_api'}) CREATE (c)-[:ANALYZED_BY]->(:Analysis {id: 'a_one', name: 'One'})");
    const id = await h.create({ targetIds: ['a_one'] });
    expect((await issueOf(id)).links[0].modelIds).toEqual(['m1']);
    expect(await h.deleteCount('m1')).toEqual({ total: 1, unfinished: 1 });
    await run(driver, "MATCH (c:Component {id: 'c_ledger'}), (a:Analysis {id: 'a_one'}) CREATE (c)-[:ANALYZED_BY]->(a)");
    expect(await h.deleteCount('m1')).toEqual({ total: 0, unfinished: 0 });
    await h.deleteModel('m1');
    expect(await exists(id)).toBe(true);
  });

  it('keeps an issue whose link is recorded in a second model its target has left', async () => {
    const id = await h.create({ targetIds: ['d_shared'] });
    await run(driver, "MATCH (:Component {id: 'c_ledger'})-[e:HANDLES]->(:Data {id: 'd_shared'}) DELETE e");
    expect(await h.deleteCount('m1')).toEqual({ total: 0, unfinished: 0 });
    await h.deleteModel('m1');
    expect(await exists(id)).toBe(true);
  });

  it('never touches an issue of the older shape', async () => {
    await run(driver, "MATCH (c:Component {id: 'c_api'}) CREATE (c)-[:HAS_ISSUE]->(:Issue {id: 'old', name: 'Old'})");
    await h.deleteModel('m1');
    expect(await count("(:Issue {id: 'old'})")).toBe(1);
  });
});

describe('deleting an issue class with its issues', () => {
  const deleteClass = (cascade: boolean) => h.deleteClass('ic', 'IssueClass', cascade);

  beforeEach(async () => {
    await run(driver, "MATCH (c:IssueClass {id: 'ic'}) CREATE (:Module {name: 'mod'})-[:HAS_ORPHANED_CLASS]->(c), (:IssueClass {id: 'other', name: 'Other'})");
  });

  it('leaves no link or log entry behind, and the issues of another class alone', async () => {
    await h.create({ targetIds: ['c_api', 'd_shared', 'k_waf'] });
    await h.create();
    await run(driver, "MATCH (c:IssueClass {id: 'ic'}) CREATE (:Issue {id: 'old', name: 'Old'})-[:IS_INSTANCE_OF]->(c)");
    const kept = await h.create({ classId: 'other', targetIds: ['c_api'] });
    await expect(deleteClass(false)).rejects.toThrow(/Refusing to delete/);
    expect(await deleteClass(true)).toBe(true);
    expect(await count("(:IssueClass {id: 'ic'})")).toBe(0);
    expect((await run(driver, 'MATCH (i:Issue) RETURN collect(i.id) AS ids'))[0].ids).toEqual([kept]);
    expect((await issueOf(kept)).links).toHaveLength(1);
    expect(await orphans()).toBe(0);
  });

  it('refuses a class that is active, and one it does not know', async () => {
    await run(driver, "MATCH (c:IssueClass {id: 'other'}), (m:Module {name: 'mod'}) CREATE (m)-[:HAS_CLASS]->(c)");
    await expect(h.deleteClass('other', 'IssueClass', true)).rejects.toThrow(/is currently active \(HAS_CLASS\)/);
    await expect(h.deleteClass('nope', 'IssueClass', true)).rejects.toThrow('No orphaned IssueClass with id "nope" found');
    expect(await count("(:IssueClass {id: 'other'})")).toBe(1);
  });

  it('takes the other edges of the class with it, and leaves what they lead to', async () => {
    await run(driver, `MATCH (c:IssueClass {id: 'ic'}), (k:Countermeasure {id: 'cm_rule'}), (d:Data {id: 'd_shared'})
      CREATE (k)-[:IS_COUNTERMEASURE_OF]->(c), (c)-[:RELATED_TO]->(d), (c)-[:IS_INSTANCE_OF]->(d)`);
    expect(await deleteClass(false)).toBe(true);
    expect([await count("(:IssueClass {id: 'ic'})"), await count("(:Countermeasure {id: 'cm_rule'})"), await count("(:Data {id: 'd_shared'})")]).toEqual([0, 1, 1]);
  });

  it('a class without issues is deleted without cascade', async () => {
    expect(await deleteClass(false)).toBe(true);
    expect(await count("(:IssueClass {id: 'ic'})")).toBe(0);
  });

  it('the limit counts links and log entries: 1000 in all pass, 1001 do not', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    // The issue, its link and the two entries of its creation are four.
    await run(
      driver,
      `MATCH (i:Issue {id: $id}) UNWIND range(1, 997) AS n
       CREATE (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'e' + toString(n), kind: 'note', at: '2020', seq: n})`,
      { id },
    );
    await expect(deleteClass(true)).rejects.toThrow(/incident count \(1 plus 1000 links and log entries of the issues\) exceeds the hard limit/);
    expect(await count('(:IssueEntry)')).toBe(999);
    await run(driver, "MATCH (e:IssueEntry {id: 'e997'}) DETACH DELETE e");
    expect(await deleteClass(true)).toBe(true);
    expect(await count('(:IssueEntry)')).toBe(0);
  });
});
