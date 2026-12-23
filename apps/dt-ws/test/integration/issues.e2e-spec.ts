// The issue service against a real database (Memgraph or Neo4j, DT_TEST_ENGINE): links of every kind and the models
// each leads to, the live state of a link, edits and status changes, notes, and what the log records of each write.

import { Driver } from 'neo4j-driver';
import { GraphQLFieldResolver, GraphQLSchema, graphql } from 'graphql';
import { isExposureLinkSettled } from '../../src/gql/resolver-services/shared/issues/contract';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { dtCoreOperation } from './dt-core-source';
import { IssueHarness, OTHER_CTX, TEN_TARGETS, issueHarness, seedTargets } from './issue-harness';
import { buildProductionSchema } from './production-schema';
import { ACTOR, CTX, num, quietLogger, refusalCode, run } from './risk-register-harness';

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

const count = async (pattern: string) => num((await run(driver, `MATCH ${pattern} RETURN count(*) AS c`))[0].c);
const issueOf = async (id: string) => (await h.detail(id))!.issue;
const linkTo = async (id: string, targetId: string) => (await issueOf(id)).links.find((l) => l.targetId === targetId)!;
/** The log, oldest first, without ids and stamps. */
const logOf = async (id: string) =>
  (await h.detail(id))!.entries.reverse().map(({ kind, field, from, to, text, items }) => ({ kind, field, from, to, text, items }));
const entry = (kind: string, rest: Record<string, unknown> = {}) => ({ kind, field: null, from: null, to: null, text: null, items: [], ...rest });

describe('create', () => {
  it('writes the issue with a link of every kind, one model edge per distinct model, and its log', async () => {
    const id = await h.create({
      name: '  Replace the cipher ',
      severity: 'high',
      attributes: { cvssScore: 7.5, cveId: 'CVE-2026-1', tags: ['a', 'b'], known: true },
      targetIds: [...TEN_TARGETS, 'c_api'],
    });
    const issue = await issueOf(id);
    expect(issue).toMatchObject({
      name: 'Replace the cipher',
      severity: 'high',
      status: 'open',
      rev: 0,
      closeReason: null,
      issueClass: { id: 'ic', name: 'Vulnerability' },
      attributes: { cvssScore: 7.5, cveId: 'CVE-2026-1', tags: ['a', 'b'], known: true },
      models: [{ id: 'm1', name: 'Cloud Shop' }, { id: 'm2', name: 'Payments' }],
      noteCount: 0,
      duplicateOf: null,
      createdBy: ACTOR,
      updatedBy: ACTOR,
    });
    expect(issue.createdAt).toBe(issue.updatedAt);
    const links = Object.fromEntries(issue.links.map((l) => [l.kind, [l.targetId, l.name, l.parentKind, l.parentId, l.parentName, l.modelIds, l.state]]));
    expect(links).toEqual({
      exposure: ['x_tls', 'Weak TLS', 'component', 'c_api', 'Order service', ['m1'], 'present'],
      risk: ['r_1', 'CS-1: a request is replayed', null, null, null, ['m1'], 'open'],
      component: ['c_api', 'Order service', null, null, null, ['m1'], 'present'],
      data_flow: ['f_sql', 'SQL', null, null, null, ['m1'], 'present'],
      boundary: ['b_inner', 'Private network', null, null, null, ['m1'], 'present'],
      data: ['d_shared', 'Order', null, null, null, ['m1', 'm2'], 'present'],
      control: ['k_waf', 'WAF', null, null, null, [], 'present'],
      countermeasure: ['cm_rule', 'Block rule', 'control', 'k_waf', 'WAF', [], 'present'],
      analysis: ['a_two', 'Threat report', 'model', 'm2', 'Payments', ['m1', 'm2'], 'present'],
      model: ['m1', 'Cloud Shop', null, null, null, ['m1'], 'present'],
    });
    // d_shared reaches m1 by three routes, and still has one edge to it.
    expect(await count('(:IssueLink)-[:IN_MODEL]->(:Model)')).toBe(10);
    expect(await logOf(id)).toEqual([entry('created'), entry('linked', { items: expect.arrayContaining(['Weak TLS', 'WAF']) })]);
    expect((await h.detail(id))!.entries[0].items).toHaveLength(10);
  });

  it('without a target belongs to no model, and is listed all the same', async () => {
    const id = await h.create();
    expect(await issueOf(id)).toMatchObject({ models: [], links: [], severity: null, attributes: null });
    expect((await h.list()).issues.map((i) => i.id)).toEqual([id]);
    expect((await h.list('m1')).issues).toEqual([]);
  });

  it.each([
    ['an unknown target', { targetIds: ['c_api', 'nope'] }, 'ISSUE_TARGET_NOT_FOUND'],
    ['an unknown class', { classId: 'nope', targetIds: ['c_api'] }, 'ISSUE_CLASS_NOT_FOUND'],
    ['too many targets', { targetIds: Array.from({ length: 257 }, (_, i) => `t${i}`) }, 'ISSUE_INPUT_INVALID'],
  ])('%s refuses the whole create', async (_name, input, code) => {
    expect(await refusalCode(h.create(input))).toBe(code);
    expect(await count('(i:Issue)')).toBe(0);
    expect(await count('(l:IssueLink)')).toBe(0);
  });
});

describe('link targets', () => {
  it('gives what each id names, in the order given, and leaves out what names nothing', async () => {
    const targets = await h.targets(['a_countermeasure', 'nope', 'a_control', 'a_exposure', 'x_model', 'a_exposure']);
    const models = [{ id: 'm1', name: 'Cloud Shop' }];
    expect(targets).toEqual([
      { id: 'a_countermeasure', kind: 'analysis', name: 'Rule review', parentKind: 'countermeasure', parentId: 'cm_rule', parentName: 'Block rule', score: null, models: [] },
      { id: 'a_control', kind: 'analysis', name: 'Control review', parentKind: 'control', parentId: 'k_waf', parentName: 'WAF', score: null, models: [] },
      { id: 'a_exposure', kind: 'analysis', name: 'Finding review', parentKind: 'exposure', parentId: 'x_tls', parentName: 'Weak TLS', score: null, models },
      { id: 'x_model', kind: 'exposure', name: 'No review', parentKind: 'model', parentId: 'm1', parentName: 'Cloud Shop', score: null, models },
    ]);
    expect(await h.targets([])).toEqual([]);
  });

  it('gives the score of an exposure, and of no other kind', async () => {
    await run(driver, "MATCH (x:Exposure {id: 'x_tls'}), (c:Component {id: 'c_api'}) SET x.score = 7.5, c.score = 3");
    await run(driver, "MATCH (x:Exposure {id: 'x_model'}) SET x.score = 4");
    expect((await h.targets(['x_tls', 'x_model', 'c_api'])).map((t) => t.score)).toEqual([7.5, 4, null]);
    const id = await h.create({ targetIds: ['x_tls'] });
    expect((await run(driver, 'MATCH (:Issue {id: $id})-[:HAS_LINK]->(l) RETURN keys(l) AS k', { id }))[0].k).not.toContain('score');
  });

  it('a name of any length is cut to 200 characters, wherever it is read', async () => {
    const long = 'n'.repeat(5000);
    const cut = 'n'.repeat(200);
    await run(
      driver,
      `MATCH (x:Exposure {id: 'x_tls'}), (c:Component {id: 'c_api'}), (r:AnalyzedRisk {riskId: 'r_1'}), (m:Model {id: 'm1'}), (k:IssueClass {id: 'ic'})
       SET x.name = $long, c.name = $long, r.eventText = $long, m.name = $long, k.name = $long`,
      { long },
    );
    const [target] = await h.targets(['x_tls']);
    expect([target.name, target.parentName, target.models[0].name]).toEqual([cut, cut, cut]);
    const id = await h.create({ targetIds: ['x_tls', 'r_1'] });
    const issue = await issueOf(id);
    expect([issue.issueClass.name, issue.models[0].name, ...issue.links.map((l) => l.name.length)]).toEqual([cut, cut, 200, 200]);
    expect((await h.list()).issues[0]).toEqual(issue);
    await run(driver, "MATCH (n) WHERE n.id IN ['x_tls', 'ic'] DETACH DELETE n");
    const after = await issueOf(id);
    expect(after.issueClass).toEqual({ id: null, name: cut });
    expect(after.links.find((l) => l.kind === 'exposure')).toMatchObject({ state: 'gone', name: cut, parentName: cut });
  });

  it('an exposure whose element is gone names nothing to link', async () => {
    await run(driver, "MATCH (c:Component {id: 'c_api'}) DETACH DELETE c");
    expect(await h.targets(['x_tls'])).toEqual([]);
  });
});

describe('the live state of a link', () => {
  const dispose = (kind: string | null, stale = false) =>
    run(
      driver,
      `MATCH (x:Exposure {id: 'x_tls'})
       SET x.dispositionKind = $kind, x.dispositionedBy = 'carol', x.dispositionedAt = '2026-12-01T10:00:00.000Z', x.dispositionStale = $stale`,
      { kind, stale },
    );

  it.each([
    [null, false, 'present', false],
    ['AFFIRMED', false, 'present', false],
    ['SUPERSEDED', false, 'superseded', false],
    ['NOT_APPLICABLE', false, 'dispositioned', true],
    ['FALSE_POSITIVE', false, 'dispositioned', true],
    ['COMPENSATING_CONTROL', false, 'dispositioned', true],
    ['RISK_ACCEPTED', false, 'dispositioned', true],
    ['RISK_ACCEPTED', true, 'dispositioned', false],
  ])('an exposure disposed %s (outdated: %s) reads %s, settled: %s', async (kind, stale, state, settled) => {
    const id = await h.create({ targetIds: ['x_tls'] });
    await dispose(kind, stale);
    const link = await linkTo(id, 'x_tls');
    expect(link).toMatchObject({ state, dispositionKind: kind, dispositionedBy: kind && 'carol', needsReview: kind !== null && stale });
    expect(link.dispositionedAt).toBe(kind && '2026-12-01T10:00:00.000Z');
    expect(isExposureLinkSettled(link)).toBe(settled);
  });

  it('a deleted target is gone under the name it had, and a present one shows its current name', async () => {
    const id = await h.create({ targetIds: ['x_tls', 'c_db'] });
    await run(driver, "MATCH (x:Exposure {id: 'x_tls'}) DETACH DELETE x");
    await run(driver, "MATCH (c:Component {id: 'c_db'}) SET c.name = 'Orders (replica)'");
    const gone = await linkTo(id, 'x_tls');
    expect(gone).toMatchObject({ state: 'gone', name: 'Weak TLS', parentName: 'Order service', modelIds: ['m1'], dispositionKind: null });
    expect(isExposureLinkSettled(gone)).toBe(true);
    expect(await linkTo(id, 'c_db')).toMatchObject({ state: 'present', name: 'Orders (replica)' });
    expect((await h.list('m1')).issues.map((i) => i.id)).toEqual([id]);
  });

  it('an exposure whose element is gone is gone too', async () => {
    const id = await h.create({ targetIds: ['x_tls'] });
    await run(driver, "MATCH (c:Component {id: 'c_api'}) DETACH DELETE c");
    expect(await count("(:Exposure {id: 'x_tls'})")).toBe(1);
    expect(await linkTo(id, 'x_tls')).toMatchObject({ state: 'gone', name: 'Weak TLS' });
  });

  it('a risk reads open or closed with its treatment, then gone', async () => {
    const id = await h.create({ targetIds: ['r_1'] });
    expect(await linkTo(id, 'r_1')).toMatchObject({ state: 'open', treatment: 'mitigate' });
    await run(driver, "MATCH (r:AnalyzedRisk {riskId: 'r_1'}) SET r.status = 'closed', r.treatment = 'accept'");
    expect(await linkTo(id, 'r_1')).toMatchObject({ state: 'closed', treatment: 'accept' });
    await run(driver, "MATCH (r:AnalyzedRisk {riskId: 'r_1'}) DETACH DELETE r");
    expect(await linkTo(id, 'r_1')).toMatchObject({ state: 'gone', treatment: null, name: 'CS-1: a request is replayed' });
  });

  it('a class that is gone leaves its name, and the issue readable', async () => {
    const id = await h.create();
    await run(driver, "MATCH (c:IssueClass {id: 'ic'}) DETACH DELETE c");
    expect(await issueOf(id)).toMatchObject({ issueClass: { id: null, name: 'Vulnerability' } });
    expect((await h.list()).issues).toHaveLength(1);
  });

  it('a model that is gone leaves the issue without it', async () => {
    const id = await h.create({ targetIds: ['a_two'] });
    await run(driver, "MATCH (m:Model {id: 'm2'}) DETACH DELETE m");
    expect((await issueOf(id)).models).toEqual([{ id: 'm1', name: 'Cloud Shop' }]);
  });
});

describe('update', () => {
  it('writes the changed fields, raises the revision once and logs them by kind', async () => {
    const id = await h.create({ severity: 'low', owner: 'Ann' });
    const input = { name: 'Renamed', description: 'secret old text', severity: 'high', owner: null, dueDate: '2027-01-31', externalUrl: 'https://tracker.example/1' };
    expect(await h.mutate('issueUpdate', { id, expectedRev: 0, input }, OTHER_CTX)).toBe(true);
    expect(await issueOf(id)).toMatchObject({ ...input, rev: 1, createdBy: ACTOR, updatedBy: 'bob@example.com' });
    expect((await logOf(id)).slice(1)).toEqual([
      entry('changed', { field: 'severity', from: 'low', to: 'high' }),
      entry('changed', { field: 'owner', from: 'Ann' }),
      entry('changed', { field: 'dueDate', to: '2027-01-31' }),
      entry('edited', { items: ['name', 'description', 'externalUrl'] }),
    ]);
  });

  it('changes the attributes, and clears what is given as null', async () => {
    const set = { severity: 'high', dueDate: '2027-01-31', externalUrl: 'https://tracker.example/1', attributes: { cvssScore: 7.5 } };
    const id = await h.create(set);
    const update = async (expectedRev: number, input: Record<string, unknown>) => {
      const before = (await logOf(id)).length;
      expect(await h.mutate('issueUpdate', { id, expectedRev, input })).toBe(true);
      return (await logOf(id)).slice(before);
    };
    expect(await update(0, { attributes: { cveId: 'CVE-2026-1' } })).toEqual([entry('edited', { items: ['attributes'] })]);
    expect(await issueOf(id)).toMatchObject({ ...set, attributes: { cveId: 'CVE-2026-1' }, rev: 1 });
    expect(await update(1, { severity: null })).toEqual([entry('changed', { field: 'severity', from: 'high' })]);
    expect(await update(2, { dueDate: null })).toEqual([entry('changed', { field: 'dueDate', from: '2027-01-31' })]);
    expect(await update(3, { externalUrl: null })).toEqual([entry('edited', { items: ['externalUrl'] })]);
    expect(await update(4, { attributes: null })).toEqual([entry('edited', { items: ['attributes'] })]);
    expect(await issueOf(id)).toMatchObject({ severity: null, dueDate: null, externalUrl: null, attributes: null, rev: 5 });
  });

  it('a stale revision and an unknown id answer false and write nothing', async () => {
    const id = await h.create();
    expect(await h.mutate('issueUpdate', { id, expectedRev: 1, input: { name: 'x' } })).toBe(false);
    expect(await h.mutate('issueUpdate', { id: 'nope', expectedRev: 0, input: { name: 'x' } })).toBe(false);
    expect(await issueOf(id)).toMatchObject({ name: 'An issue', rev: 0 });
  });

  it('an edit that changes nothing answers true and leaves no trace', async () => {
    const id = await h.create({ owner: 'Ann', attributes: { b: 1, a: [2] } });
    const before = await h.detail(id);
    expect(await h.mutate('issueUpdate', { id, expectedRev: 0, input: { owner: 'Ann', description: null, attributes: { a: [2], b: 1 } } }, OTHER_CTX)).toBe(true);
    expect(await h.detail(id)).toEqual(before);
  });
});

describe('setStatus', () => {
  const set = (id: string, expectedRev: number, rest: Record<string, unknown>) => h.mutate('issueSetStatus', { id, expectedRev, ...rest });

  it('replaces the reason and the note on every move, and stamps a closing', async () => {
    const id = await h.create();
    expect(await set(id, 0, { status: 'on_hold', note: 'waiting for the vendor' })).toBe(true);
    expect(await issueOf(id)).toMatchObject({ status: 'on_hold', statusNote: 'waiting for the vendor', closedBy: null });
    expect(await set(id, 1, { status: 'closed', closeReason: 'wont_do', note: 'retired next month' })).toBe(true);
    expect(await issueOf(id)).toMatchObject({ status: 'closed', closeReason: 'wont_do', statusNote: 'retired next month', closedBy: ACTOR, closedAt: expect.any(String) });
    expect(await set(id, 2, { status: 'open' })).toBe(true);
    expect(await issueOf(id)).toMatchObject({ status: 'open', closeReason: null, statusNote: null, closedBy: null, closedAt: null, rev: 3 });
    expect((await logOf(id)).slice(1)).toEqual([
      entry('status', { from: 'open', to: 'on_hold', text: 'waiting for the vendor' }),
      entry('status', { from: 'on_hold', to: 'closed', field: 'wont_do', text: 'retired next month' }),
      entry('status', { from: 'closed', to: 'open' }),
    ]);
  });

  it('a stale revision answers false; the same status, reason and note answer true and write nothing', async () => {
    const id = await h.create();
    expect(await set(id, 5, { status: 'in_progress' })).toBe(false);
    const before = await h.detail(id);
    expect(await set(id, 0, { status: 'open' })).toBe(true);
    expect(await h.detail(id)).toEqual(before);
  });

  it('another note on a closed issue keeps who closed it and when; another reason does not', async () => {
    const id = await h.create();
    const setAs = (context: unknown, expectedRev: number, closeReason: string, note: string) =>
      h.mutate('issueSetStatus', { id, expectedRev, status: 'closed', closeReason, note }, context);
    expect(await setAs(CTX, 0, 'fixed', 'first')).toBe(true);
    const { closedAt } = await issueOf(id);
    expect(await setAs(OTHER_CTX, 1, 'fixed', 'second')).toBe(true);
    expect(await issueOf(id)).toMatchObject({ statusNote: 'second', closedBy: ACTOR, closedAt, updatedBy: 'bob@example.com', rev: 2 });
    expect(await setAs(OTHER_CTX, 2, 'wont_do', 'second')).toBe(true);
    const last = await issueOf(id);
    expect(last).toMatchObject({ closeReason: 'wont_do', closedBy: 'bob@example.com', closedAt: last.updatedAt, rev: 3 });
    expect(last.closedAt! > closedAt!).toBe(true);
    expect((await logOf(id)).slice(2)).toEqual([
      entry('status', { from: 'closed', to: 'closed', field: 'fixed', text: 'second' }),
      entry('status', { from: 'closed', to: 'closed', field: 'wont_do', text: 'second' }),
    ]);
  });

  it('an issue closed as a duplicate reads its survivor, and stops being one', async () => {
    const [survivor, id] = [await h.create({ name: 'Stays' }), await h.create({ name: 'Copy' })];
    await run(
      driver,
      `MATCH (i:Issue {id: $id}), (s:Issue {id: $survivor}) CREATE (i)-[:DUPLICATE_OF]->(s)
       SET i.status = 'closed', i.closeReason = 'duplicate', i.duplicateOfName = s.name, i.rev = 1`,
      { id, survivor },
    );
    expect((await issueOf(id)).duplicateOf).toEqual({ id: survivor, name: 'Stays' });
    expect((await h.detail(survivor))!.duplicates).toEqual([{ id, name: 'Copy' }]);
    expect(await set(id, 1, { status: 'closed', closeReason: 'fixed' })).toBe(true);
    expect(await issueOf(id)).toMatchObject({ duplicateOf: null, closeReason: 'fixed', rev: 2 });
    expect((await h.detail(survivor))!.duplicates).toEqual([]);
    expect((await issueOf(survivor)).rev).toBe(0);
  });

  it('a survivor that is gone leaves its name', async () => {
    const id = await h.create();
    await run(driver, "MATCH (i:Issue {id: $id}) SET i.status = 'closed', i.closeReason = 'duplicate', i.duplicateOfName = 'Stayed'", { id });
    expect((await issueOf(id)).duplicateOf).toEqual({ id: null, name: 'Stayed' });
  });
});

describe('link and unlink', () => {
  it('links what is not linked yet, without raising the revision', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    expect(await h.mutate('issueLink', { id, targetIds: ['c_api', 'c_db', 'd_shared'] }, OTHER_CTX)).toBe(true);
    const issue = await issueOf(id);
    expect(issue).toMatchObject({ rev: 0, updatedBy: 'bob@example.com' });
    expect(issue.links.map((l) => [l.targetId, l.linkedBy])).toEqual(
      expect.arrayContaining([['c_api', ACTOR], ['c_db', 'bob@example.com'], ['d_shared', 'bob@example.com']]),
    );
    expect(issue.links).toHaveLength(3);
    expect((await logOf(id)).slice(2)).toEqual([entry('linked', { items: ['Order database', 'Order'] })]);
  });

  it('linking a linked target again changes nothing, also once it is gone', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    const before = await h.detail(id);
    expect(await h.mutate('issueLink', { id, targetIds: ['c_api'] }, OTHER_CTX)).toBe(true);
    expect(await h.detail(id)).toEqual(before);
    await run(driver, "MATCH (c:Component {id: 'c_api'}) DETACH DELETE c");
    expect(await h.mutate('issueLink', { id, targetIds: ['c_api'] })).toBe(true);
  });

  it('refuses an unknown target and a link past the cap, and answers false for an unknown issue', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    expect(await refusalCode(h.mutate('issueLink', { id, targetIds: ['c_db', 'nope'] }))).toBe('ISSUE_TARGET_NOT_FOUND');
    expect(await h.mutate('issueLink', { id: 'nope', targetIds: ['c_db'] })).toBe(false);
    await run(driver, "MATCH (i:Issue {id: $id}) UNWIND range(1, 255) AS n CREATE (i)-[:HAS_LINK]->(:IssueLink {id: 'l' + toString(n), kind: 'component', targetId: 't' + toString(n)})", { id });
    expect(await refusalCode(h.mutate('issueLink', { id, targetIds: ['c_db'] }))).toBe('ISSUE_INPUT_INVALID');
    expect(await count('(l:IssueLink)')).toBe(256);
  });

  it('unlinks by link id, and only a link of that issue', async () => {
    const id = await h.create({ targetIds: ['c_api', 'a_two'] });
    const other = await h.create();
    const link = await linkTo(id, 'a_two');
    expect(await h.mutate('issueUnlink', { id: other, linkId: link.id })).toBe(false);
    expect(await h.mutate('issueUnlink', { id, linkId: link.id }, OTHER_CTX)).toBe(true);
    expect(await h.mutate('issueUnlink', { id, linkId: link.id })).toBe(false);
    expect(await issueOf(id)).toMatchObject({ models: [{ id: 'm1', name: 'Cloud Shop' }], rev: 0, updatedBy: 'bob@example.com' });
    expect((await logOf(id)).slice(2)).toEqual([entry('unlinked', { items: ['Threat report'] })]);
  });
});

describe('unlinking what changed since', () => {
  /** Unlinks the one link of the issue and gives what the log says was removed. */
  const unlinkOnly = async (id: string) => {
    expect(await h.mutate('issueUnlink', { id, linkId: (await issueOf(id)).links[0].id })).toBe(true);
    expect((await issueOf(id)).links).toEqual([]);
    expect(await count('(l:IssueLink)')).toBe(0);
    return (await logOf(id)).slice(-1);
  };

  it('a target that was renamed is logged by its current name', async () => {
    const id = await h.create({ targetIds: ['c_db'] });
    await run(driver, "MATCH (c:Component {id: 'c_db'}) SET c.name = 'Orders (replica)'");
    expect(await unlinkOnly(id)).toEqual([entry('unlinked', { items: ['Orders (replica)'] })]);
  });

  it('a target that was deleted, or an exposure whose element was, by the name it had', async () => {
    const id = await h.create({ targetIds: ['c_db'] });
    await run(driver, "MATCH (c:Component {id: 'c_db'}) DETACH DELETE c");
    expect(await unlinkOnly(id)).toEqual([entry('unlinked', { items: ['Order database'] })]);
    const other = await h.create({ targetIds: ['x_tls'] });
    await run(driver, "MATCH (x:Exposure {id: 'x_tls'}) SET x.name = 'Renamed' WITH x MATCH (c:Component {id: 'c_api'}) DETACH DELETE c");
    expect(await unlinkOnly(other)).toEqual([entry('unlinked', { items: ['Weak TLS'] })]);
  });

  it('a target whose model was deleted is unlinked all the same', async () => {
    const id = await h.create({ targetIds: ['c_api'] });
    await run(driver, "MATCH (m:Model {id: 'm1'}) DETACH DELETE m");
    expect(await unlinkOnly(id)).toEqual([entry('unlinked', { items: ['Order service'] })]);
  });
});

describe('notes', () => {
  it('adding, editing and deleting one stamps the issue', async () => {
    const id = await h.create();
    const stampedBy = async (write: () => Promise<unknown>) => {
      await run(driver, "MATCH (i:Issue {id: $id}) SET i.updatedBy = 'nobody', i.updatedAt = '2020-01-01T00:00:00.000Z'", { id });
      const answer = await write();
      const { updatedBy, updatedAt, rev } = await issueOf(id);
      expect({ updatedBy, rev, later: updatedAt > '2026' }).toEqual({ updatedBy: 'bob@example.com', rev: 0, later: true });
      return answer;
    };
    const entryId = await stampedBy(() => h.mutate('issueAddNote', { id, text: 'n' }, OTHER_CTX));
    expect(await stampedBy(() => h.mutate('issueUpdateNote', { id, entryId, text: 'm' }, OTHER_CTX))).toBe(true);
    expect(await stampedBy(() => h.mutate('issueDeleteNote', { id, entryId }, OTHER_CTX))).toBe(true);
  });

  it('are added, edited and deleted by their author only', async () => {
    const id = await h.create();
    const entryId = (await h.mutate('issueAddNote', { id, text: 'first' })) as string;
    expect(await issueOf(id)).toMatchObject({ noteCount: 1, rev: 0 });
    expect(await h.mutate('issueUpdateNote', { id, entryId, text: 'mine now' }, OTHER_CTX)).toBe(false);
    expect(await h.mutate('issueDeleteNote', { id, entryId }, OTHER_CTX)).toBe(false);
    expect(await h.mutate('issueUpdateNote', { id, entryId, text: 'first' })).toBe(true);
    expect((await h.detail(id))!.entries[0]).toMatchObject({ id: entryId, kind: 'note', text: 'first', by: ACTOR, editedAt: null });
    expect(await h.mutate('issueUpdateNote', { id, entryId, text: 'second' })).toBe(true);
    expect((await h.detail(id))!.entries[0]).toMatchObject({ text: 'second', editedAt: expect.any(String) });
    expect(await h.mutate('issueDeleteNote', { id, entryId })).toBe(true);
    expect(await h.mutate('issueDeleteNote', { id, entryId })).toBe(false);
    expect(await logOf(id)).toEqual([entry('created')]);
  });

  it('an automatic entry can be neither edited nor deleted, nor a note through another issue', async () => {
    const [id, other] = [await h.create(), await h.create()];
    const created = (await h.detail(id))!.entries[0].id;
    expect(await h.mutate('issueUpdateNote', { id, entryId: created, text: 'x' })).toBe(false);
    expect(await h.mutate('issueDeleteNote', { id, entryId: created })).toBe(false);
    const note = await h.mutate('issueAddNote', { id, text: 'n' });
    expect(await h.mutate('issueDeleteNote', { id: other, entryId: note })).toBe(false);
    expect(await h.mutate('issueAddNote', { id: 'nope', text: 'n' })).toBeNull();
  });

  it('are capped per issue', async () => {
    const id = await h.create();
    await run(driver, "MATCH (i:Issue {id: $id}) UNWIND range(1, 500) AS n CREATE (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'e' + toString(n), kind: 'note', at: '2020', seq: n})", { id });
    expect(await refusalCode(h.mutate('issueAddNote', { id, text: 'one more' }))).toBe('ISSUE_INPUT_INVALID');
  });

  it('the log read is capped at its newest entries', async () => {
    const id = await h.create();
    await run(driver, "MATCH (i:Issue {id: $id}) UNWIND range(1, 1000) AS n CREATE (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'e' + toString(n), kind: 'changed', by: 'a', at: '2020', seq: n})", { id });
    const { entries, entriesTruncated } = (await h.detail(id))!;
    expect(entries).toHaveLength(1000);
    expect(entriesTruncated).toBe(true);
    expect([entries[0].kind, entries[1].id, entries[999].id]).toEqual(['created', 'e1000', 'e2']);
  });
});

describe('issues of the older shape', () => {
  it('are neither listed, read nor changed', async () => {
    await run(driver, "MATCH (m:Model {id: 'm1'}) CREATE (m)-[:HAS_ISSUE]->(:Issue {id: 'old', name: 'Old', issueStatus: 'open'})");
    expect((await h.list()).issues).toEqual([]);
    expect(await h.detail('old')).toBeNull();
    expect(await h.mutate('issueUpdate', { id: 'old', expectedRev: 0, input: { name: 'x' } })).toBe(false);
    expect(await h.mutate('issueSetStatus', { id: 'old', expectedRev: 0, status: 'on_hold' })).toBe(false);
    expect(await h.mutate('issueLink', { id: 'old', targetIds: ['c_api'] })).toBe(false);
    expect(await h.mutate('issueAddNote', { id: 'old', text: 'n' })).toBeNull();
    expect((await run(driver, "MATCH (i:Issue {id: 'old'}) RETURN properties(i) AS p"))[0].p).toEqual({ id: 'old', name: 'Old', issueStatus: 'open' });
  });
});

describe('through the composed schema', () => {
  let schema: GraphQLSchema;
  beforeAll(async () => {
    schema = await buildProductionSchema('noauth');
  }, 60_000);

  it("dt-core's documents read back what they wrote", async () => {
    const resolvers = h.service.getResolvers() as Record<string, Record<string, GraphQLFieldResolver<unknown, unknown>>>;
    for (const [name, resolve] of Object.entries(resolvers.Query)) schema.getQueryType()!.getFields()[name].resolve = resolve;
    for (const [name, resolve] of Object.entries(resolvers.Mutation)) schema.getMutationType()!.getFields()[name].resolve = resolve;
    const send = async (document: string, variableValues: Record<string, unknown>) => {
      const result = await graphql({ schema, source: dtCoreOperation('dt-issues/dt-issues-gql.ts', document), variableValues, contextValue: CTX });
      expect(result.errors).toBeUndefined();
      return JSON.parse(JSON.stringify(result.data));
    };
    await run(driver, "MATCH (x:Exposure {id: 'x_tls'}) SET x.dispositionKind = 'AFFIRMED', x.dispositionedAt = '2026-12-01T10:00:00.000Z'");
    const input = { classId: 'ic', name: 'Through GraphQL', severity: 'medium', attributes: { n: 1 }, targetIds: TEN_TARGETS };
    const { issueCreate: id } = await send('ISSUE_CREATE', { input });
    expect(await send('ISSUE_SET_STATUS', { id, expectedRev: 0, status: 'closed', closeReason: 'fixed' })).toEqual({ issueSetStatus: true });
    expect((await send('ISSUE_DETAIL', { id })).issueDetail).toEqual(JSON.parse(JSON.stringify(await h.detail(id))));
    expect((await send('ISSUE_LIST', { modelId: 'm1' })).issueList).toEqual(JSON.parse(JSON.stringify(await h.list('m1'))));
    expect((await send('ISSUE_LINK_TARGETS', { ids: TEN_TARGETS })).issueLinkTargets).toHaveLength(10);
    // It is linked into both models, so it goes with neither.
    expect((await send('ISSUE_MODEL_DELETE_COUNT', { modelId: 'm1' })).issueModelDeleteCount).toEqual({ total: 0, unfinished: 0 });
    const { issueCreate: survivorId } = await send('ISSUE_CREATE', { input: { classId: 'ic', name: 'Stays' } });
    const duplicates = [{ id, expectedRev: 1 }];
    expect(await send('ISSUE_CLOSE_AS_DUPLICATES', { survivorId, duplicates })).toEqual({ issueCloseAsDuplicates: true });
    expect(await send('ISSUE_DELETE', { id, expectedRev: 2 })).toEqual({ issueDelete: true });
  });
});
