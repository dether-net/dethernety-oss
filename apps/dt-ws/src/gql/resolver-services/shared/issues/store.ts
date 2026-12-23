// The issue service's operations on an open session. Every write validates first, takes its actor and clock from the
// caller (never from client arguments) and is one transaction:
//
//   1. lock the models concerned, by id;
//   2. lock the issues, by id;
//   3. read again in a new statement, and decide on that;
//   4. read the clock, so a write that waited is stamped after the one it waited for.
//
// On Neo4j (read committed) a writer that waited for a lock then reads what the other one committed. On Memgraph
// (snapshot isolation) the lock conflicts with the other writer's, and the driver runs the transaction again. A write
// that would change nothing writes nothing: no stamp, no revision, no log entry.

import { randomUUID } from 'crypto';
import neo4j from 'neo4j-driver';
import { pickLabel } from '../risk-register/native-evidence';
import { plain } from '../risk-register/rows';
import type { RiskSession, Runner } from '../risk-register/store';
import { ISSUE_CAPS, type IssueEntryKind, type IssueLinkKind } from './contract';
import {
  ADD_DUPLICATE_OF,
  ADD_ENTRIES,
  COPY_LINKS,
  COPY_LINK_TARGETS,
  COUNT_NOTES,
  CREATE_ISSUE,
  DELETE_LINK,
  DELETE_OWN_NOTE,
  FIND_TARGETS,
  LINK_MODELS,
  LIST_ISSUES,
  LIST_MODEL_ISSUES,
  LOCK_ISSUES,
  LOCK_MODELS,
  READ_DUPLICATES,
  READ_ENTRIES,
  READ_FIELDS,
  READ_ISSUES,
  READ_ISSUE_LINKS,
  READ_LINK,
  READ_OWN_NOTE,
  READ_SURVIVORS,
  READ_TARGET_IDS,
  REMOVE_DUPLICATE_OF,
  TARGET_LABELS,
  TARGET_OWNERS,
  TOUCH,
  UPDATE_OWN_NOTE,
  WRITE_FIELDS,
  createLinksStatement,
  targetModelsStatement,
  targetOwnersStatement,
} from './cypher';
import { deleteIssues, issuesOnlyInModel, lockForDelete } from './delete';
import { classNotFound, duplicateInvalid, inputInvalid, isLostRace, isNodeGone, targetNotFound } from './errors';
import {
  ISSUE_FIELDS,
  type IssueField,
  type IssueFields,
  validateCreate,
  validateDuplicates,
  validateFields,
  validateIds,
  validateNote,
  validateStatusChange,
} from './input';
import { type IssueEntryRow, type IssueLinkRow, type IssueRef, type IssueRow, targetName, toEntryRow, toIssueRow, toLinkRow } from './rows';

/** The server's clock, as ISO text. */
export type Clock = () => string;

export interface IssueList {
  issues: IssueRow[];
  truncated: boolean;
  limit: number;
}

export interface IssueDetail {
  issue: IssueRow;
  entries: IssueEntryRow[];
  entriesTruncated: boolean;
  duplicates: IssueRef[];
}

/** What a link to a target records, and an exposure's score now. */
export interface LinkTarget {
  id: string;
  kind: IssueLinkKind;
  name: string;
  parentKind: IssueLinkKind | null;
  parentId: string | null;
  parentName: string | null;
  score: number | null;
  models: { id: string; name: string }[];
}

/** The issues that would go with a model. */
export interface IssueModelDeleteCount {
  total: number;
  unfinished: number;
}

export interface IssueStoreOptions {
  /** The most issues a list returns; ISSUE_CAPS.issues by default. */
  listLimit?: number;
  /** The most links a list returns, over all its issues; ISSUE_CAPS.listLinks by default. */
  listLinkLimit?: number;
}

/** A log entry as a write states it; its id, its author, its time and its place in the write are added to it. */
interface NewEntry {
  kind: IssueEntryKind;
  text?: string | null;
  field?: string | null;
  from?: string | null;
  to?: string | null;
  items?: string[];
}

/** A link as it is stored, with the models it is recorded in. */
interface StoredLink {
  issueId: string;
  id: string;
  targetId: string;
  name: string;
  linkedAt: string;
  modelIds: string[];
}

/** The links an issue is to get a copy of, and the models its own links are to gain. */
interface MissingLinks {
  links: StoredLink[];
  models: { linkId: string; modelId: string }[];
}

interface Stamp {
  actor: string;
  iso: string;
}

/** Fields whose old and new value the log keeps; of the others it keeps the names alone. */
const VALUE_LOGGED: readonly IssueField[] = ['severity', 'owner', 'dueDate'];
const KINDS = Object.keys(TARGET_LABELS) as IssueLinkKind[];
const kindOfLabel = (label: string): IssueLinkKind => KINDS.find((kind) => TARGET_LABELS[kind].label === label)!;
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const textOf = (v: unknown): string => String(plain(v) ?? '');
const countOf = (res: { records: { get(key: string): unknown }[] }, key: string): number => Number(plain(res.records[0]?.get(key)) ?? 0);

export class IssueStore {
  private readonly listLimit: number;
  private readonly listLinkLimit: number;

  constructor(options: IssueStoreOptions = {}) {
    this.listLimit = options.listLimit ?? ISSUE_CAPS.issues;
    this.listLinkLimit = options.listLinkLimit ?? ISSUE_CAPS.listLinks;
  }

  // ── Reads ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Issues, unfinished first, then the last changed; of one model when `modelId` is given. The list ends before the
   * first issue whose links no longer fit the budget: every issue returned has all of its links.
   */
  async list(session: RiskSession, modelId: string | null): Promise<IssueList> {
    const limit = this.listLimit;
    // One more than the cap tells whether there were more. An integer: LIMIT refuses a float.
    const params: Record<string, unknown> = { limit: neo4j.int(limit + 1) };
    if (modelId !== null) params.modelId = modelId;
    return session.executeRead(async (tx) => {
      const found = (await tx.run(modelId === null ? LIST_ISSUES : LIST_MODEL_ISSUES, params)).records;
      const ids: string[] = [];
      let links = 0;
      for (const rec of found.slice(0, limit)) {
        links += Number(plain(rec.get('links')));
        if (links > this.listLinkLimit) break;
        ids.push(textOf(rec.get('id')));
      }
      return { issues: await this.readIssues(tx, ids), truncated: found.length > ids.length, limit };
    });
  }

  async detail(session: RiskSession, id: string): Promise<IssueDetail | null> {
    const cap = ISSUE_CAPS.entries;
    return session.executeRead(async (tx) => {
      const [issue] = await this.readIssues(tx, [id]);
      if (!issue) return null;
      const entries = (await tx.run(READ_ENTRIES, { id, limit: neo4j.int(cap + 1) })).records;
      const duplicates = (await tx.run(READ_DUPLICATES, { id })).records;
      return {
        issue,
        entries: entries
          .slice(0, cap)
          .map((rec) => toEntryRow(rec.get('entry')))
          .filter((e): e is IssueEntryRow => e !== null),
        entriesTruncated: entries.length > cap,
        duplicates: duplicates.map((rec) => ({ id: textOf(rec.get('id')), name: textOf(rec.get('name')) })),
      };
    });
  }

  /** What a link to each id would record; an id that names nothing is left out. */
  async linkTargets(session: RiskSession, rawIds: unknown): Promise<LinkTarget[]> {
    const ids = validateIds(rawIds);
    return session.executeRead((tx) => this.readTargets(tx, ids));
  }

  /** How many issues deleting the model would delete. */
  async modelDeleteCount(session: RiskSession, modelId: string): Promise<IssueModelDeleteCount> {
    const issues = await session.executeRead((tx) => issuesOnlyInModel(tx, modelId));
    return { total: issues.length, unfinished: issues.filter((issue) => issue.unfinished).length };
  }

  // ── Writes ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Creates an issue with all its links and returns its id. An unknown class or target refuses the whole create. */
  async create(session: RiskSession, input: unknown, actor: string, now: Clock): Promise<string> {
    const { classId, fields, targetIds } = validateCreate(input);
    const id = randomUUID();
    return this.refusingGoneTargets(() =>
      session.executeWrite(async (tx) => {
        const locked = await this.lockModelsOf(tx, targetIds);
        const targets = await this.targetsBehindLocks(tx, targetIds, locked);
        const iso = now();
        const created = await tx.run(CREATE_ISSUE, { id, classId, fields, actor, iso }).catch((e) => {
          throw isNodeGone(e) ? classNotFound() : e;
        });
        if (created.records.length === 0) throw classNotFound();
        await this.writeLinks(tx, id, targets, { actor, iso });
        await this.log(tx, id, [{ kind: 'created' }, ...this.linkedEntry(targets)], { actor, iso });
        return id;
      }),
    );
  }

  /** Edits fields, guarded by the revision. */
  async update(session: RiskSession, id: string, expectedRev: number, input: unknown, actor: string, now: Clock): Promise<boolean> {
    const fields = validateFields(input);
    return this.write(session, false, async (tx) => {
      await tx.run(LOCK_ISSUES, { ids: [id] });
      const stored = await this.readAtRev(tx, id, expectedRev);
      if (!stored) return false;
      const changed = ISSUE_FIELDS.filter((key) => key in fields && fields[key] !== (stored[key] ?? null));
      if (changed.length === 0) return true;
      const iso = now();
      const changes: IssueFields = Object.fromEntries(changed.map((key) => [key, fields[key]]));
      await tx.run(WRITE_FIELDS, { ids: [id], fields: changes, actor, iso });
      const edited = changed.filter((key) => !VALUE_LOGGED.includes(key));
      const entries: NewEntry[] = changed
        .filter((key) => VALUE_LOGGED.includes(key))
        .map((key) => ({ kind: 'changed', field: key, from: (stored[key] ?? null) as string | null, to: fields[key] }));
      if (edited.length > 0) entries.push({ kind: 'edited', items: edited });
      await this.log(tx, id, entries, { actor, iso });
      return true;
    });
  }

  /**
   * Sets the status with its reason and note, guarded by the revision. An issue closed as a duplicate always changes
   * here, since that reason cannot be given: it stops being one.
   */
  async setStatus(
    session: RiskSession,
    id: string,
    expectedRev: number,
    change: { status: unknown; closeReason: unknown; note: unknown },
    actor: string,
    now: Clock,
  ): Promise<boolean> {
    const next = validateStatusChange(change.status, change.closeReason, change.note);
    return this.write(session, false, async (tx) => {
      // Removing the edge to the issue this one duplicates writes both, so both are locked, in id order.
      const survivors = await this.readSurvivors(tx, [id]);
      await tx.run(LOCK_ISSUES, { ids: [id, ...survivors.values()].sort(byCodeUnit) });
      const stored = await this.readAtRev(tx, id, expectedRev);
      if (!stored) return false;
      const same = (['status', 'closeReason', 'statusNote'] as const).every((key) => next[key] === (stored[key] ?? null));
      if (same) return true;
      const iso = now();
      const closed = next.status === 'closed';
      // Closed for the same reason, with another note: who closed it, and when, stay.
      const kept = closed && stored.status === 'closed' && stored.closeReason === next.closeReason;
      const stamps = kept ? {} : { closedBy: closed ? actor : null, closedAt: closed ? iso : null };
      const fields = { ...next, ...stamps, duplicateOfName: null };
      await tx.run(REMOVE_DUPLICATE_OF, { ids: [id] });
      await tx.run(WRITE_FIELDS, { ids: [id], fields, actor, iso });
      const from = (stored.status ?? null) as string | null;
      await this.log(tx, id, [{ kind: 'status', from, to: next.status, field: next.closeReason, text: next.statusNote }], { actor, iso });
      return true;
    });
  }

  /**
   * Closes issues as duplicates of the one that stays, all or none: false when one of them is gone or has another
   * revision. The one that stays gains a link for each target it is not linked to yet, as it was made on the
   * duplicate, and its own links gain the models a duplicate's has; the duplicates keep their own. It
   * must not be a duplicate itself, which behind the locks rules out a circle. An issue that is its duplicate already
   * is left as it is.
   */
  async closeAsDuplicates(session: RiskSession, survivorId: string, rawDuplicates: unknown, actor: string, now: Clock): Promise<boolean> {
    const duplicates = validateDuplicates(survivorId, rawDuplicates);
    const ids = duplicates.map((d) => d.id);
    return this.write(session, false, async (tx) => {
      const locked = new Set((await this.readLinksOf(tx, ids)).flatMap((l) => l.modelIds));
      await this.lockModels(tx, [...locked]);
      // Moving a duplicate from another issue writes that one too.
      const former = await this.readSurvivors(tx, ids);
      await tx.run(LOCK_ISSUES, { ids: [...new Set([survivorId, ...ids, ...former.values()])].sort(byCodeUnit) });

      const stored = await this.readFields(tx, [survivorId, ...ids]);
      const survivor = stored.get(survivorId);
      if (!survivor) throw duplicateInvalid('the issue that stays does not exist');
      if (survivor.closeReason === 'duplicate') throw duplicateInvalid('the issue that stays is closed as a duplicate itself');
      if (duplicates.some((d) => stored.get(d.id)?.rev !== d.expectedRev)) return false;

      const current = await this.readSurvivors(tx, ids);
      const closing = ids.filter((id) => current.get(id) !== survivorId);
      const { links, models } = await this.linksToCopy(tx, survivorId, ids, locked);
      if (closing.length === 0 && links.length === 0 && models.length === 0) return true;

      const stamp = { actor, iso: now() };
      const name = textOf(survivor.name);
      await this.copyLinks(tx, survivorId, links);
      if (models.length > 0) await tx.run(LINK_MODELS, { pairs: models });
      if (closing.length > 0) {
        const fields = {
          status: 'closed',
          closeReason: 'duplicate',
          statusNote: null,
          closedBy: actor,
          closedAt: stamp.iso,
          duplicateOfName: name,
        };
        await tx.run(REMOVE_DUPLICATE_OF, { ids: closing });
        await tx.run(WRITE_FIELDS, { ids: closing, fields, ...stamp });
        await tx.run(ADD_DUPLICATE_OF, { ids: closing, survivorId });
      }
      await tx.run(TOUCH, { id: survivorId, ...stamp });

      const entries = new Map<string, NewEntry[]>();
      for (const id of closing) {
        const from = (stored.get(id)!.status ?? null) as string | null;
        entries.set(id, [{ kind: 'status', from, to: 'closed', field: 'duplicate', items: [name] }]);
      }
      entries.set(survivorId, [
        ...(closing.length > 0 ? [{ kind: 'duplicates' as const, items: closing.map((id) => textOf(stored.get(id)!.name)) }] : []),
        ...this.linkedEntry(links),
      ]);
      await this.logAll(tx, entries, stamp);
      return true;
    });
  }

  /** Deletes the issue with its links and its log, guarded by the revision. */
  async delete(session: RiskSession, id: string, expectedRev: number): Promise<boolean> {
    return this.write(session, false, async (tx) => {
      await lockForDelete(tx, [id]);
      if (!(await this.readAtRev(tx, id, expectedRev))) return false;
      await deleteIssues(tx, [id]);
      return true;
    });
  }

  /** Links the issue to every target it is not linked to yet. False when there is no such issue. */
  async link(session: RiskSession, id: string, rawIds: unknown, actor: string, now: Clock): Promise<boolean> {
    const ids = validateIds(rawIds);
    return this.write(session, false, async (tx) => {
      const before = await this.unlinked(tx, id, ids);
      if (!before) return false;
      if (before.ids.length === 0) return true;
      const locked = await this.refusingGoneTargets(() => this.lockModelsOf(tx, before.ids));
      await tx.run(LOCK_ISSUES, { ids: [id] });
      const behind = await this.unlinked(tx, id, ids);
      if (!behind) return false;
      if (behind.ids.length === 0) return true;
      if (behind.linked + behind.ids.length > ISSUE_CAPS.links) {
        throw inputInvalid(`an issue holds at most ${ISSUE_CAPS.links} links; unlink one first`);
      }
      const { targets, iso } = await this.refusingGoneTargets(async () => {
        const found = await this.targetsBehindLocks(tx, behind.ids, locked);
        const stamp = { actor, iso: now() };
        await this.writeLinks(tx, id, found, stamp);
        return { targets: found, iso: stamp.iso };
      });
      await tx.run(TOUCH, { id, actor, iso });
      await this.log(tx, id, this.linkedEntry(targets), { actor, iso });
      return true;
    });
  }

  /** Removes a link; the log keeps the name its target has now. False when the issue has no such link. */
  async unlink(session: RiskSession, id: string, linkId: string, actor: string, now: Clock): Promise<boolean> {
    return this.write(session, false, async (tx) => {
      const before = await this.readLink(tx, id, linkId);
      if (!before) return false;
      // Removing the link's edges writes its models.
      await this.lockModels(tx, before.modelIds);
      await tx.run(LOCK_ISSUES, { ids: [id] });
      const link = await this.readLink(tx, id, linkId);
      if (!link || countOf(await tx.run(DELETE_LINK, { id, linkId }), 'removed') === 0) return false;
      const iso = now();
      await tx.run(TOUCH, { id, actor, iso });
      await this.log(tx, id, [{ kind: 'unlinked', items: [link.name] }], { actor, iso });
      return true;
    });
  }

  /** Adds a note to the log and returns its id; null when there is no such issue. */
  async addNote(session: RiskSession, id: string, rawText: unknown, actor: string, now: Clock): Promise<string | null> {
    const text = validateNote(rawText);
    return this.write<string | null>(session, null, async (tx) => {
      await tx.run(LOCK_ISSUES, { ids: [id] });
      const held = await tx.run(COUNT_NOTES, { id });
      if (held.records.length === 0) return null;
      if (countOf(held, 'notes') >= ISSUE_CAPS.notes) throw inputInvalid(`an issue holds at most ${ISSUE_CAPS.notes} notes`);
      const iso = now();
      await tx.run(TOUCH, { id, actor, iso });
      const [entryId] = await this.log(tx, id, [{ kind: 'note', text }], { actor, iso });
      return entryId;
    });
  }

  /** Replaces the text of the user's own note. */
  async updateNote(session: RiskSession, id: string, entryId: string, rawText: unknown, actor: string, now: Clock): Promise<boolean> {
    const text = validateNote(rawText);
    return this.write(session, false, async (tx) => {
      await tx.run(LOCK_ISSUES, { ids: [id] });
      const [note] = (await tx.run(READ_OWN_NOTE, { id, entryId, actor })).records;
      if (!note) return false;
      if (note.get('text') === text) return true;
      const iso = now();
      await tx.run(UPDATE_OWN_NOTE, { id, entryId, text, actor, iso });
      await tx.run(TOUCH, { id, actor, iso });
      return true;
    });
  }

  /** Deletes the user's own note. */
  async deleteNote(session: RiskSession, id: string, entryId: string, actor: string, now: Clock): Promise<boolean> {
    return this.write(session, false, async (tx) => {
      await tx.run(LOCK_ISSUES, { ids: [id] });
      if (countOf(await tx.run(DELETE_OWN_NOTE, { id, entryId, actor }), 'removed') === 0) return false;
      await tx.run(TOUCH, { id, actor, iso: now() });
      return true;
    });
  }

  // ── Shared steps ───────────────────────────────────────────────────────────────────────────────────────────────

  /** One write transaction. A race lost for good answers `lost`, as an unknown id does: the client reads again. */
  private async write<T>(session: RiskSession, lost: T, work: (tx: Runner) => Promise<T>): Promise<T> {
    try {
      return await session.executeWrite(work);
    } catch (e) {
      if (isLostRace(e)) return lost;
      throw e;
    }
  }

  /** A target, or a model of one, deleted while `work` runs is refused as one that never existed. */
  private async refusingGoneTargets<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      throw isNodeGone(e) ? targetNotFound() : e;
    }
  }

  /** The issues of the ids, in their order; one that is gone is left out. */
  private async readIssues(tx: Runner, ids: string[]): Promise<IssueRow[]> {
    if (ids.length === 0) return [];
    const rows = new Map((await tx.run(READ_ISSUES, { ids })).records.map(toIssueRow).map((row) => [row.id, row]));
    return ids.map((id) => rows.get(id)).filter((row): row is IssueRow => row !== undefined);
  }

  /** A link of the issue as a read gives it; null when it has no such link. */
  private async readLink(tx: Runner, id: string, linkId: string): Promise<IssueLinkRow | null> {
    const [rec] = (await tx.run(READ_LINK, { id, linkId })).records;
    return rec ? toLinkRow(rec.get('link')) : null;
  }

  /** The stored fields of the issue, read behind its lock; null when it is gone or its revision is another. */
  private async readAtRev(tx: Runner, id: string, expectedRev: number): Promise<Record<string, unknown> | null> {
    const stored = (await this.readFields(tx, [id])).get(id);
    return stored && stored.rev === expectedRev ? stored : null;
  }

  /** The stored fields of the issues, by id. */
  private async readFields(tx: Runner, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
    const rows = (await tx.run(READ_FIELDS, { ids })).records.map((rec) => plain(rec.get('issue')) as Record<string, unknown>);
    return new Map(rows.map((row) => [textOf(row.id), row]));
  }

  /** The issue each of the issues duplicates, by the duplicate's id. */
  private async readSurvivors(tx: Runner, ids: string[]): Promise<Map<string, string>> {
    const { records } = await tx.run(READ_SURVIVORS, { ids });
    return new Map(records.map((rec) => [textOf(rec.get('issueId')), textOf(rec.get('id'))]));
  }

  /** The links of the issues, in the order they were made. */
  private async readLinksOf(tx: Runner, ids: string[]): Promise<StoredLink[]> {
    return (await tx.run(READ_ISSUE_LINKS, { ids })).records
      .map((rec) => ({
        issueId: textOf(rec.get('issueId')),
        id: textOf(rec.get('id')),
        targetId: textOf(rec.get('targetId')),
        name: textOf(rec.get('name')),
        linkedAt: textOf(rec.get('linkedAt')),
        modelIds: plain(rec.get('modelIds')) as string[],
      }))
      .sort((a, b) => byCodeUnit(a.linkedAt, b.linkedAt) || byCodeUnit(a.id, b.id));
  }

  /**
   * What the issue `id` lacks of the links of the issues `ids`: one link for each target it is not linked to, the first
   * that was made, and the models its own links lack. Either way a target's models are those of all its links together,
   * so the issue does not go with one model while a duplicate was in another too. Behind the locks of all these issues.
   * A model that a link gained since the models were locked is locked now, out of order (see targetsBehindLocks), and
   * the links are read once more.
   */
  private async linksToCopy(tx: Runner, id: string, ids: string[], locked: Set<string>): Promise<MissingLinks> {
    for (;;) {
      const read = await this.readLinksOf(tx, [id, ...ids]);
      const held = new Map(read.filter((link) => link.issueId === id).map((link) => [link.targetId, link]));
      const wanted = new Map<string, StoredLink>();
      for (const link of read) {
        if (link.issueId === id) continue;
        const first = wanted.get(link.targetId);
        wanted.set(link.targetId, { ...(first ?? link), modelIds: [...new Set([...(first?.modelIds ?? []), ...link.modelIds])] });
      }
      const links = [...wanted.values()].filter((link) => !held.has(link.targetId));
      if (held.size + links.length > ISSUE_CAPS.links) {
        throw inputInvalid(`the issue that stays would hold more than ${ISSUE_CAPS.links} links`);
      }
      const models = [...wanted.values()].flatMap(({ targetId, modelIds }) => {
        const own = held.get(targetId);
        return own ? modelIds.filter((m) => !own.modelIds.includes(m)).map((modelId) => ({ linkId: own.id, modelId })) : [];
      });
      const needed = [...links.flatMap((link) => link.modelIds), ...models.map((pair) => pair.modelId)];
      const late = [...new Set(needed)].filter((modelId) => !locked.has(modelId));
      if (late.length === 0) return { links, models };
      await this.lockModels(tx, late);
      late.forEach((modelId) => locked.add(modelId));
    }
  }

  private async copyLinks(tx: Runner, id: string, links: StoredLink[]): Promise<void> {
    if (links.length === 0) return;
    const made = links.map((link) => ({ id: randomUUID(), sourceId: link.id, modelIds: link.modelIds }));
    const copies = made.map(({ id: linkId, sourceId }) => ({ id: linkId, sourceId }));
    await tx.run(COPY_LINKS, { id, copies });
    await tx.run(COPY_LINK_TARGETS, { copies });
    const pairs = made.flatMap((copy) => copy.modelIds.map((modelId) => ({ linkId: copy.id, modelId })));
    if (pairs.length > 0) await tx.run(LINK_MODELS, { pairs });
  }

  /** The ids of `ids` the issue is not linked to, and how many links it has; null when there is no such issue. */
  private async unlinked(tx: Runner, id: string, ids: string[]): Promise<{ ids: string[]; linked: number } | null> {
    const [rec] = (await tx.run(READ_TARGET_IDS, { id })).records;
    if (!rec) return null;
    const linked = plain(rec.get('targetIds')) as string[];
    const held = new Set(linked);
    return { ids: ids.filter((target) => !held.has(target)), linked: linked.length };
  }

  private async lockModels(tx: Runner, ids: string[]): Promise<void> {
    if (ids.length > 0) await tx.run(LOCK_MODELS, { ids });
  }

  /** Locks the models the targets belong to, and says which. */
  private async lockModelsOf(tx: Runner, targetIds: string[]): Promise<Set<string>> {
    const ids = new Set((await this.readTargets(tx, targetIds)).flatMap((t) => t.models.map((m) => m.id)));
    await this.lockModels(tx, [...ids]);
    return ids;
  }

  /**
   * The targets as they are behind the locks; one that is missing refuses the write. A model a target joined since
   * the models were locked is locked now, and the targets are read once more. That lock is out of order: should it
   * meet another writer's, the database ends one of the two and the driver runs it again.
   */
  private async targetsBehindLocks(tx: Runner, ids: string[], locked: Set<string>): Promise<LinkTarget[]> {
    for (;;) {
      const targets = await this.readTargets(tx, ids);
      if (targets.length < ids.length) throw targetNotFound();
      const late = new Set(targets.flatMap((t) => t.models.map((m) => m.id)).filter((id) => !locked.has(id)));
      if (late.size === 0) return targets;
      await this.lockModels(tx, [...late]);
      late.forEach((id) => locked.add(id));
    }
  }

  /**
   * The targets the ids name, in the order of the ids: kind, name, what each hangs off and its models. An id that
   * names nothing is left out, and so is an exposure whose element is gone, which reads as gone itself.
   */
  private async readTargets(tx: Runner, ids: string[]): Promise<LinkTarget[]> {
    if (ids.length === 0) return [];
    const found = new Map<string, LinkTarget>();
    for (const rec of (await tx.run(FIND_TARGETS, { ids })).records) {
      const id = textOf(rec.get('targetId'));
      const kind = rec.get('kind') as IssueLinkKind;
      const other = found.get(id);
      if (other && KINDS.indexOf(other.kind) <= KINDS.indexOf(kind)) continue;
      const name = targetName(kind, { name: rec.get('name'), refId: rec.get('refId'), eventText: rec.get('eventText') });
      const score = plain(rec.get('score'));
      found.set(id, {
        id,
        kind,
        name,
        parentKind: null,
        parentId: null,
        parentName: null,
        score: typeof score === 'number' ? score : null,
        models: [],
      });
    }
    for (const kind of new Set([...found.values()].map((t) => t.kind))) {
      const targets = [...found.values()].filter((t) => t.kind === kind);
      const params = { ids: targets.map((t) => t.id) };
      const owners = targetOwnersStatement(kind);
      if (owners) this.setParents(found, kind, (await tx.run(owners, params)).records);
      const models = targetModelsStatement(kind);
      if (models) {
        for (const rec of (await tx.run(models, params)).records) {
          found.get(textOf(rec.get('targetId')))!.models.push({ id: textOf(rec.get('id')), name: targetName('model', { name: rec.get('name') }) });
        }
      } else if (kind === 'model') {
        for (const target of targets) target.models.push({ id: target.id, name: target.name });
      }
    }
    return ids.map((id) => found.get(id)).filter((t): t is LinkTarget => !!t && !(t.kind === 'exposure' && !t.parentKind));
  }

  /** What each target hangs off; with several owners the first by the fixed label order, then by id. */
  private setParents(found: Map<string, LinkTarget>, kind: IssueLinkKind, records: { get(key: string): unknown }[]): void {
    const { labels } = TARGET_OWNERS[kind]!;
    const owners = records
      .map((rec) => ({
        targetId: textOf(rec.get('targetId')),
        label: pickLabel(plain(rec.get('labels')) as unknown[], labels),
        id: textOf(rec.get('id')),
        name: rec.get('name'),
      }))
      .filter((o): o is typeof o & { label: string } => o.label !== null)
      .sort((a, b) => labels.indexOf(a.label) - labels.indexOf(b.label) || byCodeUnit(a.id, b.id));
    for (const owner of owners) {
      const target = found.get(owner.targetId)!;
      if (target.parentKind) continue;
      const parentKind = kindOfLabel(owner.label);
      Object.assign(target, { parentKind, parentId: owner.id, parentName: targetName(parentKind, { name: owner.name }) });
    }
  }

  /** Writes a link node per target, with its edge to the target and one to each of its models. */
  private async writeLinks(tx: Runner, id: string, targets: LinkTarget[], { actor, iso }: Stamp): Promise<void> {
    const pairs: { linkId: string; modelId: string }[] = [];
    for (const kind of new Set(targets.map((t) => t.kind))) {
      const links = targets
        .filter((t) => t.kind === kind)
        .map(({ id: targetId, kind, name, parentKind, parentId, parentName, models }) => {
          const linkId = randomUUID();
          for (const model of models) pairs.push({ linkId, modelId: model.id });
          return { id: linkId, targetId, kind, name, parentKind, parentId, parentName, linkedBy: actor, linkedAt: iso };
        });
      const res = await tx.run(createLinksStatement(kind), { id, links });
      if (countOf(res, 'linked') !== links.length) throw targetNotFound();
    }
    if (pairs.length === 0) return;
    if (countOf(await tx.run(LINK_MODELS, { pairs }), 'linked') !== pairs.length) throw targetNotFound();
  }

  private linkedEntry(targets: { name: string }[]): NewEntry[] {
    return targets.length > 0 ? [{ kind: 'linked', items: targets.map((t) => t.name) }] : [];
  }

  /** Adds the entries of one write, numbered in their order, and returns their ids. */
  private async log(tx: Runner, id: string, entries: NewEntry[], stamp: Stamp): Promise<string[]> {
    return this.logAll(tx, new Map([[id, entries]]), stamp);
  }

  /** The same for several issues, each with its own entries. */
  private async logAll(tx: Runner, entries: Map<string, NewEntry[]>, { actor, iso }: Stamp): Promise<string[]> {
    const rows = [...entries].flatMap(([issueId, own]) =>
      own.map((entry, seq) => ({ issueId, entry: { ...entry, id: randomUUID(), by: actor, at: iso, seq: neo4j.int(seq) } })),
    );
    await tx.run(ADD_ENTRIES, { rows });
    return rows.map((row) => row.entry.id);
  }
}
