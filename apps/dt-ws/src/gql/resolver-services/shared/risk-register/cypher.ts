// Every statement of the risk register. Storage:
//   (:Model)-[:HAS_RISK]->(:AnalyzedRisk)-[:EVIDENCED_BY {evidenceKey, source, label, evidenceSentence, …}]->(anchor)
// One edge per anchor; the edges of one piece of evidence share its key. Every mutation starts from the risk's id
// (indexed) through its model's HAS_RISK edge, so a risk no model holds is out of scope.

import { RISK_ANCHOR_LABELS, writeLockClause } from '@dethernety/dt-module';

/**
 * Locks the model, then reads its name, its risks' refIds and its refId high-water marks: the read the refId mint
 * depends on. The lock is held until the create commits, so the marks it writes back cannot be lost to another mint.
 */
export const MINT_REFID_READ = `
MATCH (m:Model {id: $modelId})
${writeLockClause('m')}
WITH m
OPTIONAL MATCH (m)-[:HAS_RISK]->(r:AnalyzedRisk) WHERE r.refId IS NOT NULL
WITH m, collect({refId: r.refId, createdAt: r.createdAt}) AS rows
RETURN m.name AS modelName, m.riskRefIdMarks AS marks, rows`;

/**
 * Creates the risk on its model and stores the model's refId high-water marks with it, so a refId once minted is not
 * minted again. No row when there is no such model.
 */
export const CREATE_RISK = `
MATCH (m:Model {id: $modelId})
SET m.riskRefIdMarks = $marks
CREATE (m)-[:HAS_RISK]->(r:AnalyzedRisk)
SET r += $fields,
    r.riskId = $riskId, r.refId = $refId, r.status = 'open', r.rev = 0,
    r.createdBy = $actor, r.createdAt = $iso, r.updatedBy = $actor, r.updatedAt = $iso
RETURN r.riskId AS riskId`;

/** Another risk of the same model already holds the refId. */
export const REFID_TAKEN = `
MATCH (m:Model)-[:HAS_RISK]->(:AnalyzedRisk {riskId: $riskId})
MATCH (m)-[:HAS_RISK]->(other:AnalyzedRisk)
WHERE other.refId = $refId AND other.riskId <> $riskId
RETURN count(other) AS n`;

/**
 * The rev-guarded edit shared by update and setStatus: one row when the risk was updated. The risk is locked before
 * the rev compare, so on Neo4j a second writer waits and then compares against the first's committed rev. A refId
 * edit also locks the model, after the risk: every refId writer (this, and the mint at create) holds the model lock
 * until commit, so two of them cannot both pass the NOT EXISTS. Only refId edits take the model lock, so concurrent
 * edits of different risks do not conflict on Memgraph. `$uniqueRefId` is null on every other write, which makes
 * the NOT EXISTS vacuous (a parameter left out would be refused by Memgraph).
 */
export function guardedWriteStatement(lockModel: boolean): string {
  return `
MATCH (m:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
${writeLockClause('r')} ${lockModel ? writeLockClause('m') : ''}
WITH m, r
WHERE r.rev = $expectedRev
  AND NOT EXISTS { MATCH (m)-[:HAS_RISK]->(o:AnalyzedRisk) WHERE o.refId = $uniqueRefId AND o.riskId <> $riskId }
SET r += $fields, r.rev = r.rev + 1, r.updatedBy = $actor, r.updatedAt = $iso
RETURN r.rev AS rev`;
}

/** Locks the risk: links, relinks, unlinks and deletes of one risk run one after another. */
export const LOCK_RISK = `
MATCH (:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
${writeLockClause('r')}
RETURN r.riskId AS id`;

/**
 * The risk's model, origin and treatment, and the stored edges of one key: each edge's properties and the label and
 * id of the anchor it points at. No row when no model holds the risk. Read before the hook, and again behind the
 * lock.
 */
export const READ_RISK_STATE = `
MATCH (m:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
OPTIONAL MATCH (r)-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->(a)
WITH m, r, collect(CASE WHEN e IS NULL THEN NULL ELSE {
  props: properties(e),
  label: CASE WHEN a:Model THEN 'Model' WHEN a:Exposure THEN 'Exposure' WHEN a:Component THEN 'Component'
    WHEN a:DataFlow THEN 'DataFlow' WHEN a:SecurityBoundary THEN 'SecurityBoundary' WHEN a:Data THEN 'Data' ELSE NULL END,
  id: a.id
} END) AS edges
RETURN m.id AS modelId, r.origin AS origin, r.treatment AS treatment, [x IN edges WHERE x IS NOT NULL] AS stored`;

/** The distinct evidence keys the risk carries other than `$evidenceKey`: what the evidence-key cap counts. */
export const COUNT_OTHER_KEYS = `
MATCH (:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
OPTIONAL MATCH (r)-[e:EVIDENCED_BY]->()
WHERE e.evidenceKey <> $evidenceKey
RETURN count(DISTINCT e.evidenceKey) AS keys`;

/** Removes the edges of one key, before a relink writes them again. */
export const DELETE_KEY_EDGES = `
MATCH (:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->()
DELETE e`;

/** Removes every edge of one key, behind the risk lock. */
export const UNLINK = `
MATCH (:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
${writeLockClause('r')}
WITH r
MATCH (r)-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->()
DELETE e
RETURN count(e) AS removed`;

/**
 * Deletes the risk and its evidence edges, rev-guarded. `count(r)` always yields one row (0 on a miss), so the caller
 * compares the count.
 */
export const DELETE_RISK = `
MATCH (:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
${writeLockClause('r')}
WITH r
WHERE r.rev = $expectedRev
DETACH DELETE r
RETURN count(r) AS removed`;

/**
 * One model's register: each risk with every evidence edge, what the edge points at (its role and id), and the
 * disposition of an exposure it points at. Ordered by creation time, then risk id.
 */
export const READ_REGISTER = `
MATCH (m:Model {id: $modelId})-[:HAS_RISK]->(r:AnalyzedRisk)
OPTIONAL MATCH (r)-[e:EVIDENCED_BY]->(a)
WITH m, r, collect(CASE WHEN e IS NULL THEN NULL ELSE {
  props: properties(e),
  anchor: CASE WHEN a:Model THEN 'model' WHEN a:Exposure THEN 'exposure' ELSE 'element' END,
  anchorId: a.id,
  dispositionKind: CASE WHEN a:Exposure THEN a.dispositionKind ELSE NULL END,
  dispositionedBy: CASE WHEN a:Exposure THEN a.dispositionedBy ELSE NULL END,
  dispositionedAt: CASE WHEN a:Exposure THEN a.dispositionedAt ELSE NULL END
} END) AS edges
RETURN m.id AS modelId, m.name AS modelName, properties(r) AS risk, [x IN edges WHERE x IS NOT NULL] AS edges
ORDER BY r.createdAt, r.riskId`;

/**
 * Risks across models, for the summary read: the risks are ordered and capped (`$limit`, an integer, one more than the
 * cap so the caller can tell there were more) before their evidence is expanded, so the cap bounds the risks read.
 * The edges read per risk are bounded by what a link may write: at most RISK_CAPS.evidenceKeys keys, each on at most
 * RISK_CAPS.anchors anchors (native evidence on three). Edges stored past those caps by another writer are read too.
 * Each edge brings only what the summary counts: its key, source and link time, its anchor role and an exposure's
 * disposition kind. Two statements, chosen by the caller, so no optional parameter is ever sent: one from the given
 * model ids (each found by the Model id index), one over every model.
 */
function riskRegisterAllStatement(start: string): string {
  return `
${start}
WITH m, r ORDER BY r.createdAt, r.riskId LIMIT $limit
OPTIONAL MATCH (r)-[e:EVIDENCED_BY]->(a)
WITH m, r, collect(CASE WHEN e IS NULL THEN NULL ELSE {
  props: {evidenceKey: e.evidenceKey, source: e.source, linkedAt: e.linkedAt},
  anchor: CASE WHEN a:Model THEN 'model' WHEN a:Exposure THEN 'exposure' ELSE 'element' END,
  dispositionKind: CASE WHEN a:Exposure THEN a.dispositionKind ELSE NULL END
} END) AS edges
RETURN m.id AS modelId, m.name AS modelName, properties(r) AS risk, [x IN edges WHERE x IS NOT NULL] AS edges
ORDER BY r.createdAt, r.riskId`;
}

export const RISK_REGISTER_ALL_BY_MODELS = riskRegisterAllStatement(`UNWIND $modelIds AS modelId
MATCH (m:Model {id: modelId})-[:HAS_RISK]->(r:AnalyzedRisk)`);

// Every model: started from the risks through the riskId index (every risk has an id), not from a label alone, which
// Memgraph serves only by scanning every node when the label has no index of its own.
export const RISK_REGISTER_ALL = riskRegisterAllStatement(`MATCH (r:AnalyzedRisk) WHERE r.riskId IS NOT NULL
MATCH (m:Model)-[:HAS_RISK]->(r)`);

// ── Native evidence: what the platform reads from the model at link time ──────────────────────────────────────────

/**
 * The element of an `element:<id>` key, by id under each element label (each an index lookup): its label and name.
 * One row per label that holds the id; the caller picks by the order of `NATIVE_ELEMENT_LABELS`.
 */
export const NATIVE_ELEMENT_LABELS = ['SecurityBoundary', 'Component', 'DataFlow', 'Data'] as const;
export const READ_NATIVE_ELEMENT = NATIVE_ELEMENT_LABELS.map(
  (label) => `MATCH (n:${label} {id: $elementId}) RETURN '${label}' AS label, n.name AS name`,
).join('\nUNION ALL\n');

/** What an exposure may hang off: the model or an element. The caller picks an owner's label in this order. */
export const EXPOSURE_OWNER_LABELS = ['Model', ...NATIVE_ELEMENT_LABELS] as const;

/**
 * The exposure of an `exposure:<elementId>:<exposureId>` key, expanded from the indexed exposure to what it hangs off
 * (never a label-less match by id): its name and score, and the owner's name and labels. No row when the exposure
 * does not hang off that element.
 */
export const READ_NATIVE_EXPOSURE = `
MATCH (x:Exposure {id: $exposureId})<-[:HAS_EXPOSURE]-(o)
WHERE o.id = $elementId
RETURN x.name AS name, x.score AS score, o.name AS elementName, labels(o) AS elementLabels`;

/** The model's risks and their evidence edges, on the model delete's transaction, before the structural delete. */
export const DELETE_MODEL_RISKS = `
MATCH (:Model {id: $modelId})-[:HAS_RISK]->(r:AnalyzedRisk)
OPTIONAL MATCH (r)-[e]-()
WITH r, count(e) AS rels
DETACH DELETE r
RETURN count(*) AS nodesDeleted, sum(rels) AS relationshipsDeleted`;

/**
 * Risks no model holds. The dry run counts them on a read transaction; the apply deletes them with their evidence
 * edges on a write transaction. The match is the same in both, so the dry run counts exactly what the apply removes.
 */
export function sweepOrphanRisksStatement(apply: boolean): string {
  return `
MATCH (r:AnalyzedRisk) WHERE NOT (r)<-[:HAS_RISK]-(:Model)
OPTIONAL MATCH (r)-[e]-()
WITH r, count(e) AS rels
${apply ? 'DETACH DELETE r' : ''}
RETURN count(*) AS nodes, sum(rels) AS relationships`;
}

// ── Anchors: every anchor inside the risk's model ─────────────────────────────────────────────────────────────────
//
// An anchor is found by label and id (an index lookup) and then proven to belong to the risk's model `m` by routes:
// paths from the anchor up to `m`. The model contains its root boundaries and its data items, boundaries nest by
// BELONGS_TO, a component belongs to a boundary, a data flow is the model's when it touches one of the model's
// components, and a data item is also the model's when a boundary, a component or a flow of the model handles it.
// An exposure is the model's when it hangs off the model or off any element of it. These are the sets the model
// delete treats as the model's, walked upwards.

/** The model's root boundary, from a boundary at any depth. */
const ROOT = '-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(m)';

/** The routes from an element of each kind to the model, each a suffix to the element's pattern. */
const ELEMENT_ROUTES: Record<string, string[]> = {
  SecurityBoundary: [ROOT],
  Component: [`-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`],
  DataFlow: [`-[:FLOWS]-(:Component)-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`],
  Data: [
    '<-[:CONTAINS]-(m)',
    `<-[:HANDLES]-(:SecurityBoundary)${ROOT}`,
    `<-[:HANDLES]-(:Component)-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`,
    `<-[:HANDLES]-(:DataFlow)-[:FLOWS]-(:Component)-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`,
  ],
};

/** Every route from an anchor of `label` (bound as `a`) to `m`. */
export function anchorRoutes(label: string): string[] {
  if (label === 'Exposure') {
    const routes = ['(a)<-[:HAS_EXPOSURE]-(m)'];
    for (const [kind, suffixes] of Object.entries(ELEMENT_ROUTES)) {
      for (const suffix of suffixes) routes.push(`(a)<-[:HAS_EXPOSURE]-(:${kind})${suffix}`);
    }
    return routes;
  }
  const suffixes = ELEMENT_ROUTES[label];
  if (!suffixes) throw new Error(`no anchor routes for label ${JSON.stringify(label)}`);
  return suffixes.map((suffix) => `(a)${suffix}`);
}

/**
 * The link statement for anchors of one label: `$ids` (distinct) of that label, linked to the risk under
 * `$evidenceKey` with `$props` set when the edge is created. Returns `linked`, which must equal the number of ids:
 * an anchor missing, or outside the risk's model, yields no row and no error, so the caller compares. The label is
 * interpolated (a label cannot be a parameter) and comes only from the closed set; anything else throws.
 *
 * Routes are counted in stages, each `WITH` carrying the earlier counts as keys, so no route multiplies another's
 * rows and an aggregating column reads nothing its clause does not project.
 */
export function anchorLinkStatement(label: string): string {
  if (!(RISK_ANCHOR_LABELS as readonly string[]).includes(label)) {
    throw new Error(`not an anchor label: ${JSON.stringify(label)}`);
  }
  if (label === 'Model') {
    // Only the risk's own model, through its HAS_RISK edge.
    return `
MATCH (m:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
UNWIND $ids AS anchorId
WITH m, r, anchorId WHERE m.id = anchorId
MERGE (r)-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->(m)
ON CREATE SET e += $props
RETURN count(e) AS linked`;
  }
  const routes = anchorRoutes(label);
  const stages: string[] = [];
  const counts: string[] = [];
  routes.forEach((route, i) => {
    stages.push(`OPTIONAL MATCH p${i} = ${route}`);
    stages.push(`WITH m, r, a${counts.map((c) => `, ${c}`).join('')}, count(p${i}) AS n${i}`);
    counts.push(`n${i}`);
  });
  return `
MATCH (m:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})
UNWIND $ids AS anchorId
MATCH (a:${label} {id: anchorId})
${stages.join('\n')}
WITH r, a WHERE ${counts.join(' + ')} > 0
MERGE (r)-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->(a)
ON CREATE SET e += $props
RETURN count(e) AS linked`;
}
