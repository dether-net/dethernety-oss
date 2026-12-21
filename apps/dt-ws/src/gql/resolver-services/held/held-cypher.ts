import { coerceNeoInt, writeLockClause } from '@dethernety/dt-module';
import type { DatabaseTransaction } from '../../interfaces/set-instantiation-attributes.interface';
import type { HeldItemFields } from './held-input';
import { HELD_STAMP_PROPERTY } from './held-stamp';

/**
 * The graph statements of held evaluation. Every write is anchored at a labelled element by id and expands outward;
 * the holder label is interpolated only from the closed set below, never from data. Reads of a holder's holdings keep
 * to one model: the item in the model, the holder in the model's tree, and a holder whose tree reaches more than one
 * model is never evaluated. Held statements act only on a held finding with a single element above it.
 */

export type HolderLabel = 'Component' | 'SecurityBoundary';
export const HOLDER_LABELS: readonly HolderLabel[] = ['Component', 'SecurityBoundary'];
const label = (l: HolderLabel): HolderLabel => {
  if (!HOLDER_LABELS.includes(l)) throw new Error(`not a holder label: ${String(l)}`);
  return l;
};

/** A holder whose tree reaches more than one model: no model's evaluation may write on it. */
export class HolderInSeveralModelsError extends Error {}

/** Ids of every holder in the model's tree, each once. */
export const MODEL_HOLDER_IDS_CYPHER = `
  MATCH (:Model {id: $modelId})-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(h)
  WHERE h:Component OR h:SecurityBoundary
  RETURN DISTINCT h.id AS holderId
`;

/** The holder, whether it is a boundary, its component type, and every model its tree reaches. */
export const HOLDER_CYPHER = `
  OPTIONAL MATCH (c:Component {id: $holderId})
  OPTIONAL MATCH (b:SecurityBoundary {id: $holderId})
  WITH coalesce(c, b) AS h
  WHERE h IS NOT NULL
  OPTIONAL MATCH (h)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(m:Model)
  WITH h, collect(DISTINCT m.id) AS modelIds
  RETURN h:SecurityBoundary AS isBoundary, h.type AS componentType, modelIds
`;

/** The holder's holdings of the model's items: every edge's properties, and the item's own fields. */
export const holdingsCypher = (l: HolderLabel) => `
  MATCH (h:${label(l)} {id: $holderId})-[r:HANDLES]->(d:Data)<-[:CONTAINS]-(:Model {id: $modelId})
  WITH d, collect(properties(r)) AS edges
  RETURN d.id AS itemId, edges, d.sensitivity AS sensitivity, d.isCredential AS isCredential,
         d.regulatoryFlags AS regulatoryFlags, d.secrecyPeriod AS secrecyPeriod, d.secretUntil AS secretUntil
`;

/**
 * The data-class bindings of the given items: class, its policy hash, the modules holding it, whether a module dropped
 * it (an orphaned class keeps its findings, as element findings of an orphaned class are kept), the stored answers.
 */
export const ITEM_CLASSES_CYPHER = `
  UNWIND $itemIds AS iid
  MATCH (d:Data {id: iid})-[r:IS_INSTANCE_OF]->(t:DataClass)
  OPTIONAL MATCH (t)<-[:HAS_CLASS]-(m:Module)
  // Each module with the version its last install wrote: one entry per module, never a map of nulls.
  WITH iid, t, r, collect(CASE WHEN m IS NULL THEN null ELSE {name: m.name, version: m.version} END) AS moduleRows
  OPTIONAL MATCH (t)<-[:HAS_ORPHANED_CLASS]-(om:Module)
  WITH iid, t, r, moduleRows, count(om) > 0 AS orphaned
  RETURN iid AS itemId, t.id AS classId, t.policyHash AS policyHash, moduleRows, orphaned, properties(r) AS props
`;

/** The modules an install recorded as declaring judged link fields, with the version that install wrote. */
export const JUDGED_MODULES_CYPHER = `
  MATCH (m:Module)
  WHERE m.declaresJudgedFields = true
  RETURN m.name AS name, m.version AS version
`;

/** Every model's id. */
export const ALL_MODEL_IDS_CYPHER = `
  MATCH (m:Model)
  WHERE m.id IS NOT NULL
  RETURN m.id AS modelId
`;

/** The models with a data item bound to a data class one of the modules holds. */
export const MODELS_WITH_MODULE_DATA_CLASSES_CYPHER = `
  UNWIND $moduleNames AS mn
  MATCH (:Module {name: mn})-[:HAS_CLASS]->(t:DataClass)<-[:IS_INSTANCE_OF]-(d:Data)<-[:CONTAINS]-(m:Model)
  RETURN DISTINCT m.id AS modelId
`;

/**
 * For each item, the boundaries above each of its other holders, walked upward from the holder (bounded by the tree's
 * depth; never down a boundary's subtree). A boundary that is among them holds a copy another holder inside it holds.
 */
export const OTHER_HOLDER_ANCESTORS_CYPHER = `
  UNWIND $itemIds AS iid
  MATCH (d:Data {id: iid})<-[:HANDLES]-(x)
  WHERE (x:Component OR x:SecurityBoundary) AND x.id <> $holderId
  MATCH (x)-[:BELONGS_TO*1..50]->(a:SecurityBoundary)
  RETURN iid AS itemId, collect(DISTINCT a.id) AS ancestorIds
`;

/**
 * The holder's system-written held findings, with what decides their staleness, and how many elements each hangs off:
 * one connected to a second element is shared, and the held path leaves it alone.
 */
export const heldFindingsCypher = (l: HolderLabel) => `
  MATCH (c:${label(l)} {id: $holderId})
  WITH c
  MATCH (c)-[:HAS_EXPOSURE]->(e:Exposure)-[:IS_EXPOSURE_OF]->(k)
  WHERE coalesce(e.heldData, false) AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
  OPTIONAL MATCH (parent)-[:HAS_EXPOSURE]->(e)
  WITH e, k, count(DISTINCT parent) AS parents
  // The items it is about: its relations, after the parents are counted so neither multiplies the other.
  OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)
  WITH e, k, parents, collect(DISTINCT d.id) AS aboutDataIds
  RETURN e.id AS id, e.name AS name, k.id AS classId, aboutDataIds, e.aboutDataCount AS aboutDataCount,
         e.dispositionKind IS NOT NULL AND coalesce(e.dispositionStale, false) = false AS flaggable, parents
`;

/** Lock the items in ascending id order. Taken first in a held write, before the holder and before any read. */
export const LOCK_ITEMS_CYPHER = `
  UNWIND $itemIds AS iid
  MATCH (d:Data {id: iid})
  WITH d ORDER BY d.id
  ${writeLockClause('d')}
  RETURN count(d) AS locked
`;

/** Lock the holder, by its label. Taken after the items. */
export const lockHolderCypher = (l: HolderLabel) => `
  MATCH (h:${label(l)} {id: $holderId})
  ${writeLockClause('h')}
  RETURN count(h) AS locked
`;

/**
 * Mark the named system findings of the class as held, and relate each to the items it is about (`AFFECTS_DATA`),
 * with how many it was written for (`aboutDataCount`); never a shared finding. A relation to an item it is no longer
 * about goes. Every item named is held now, so it exists and the caller's transaction has locked it; an earlier
 * finding's `aboutDataIds` property goes too.
 */
export const markHeldCypher = (l: HolderLabel) => `
  MATCH (c:${label(l)} {id: $holderId})
  WITH c
  UNWIND $rows AS row
  MATCH (c)-[:HAS_EXPOSURE]->(e:Exposure {name: row.name})-[:IS_EXPOSURE_OF]->(k)
  WHERE k.id = $classId AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
  WITH e, row.aboutDataIds AS aboutDataIds
  ${writeLockClause('e')}
  WITH e, aboutDataIds
  OPTIONAL MATCH (parent)-[:HAS_EXPOSURE]->(e)
  WITH e, aboutDataIds, count(DISTINCT parent) AS parents
  WHERE parents = 1
  SET e.heldData = true, e.aboutDataCount = size(aboutDataIds)
  REMOVE e.aboutDataIds
  WITH e, aboutDataIds
  OPTIONAL MATCH (e)-[old:AFFECTS_DATA]->(gone:Data)
  WHERE NOT gone.id IN aboutDataIds
  DELETE old
  WITH DISTINCT e, aboutDataIds
  UNWIND aboutDataIds AS iid
  MATCH (d:Data {id: iid})
  MERGE (e)-[:AFFECTS_DATA]->(d)
  RETURN count(DISTINCT e) AS linked
`;

/** Delete the class's held findings the rules no longer return; never a shared one. */
export const deleteObsoleteHeldCypher = (l: HolderLabel) => `
  MATCH (c:${label(l)} {id: $holderId})
  WITH c
  MATCH (c)-[:HAS_EXPOSURE]->(e:Exposure)-[:IS_EXPOSURE_OF]->(k)
  WHERE k.id = $classId AND coalesce(e.heldData, false) AND NOT e.name IN $names
    AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
  WITH DISTINCT e
  // Locked before its elements are counted: under read committed, an edge another element commits after the count
  // would otherwise go with the delete.
  ${writeLockClause('e')}
  WITH e
  OPTIONAL MATCH (parent)-[:HAS_EXPOSURE]->(e)
  WITH e, count(DISTINCT parent) AS parents
  WHERE parents = 1
  DETACH DELETE e
  RETURN count(*) AS deleted
`;

/** Flag the given held findings for review, when they carry a disposition not yet flagged; never a shared one. */
export const flipHeldStaleCypher = (l: HolderLabel) => `
  MATCH (c:${label(l)} {id: $holderId})
  WITH c
  MATCH (c)-[:HAS_EXPOSURE]->(e:Exposure)
  WHERE e.id IN $ids AND coalesce(e.heldData, false) AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
    AND e.dispositionKind IS NOT NULL AND coalesce(e.dispositionStale, false) = false
  WITH DISTINCT e
  ${writeLockClause('e')}
  WITH e
  OPTIONAL MATCH (parent)-[:HAS_EXPOSURE]->(e)
  WITH e, count(DISTINCT parent) AS parents
  WHERE parents = 1
  SET e.dispositionStale = true
  RETURN count(e) AS flipped
`;

/**
 * Write each pair's entry for the class on every `HANDLES` edge from the holder to the item, keeping the entries of
 * other classes. Anchored at the holder (bound by the caller's lock) and expanded outward to the items by id.
 */
export const writeHeldStampsCypher = (l: HolderLabel) => `
  MATCH (h:${label(l)} {id: $holderId})
  UNWIND $entries AS s
  MATCH (h)-[r:HANDLES]->(d:Data {id: s.itemId})
  SET r.${HELD_STAMP_PROPERTY} = [x IN coalesce(r.${HELD_STAMP_PROPERTY}, []) WHERE NOT x STARTS WITH $classPrefix] + [s.entry]
  RETURN count(r) AS stamped
`;

/**
 * Remove the class's entry from every `HANDLES` edge of the holder to an item outside `$keepItemIds`: a pair that left
 * the unit, or is skipped, holds no entry for it, so when it comes back it is evaluated again.
 */
export const clearHeldStampsCypher = (l: HolderLabel) => `
  MATCH (h:${label(l)} {id: $holderId})-[r:HANDLES]->(d:Data)
  WHERE NOT d.id IN $keepItemIds
    AND any(x IN coalesce(r.${HELD_STAMP_PROPERTY}, []) WHERE x STARTS WITH $classPrefix)
  SET r.${HELD_STAMP_PROPERTY} = [x IN r.${HELD_STAMP_PROPERTY} WHERE NOT x STARTS WITH $classPrefix]
  RETURN count(r) AS cleared
`;

/** The models a data item belongs to; no row for an element of another kind. */
export const ITEM_MODELS_CYPHER = `
  MATCH (:Data {id: $itemId})<-[:CONTAINS]-(m:Model)
  RETURN DISTINCT m.id AS modelId
`;

/**
 * The models each element belongs to, one row per element id: an item by `CONTAINS`, a holder by its tree, a flow by the
 * trees of the components at both its ends.
 */
export const ELEMENTS_MODELS_CYPHER = `
  UNWIND $elementIds AS elementId
  OPTIONAL MATCH (:Data {id: elementId})<-[:CONTAINS]-(dm:Model)
  OPTIONAL MATCH (:Component {id: elementId})-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(cm:Model)
  OPTIONAL MATCH (:SecurityBoundary {id: elementId})-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(bm:Model)
  OPTIONAL MATCH (:DataFlow {id: elementId})-[:FLOWS]-(:Component)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(fm:Model)
  WITH elementId, collect(DISTINCT dm.id) AS dms, collect(DISTINCT cm.id) AS cms, collect(DISTINCT bm.id) AS bms,
       collect(DISTINCT fm.id) AS fms
  RETURN elementId, dms + cms + bms + fms AS modelIds
`;

/** The in-model holders of an item. */
export const ITEM_HOLDERS_CYPHER = `
  MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data {id: $itemId})<-[:HANDLES]-(h)
  WHERE h:Component OR h:SecurityBoundary
  WITH DISTINCT h
  MATCH (h)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(:Model {id: $modelId})
  RETURN DISTINCT h.id AS holderId
`;

/**
 * The model's tree holders carrying a held finding related to the item. Started from the item, so only the findings
 * about it are touched, then walked up to the model.
 */
export const HOLDERS_NAMING_ITEM_CYPHER = `
  MATCH (:Data {id: $itemId})<-[:AFFECTS_DATA]-(e:Exposure)<-[:HAS_EXPOSURE]-(h)
  WHERE (h:Component OR h:SecurityBoundary) AND coalesce(e.heldData, false)
  WITH DISTINCT h
  MATCH (h)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(:Model {id: $modelId})
  RETURN DISTINCT h.id AS holderId
`;

/**
 * Whether a held finding `e` of holder `h` is orphaned: no evaluation would keep it, whatever rules are loaded. Its
 * data class is gone; or every item it was written for is gone and the holder holds no other item of its class (were
 * there one, the evaluation decides, and a disposition is kept and flagged). Counted with OPTIONAL MATCH, so every
 * engine reads it alike; it ends with the WHERE that keeps the orphaned ones.
 */
const ORPHANED_CONDITION = `
  OPTIONAL MATCH (e)-[:IS_EXPOSURE_OF]->(k)
  WITH h, e, count(DISTINCT k) AS classes, collect(DISTINCT k.id) AS classIds
  OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)
  WITH h, e, classes, classIds, count(DISTINCT d) AS related
  OPTIONAL MATCH (h)-[:HANDLES]->(b:Data)-[:IS_INSTANCE_OF]->(bk)
  WHERE bk.id IN classIds
  WITH h, e, classes, related, count(DISTINCT b) AS bound
  WHERE classes = 0 OR (coalesce(e.aboutDataCount, 0) > 0 AND related = 0 AND bound = 0)`;

/**
 * The model's tree holders with orphaned held findings (`ORPHANED_CONDITION`), one row per holder with the findings'
 * ids. A holder whose tree reaches more than one model is left out: no model's held write touches it.
 */
export const ORPHANED_HELD_CYPHER = `
  MATCH (:Model {id: $modelId})-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(h)-[:HAS_EXPOSURE]->(e:Exposure)
  WHERE (h:Component OR h:SecurityBoundary) AND coalesce(e.heldData, false) AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
  WITH DISTINCT h, e
  ${ORPHANED_CONDITION}
  WITH h, collect(e.id) AS ids
  MATCH (h)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(m:Model)
  WITH h, ids, count(DISTINCT m) AS models
  WHERE models = 1
  RETURN h.id AS holderId, h:SecurityBoundary AS isBoundary, ids
`;

/**
 * Remove the named held findings of the holder that are still orphaned once locked; never a shared one. Run after the
 * holder's lock, in the same transaction.
 */
export const removeOrphanedHeldCypher = (l: HolderLabel) => `
  MATCH (h:${label(l)} {id: $holderId})-[:HAS_EXPOSURE]->(e:Exposure)
  WHERE e.id IN $ids AND coalesce(e.heldData, false) AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
  WITH DISTINCT h, e
  ${writeLockClause('e')}
  WITH h, e
  OPTIONAL MATCH (parent)-[:HAS_EXPOSURE]->(e)
  WITH h, e, count(DISTINCT parent) AS parents
  WHERE parents = 1
  ${ORPHANED_CONDITION}
  DETACH DELETE e
  RETURN count(*) AS removed
`;

// ── The holder's state ──────────────────────────────────────────────────────────────────────────────

export interface HeldItemClass {
  classId: string;
  policyHash: string | null;
  modules: string[];
  /** The graph's version of the class's module, when exactly one module holds it; else null. */
  moduleVersion: string | null;
  /** A module dropped the class: its held findings are kept, not evaluated. */
  orphaned: boolean;
  props: Record<string, unknown>;
}

export interface HeldHolding {
  itemId: string;
  edges: Record<string, unknown>[];
  fields: HeldItemFields;
  classes: HeldItemClass[];
  /** A boundary pair where another holder inside the boundary holds the same item. */
  skipped: boolean;
}

export interface HeldFindingRow {
  id: string;
  name: string;
  classId: string;
  /** The items it is related to (`AFFECTS_DATA`) now. */
  aboutDataIds: string[];
  /** How many items it was written for; null for a finding written before the relation. */
  aboutDataCount: number | null;
  flaggable: boolean;
}

export interface HolderState {
  holderId: string;
  label: HolderLabel;
  isBoundary: boolean;
  componentType: unknown;
  holdings: HeldHolding[];
  /** Its held findings with this holder as their only element. */
  findings: HeldFindingRow[];
  /** Its held findings also connected to another element: left alone, their names never written. */
  sharedFindings: { classId: string; name: string }[];
  /**
   * The modules an install recorded as declaring judged link fields, with the version it recorded, by name. Read in the
   * same transaction as the rest, so a write's re-read sees an install that happened meanwhile.
   */
  judgedModules: { name: string; version: string | null }[];
}

const plain = (value: unknown): Record<string, unknown> => {
  if (value && typeof value === 'object' && 'properties' in (value as object) && typeof (value as any).properties === 'object') {
    return { ...(value as any).properties };
  }
  return value && typeof value === 'object' ? { ...(value as Record<string, unknown>) } : {};
};
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const count = (value: unknown): number => Number(coerceNeoInt(value) ?? 0);

/**
 * Read one holder's state for a model: the holder, its in-model holdings with their items' classes and
 * the boundary skip, and its held findings. Null when the holder does not exist or is not in the model's tree; a
 * holder whose tree reaches another model too throws `HolderInSeveralModelsError`. Run in a read transaction to plan,
 * and again in the write transaction, after the locks, to re-check.
 */
export async function readHolderState(tx: DatabaseTransaction, modelId: string, holderId: string): Promise<HolderState | null> {
  const head = await tx.run(HOLDER_CYPHER, { holderId });
  const row = head.records[0];
  if (!row) return null;
  const modelIds = strings(row.get('modelIds'));
  if (!modelIds.includes(modelId)) return null;
  if (modelIds.length > 1) throw new HolderInSeveralModelsError(`holder ${holderId} is in more than one model`);
  const isBoundary = row.get('isBoundary') === true;
  const l: HolderLabel = isBoundary ? 'SecurityBoundary' : 'Component';

  const holdings: HeldHolding[] = (await tx.run(holdingsCypher(l), { holderId, modelId })).records.map((r: any) => ({
    itemId: r.get('itemId') as string,
    edges: ((r.get('edges') as unknown[]) ?? []).map(plain),
    fields: {
      sensitivity: r.get('sensitivity'),
      isCredential: r.get('isCredential'),
      regulatoryFlags: r.get('regulatoryFlags'),
      secrecyPeriod: r.get('secrecyPeriod'),
      secretUntil: r.get('secretUntil'),
    },
    classes: [],
    skipped: false,
  }));
  const byItem = new Map(holdings.map((h) => [h.itemId, h]));
  const itemIds = [...byItem.keys()];

  if (itemIds.length > 0) {
    for (const r of (await tx.run(ITEM_CLASSES_CYPHER, { itemIds })).records as any[]) {
      const holding = byItem.get(r.get('itemId') as string);
      if (!holding) continue;
      const classId = r.get('classId') as string;
      const props = plain(r.get('props'));
      const existing = holding.classes.find((c) => c.classId === classId);
      // An item bound to one class more than once: its answers merged, as the save merges them.
      if (existing) Object.assign(existing.props, props);
      else {
        const moduleRows = (Array.isArray(r.get('moduleRows')) ? r.get('moduleRows') : []).filter(
          (row: unknown): row is { name: unknown; version: unknown } => !!row && typeof row === 'object',
        );
        const modules = moduleRows.map((row: { name: unknown }) => row.name).filter((n: unknown): n is string => typeof n === 'string');
        holding.classes.push({
          classId,
          policyHash: str(r.get('policyHash')),
          modules,
          moduleVersion: moduleRows.length === 1 ? str(moduleRows[0].version) : null,
          orphaned: r.get('orphaned') === true,
          props,
        });
      }
    }
    if (isBoundary) {
      for (const r of (await tx.run(OTHER_HOLDER_ANCESTORS_CYPHER, { itemIds, holderId })).records as any[]) {
        const holding = byItem.get(r.get('itemId') as string);
        if (holding && strings(r.get('ancestorIds')).includes(holderId)) holding.skipped = true;
      }
    }
  }

  const findings: HeldFindingRow[] = [];
  const sharedFindings: { classId: string; name: string }[] = [];
  for (const r of (await tx.run(heldFindingsCypher(l), { holderId })).records as any[]) {
    const finding = {
      id: r.get('id') as string,
      name: r.get('name') as string,
      classId: r.get('classId') as string,
      aboutDataIds: strings(r.get('aboutDataIds')),
      aboutDataCount: r.get('aboutDataCount') === null || r.get('aboutDataCount') === undefined ? null : count(r.get('aboutDataCount')),
      flaggable: r.get('flaggable') === true,
    };
    if (count(r.get('parents')) > 1) sharedFindings.push({ classId: finding.classId, name: finding.name });
    else findings.push(finding);
  }

  const judgedModules = (await tx.run(JUDGED_MODULES_CYPHER, {})).records
    .map((r: any) => ({ name: str(r.get('name')), version: str(r.get('version')) }))
    .filter((m: { name: string | null }): m is { name: string; version: string | null } => m.name !== null)
    .sort((a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return { holderId, label: l, isBoundary, componentType: row.get('componentType'), holdings, findings, sharedFindings, judgedModules };
}
