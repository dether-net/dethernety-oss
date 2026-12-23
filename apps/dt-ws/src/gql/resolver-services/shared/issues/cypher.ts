// Every statement of the issue service. Storage:
//   (:Issue)-[:IS_INSTANCE_OF]->(:IssueClass)
//   (:Issue)-[:HAS_LINK]->(:IssueLink)-[:LINKS_TO]->(target), and -[:IN_MODEL]->(:Model) for each of its models
//   (:Issue)-[:HAS_ENTRY]->(:IssueEntry), the log
//   (:Issue)-[:DUPLICATE_OF]->(:Issue)
// A link is a node, so it stays when its target is deleted. Issues of the older shape carry no `rev`: every statement
// that reads or writes an issue asks for one, so none of them reaches those.

import { writeLockClause } from '@dethernety/dt-module';
import { EXPOSURE_OWNER_LABELS, anchorRoutes } from '../risk-register/cypher';
import { ISSUE_CAPS, type IssueLinkKind } from './contract';

/**
 * A name read from the graph, cut before it leaves the database: nothing there limits its length, and a read repeats
 * it. Twice what a link remembers, so that the text on one line is still cut in one place, `frozenText`.
 */
const cutName = (name: string): string => `left(toString(${name}), ${2 * ISSUE_CAPS.linkName})`;

/**
 * The label of each kind of target and the property that holds its id: a closed set, since a label is interpolated.
 * The order is the one a kind is picked in, should two nodes carry one id.
 */
export const TARGET_LABELS: Record<IssueLinkKind, { label: string; key: 'id' | 'riskId' }> = {
  exposure: { label: 'Exposure', key: 'id' },
  risk: { label: 'AnalyzedRisk', key: 'riskId' },
  component: { label: 'Component', key: 'id' },
  data_flow: { label: 'DataFlow', key: 'id' },
  boundary: { label: 'SecurityBoundary', key: 'id' },
  data: { label: 'Data', key: 'id' },
  control: { label: 'Control', key: 'id' },
  countermeasure: { label: 'Countermeasure', key: 'id' },
  analysis: { label: 'Analysis', key: 'id' },
  model: { label: 'Model', key: 'id' },
};

function targetOf(kind: string): { label: string; key: string } {
  if (!Object.prototype.hasOwnProperty.call(TARGET_LABELS, kind)) throw new Error(`not a link kind: ${JSON.stringify(kind)}`);
  return TARGET_LABELS[kind as IssueLinkKind];
}

// ── Targets: what an id names, what it hangs off and the models it belongs to ────────────────────────────────────

/** The nodes the ids name, each label by its own index. A risk has no name: its reference id and event stand for it. */
export const FIND_TARGETS = Object.entries(TARGET_LABELS)
  .map(
    ([kind, { label, key }]) => `UNWIND $ids AS targetId
MATCH (t:${label} {${key}: targetId})
RETURN targetId, '${kind}' AS kind, ${cutName('t.name')} AS name, t.refId AS refId, ${cutName('t.eventText')} AS eventText,
       ${kind === 'exposure' ? 't.score' : 'null'} AS score`,
  )
  .join('\nUNION ALL\n');

/** What a target of each kind hangs off: the edge from it, and the order an owner's label is picked in. */
export const TARGET_OWNERS: Partial<Record<IssueLinkKind, { edge: string; labels: readonly string[] }>> = {
  exposure: { edge: 'HAS_EXPOSURE', labels: EXPOSURE_OWNER_LABELS },
  countermeasure: { edge: 'HAS_COUNTERMEASURE', labels: ['Control'] },
  analysis: { edge: 'ANALYZED_BY', labels: [...EXPOSURE_OWNER_LABELS, 'Exposure', 'Control', 'Countermeasure'] },
};

/** The owners of targets of one kind; null for a kind that has none. */
export function targetOwnersStatement(kind: string): string | null {
  const { label } = targetOf(kind);
  const owner = TARGET_OWNERS[kind as IssueLinkKind];
  return owner
    ? `
UNWIND $ids AS targetId
MATCH (t:${label} {id: targetId})<-[:${owner.edge}]-(o)
RETURN targetId, o.id AS id, ${cutName('o.name')} AS name, labels(o) AS labels`
    : null;
}

/**
 * The routes from `(a)` to its models. An element's and an exposure's are the risk register's, with the model bound by
 * its label in place of a model already found.
 */
function modelRoutes(kind: IssueLinkKind): string[] {
  const upward = (label: string, from = '') =>
    anchorRoutes(label).map((route) => route.replace(/^\(a\)/, `(a)${from}`).replace(/\(m\)$/, '(m:Model)'));
  switch (kind) {
    case 'risk':
      return ['(a)<-[:HAS_RISK]-(m:Model)'];
    case 'exposure':
    case 'component':
    case 'data_flow':
    case 'boundary':
    case 'data':
      return upward(TARGET_LABELS[kind].label);
    case 'analysis':
      return [...EXPOSURE_OWNER_LABELS, 'Exposure'].flatMap((label) =>
        label === 'Model' ? ['(a)<-[:ANALYZED_BY]-(m:Model)'] : upward(label, `<-[:ANALYZED_BY]-(:${label})`),
      );
    default:
      return [];
  }
}

/**
 * The distinct models of targets of one kind; null for a kind that has no route: a model is its own, and a control
 * lives in a folder. Each route is collected in a stage of its own, so none multiplies another's rows.
 */
export function targetModelsStatement(kind: string): string | null {
  const { label, key } = targetOf(kind);
  const routes = modelRoutes(kind as IssueLinkKind);
  if (routes.length === 0) return null;
  const found: string[] = [];
  const stages = routes.map((route, i) => {
    const stage = `OPTIONAL MATCH ${route}
WITH targetId, a${found.map((f) => `, ${f}`).join('')}, collect(DISTINCT m) AS m${i}`;
    found.push(`m${i}`);
    return stage;
  });
  return `
UNWIND $ids AS targetId
MATCH (a:${label} {${key}: targetId})
${stages.join('\n')}
UNWIND ${found.join(' + ')} AS model
RETURN DISTINCT targetId, model.id AS id, ${cutName('model.name')} AS name`;
}

// ── Locks: the models first, then the issues, each by id ─────────────────────────────────────────────────────────

/** Locks the models in id order. */
export const LOCK_MODELS = `
UNWIND $ids AS modelId
MATCH (m:Model {id: modelId})
WITH m ORDER BY m.id
${writeLockClause('m')}
RETURN count(m) AS locked`;

/** Locks the issues in id order. On Neo4j it still returns one that a writer it waited for deleted: read it again. */
export const LOCK_ISSUES = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId}) WHERE i.rev IS NOT NULL
WITH i ORDER BY i.id
${writeLockClause('i')}
RETURN count(i) AS locked`;

// ── Writes ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Creates the issue on its class. No row when there is no such class. */
export const CREATE_ISSUE = `
MATCH (c:IssueClass {id: $classId})
CREATE (i:Issue)-[:IS_INSTANCE_OF]->(c)
SET i += $fields,
    i.id = $id, i.className = ${cutName('c.name')}, i.status = 'open', i.rev = 0,
    i.createdBy = $actor, i.createdAt = $iso, i.updatedBy = $actor, i.updatedAt = $iso
RETURN i.id AS id`;

export const READ_FIELDS = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId}) WHERE i.rev IS NOT NULL
RETURN properties(i) AS issue`;

/** Writes the same fields to each issue and raises its revision, behind its lock and after its revision was compared. */
export const WRITE_FIELDS = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId}) WHERE i.rev IS NOT NULL
SET i += $fields, i.rev = i.rev + 1, i.updatedBy = $actor, i.updatedAt = $iso
RETURN i.rev AS rev`;

/** Stamps a change that leaves the revision alone: of the links or the notes. */
export const TOUCH = `
MATCH (i:Issue {id: $id}) WHERE i.rev IS NOT NULL
SET i.updatedBy = $actor, i.updatedAt = $iso
RETURN i.id AS id`;

/** The issue each of the issues duplicates, where there is one. */
export const READ_SURVIVORS = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId})-[:DUPLICATE_OF]->(s:Issue) WHERE i.rev IS NOT NULL
RETURN i.id AS issueId, s.id AS id`;

export const REMOVE_DUPLICATE_OF = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId})-[e:DUPLICATE_OF]->(:Issue) WHERE i.rev IS NOT NULL
DELETE e`;

export const ADD_DUPLICATE_OF = `
MATCH (s:Issue {id: $survivorId}) WHERE s.rev IS NOT NULL
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId}) WHERE i.rev IS NOT NULL
CREATE (i)-[:DUPLICATE_OF]->(s)
RETURN count(i) AS linked`;

/** The ids an issue is linked to. No row when there is no such issue. */
export const READ_TARGET_IDS = `
MATCH (i:Issue {id: $id}) WHERE i.rev IS NOT NULL
OPTIONAL MATCH (i)-[:HAS_LINK]->(l:IssueLink)
RETURN i.id AS id, collect(l.targetId) AS targetIds`;

/** Links the issue to targets of one kind; `linked` falls short when one of them is gone. */
export function createLinksStatement(kind: string): string {
  const { label, key } = targetOf(kind);
  return `
MATCH (i:Issue {id: $id}) WHERE i.rev IS NOT NULL
UNWIND $links AS link
MATCH (t:${label} {${key}: link.targetId})
CREATE (i)-[:HAS_LINK]->(l:IssueLink)-[:LINKS_TO]->(t)
SET l = link
RETURN count(l) AS linked`;
}

/** One edge per link and model; the caller names only pairs that have none. */
export const LINK_MODELS = `
UNWIND $pairs AS pair
MATCH (l:IssueLink {id: pair.linkId})
MATCH (m:Model {id: pair.modelId})
CREATE (l)-[:IN_MODEL]->(m)
RETURN count(l) AS linked`;

/** The links of the issues, with what copying one needs. */
export const READ_ISSUE_LINKS = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId})-[:HAS_LINK]->(l:IssueLink) WHERE i.rev IS NOT NULL
OPTIONAL MATCH (l)-[:IN_MODEL]->(m:Model)
RETURN issueId, l.id AS id, l.targetId AS targetId, ${cutName('l.name')} AS name, l.linkedAt AS linkedAt, collect(m.id) AS modelIds`;

/** Gives the issue a copy of each link, who made it and when included; LINK_MODELS adds the models of the copies. */
export const COPY_LINKS = `
MATCH (i:Issue {id: $id}) WHERE i.rev IS NOT NULL
UNWIND $copies AS copy
MATCH (source:IssueLink {id: copy.sourceId})
CREATE (i)-[:HAS_LINK]->(l:IssueLink)
SET l = properties(source), l.id = copy.id
RETURN count(l) AS linked`;

/** Points each copy at the target of its link; a link whose target is gone has none. */
export const COPY_LINK_TARGETS = `
UNWIND $copies AS copy
MATCH (source:IssueLink {id: copy.sourceId})-[:LINKS_TO]->(t)
MATCH (l:IssueLink {id: copy.id})
CREATE (l)-[:LINKS_TO]->(t)
RETURN count(l) AS linked`;

/** From a link `l`: its models' ids, its target and how many owners an exposure has, beside what is carried along. */
const linkStages = (carried = ''): string => `OPTIONAL MATCH (l)-[:IN_MODEL]->(m:Model)
WITH ${carried}l, collect(m.id) AS modelIds
OPTIONAL MATCH (l)-[:LINKS_TO]->(t)
OPTIONAL MATCH (t)<-[:HAS_EXPOSURE]-(o)
WITH ${carried}l, modelIds, t, count(o) AS owners`;

/** A link as it is read, after its stages. */
const LINK = `{
  props: properties(l),
  modelIds: modelIds,
  owners: owners,
  target: CASE WHEN t IS NULL THEN NULL ELSE {
    name: ${cutName('t.name')}, refId: t.refId, eventText: ${cutName('t.eventText')}, status: t.status, treatment: t.treatment,
    dispositionKind: t.dispositionKind, dispositionedBy: t.dispositionedBy, dispositionedAt: t.dispositionedAt,
    dispositionStale: t.dispositionStale
  } END
}`;

export const READ_LINK = `
MATCH (l:IssueLink {id: $linkId})<-[:HAS_LINK]-(i:Issue {id: $id}) WHERE i.rev IS NOT NULL
WITH l
${linkStages()}
RETURN ${LINK} AS link`;

export const DELETE_LINK = `
MATCH (l:IssueLink {id: $linkId})<-[:HAS_LINK]-(i:Issue {id: $id}) WHERE i.rev IS NOT NULL
DETACH DELETE l
RETURN count(l) AS removed`;

/** Adds log entries, each row to the issue it names. */
export const ADD_ENTRIES = `
UNWIND $rows AS row
MATCH (i:Issue {id: row.issueId}) WHERE i.rev IS NOT NULL
CREATE (i)-[:HAS_ENTRY]->(e:IssueEntry)
SET e = row.entry
RETURN count(e) AS added`;

/** How many notes the issue holds. No row when there is no such issue. */
export const COUNT_NOTES = `
MATCH (i:Issue {id: $id}) WHERE i.rev IS NOT NULL
OPTIONAL MATCH (i)-[:HAS_ENTRY]->(n:IssueEntry {kind: 'note'})
RETURN i.id AS id, count(n) AS notes`;

const OWN_NOTE = `
MATCH (e:IssueEntry {id: $entryId})<-[:HAS_ENTRY]-(i:Issue {id: $id})
WHERE i.rev IS NOT NULL AND e.kind = 'note' AND e.by = $actor`;

/** A note of the user's own on that issue; every other entry reads as none. */
export const READ_OWN_NOTE = `${OWN_NOTE}
RETURN e.text AS text`;

export const UPDATE_OWN_NOTE = `${OWN_NOTE}
SET e.text = $text, e.editedAt = $iso
RETURN e.id AS id`;

export const DELETE_OWN_NOTE = `${OWN_NOTE}
DETACH DELETE e
RETURN count(e) AS removed`;

// ── Deletes ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Every issue with a link recorded in the model. */
export const READ_MODEL_ISSUES = `
MATCH (:Model {id: $modelId})<-[:IN_MODEL]-(:IssueLink)<-[:HAS_LINK]-(i:Issue) WHERE i.rev IS NOT NULL
RETURN DISTINCT i.id AS id`;

/** Those of them without a link recorded in another model. */
export const READ_ISSUES_IN_NO_OTHER_MODEL = `
MATCH (:Model {id: $modelId})<-[:IN_MODEL]-(:IssueLink)<-[:HAS_LINK]-(i:Issue) WHERE i.rev IS NOT NULL
WITH DISTINCT i
OPTIONAL MATCH (i)-[:HAS_LINK]->(:IssueLink)-[:IN_MODEL]->(o:Model) WHERE o.id <> $modelId
WITH i, count(o) AS others
WHERE others = 0
RETURN i.id AS id, i.status <> 'closed' AS unfinished`;

/** What the issues are linked to and still exists. */
export const READ_LIVE_TARGETS = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId})-[:HAS_LINK]->(l:IssueLink)-[:LINKS_TO]->() WHERE i.rev IS NOT NULL
RETURN i.id AS issueId, l.kind AS kind, l.targetId AS targetId`;

export const READ_ISSUE_MODELS = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId})-[:HAS_LINK]->(:IssueLink)-[:IN_MODEL]->(m:Model) WHERE i.rev IS NOT NULL
RETURN DISTINCT m.id AS id`;

/** The issues of a class among its counted instances, which are named by the database's own ids. */
export const READ_CLASS_ISSUES = `
MATCH (:IssueClass {id: $classId})<-[:IS_INSTANCE_OF]-(i:Issue) WHERE i.rev IS NOT NULL AND id(i) IN $instances
RETURN DISTINCT i.id AS id`;

/** How many links and log entries the issues of a class hold. */
export const COUNT_CLASS_ISSUE_PARTS = `
MATCH (:IssueClass {id: $classId})<-[:IS_INSTANCE_OF]-(i:Issue)-[:HAS_LINK|HAS_ENTRY]->(x)
RETURN count(DISTINCT x) AS parts`;

/** Deletes what hangs off the issues by one edge. Each edge of such a node has that node alone at one end. */
const deletePartsStatement = (edge: string, label: string): string => `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId})-[:${edge}]->(x:${label}) WHERE i.rev IS NOT NULL
OPTIONAL MATCH (x)-[r]-()
WITH x, count(r) AS rels
DETACH DELETE x
RETURN count(*) AS nodes, sum(rels) AS relationships`;

export const DELETE_ISSUE_ENTRIES = deletePartsStatement('HAS_ENTRY', 'IssueEntry');
export const DELETE_ISSUE_LINKS = deletePartsStatement('HAS_LINK', 'IssueLink');

/** The issues themselves, after their entries and links. An edge between two of them is counted once. */
export const DELETE_ISSUES = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId}) WHERE i.rev IS NOT NULL
OPTIONAL MATCH (i)-[r]-()
WITH collect(DISTINCT i) AS issues, count(DISTINCT r) AS relationships
UNWIND issues AS issue
DETACH DELETE issue
RETURN count(*) AS nodes, relationships`;

/**
 * What the orphan sweep removes, by label: the links and log entries that no issue holds, and every issue without a
 * revision, which no read returns: those of the older shape and any still written in it, however recent. A link or
 * an entry held only by such an issue goes with it. The match is the same in the dry run, which counts on a read
 * transaction, and in the apply, so the one counts what the other removes.
 */
const SWEPT: Record<'IssueLink' | 'IssueEntry' | 'Issue', string> = {
  IssueLink: `MATCH (x:IssueLink)
OPTIONAL MATCH (x)<-[:HAS_LINK]-(i:Issue) WHERE i.rev IS NOT NULL
WITH x, count(i) AS holders WHERE holders = 0`,
  IssueEntry: `MATCH (x:IssueEntry)
OPTIONAL MATCH (x)<-[:HAS_ENTRY]-(i:Issue) WHERE i.rev IS NOT NULL
WITH x, count(i) AS holders WHERE holders = 0`,
  Issue: 'MATCH (x:Issue) WHERE x.rev IS NULL',
};

/** The parts before the issues, so an edge between the two is counted once. */
export const SWEPT_ISSUE_LABELS = Object.keys(SWEPT) as (keyof typeof SWEPT)[];

export const sweepIssuesStatement = (label: keyof typeof SWEPT, apply: boolean): string => `
${SWEPT[label]}
OPTIONAL MATCH (x)-[r]-()
WITH x, count(r) AS rels
${apply ? 'DETACH DELETE x' : ''}
RETURN count(*) AS nodes, sum(rels) AS relationships`;

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

const ISSUE_ORDER = `CASE WHEN i.status = 'closed' THEN 1 ELSE 0 END, i.updatedAt DESC, i.id`;

/**
 * The issues in list order with how many links each has, capped (`$limit`, one more than the cap) before anything of
 * them is expanded. The caller keeps the first ones whose links fit its budget, and reads those.
 */
const listStatement = (start: string): string => `
${start}
WITH DISTINCT i ORDER BY ${ISSUE_ORDER} LIMIT $limit
OPTIONAL MATCH (i)-[:HAS_LINK]->(l:IssueLink)
WITH i, count(l) AS links
RETURN i.id AS id, links
ORDER BY ${ISSUE_ORDER}`;

// Two statements, so no optional parameter is ever sent. Every issue: started from the id index, not from the label
// alone, which Memgraph serves only by scanning every node when the label has no index of its own.
export const LIST_ISSUES = listStatement('MATCH (i:Issue) WHERE i.id IS NOT NULL AND i.rev IS NOT NULL');

export const LIST_MODEL_ISSUES = listStatement(
  'MATCH (:Model {id: $modelId})<-[:IN_MODEL]-(:IssueLink)<-[:HAS_LINK]-(i:Issue) WHERE i.rev IS NOT NULL',
);

/**
 * Issues by id, in no order: each with its class (matched optionally: removing a module deletes its classes), the
 * issue it duplicates, its note count, its models, and last its links. Each step is collected before the next, so
 * links and log entries are never expanded side by side; a model's name is read once per issue, not once per link.
 */
export const READ_ISSUES = `
UNWIND $ids AS issueId
MATCH (i:Issue {id: issueId}) WHERE i.rev IS NOT NULL
OPTIONAL MATCH (i)-[:IS_INSTANCE_OF]->(c:IssueClass)
WITH i, collect(CASE WHEN c IS NULL THEN NULL ELSE {id: c.id, name: ${cutName('c.name')}} END) AS classes
OPTIONAL MATCH (i)-[:DUPLICATE_OF]->(d:Issue)
WITH i, classes, collect(CASE WHEN d IS NULL THEN NULL ELSE {id: d.id, name: d.name} END) AS survivors
OPTIONAL MATCH (i)-[:HAS_ENTRY]->(n:IssueEntry {kind: 'note'})
WITH i, classes, survivors, count(n) AS noteCount
OPTIONAL MATCH (i)-[:HAS_LINK]->(:IssueLink)-[:IN_MODEL]->(im:Model)
WITH i, classes, survivors, noteCount, collect(DISTINCT im) AS inModels
OPTIONAL MATCH (i)-[:HAS_LINK]->(l:IssueLink)
${linkStages('i, classes, survivors, noteCount, inModels, ')}
WITH i, classes, survivors, noteCount, inModels, collect(CASE WHEN l IS NULL THEN NULL ELSE ${LINK} END) AS links
RETURN properties(i) AS issue, classes, survivors, noteCount,
       [x IN inModels | {id: x.id, name: ${cutName('x.name')}}] AS models, links`;

/** The log, newest first, capped (`$limit`, one more than the cap) before an entry's fields are read. */
export const READ_ENTRIES = `
MATCH (i:Issue {id: $id})-[:HAS_ENTRY]->(e:IssueEntry) WHERE i.rev IS NOT NULL
WITH e ORDER BY e.at DESC, e.seq DESC, e.id DESC LIMIT $limit
RETURN properties(e) AS entry
ORDER BY e.at DESC, e.seq DESC, e.id DESC`;

/** The issues closed as duplicates of this one. */
export const READ_DUPLICATES = `
MATCH (i:Issue {id: $id})<-[:DUPLICATE_OF]-(d:Issue) WHERE i.rev IS NOT NULL AND d.rev IS NOT NULL
RETURN d.id AS id, d.name AS name
ORDER BY name, id`;
