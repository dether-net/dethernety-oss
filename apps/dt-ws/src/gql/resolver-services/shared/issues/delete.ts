// What deletes issues: an issue's own delete, the delete of its model and the delete of its class. All three run these
// steps in a transaction of their own, so an issue never leaves its links or its log behind.

import { plain } from '../risk-register/rows';
import type { Runner } from '../risk-register/store';
import type { IssueLinkKind } from './contract';
import {
  DELETE_ISSUES,
  DELETE_ISSUE_ENTRIES,
  DELETE_ISSUE_LINKS,
  LOCK_ISSUES,
  LOCK_MODELS,
  READ_CLASS_ISSUES,
  READ_ISSUES_IN_NO_OTHER_MODEL,
  READ_ISSUE_MODELS,
  READ_LIVE_TARGETS,
  READ_MODEL_ISSUES,
  targetModelsStatement,
} from './cypher';

export interface DeleteCounts {
  nodesDeleted: number;
  relationshipsDeleted: number;
}

type Row = { get(key: string): unknown };

const textOf = (rec: Row, key: string): string => String(plain(rec.get(key)));

/** Deletes issues with their log and their links, each in a statement of its own. The caller holds their locks. */
export async function deleteIssues(tx: Runner, ids: string[]): Promise<DeleteCounts> {
  const counts = { nodesDeleted: 0, relationshipsDeleted: 0 };
  if (ids.length === 0) return counts;
  for (const statement of [DELETE_ISSUE_ENTRIES, DELETE_ISSUE_LINKS, DELETE_ISSUES]) {
    const [rec] = (await tx.run(statement, { ids })).records;
    counts.nodesDeleted += Number(plain(rec?.get('nodes')) ?? 0);
    counts.relationshipsDeleted += Number(plain(rec?.get('relationships')) ?? 0);
  }
  return counts;
}

/** Locks what deleting the issues writes: the models their links are in, then the issues. */
export async function lockForDelete(tx: Runner, ids: string[]): Promise<void> {
  const models = (await tx.run(READ_ISSUE_MODELS, { ids })).records.map((rec) => textOf(rec, 'id'));
  if (models.length > 0) await tx.run(LOCK_MODELS, { ids: models });
  await tx.run(LOCK_ISSUES, { ids });
}

/**
 * The issues that go with a model: those with a link recorded in it and none in another model, neither recorded nor
 * now. The recorded models alone would not do: an analysis linked under one model can be bound to a second one later.
 * The model delete and the count shown before it both ask here. An analysis bound to a second model while its first is
 * being deleted may be missed: nothing locks the analysis. An issue kept because its analysis is in another model now
 * shows no model once this one is gone, and does not go with that other model later.
 */
export async function issuesOnlyInModel(tx: Runner, modelId: string): Promise<{ id: string; unfinished: boolean }[]> {
  const found = new Map(
    (await tx.run(READ_ISSUES_IN_NO_OTHER_MODEL, { modelId })).records.map((rec) => [textOf(rec, 'id'), rec.get('unfinished') === true]),
  );
  if (found.size === 0) return [];
  const issuesByTarget = new Map<IssueLinkKind, Map<string, string[]>>();
  for (const rec of (await tx.run(READ_LIVE_TARGETS, { ids: [...found.keys()] })).records) {
    const kind = rec.get('kind') as IssueLinkKind;
    const targets = issuesByTarget.get(kind) ?? new Map<string, string[]>();
    issuesByTarget.set(kind, targets);
    const targetId = textOf(rec, 'targetId');
    targets.set(targetId, [...(targets.get(targetId) ?? []), textOf(rec, 'issueId')]);
  }
  for (const [kind, targets] of issuesByTarget) {
    const statement = targetModelsStatement(kind);
    if (!statement) continue;
    for (const rec of (await tx.run(statement, { ids: [...targets.keys()] })).records) {
      if (textOf(rec, 'id') === modelId) continue;
      for (const issueId of targets.get(textOf(rec, 'targetId'))!) found.delete(issueId);
    }
  }
  return [...found].map(([id, unfinished]) => ({ id, unfinished }));
}

/**
 * Deletes the issues that go with a model, in the model delete's transaction and behind its lock on the model, before
 * anything the issues are linked to is deleted.
 *
 * Every issue with a link in the model is locked, not only those that would go: a link to another model, or the
 * removal of one, locks the issue but not this model. No issue can gain a link in this model meanwhile, since that
 * takes the model's lock.
 */
export async function deleteIssuesOnlyInModel(tx: Runner, modelId: string): Promise<DeleteCounts & { issuesDeleted: number }> {
  const inModel = (await tx.run(READ_MODEL_ISSUES, { modelId })).records.map((rec) => textOf(rec, 'id'));
  if (inModel.length === 0) return { issuesDeleted: 0, nodesDeleted: 0, relationshipsDeleted: 0 };
  await tx.run(LOCK_ISSUES, { ids: inModel });
  const ids = (await issuesOnlyInModel(tx, modelId)).map((issue) => issue.id);
  return { issuesDeleted: ids.length, ...(await deleteIssues(tx, ids)) };
}

/**
 * Deletes the issues among the counted instances of a class, in the class delete's transaction and behind its lock on
 * the class. An issue created meanwhile is left: it makes the class delete fail. A create locks its models before the
 * class: should the two meet, the database ends one of them and the driver runs it again.
 */
export async function deleteIssuesOfClass(tx: Runner, classId: string, instances: unknown[]): Promise<void> {
  const ids = (await tx.run(READ_CLASS_ISSUES, { classId, instances })).records.map((rec) => textOf(rec, 'id'));
  if (ids.length === 0) return;
  await lockForDelete(tx, ids);
  await deleteIssues(tx, ids);
}
