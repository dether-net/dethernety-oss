// The issue service's statements, and the order its writes send them in, through a recording fake session (the live
// specs under test/integration run them against both engines).

import neo4j from 'neo4j-driver';
import { writeLockClause } from '@dethernety/dt-module';
import { aggregationKeyViolations } from '@dethernety/dt-module/cypher-lint';
import * as statements from '../shared/issues/cypher';
import { ISSUE_LINK_KINDS } from '../shared/issues/contract';
import { deleteIssuesOfClass, deleteIssuesOnlyInModel } from '../shared/issues/delete';
import { IssueError, isLostRace, isNodeGone } from '../shared/issues/errors';
import { IssueStore } from '../shared/issues/store';

const { createLinksStatement, targetModelsStatement, targetOwnersStatement } = statements;
const ALL: string[] = [
  ...Object.values(statements).filter((v): v is string => typeof v === 'string'),
  ...ISSUE_LINK_KINDS.flatMap((kind) => [createLinksStatement(kind), targetModelsStatement(kind), targetOwnersStatement(kind)]).filter((s) => s !== null),
  ...statements.SWEPT_ISSUE_LABELS.flatMap((label) => [true, false].map((apply) => statements.sweepIssuesStatement(label, apply))),
];

describe('the statements', () => {
  it('have no aggregating column reading a variable its clause does not project', () => {
    expect(ALL.length).toBeGreaterThan(40);
    for (const cypher of ALL) expect(aggregationKeyViolations(cypher)).toEqual([]);
  });

  it('interpolate a label only for a kind of the closed list', () => {
    expect(Object.keys(statements.TARGET_LABELS).sort()).toEqual([...ISSUE_LINK_KINDS].sort());
    for (const bad of ['Component', 'x) DETACH DELETE (n', '', 'constructor', '__proto__']) {
      for (const build of [createLinksStatement, targetModelsStatement, targetOwnersStatement]) expect(() => build(bad)).toThrow(/not a link kind/);
    }
  });

  it('ask for a revision wherever they find an issue by its id, so none reaches an issue of the older shape', () => {
    const finding = ALL.filter((cypher) => /\(i:Issue \{id/.test(cypher));
    expect(finding.length).toBeGreaterThan(15);
    for (const cypher of [...finding, statements.LIST_ISSUES, statements.LIST_MODEL_ISSUES]) expect(cypher).toContain('i.rev IS NOT NULL');
  });

  it('sweep what the dry run counted: the two differ by the delete alone', () => {
    for (const label of statements.SWEPT_ISSUE_LABELS) {
      const [dry, applied] = [false, true].map((apply) => statements.sweepIssuesStatement(label, apply));
      expect(applied.replace('DETACH DELETE x', '')).toBe(dry);
      expect(dry).not.toMatch(/DELETE|SET|CREATE|MERGE/);
    }
  });

  it('lead from every kind to a model bound by its label, except a control and a countermeasure', () => {
    for (const kind of ISSUE_LINK_KINDS) {
      const cypher = targetModelsStatement(kind);
      if (['control', 'countermeasure', 'model'].includes(kind)) expect(cypher).toBeNull();
      else for (const line of cypher!.match(/OPTIONAL MATCH .*/g)!) expect(line).toMatch(/^OPTIONAL MATCH \(a\).*\(m:Model\)$/);
    }
    // The model, four element labels by seven routes, and an exposure by its eight.
    expect(targetModelsStatement('analysis')!.match(/OPTIONAL MATCH/g)).toHaveLength(16);
  });

  it('cap the issues before anything of them is expanded', () => {
    for (const cypher of [statements.LIST_ISSUES, statements.LIST_MODEL_ISSUES]) {
      expect(cypher.indexOf('LIMIT $limit')).toBeLessThan(cypher.indexOf('OPTIONAL MATCH'));
      expect(cypher).not.toMatch(/properties|LINKS_TO/);
      expect(cypher).toContain('WITH DISTINCT i ORDER BY');
    }
    expect(statements.LIST_ISSUES).not.toContain('$modelId');
  });

  it('order and cap the log before an entry is projected', () => {
    const { READ_ENTRIES } = statements;
    expect(READ_ENTRIES).toMatch(/WITH e ORDER BY e\.at DESC, e\.seq DESC, e\.id DESC LIMIT \$limit\nRETURN properties\(e\)/);
  });

  it('cut every name of no limited length before it leaves the database', () => {
    // An issue's own name (d.name) and what a link remembers are capped when they are written.
    for (const cypher of ALL) {
      const bare = cypher.replace(/left\(toString\(\w+\.\w+\), 400\)/g, 'CUT').match(/\b(?!d\.)\w+\.(name|eventText)\b/g);
      expect(bare).toBeNull();
    }
  });

  it('read a model by its name once per issue, and by its id alone per link', () => {
    expect(statements.READ_ISSUES).toContain('collect(m.id) AS modelIds');
    expect(statements.READ_ISSUES).not.toContain('m.name');
    expect(statements.READ_ISSUES).toContain('collect(DISTINCT im) AS inModels');
  });
});

const now = () => 't';
type Row = Record<string, unknown>;
const rec = (row: Row) => ({ get: (key: string) => row[key] });

/** A session that answers for one component `c1` of model `m1` and an issue `i1` at revision 0. */
function fakeSession(answers: (cypher: string) => Row[] | Error | undefined = () => undefined) {
  const calls: { cypher: string; params: Row }[] = [];
  const run = async (cypher: string, params: Row = {}) => {
    calls.push({ cypher, params });
    const own = answers(cypher);
    if (own instanceof Error) throw own;
    if (own) return { records: own.map(rec) };
    if (cypher === statements.FIND_TARGETS) return { records: (params.ids as string[]).map((id) => rec({ targetId: id, kind: 'component', name: id })) };
    if (cypher === targetModelsStatement('component')) return { records: (params.ids as string[]).map((id) => rec({ targetId: id, id: 'm1', name: 'Shop' })) };
    if (cypher === statements.READ_FIELDS) return { records: (params.ids as string[]).map((id) => rec({ issue: { id, name: 'n', status: 'open', rev: neo4j.int(0) } })) };
    if (cypher === statements.READ_TARGET_IDS) return { records: [rec({ targetIds: [] })] };
    if (cypher === statements.CREATE_ISSUE) return { records: [rec({ id: params.id })] };
    if (cypher === statements.READ_LINK) return { records: [rec({ link: { props: { kind: 'component', name: 'then' }, modelIds: ['m1'], target: { name: 'now' } } })] };
    if (cypher === statements.LIST_ISSUES || cypher === statements.LIST_MODEL_ISSUES) return { records: [rec({ id: 'i1', links: neo4j.int(1) })] };
    if (cypher === statements.READ_ISSUES) return { records: (params.ids as string[]).map((id) => rec({ issue: { id }, links: [], models: [], classes: [], survivors: [], noteCount: 0 })).reverse() };
    if (cypher === statements.READ_ISSUE_LINKS) return { records: [rec({ issueId: 'i1', id: 'l1', targetId: 'c1', name: 'c1', linkedAt: 't', modelIds: ['m1'] })] };
    if (cypher.includes('AS linked')) return { records: [rec({ linked: neo4j.int(((params.links ?? params.pairs ?? params.copies ?? params.ids) as unknown[]).length) })] };
    if (cypher.includes('AS removed')) return { records: [rec({ removed: neo4j.int(1) })] };
    return { records: [] };
  };
  const session = { executeRead: (work: any) => work({ run }), executeWrite: (work: any) => work({ run }) };
  const order = (...watched: string[]) => calls.map((c) => c.cypher).filter((c) => watched.includes(c));
  return { session, calls, order };
}

const { READ_LINK, LOCK_MODELS, LOCK_ISSUES, FIND_TARGETS, READ_FIELDS, READ_TARGET_IDS, READ_SURVIVORS, READ_ISSUE_LINKS, CREATE_ISSUE, DELETE_LINK } = statements;
const store = new IssueStore();
const gone = Object.assign(new Error('Unable to load NODE'), { code: 'Neo.ClientError.Statement.EntityNotFound' });
const conflict = Object.assign(new Error('Cannot resolve conflicting transactions'), { code: 'Memgraph.TransientError.MemgraphError.MemgraphError' });
const codeOf = (work: Promise<unknown>) => work.then(() => 'answered', (e) => e.code);

describe('the order of a write', () => {
  it('locks in one order: by id, before the lock clause', () => {
    expect(LOCK_MODELS).toMatch(new RegExp(`ORDER BY m.id\\n${writeLockClause('m')}`));
    expect(LOCK_ISSUES).toMatch(new RegExp(`ORDER BY i.id\\n${writeLockClause('i')}`));
  });

  it('a create locks the models, then reads the targets again', async () => {
    const f = fakeSession();
    await store.create(f.session, { classId: 'c', name: 'n', targetIds: ['c1'] }, 'a', now);
    expect(f.order(FIND_TARGETS, LOCK_MODELS, CREATE_ISSUE)).toEqual([FIND_TARGETS, LOCK_MODELS, FIND_TARGETS, CREATE_ISSUE]);
  });

  it('a link locks the models, then the issue, then reads the links and the targets again', async () => {
    const f = fakeSession();
    expect(await store.link(f.session, 'i1', ['c1'], 'a', now)).toBe(true);
    expect(f.order(READ_TARGET_IDS, FIND_TARGETS, LOCK_MODELS, LOCK_ISSUES)).toEqual([
      READ_TARGET_IDS, FIND_TARGETS, LOCK_MODELS, LOCK_ISSUES, READ_TARGET_IDS, FIND_TARGETS,
    ]);
  });

  it('a model a target joined after the lock is locked too, and the targets are read once more', async () => {
    let reads = 0;
    const models = targetModelsStatement('component');
    const f = fakeSession((cypher) =>
      cypher === models ? [{ targetId: 'c1', id: 'm1', name: 'Shop' }, ...(reads++ > 0 ? [{ targetId: 'c1', id: 'm2', name: 'Bank' }] : [])] : undefined,
    );
    await store.create(f.session, { classId: 'c', name: 'n', targetIds: ['c1'] }, 'a', now);
    expect(f.calls.filter((c) => c.cypher === LOCK_MODELS).map((c) => c.params.ids)).toEqual([['m1'], ['m2']]);
    const pairs = f.calls.find((c) => c.cypher === statements.LINK_MODELS)!.params.pairs as Row[];
    expect(pairs.map((p) => p.modelId)).toEqual(['m1', 'm2']);
  });

  it('an unlink locks the models of the link, then the issue, and reads the link again', async () => {
    const f = fakeSession();
    expect(await store.unlink(f.session, 'i1', 'l1', 'a', now)).toBe(true);
    expect(f.order(READ_LINK, LOCK_MODELS, LOCK_ISSUES, DELETE_LINK)).toEqual([READ_LINK, LOCK_MODELS, LOCK_ISSUES, READ_LINK, DELETE_LINK]);
  });

  it('a status change locks the issue and the one it duplicates by id, then reads it', async () => {
    const f = fakeSession((cypher) => (cypher === READ_SURVIVORS ? [{ issueId: 'i1', id: 'a0' }] : undefined));
    expect(await store.setStatus(f.session, 'i1', 0, { status: 'closed', closeReason: 'fixed', note: null }, 'a', now)).toBe(true);
    expect(f.calls.find((c) => c.cypher === LOCK_ISSUES)!.params.ids).toEqual(['a0', 'i1']);
    expect(f.order(READ_SURVIVORS, LOCK_ISSUES, READ_FIELDS)).toEqual([READ_SURVIVORS, LOCK_ISSUES, READ_FIELDS]);
  });

  const linkRow = { issueId: 'i1', id: 'l1',targetId: 'c1', name: 'c1', linkedAt: 't', modelIds: ['m1'] };

  it('closing duplicates locks the models of their links, then all the issues by id, and reads everything again', async () => {
    const { WRITE_FIELDS } = statements;
    const f = fakeSession((cypher) => (cypher === READ_ISSUE_LINKS ? [linkRow] : cypher === READ_SURVIVORS ? [{ issueId: 'i1', id: 'a0' }] : undefined));
    expect(await store.closeAsDuplicates(f.session, 'b0', [{ id: 'i1', expectedRev: 0 }], 'a', now)).toBe(true);
    expect(f.order(READ_ISSUE_LINKS, LOCK_MODELS, READ_SURVIVORS, LOCK_ISSUES, READ_FIELDS, WRITE_FIELDS)).toEqual([
      READ_ISSUE_LINKS, LOCK_MODELS, READ_SURVIVORS, LOCK_ISSUES, READ_FIELDS, READ_SURVIVORS, READ_ISSUE_LINKS, WRITE_FIELDS,
    ]);
    expect(f.calls.find((c) => c.cypher === LOCK_ISSUES)!.params.ids).toEqual(['a0', 'b0', 'i1']);
  });

  it('a model a duplicate gained after the lock is locked too, and the links are read once more', async () => {
    let reads = 0;
    const f = fakeSession((cypher) => (cypher === READ_ISSUE_LINKS ? [{ ...linkRow, modelIds: reads++ > 0 ? ['m1', 'm2'] : ['m1'] }] : undefined));
    await store.closeAsDuplicates(f.session, 'b0', [{ id: 'i1', expectedRev: 0 }], 'a', now);
    expect(f.calls.filter((c) => c.cypher === LOCK_MODELS).map((c) => c.params.ids)).toEqual([['m1'], ['m2']]);
    expect(reads).toBe(3);
  });

  const { DELETE_ISSUE_ENTRIES, DELETE_ISSUE_LINKS, DELETE_ISSUES, READ_ISSUE_MODELS, READ_MODEL_ISSUES, READ_ISSUES_IN_NO_OTHER_MODEL } = statements;
  const DELETES = [DELETE_ISSUE_ENTRIES, DELETE_ISSUE_LINKS, DELETE_ISSUES];

  it('a delete locks the models, then the issue, compares its revision, and deletes in three steps', async () => {
    const f = fakeSession((cypher) => (cypher === READ_ISSUE_MODELS ? [{ id: 'm1' }] : undefined));
    expect(await store.delete(f.session, 'i1', 0)).toBe(true);
    expect(f.calls.map((c) => c.cypher)).toEqual([READ_ISSUE_MODELS, LOCK_MODELS, LOCK_ISSUES, READ_FIELDS, ...DELETES]);
    const stale = fakeSession();
    expect(await store.delete(stale.session, 'i1', 4)).toBe(false);
    expect(stale.order(...DELETES)).toEqual([]);
  });

  it('a model delete locks every issue in the model before it decides which of them go', async () => {
    const f = fakeSession((cypher) =>
      cypher === READ_MODEL_ISSUES ? [{ id: 'i1' }, { id: 'i2' }] : cypher === READ_ISSUES_IN_NO_OTHER_MODEL ? [{ id: 'i1', unfinished: true }] : undefined,
    );
    await f.session.executeWrite((tx: any) => deleteIssuesOnlyInModel(tx, 'm1'));
    expect(f.order(READ_MODEL_ISSUES, LOCK_ISSUES, READ_ISSUES_IN_NO_OTHER_MODEL, ...DELETES)).toEqual([
      READ_MODEL_ISSUES, LOCK_ISSUES, READ_ISSUES_IN_NO_OTHER_MODEL, ...DELETES,
    ]);
    expect(f.calls.find((c) => c.cypher === LOCK_ISSUES)!.params.ids).toEqual(['i1', 'i2']);
    expect(f.calls.find((c) => c.cypher === DELETE_ISSUES)!.params.ids).toEqual(['i1']);
  });

  it('the delete of a class locks its issues before it deletes them', async () => {
    const f = fakeSession((cypher) => (cypher === statements.READ_CLASS_ISSUES ? [{ id: 'i1' }] : undefined));
    await f.session.executeWrite((tx: any) => deleteIssuesOfClass(tx, 'ic', [7]));
    expect(f.calls[0].params).toEqual({ classId: 'ic', instances: [7] });
    expect(f.calls.map((c) => c.cypher)).toEqual([statements.READ_CLASS_ISSUES, READ_ISSUE_MODELS, LOCK_ISSUES, ...DELETES]);
  });
});

describe('the clock', () => {
  it('is read once by each run of a write, behind its locks', async () => {
    const writes: [string, (session: any, clock: () => string) => Promise<unknown>][] = [
      ['create', (s, clock) => store.create(s, { classId: 'c', name: 'n', targetIds: ['c1'] }, 'a', clock)],
      ['update', (s, clock) => store.update(s, 'i1', 0, { name: 'other' }, 'a', clock)],
      ['setStatus', (s, clock) => store.setStatus(s, 'i1', 0, { status: 'on_hold', closeReason: null, note: null }, 'a', clock)],
      ['closeAsDuplicates', (s, clock) => store.closeAsDuplicates(s, 'b0', [{ id: 'i1', expectedRev: 0 }], 'a', clock)],
      ['link', (s, clock) => store.link(s, 'i1', ['c1'], 'a', clock)],
      ['unlink', (s, clock) => store.unlink(s, 'i1', 'l1', 'a', clock)],
      ['addNote', (s, clock) => store.addNote(s, 'i1', 'n', 'a', clock)],
      ['updateNote', (s, clock) => store.updateNote(s, 'i1', 'e1', 'n', 'a', clock)],
      ['deleteNote', (s, clock) => store.deleteNote(s, 'i1', 'e1', 'a', clock)],
    ];
    for (const [name, write] of writes) {
      const f = fakeSession((cypher) => (cypher === statements.COUNT_NOTES ? [{ notes: 0 }] : cypher === statements.READ_OWN_NOTE ? [{ text: 'old' }] : undefined));
      const readAt: number[] = [];
      await write(f.session, () => {
        readAt.push(f.calls.length);
        return 't';
      });
      const lastLock = f.calls.map((c) => [LOCK_MODELS, LOCK_ISSUES].includes(c.cypher)).lastIndexOf(true);
      expect({ name, reads: readAt.length, behind: lastLock >= 0 && readAt[0] > lastLock }).toEqual({ name, reads: 1, behind: true });
    }
  });
});

describe('the list', () => {
  const reading = (links: number[]) =>
    fakeSession((cypher) => (cypher === statements.LIST_ISSUES ? links.map((n, i) => ({ id: `i${i}`, links: neo4j.int(n) })) : undefined));

  it('ends before the first issue whose links do not fit, even when a later one would', async () => {
    const f = reading([2, 1, 3, 0]);
    const list = await new IssueStore({ listLinkLimit: 5 }).list(f.session, null);
    expect(list).toMatchObject({ issues: [{ id: 'i0' }, { id: 'i1' }], truncated: true });
    expect(f.calls.find((c) => c.cypher === statements.READ_ISSUES)!.params.ids).toEqual(['i0', 'i1']);
  });

  it('is whole when the links just fit, and reads nothing more when there is no issue', async () => {
    expect(await new IssueStore({ listLinkLimit: 6 }).list(reading([2, 1, 3, 0]).session, null)).toMatchObject({ issues: { length: 4 }, truncated: false });
    const none = reading([]);
    expect(await store.list(none.session, null)).toEqual({ issues: [], truncated: false, limit: 2000 });
    expect(none.calls).toHaveLength(1);
  });
});

describe('what a statement is sent', () => {
  it('every parameter it names, and an integer for LIMIT', async () => {
    const f = fakeSession((cypher) => (cypher === statements.COUNT_NOTES ? [{ notes: 0 }] : cypher === statements.READ_OWN_NOTE ? [{ text: 'old' }] : undefined));
    await store.create(f.session, { classId: 'c', name: 'n', targetIds: ['c1'] }, 'a', now);
    await store.update(f.session, 'i1', 0, { name: 'other' }, 'a', now);
    await store.setStatus(f.session, 'i1', 0, { status: 'on_hold', closeReason: undefined, note: undefined }, 'a', now);
    await store.link(f.session, 'i1', ['c1'], 'a', now);
    await store.unlink(f.session, 'i1', 'l1', 'a', now);
    await store.addNote(f.session, 'i1', 'n', 'a', now);
    await store.updateNote(f.session, 'i1', 'e1', 'n', 'a', now);
    await store.deleteNote(f.session, 'i1', 'e1', 'a', now);
    await store.closeAsDuplicates(f.session, 'b0', [{ id: 'i1', expectedRev: 0 }], 'a', now);
    await store.delete(f.session, 'i1', 0);
    await store.modelDeleteCount(f.session, 'm1');
    await store.list(f.session, null);
    await store.list(f.session, 'm1');
    await store.linkTargets(f.session, ['c1']);
    for (const { cypher, params } of f.calls) {
      for (const [, name] of cypher.matchAll(/\$(\w+)/g)) expect({ cypher, name, sent: params[name] !== undefined }).toMatchObject({ sent: true });
    }
    const limits = f.calls.filter((c) => 'limit' in c.params).map((c) => c.params.limit);
    expect(limits).toHaveLength(2);
    expect(limits.every((l) => neo4j.isInt(l))).toBe(true);
  });

  it('nothing at all for a refused input', async () => {
    const f = fakeSession();
    expect(await codeOf(store.create(f.session, { classId: 'c', name: '' }, 'a', now))).toBe('ISSUE_INPUT_INVALID');
    expect(await codeOf(store.setStatus(f.session, 'i1', 0, { status: 'closed', closeReason: 'duplicate', note: 'x' }, 'a', now))).toBe('ISSUE_INPUT_INVALID');
    expect(await codeOf(store.addNote(f.session, 'i1', ' ', 'a', now))).toBe('ISSUE_INPUT_INVALID');
    expect(f.calls).toEqual([]);
  });
});

describe('a node that goes while a write runs', () => {
  const failing = (at: string) => fakeSession((cypher) => (cypher === at ? gone : undefined)).session;
  const input = { classId: 'c', name: 'n', targetIds: ['c1'] };

  it('is refused with its code when it is a target, its model or the class', async () => {
    const links = createLinksStatement('component');
    expect(await codeOf(store.create(failing(links), input, 'a', now))).toBe('ISSUE_TARGET_NOT_FOUND');
    expect(await codeOf(store.create(failing(LOCK_MODELS), input, 'a', now))).toBe('ISSUE_TARGET_NOT_FOUND');
    expect(await codeOf(store.create(failing(CREATE_ISSUE), input, 'a', now))).toBe('ISSUE_CLASS_NOT_FOUND');
    expect(await codeOf(store.link(failing(links), 'i1', ['c1'], 'a', now))).toBe('ISSUE_TARGET_NOT_FOUND');
  });

  it('answers false when it is the issue, and so does a conflict that outlasts the retries', async () => {
    expect(await store.link(failing(LOCK_ISSUES), 'i1', ['c1'], 'a', now)).toBe(false);
    expect(await store.update(failing(LOCK_ISSUES), 'i1', 0, { name: 'x' }, 'a', now)).toBe(false);
    const lost = fakeSession((cypher) => (cypher === LOCK_ISSUES ? conflict : undefined)).session;
    expect(await store.update(lost, 'i1', 0, { name: 'x' }, 'a', now)).toBe(false);
    expect(await store.addNote(lost, 'i1', 'x', 'a', now)).toBeNull();
  });

  it('another failure is no lost race, and neither is a refusal', async () => {
    const broken = fakeSession((cypher) => (cypher === LOCK_ISSUES ? new Error('socket hang up') : undefined)).session;
    await expect(store.update(broken, 'i1', 0, { name: 'x' }, 'a', now)).rejects.toThrow('socket hang up');
    const refusal = new IssueError('ISSUE_INPUT_INVALID', 'a conflict of terms');
    expect([isLostRace(refusal), isNodeGone(refusal)]).toEqual([false, false]);
  });
});
