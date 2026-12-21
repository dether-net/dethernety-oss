/**
 * The report's reads of one model, and what it builds from them: the staleness fingerprint, the residual-risk ledger
 * and the positional model graph.
 *
 * The model's structure comes from dt-core's shared model read (`@dethernety/dt-core/graph-read`), the same read the
 * graph tools use: it walks the boundary forest one level at a time from the model's root boundaries, reads the
 * components and the flows, caps each read and folds the rows by fixed rules. Every other read here is keyed by the
 * ids that read returned. So no read of the report walks the forest on its own, none has a variable-length match,
 * and all of them run in one read transaction, through a runner that refuses any Cypher not declared here or there.
 *
 * Two id sets are in play, on purpose:
 * - the RAW ids, every node the walk and its reads returned, feed the fingerprint and the ledger. An unchanged model
 *   hashes as it did before the shared read, and a finding on an element the fold drops is still listed;
 * - the FOLDED graph, with malformed elements and flows dropped and counted, feeds the model graph, and so the
 *   minimap, crossings, zoning, operation and reachability. What it drops is reported (`readGaps`), never hidden.
 */
import { createHash } from 'node:crypto';
import type {
  GraphToolsGraphRows as GraphRows,
  GraphToolsHiddenEdgeFacts as HiddenEdgeFacts,
  GraphToolsReadGaps as ReadGaps,
  GraphToolsRouteGraph as RouteGraph,
  GraphToolsRow as Row,
  GraphToolsRun as Run,
} from '@dethernety/dt-core';
import { OPERATION_ROWS_QUERY, operationRows, operationSignatures, type OperationRow } from './operation-adapter';

export type { GraphRows, Row, Run };

/**
 * The class category of a Hidden Edge flow, as the model's data holds it: dt-core's, copied, because this CommonJS
 * module cannot import dt-core's values. A test keeps the two equal.
 */
export const HIDDEN_EDGE_CATEGORY = 'Hidden Edge';

/** The most Data nodes the report reads; past it the model is too large for the report. */
export const DATA_NODES_CAP = 10_000;

// ── Snapshot types ───────────────────────────────────────────────────────────────────────────────

/** One finding (Exposure) row in the ledger — the fields a residual-risk
 *  reviewer needs. All values are JSON-safe (no graph-engine Integer/temporal
 *  objects); see `ledgerOf`'s normalization. */
export interface LedgerFinding {
  id: string;
  name: string;
  score: number | null;
  attackVector: string | null;
  description: string | null; // the exposure's own free-text description
  type: string | null; // exposure type classifier
  category: string | null; // exposure category classifier
  references: string | null; // external refs (URLs, CVE IDs) — free text
  mitigationSuggestions: string[]; // class-authored SUGGESTIONS, not applied controls
  detectionMethods: string[]; // how this exposure would be detected
  tags: string[]; // filtering/grouping labels
  createdBy: string | null; // 'USER' | 'SYSTEM'
  authoredBy: string | null;
  dispositionKind: string | null; // null OR 'AFFIRMED' = live (confirmed real); any other kind = muted
  dispositionReason: string | null;
  dispositionedBy: string | null;
  dispositionedAt: string | null;
  dispositionStale: boolean | null;
  /** True on a finding about data its element holds, which the platform marks `heldData`; absent on any other.
   *  Absent before 2.7.0, read as not held. */
  heldData?: true;
  /** On a held finding only: the data items it is about (AFFECTS_DATA) that its element handles, each once, in id
   *  order, named as the model names them. Absent before 2.7.0. */
  about?: { id: string; name: string }[];
}

/** A control supporting an element — shown as muted "controls present" context,
 *  never a coverage claim (coverage grading is owned by a separate module). */
export interface LedgerControl {
  id: string;
  name: string;
  type: string | null;
  category: string | null;
}

export type LedgerElementType = 'SecurityBoundary' | 'Component' | 'Data' | 'DataFlow';

/** One model element with its findings + supporting controls. */
export interface LedgerElement {
  id: string;
  name: string;
  type: LedgerElementType;
  findings: LedgerFinding[];
  supportingControls: LedgerControl[];
}

/** A security boundary with its canvas geometry + nesting parent. The geometry
 *  (parent-relative positionX/Y + width/height) lets the minimap reproduce the
 *  hand-laid layout; parentBoundaryId drives both the minimap's nesting and the
 *  Boundary Crossings engine's ancestor-stack walk. */
export interface ModelGraphBoundary {
  id: string;
  name: string;
  description: string | null; // the element's own free-text description
  className: string | null; // name of the class this element instantiates
  classDescription: string | null; // that class's description
  positionX: number | null;
  positionY: number | null;
  width: number | null;
  height: number | null;
  parentBoundaryId: string | null; // null ⇒ top-level; with several parents, the min id at the shallowest level
  /** The model this boundary stands in for, or null. Absent on a snapshot from before 2.6.0, read as null. */
  representedModelId: string | null;
  // Trust-zoning declarations. `zone` is the declared zone (null ⇒ inherit); `planes`
  // operational planes; `domains` free-text business tags; `conduits` declared OUTBOUND approved
  // channels. Fed to the dt-core engine via the zoning adapter, and consumed raw by the frontend
  // data-flow-policy engine (domains/planes/conduits drive the per-flow verdicts).
  zone: string | null;
  planes: string[];
  domains: string[];
  conduits: { peerId: string; direction: 'OUTBOUND'; justification: string | null }[];
}

/** A component with its canvas geometry, DFD type (lower-cased for the minimap),
 *  parent boundary, and crown-jewel flag. */
export interface ModelGraphComponent {
  id: string;
  name: string;
  description: string | null; // the element's own free-text description
  classId: string | null; // id of the class this element instantiates (the zoning engine tells forwarders by it)
  className: string | null; // name of the class this element instantiates
  classDescription: string | null; // that class's description
  type: string | null; // 'process' | 'store' | 'external_entity' | … (lower-cased)
  positionX: number | null;
  positionY: number | null;
  width: number | null;
  height: number | null;
  boundaryId: string | null; // the min-id parent boundary in this model
  crownJewel: boolean;
  /** The model this component stands in for, or null. Absent before 2.6.0, read as null. */
  representedModelId: string | null;
  /** True when a parent boundary is, or sits under, a stand-in boundary. Absent before 2.6.0, read as false. */
  underStandIn: boolean;
}

/** A flow as a component-to-component edge, with the data sensitivities it
 *  carries. `sensitivities` lists each level once, a handled Data whose level is
 *  null or unknown as `UNCLASSIFIED`; `dataItemCount` is the total carried data
 *  count, so "no data" (count 0) stays apart from data in motion. `hiddenEdge`
 *  marks a flow of a Hidden Edge class — an inferred attack path an operator
 *  accepted — told by its class category alone, with what the edge records about
 *  itself so a route through it can be explained; null on an ordinary flow.
 *  Reachability keeps it and labels it, flow hygiene and zoning set it apart. */
export interface ModelGraphFlow {
  id: string;
  name: string;
  description: string | null; // the element's own free-text description
  className: string | null; // name of the class this element instantiates
  classDescription: string | null; // that class's description
  sourceId: string;
  targetId: string;
  sensitivities: string[];
  dataItemCount: number;
  hiddenEdge: HiddenEdgeFacts | null;
}

/** A Data node with its author-asserted sensitivity and the ids of the elements
 *  that HANDLE it (Component / DataFlow / SecurityBoundary). `sensitivity` is
 *  null ⇒ unclassified (never coerced to a level). Feeds the Component Profile
 *  data-handled sub-block: the frontend reverse-indexes `handledBy` to list, per
 *  element, the Data it handles, then joins each `id` to its existing `ledger`
 *  entry for that Data's own exposures (a Data element's own controls are its
 *  ledger entry's supportingControls; nothing is credited across HANDLES). Data exposures are NOT
 *  duplicated here; only the sensitivity + handling topology the ledger lacks. */
export interface ModelGraphDataNode {
  id: string;
  name: string;
  description: string | null; // the element's own free-text description
  className: string | null; // name of the class this element instantiates
  classDescription: string | null; // that class's description
  sensitivity: string | null; // SensitivityLevel value, null ⇒ unclassified
  regulatoryFlags: string[]; // regulatory scopes (e.g. "PCI", "PHI"); a non-empty set makes the data an asset
  handledBy: string[]; // ids of the model graph's elements with (el)-[:HANDLES]->(this Data)
}

/** The positional model graph — the minimap's `modelGraph` contract and the
 *  Boundary Crossings engine's structural input. Gathered at generate time so the
 *  report is snapshot-faithful (same as-of-generation model as the ledger). */
export interface ModelGraph {
  boundaries: ModelGraphBoundary[];
  components: ModelGraphComponent[];
  flows: ModelGraphFlow[];
  /** Data nodes + their HANDLES topology, for the Component Profile data-handled
   *  sub-block. The sensitivity + handler ids the raw `ledger` doesn't carry;
   *  Data's own exposures still come from the ledger (Data is a first-class ledger
   *  element). */
  dataNodes: ModelGraphDataNode[];
  /** What the model read left out, counted: malformed flows and elements, nesting past the walk's depth, and the
   *  elements with several parents. Every surface reads its completeness from it. Absent before 2.6.0, read as none. */
  readGaps: ReadGaps;
}

// ── The reads ────────────────────────────────────────────────────────────────────────────────────

/** Ids keyed by label, as a UNION ALL branch head reads them; Data hangs off the model by CONTAINS. */
const elementHead = (label: 'SecurityBoundary' | 'Component' | 'DataFlow' | 'Data') =>
  label === 'Data'
    ? `MATCH (:Model {id: $modelId})-[:CONTAINS]->(el:Data)`
    : `UNWIND $${{ SecurityBoundary: 'boundaryIds', Component: 'componentIds', DataFlow: 'flowIds' }[label]} AS elementId
    MATCH (el:${label} {id: elementId})`;

const LEDGER_LABELS = ['SecurityBoundary', 'Component', 'Data', 'DataFlow'] as const;

// SHAPE IS LOAD-BEARING — three engine behaviours, each measured on Memgraph 3.8.1 (see
// test/compute-ledger.e2e.spec.ts), and each of which silently returns plausible-but-wrong data rather than erroring:
//
//  1. DEDUPE ON THE NODE, NOT ON A PROJECTED MAP. `collect(DISTINCT <map>)` does not dedupe when any map VALUE is
//     null, and most exposure fields are null on an active finding. That inflated `findings` ~8x and, via duplicate
//     SUPPORTS edges, `supportingControls` ~6x.
//  2. NEVER CARRY A COLLECTED LIST AS A GROUPING KEY. A `List<Map>` in a WITH that collects again failed to collapse
//     and multiplied the element rows ~8x. Collecting both lists in one WITH would multiply each element's exposures
//     by its controls before the DISTINCT, so findings and controls are two reads, each keyed by the element alone,
//     joined in `ledgerOf`.
//  3. NO MAP IN THE QUERY AT ALL. A list comprehension whose map performs two or more bare property accesses on the
//     loop variable yields the FIRST element repeated N times — right count, wrong contents. The rows return the
//     scalar tuples, and the maps are built here, by index.
//  4. THE `CASE WHEN … IS NULL` GUARD IS LOAD-BEARING. `collect` skips a null, but a TUPLE of nulls is not null — so
//     an element with no exposures would collect one phantom finding whose every field is null.
//
// So: `collect(DISTINCT CASE WHEN … IS NULL THEN NULL ELSE [scalars…] END)`, then index the tuple. The tuple is the
// dedupe key, which is why `toString()` is applied inside the collect.
//
// A held finding's data items (AFFECTS_DATA) are collected per finding first, keyed by the element and the finding, so
// a duplicate HAS_EXPOSURE edge still makes one row per finding; the id list then rides in the tuple, never as a key.
const ledgerBranch = (label: (typeof LEDGER_LABELS)[number]) => `${elementHead(label)}
    WITH DISTINCT el
    OPTIONAL MATCH (el)-[:HAS_EXPOSURE]->(ex:Exposure)
    OPTIONAL MATCH (ex)-[:AFFECTS_DATA]->(ad:Data)
    WITH el, ex, collect(DISTINCT ad.id) AS aboutIds
    WITH el,
      collect(DISTINCT CASE WHEN ex IS NULL THEN NULL ELSE
        [ex.id, ex.name, ex.score, ex.attackVector, ex.description, ex.type,
         ex.category, ex.references, ex.mitigationSuggestions,
         ex.detectionMethods, ex.tags, ex.createdBy, ex.authoredBy,
         ex.dispositionKind, ex.dispositionReason, ex.dispositionedBy,
         toString(ex.dispositionedAt), ex.dispositionStale, ex.heldData, aboutIds] END) AS exs
    RETURN el.id AS id, el.name AS name, '${label}' AS type, exs`;

const ledgerControlsBranch = (label: (typeof LEDGER_LABELS)[number]) => `${elementHead(label)}
    WITH DISTINCT el
    OPTIONAL MATCH (ctrl:Control)-[:SUPPORTS]->(el)
    WITH el,
      collect(DISTINCT CASE WHEN ctrl IS NULL THEN NULL ELSE
        [ctrl.id, ctrl.name, ctrl.type, ctrl.category] END) AS ctrls
    RETURN el.id AS id, '${label}' AS type, ctrls`;

// The staleness signals of each element: its exposures with their disposition, each exposure's score and category
// (the band and the set-apart rule read them; scalars, joined in TS), the Data it handles, and each held finding with
// each data item it is about that the element handles, the items the report names. `handled` is a list of strings carried into the exposure collects, as `exposureSigs` was
// carried into `handled` before; should an engine fail to merge on it (trap 2 above), an element only comes back as
// several rows, and the signatures are Sets. The data items add rows, which every DISTINCT collect folds away.
const elementSigsBranch = (label: (typeof LEDGER_LABELS)[number]) => `${elementHead(label)}
    WITH DISTINCT el
    OPTIONAL MATCH (el)-[:HANDLES]->(hd:Data)
    WITH el, collect(DISTINCT hd.id) AS handled
    OPTIONAL MATCH (el)-[:HAS_EXPOSURE]->(ex:Exposure)
    OPTIONAL MATCH (ex)-[:AFFECTS_DATA]->(ad:Data)
    WITH el, handled,
      collect(DISTINCT ex.id + '|' + coalesce(ex.dispositionKind, '') + '|' + coalesce(toString(ex.dispositionStale), '')) AS exposureSigs,
      collect(DISTINCT CASE WHEN ex IS NULL THEN NULL ELSE [ex.id, ex.score, ex.category] END) AS exposureScores,
      collect(DISTINCT CASE WHEN ex.heldData = true AND ad.id IN handled THEN ex.id + '|' + ad.id END) AS heldSigs
    RETURN el.id AS id, exposureSigs, exposureScores, handled, heldSigs`;

/** Every read of the report besides the shared model read. Each takes the ids the shared read returned. */
export const REPORT_READS = {
  boundaryDetails: `
    UNWIND $boundaryIds AS boundaryId
    MATCH (b:SecurityBoundary {id: boundaryId})
    WITH DISTINCT b
    OPTIONAL MATCH (b)-[:BELONGS_TO]->(bp:SecurityBoundary)
    WITH b, collect(DISTINCT bp.id) AS parents
    OPTIONAL MATCH (b)-[:IS_INSTANCE_OF]->(cls)
    WITH b, parents, collect(DISTINCT CASE WHEN cls IS NULL THEN NULL ELSE [cls.id, cls.name, cls.description] END) AS classes
    RETURN b.id AS id, b.description AS description, b.positionX AS positionX, b.positionY AS positionY,
           b.dimensionsWidth AS width, b.dimensionsHeight AS height,
           b.zone AS zone, b.planes AS planes, b.domains AS domains, parents, classes`,

  componentDetails: `
    UNWIND $componentIds AS componentId
    MATCH (c:Component {id: componentId})
    WITH DISTINCT c
    OPTIONAL MATCH (c)-[:IS_INSTANCE_OF]->(cls)
    WITH c, collect(DISTINCT CASE WHEN cls IS NULL THEN NULL ELSE [cls.id, cls.description] END) AS classes
    RETURN c.id AS id, c.description AS description, c.positionX AS positionX, c.positionY AS positionY,
           c.dimensionsWidth AS width, c.dimensionsHeight AS height, classes`,

  flowDetails: `
    UNWIND $flowIds AS flowId
    MATCH (df:DataFlow {id: flowId})
    WITH DISTINCT df
    OPTIONAL MATCH (df)-[:HANDLES]->(d:Data)
    WITH df, count(DISTINCT d.id) AS dataItemCount
    OPTIONAL MATCH (df)-[:IS_INSTANCE_OF]->(cls)
    WITH df, dataItemCount, collect(DISTINCT CASE WHEN cls IS NULL THEN NULL ELSE [cls.id, cls.name, cls.description, cls.category] END) AS classes
    RETURN df.id AS id, df.description AS description, dataItemCount, classes`,

  // Data hangs off the model by CONTAINS; the handlers are any Component, DataFlow or SecurityBoundary, kept here only
  // when the model graph holds them.
  dataNodes: `
    MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data)
    WITH DISTINCT d
    LIMIT ${DATA_NODES_CAP + 1}
    OPTIONAL MATCH (el)-[:HANDLES]->(d)
    WHERE el:Component OR el:DataFlow OR el:SecurityBoundary
    WITH d, collect(DISTINCT el.id) AS handledBy
    OPTIONAL MATCH (d)-[:IS_INSTANCE_OF]->(cls)
    WITH d, handledBy, collect(DISTINCT CASE WHEN cls IS NULL THEN NULL ELSE [cls.id, cls.name, cls.description] END) AS classes
    RETURN d.id AS id, d.name AS name, d.description AS description, d.sensitivity AS sensitivity,
           d.regulatoryFlags AS regulatoryFlags, handledBy, classes`,

  // Declared approved channels. OUTBOUND-canonical only — on-disk data records a crossing once as OUTBOUND on the
  // source; the INBOUND mirror is re-derived and would only double-count. `controlRefs` is intentionally not read
  // (the plugin never authors it, so the column would be permanently empty).
  conduits: `
    UNWIND $boundaryIds AS boundaryId
    MATCH (b:SecurityBoundary {id: boundaryId})
    WITH DISTINCT b
    MATCH (b)-[co:CONDUIT]->(peer:SecurityBoundary)
    RETURN b.id AS boundaryId, peer.id AS peerId, co.justification AS justification`,

  elementSigs: LEDGER_LABELS.map(elementSigsBranch).join('\n    UNION ALL\n    '),

  ledger: LEDGER_LABELS.map(ledgerBranch).join('\n    UNION ALL\n    '),
  ledgerControls: LEDGER_LABELS.map(ledgerControlsBranch).join('\n    UNION ALL\n    '),

  operationRows: OPERATION_ROWS_QUERY,

  modelName: `
    MATCH (m:Model {id: $modelId})
    RETURN m.name AS name
    LIMIT 1`,
} as const;

/** A read of the report over its cap, named as the failure names it. */
export type ReportReadName = 'components' | 'boundaries' | 'flows' | 'hiddenEdgeFlows' | 'jewelExposures' | 'data';

const READ_WORDS: Record<ReportReadName, string> = {
  components: 'components',
  boundaries: 'security boundaries',
  flows: 'data flows',
  hiddenEdgeFlows: 'Hidden Edge flows',
  jewelExposures: 'crown jewel exposures',
  data: 'data items',
};

/** The model is over one of the report's read caps: the run fails and the previous report is kept. */
export class ModelTooLarge extends Error {
  constructor(readonly read: ReportReadName) {
    super(
      `The model is too large for the threat report: it has more ${READ_WORDS[read] ?? read} than the report reads. ` +
        'The previous report is kept.',
    );
    this.name = 'ModelTooLarge';
  }
}

/** The ids the shared read returned, as the id-keyed reads take them: each id once, strings only. */
export interface ModelScope {
  boundaryIds: string[];
  componentIds: string[];
  flowIds: string[];
}

const strings = (xs: unknown[]): string[] => [...new Set(xs.filter((x): x is string => typeof x === 'string'))];

export function scopeOf(rows: GraphRows): ModelScope {
  return {
    boundaryIds: strings(rows.boundaries.map((r) => r.id)),
    componentIds: strings(rows.components.map((r) => r.id)),
    flowIds: strings(rows.flows.map((r) => r.id)),
  };
}

/** What the staleness fingerprint reads besides the shared read's rows. */
export interface StructureReads {
  boundaryDetails: Row[];
  dataNodes: Row[];
  conduits: Row[];
  elementSigs: Row[];
  operationRows: OperationRow[];
  /** The controls on each element: the ledger's controls, and the fingerprint's control term. */
  ledgerControls: Row[];
}

/** Runs the reads the fingerprint needs, keyed by the shared read's ids. */
export async function readStructure(run: Run, modelId: string, scope: ModelScope): Promise<StructureReads> {
  const boundaryDetails = await run(REPORT_READS.boundaryDetails, { boundaryIds: scope.boundaryIds });
  const dataNodes = await run(REPORT_READS.dataNodes, { modelId });
  if (dataNodes.length > DATA_NODES_CAP) throw new ModelTooLarge('data');
  const conduits = await run(REPORT_READS.conduits, { boundaryIds: scope.boundaryIds });
  const elementSigs = await run(REPORT_READS.elementSigs, { modelId, ...scope });
  const operation = operationRows(await run(REPORT_READS.operationRows, { ...scope }));
  const ledgerControls = await run(REPORT_READS.ledgerControls, { modelId, ...scope });
  return { boundaryDetails, dataNodes, conduits, elementSigs, operationRows: operation, ledgerControls };
}

/** What a generated report reads besides the fingerprint's reads. */
export interface ReportReads extends StructureReads {
  componentDetails: Row[];
  flowDetails: Row[];
  ledger: Row[];
  modelName: unknown;
}

/** Runs every read of a report run. The details are keyed by the folded graph's ids; the rest by the raw scope. */
export async function readReport(run: Run, modelId: string, scope: ModelScope, graph: RouteGraph): Promise<ReportReads> {
  const structure = await readStructure(run, modelId, scope);
  const componentDetails = await run(REPORT_READS.componentDetails, { componentIds: graph.components.map((c) => c.id) });
  const flowDetails = await run(REPORT_READS.flowDetails, { flowIds: graph.flows.map((f) => f.id) });
  const ledger = await run(REPORT_READS.ledger, { modelId, ...scope });
  const modelName = (await run(REPORT_READS.modelName, { modelId }))[0]?.name;
  return { ...structure, componentDetails, flowDetails, ledger, modelName };
}

// ── Values ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Normalize a graph-engine numeric value to a plain JS number (or null).
 * Handles native numbers, graph-engine Integer wrappers (toNumber()), and
 * string-encoded numerics, so the snapshot doc JSON-stringifies cleanly.
 */
export function toNum(v: any): number | null {
  return v == null ? null : typeof v === 'number' ? v : typeof v?.toNumber === 'function' ? v.toNumber() : Number(v);
}

const textOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const tuples = (v: unknown): unknown[][] => (Array.isArray(v) ? (v.filter(Array.isArray) as unknown[][]) : []);
const codeUnitOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A canonical text for a row or tuple, to break ties; a driver bigint is written as text instead of throwing. */
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));

/** Tuples by their string id at index 0, ties broken by the whole tuple: an order that never depends on row order. */
const byTupleId = (a: unknown[], b: unknown[]) =>
  codeUnitOrder(String(a[0]), String(b[0])) || codeUnitOrder(canonical(a), canonical(b));

/** The tuple with the smallest string id at `idAt`, ties broken by the whole tuple, or null: the class rule the
 *  shared read's fold applies. */
function minById(list: unknown[][], idAt = 0): unknown[] | null {
  let best: unknown[] | null = null;
  for (const t of list) {
    const id = t[idAt];
    if (typeof id !== 'string') continue;
    const d = best === null ? -1 : codeUnitOrder(id, best[idAt] as string);
    if (d < 0 || (d === 0 && codeUnitOrder(canonical(t), canonical(best)) < 0)) best = t;
  }
  return best;
}

/** One row per id: the row with the smallest canonical text when two nodes share an id, never the first returned. */
function oneById(rows: Row[]): Map<string, Row> {
  const out = new Map<string, { row: Row; key: string }>();
  for (const row of rows) {
    if (typeof row.id !== 'string') continue;
    const key = canonical(row);
    const prior = out.get(row.id);
    if (!prior || key < prior.key) out.set(row.id, { row, key });
  }
  return new Map([...out].map(([id, x]) => [id, x.row]));
}

/** Cypher's `toString` of a scalar property, as the fingerprint signatures were built in Cypher before. */
function cypherText(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

// ── The fingerprint ──────────────────────────────────────────────────────────────────────────────

/** The signature lists the fingerprint hashes. Each list is sorted before hashing. */
export interface StructureSigs {
  boundaryIds: unknown[];
  componentIds: unknown[];
  dataIds: unknown[];
  dataSigs: unknown[];
  dataFlowIds: unknown[];
  exposureSigs: string[];
  handlesSigs: string[];
  bZoning: { id: unknown; zone: string; planes: unknown[]; domains: unknown[]; parent: string }[];
  cjSigs: string[];
  dRegs: { id: unknown; flags: unknown[] }[];
  conduitSigs: string[];
  flowEndpointSigs: string[];
  operationSigs: string[];
  controlSigs: string[];
  exposureScoreSigs: string[];
  componentTypeSigs: string[];
  flowClassSigs: string[];
  representsSigs: string[];
  /** Each held finding with each data item it is about, `exposureId|dataId`. */
  heldSigs: string[];
}

/**
 * The signatures, from the shared read's raw rows and the fingerprint's reads. They are the values the report's
 * Cypher built before the shared read, so an unchanged model hashes byte-identically and a stored report stays fresh.
 */
export function structureSigs(rows: GraphRows, reads: StructureReads): StructureSigs {
  const walked = new Set(scopeOf(rows).boundaryIds);

  const exposureSigs = new Set<string>();
  const exposureScoreSigs = new Set<string>();
  const handlesSigs = new Set<string>();
  const heldSigs = new Set<string>();
  for (const r of reads.elementSigs) {
    for (const s of textList(r.exposureSigs)) exposureSigs.add(s);
    for (const s of textList(r.heldSigs)) heldSigs.add(s);
    for (const t of tuples(r.exposureScores)) {
      if (typeof t[0] === 'string') exposureScoreSigs.add(`${t[0]}|${cypherText(t[1])}|${cypherText(t[2])}`);
    }
    if (typeof r.id === 'string') for (const d of textList(r.handled)) handlesSigs.add(`${r.id}|${d}`);
  }

  // A boundary with no parent is one signature with an empty parent; one with several is one per parent.
  const bZoning: StructureSigs['bZoning'] = [];
  const seenZoning = new Set<string>();
  for (const r of reads.boundaryDetails) {
    const parents = textList(r.parents);
    for (const parent of parents.length ? parents : ['']) {
      const sig = { id: r.id, zone: cypherText(r.zone), planes: Array.isArray(r.planes) ? r.planes : [], domains: Array.isArray(r.domains) ? r.domains : [], parent };
      const key = JSON.stringify(sig);
      if (!seenZoning.has(key)) {
        seenZoning.add(key);
        bZoning.push(sig);
      }
    }
  }

  // crownJewel flag, containment in this model, and the class — or, unclassified, the name and type.
  const cjSigs = new Set<string>();
  for (const c of rows.components) {
    if (typeof c.id !== 'string') continue;
    const head = `${c.id}|${cypherText(c.crownJewel)}<`;
    const classes = tuples(c.classes);
    const tails = classes.length
      ? classes.filter((t) => typeof t[0] === 'string').map((t) => t[0] as string)
      : [`~${cypherText(c.name)}|${cypherText(c.type)}`];
    for (const p of tuples(c.parents)) {
      if (typeof p[0] !== 'string' || !walked.has(p[0])) continue;
      for (const tail of tails) cjSigs.add(`${head}${p[0]}|${tail}`);
    }
  }

  const dRegs: StructureSigs['dRegs'] = [];
  const seenRegs = new Set<string>();
  for (const d of reads.dataNodes) {
    const sig = { id: d.id, flags: Array.isArray(d.regulatoryFlags) ? d.regulatoryFlags : [] };
    const key = JSON.stringify(sig);
    if (!seenRegs.has(key)) {
      seenRegs.add(key);
      dRegs.push(sig);
    }
  }

  const conduitSigs = new Set<string>();
  for (const c of reads.conduits) {
    if (typeof c.boundaryId === 'string' && typeof c.peerId === 'string') conduitSigs.add(`${c.boundaryId}>${c.peerId}|${cypherText(c.justification)}`);
  }

  // Each flow with its endpoints; with several, the min id of each end.
  const flowEndpointSigs: string[] = [];
  for (const f of rows.flows) {
    if (typeof f.id !== 'string') continue;
    const end = (v: unknown) => [...textList(tuples(v).map((t) => t[0]))].sort(codeUnitOrder)[0] ?? '';
    flowEndpointSigs.push(`${f.id}|${end(f.sources)}>${end(f.targets)}`);
  }

  // Each control on each element, once however many SUPPORTS edges join them, keyed as the ledger joins them: by the
  // element's type and id. Every control the ledger lists is signed, one without a string id too.
  const controlSigs = new Set<string>();
  for (const r of reads.ledgerControls) {
    if (typeof r.id !== 'string') continue;
    for (const t of tuples(r.ctrls)) controlSigs.add(`${String(r.type)}:${r.id}|${cypherText(t[0])}`);
  }

  // Each component's DFD type: which components are external entry-points, the origins of crown-jewel reachability.
  const componentTypeSigs = new Set<string>();
  for (const c of rows.components) if (typeof c.id === 'string') componentTypeSigs.add(`${c.id}|${cypherText(c.type)}`);

  // Each flow's classes with what they record: a Hidden Edge class's kind, tier, granted privilege and the rest, which
  // decide what is an inferred edge and how it is labelled.
  const flowClassSigs = new Set<string>();
  for (const f of rows.flows) {
    if (typeof f.id !== 'string') continue;
    for (const t of tuples(f.classes)) flowClassSigs.add(`${f.id}|${canonical(t)}`);
  }

  // Each component or boundary standing in for another model.
  const representsSigs = new Set<string>();
  for (const e of [...rows.components, ...rows.boundaries]) {
    if (typeof e.id !== 'string') continue;
    for (const t of tuples(e.represented)) representsSigs.add(`${e.id}|${cypherText(t[0])}`);
  }

  return {
    boundaryIds: rows.boundaries.map((r) => r.id),
    componentIds: rows.components.map((r) => r.id),
    dataIds: reads.dataNodes.map((d) => d.id),
    dataSigs: reads.dataNodes.map((d) => (d.id == null ? null : `${d.id}|${cypherText(d.sensitivity)}`)),
    dataFlowIds: rows.flows.map((r) => r.id),
    exposureSigs: [...exposureSigs],
    handlesSigs: [...handlesSigs],
    bZoning,
    cjSigs: [...cjSigs],
    dRegs,
    conduitSigs: [...conduitSigs],
    flowEndpointSigs,
    operationSigs: operationSignatures(reads.operationRows),
    controlSigs: [...controlSigs],
    exposureScoreSigs: [...exposureScoreSigs],
    componentTypeSigs: [...componentTypeSigs],
    flowClassSigs: [...flowClassSigs],
    representsSigs: [...representsSigs],
    heldSigs: [...heldSigs],
  };
}

/**
 * The model's structural digest, hashed in TS from sorted lists so it stays independent of any graph-engine hash
 * function. It is disposition-aware (each exposure's disposition kind and staleness), sensitivity- and HANDLES-aware,
 * control-aware (each control on each element), and folds in every input the zoning engine and the operation rules
 * read; a no-op model save does not move it. The staleness UX compares a snapshot's stored fingerprint against it.
 *
 * The hashed object must not change shape: a stored report stays fresh across a change to this module only if an
 * unchanged model hashes byte-identically.
 */
export function fingerprintOf(s: StructureSigs): string {
  const sortedJoin = (xs: unknown[] | undefined): string => [...(xs ?? [])].sort().join(',');
  // `.filter(b => b.id)` drops a boundary or Data without an id. `parent`/`<cb.id` fold CONTAINMENT into the digest,
  // so re-parenting a boundary or moving a component between boundaries flips the fingerprint instead of reading fresh.
  const boundaryZoningSigs = s.bZoning
    .filter((b) => b.id)
    .map((b) => `${b.id}|${b.zone ?? ''}|${sortedJoin(b.planes)}|${sortedJoin(b.domains)}|${b.parent ?? ''}`)
    .sort();
  const dataRegulatorySigs = s.dRegs.filter((d) => d.id).map((d) => `${d.id}|${sortedJoin(d.flags)}`).sort();

  const digestInput = JSON.stringify({
    b: [...s.boundaryIds].sort(),
    c: [...s.componentIds].sort(),
    d: [...s.dataIds].sort(),
    ds: [...s.dataSigs].sort(), // Data id|sensitivity — Boundary Crossings / Component Profile render sensitivity
    f: [...s.dataFlowIds].sort(),
    e: [...s.exposureSigs].sort(),
    h: [...s.handlesSigs].sort(), // HANDLES edges — Component Profile data sub-block
    bz: boundaryZoningSigs, // boundary zone/planes/domains + parent — tiers/mgmt-plane/domain findings + nesting
    cj: [...s.cjSigs].sort(), // crownJewel flags + component→boundary + class (unclassified: name, type) — assets, containment, forwarders
    dr: dataRegulatorySigs, // Data regulatory flags — a flag alone makes data an asset
    cd: [...s.conduitSigs].sort(), // declared CONDUIT edges — conduit-policy findings
    fe: [...s.flowEndpointSigs].sort(), // flow endpoints — adjacency → tiers/ingress findings
    // Who runs each element, only when something declares: with nothing declared, the op key is left out.
    ...(s.operationSigs.length ? { op: s.operationSigs } : {}),
    // The controls on each element: Residual Risk, the crossings, the posture and the coverage join read them from the
    // snapshot. With no control anywhere, the ct key is left out.
    ...(s.controlSigs.length ? { ct: [...s.controlSigs].sort() } : {}),
    // Since 2.6.0, each only when the model has any: exposure score and category (bands, the set-apart rule),
    // component DFD type (external entry), flow classes with their Hidden Edge facts (inferred edges and their
    // labels), and the stand-ins for other models.
    ...(s.exposureScoreSigs.length ? { xs: [...s.exposureScoreSigs].sort() } : {}),
    ...(s.componentTypeSigs.length ? { ty: [...s.componentTypeSigs].sort() } : {}),
    ...(s.flowClassSigs.length ? { fc: [...s.flowClassSigs].sort() } : {}),
    ...(s.representsSigs.length ? { rm: [...s.representsSigs].sort() } : {}),
    // Since 2.7.0, only when the model has any: each held finding with each data item it is about, which the platform
    // re-evaluates under the same finding id, and which the report names.
    ...(s.heldSigs.length ? { hd: [...s.heldSigs].sort() } : {}),
  });
  return createHash('sha256').update(digestInput).digest('hex').slice(0, 16);
}

export interface Structure {
  fingerprint: string;
  componentCount: number;
  boundaryCount: number;
}

export function structureOf(rows: GraphRows, reads: StructureReads): Structure {
  return {
    fingerprint: fingerprintOf(structureSigs(rows, reads)),
    componentCount: rows.components.length,
    boundaryCount: rows.boundaries.length,
  };
}

// ── The ledger ───────────────────────────────────────────────────────────────────────────────────

const LEDGER_ORDER: Record<LedgerElementType, number> = { SecurityBoundary: 0, Component: 1, Data: 2, DataFlow: 3 };

/** The residual-risk ledger, from the ledger reads' tuples (findings, and controls joined by element), ordered by
 *  element type and then by id; each element's findings and controls by id. A held finding is joined to the data
 *  items it is about that its element handles, by the Data read's rows (`id`, `name`, `handledBy`). */
export function ledgerOf(rows: Row[], controlRows: Row[], dataRows: Row[] = []): LedgerElement[] {
  const ctrlsOf = new Map<string, unknown[][]>();
  for (const r of controlRows) {
    if (typeof r.id !== 'string') continue;
    const key = `${String(r.type)}:${r.id}`;
    ctrlsOf.set(key, [...(ctrlsOf.get(key) ?? []), ...tuples(r.ctrls)]);
  }
  // Each data item's name and handlers, as read: every handler, the ones the model graph drops included.
  const dataById = new Map<string, { name: string; handledBy: Set<string> }>();
  for (const d of dataRows) {
    if (typeof d.id !== 'string' || dataById.has(d.id)) continue;
    dataById.set(d.id, { name: textOrNull(d.name) ?? '', handledBy: new Set(textList(d.handledBy)) });
  }
  // The held mark and the items of one finding: only a finding the platform marks heldData carries either.
  const heldOf = (elementId: string, t: unknown[]): Pick<LedgerFinding, 'heldData' | 'about'> => {
    if (t[18] !== true) return {};
    const about = [...new Set(textList(t[19]))]
      .filter((id) => dataById.get(id)?.handledBy.has(elementId))
      .sort(codeUnitOrder)
      .map((id) => ({ id, name: dataById.get(id)!.name }));
    return { heldData: true, about };
  };
  const out: LedgerElement[] = [];
  for (const el of rows) {
    if (typeof el.id !== 'string') continue;
    const elementId = el.id;
    out.push({
      id: el.id,
      name: textOrNull(el.name) ?? '',
      type: el.type as LedgerElementType,
      findings: [...tuples(el.exs)].sort(byTupleId).map((t: any[]) => ({
        id: t[0],
        name: t[1] ?? '',
        score: toNum(t[2]),
        attackVector: t[3] ?? null,
        description: t[4] ?? null,
        type: t[5] ?? null,
        category: t[6] ?? null,
        references: t[7] ?? null,
        mitigationSuggestions: Array.isArray(t[8]) ? t[8] : [],
        detectionMethods: Array.isArray(t[9]) ? t[9] : [],
        tags: Array.isArray(t[10]) ? t[10] : [],
        createdBy: t[11] ?? null,
        authoredBy: t[12] ?? null,
        dispositionKind: t[13] ?? null,
        dispositionReason: t[14] ?? null,
        dispositionedBy: t[15] ?? null,
        dispositionedAt: t[16] ?? null,
        dispositionStale: t[17] ?? null,
        ...heldOf(elementId, t),
      })),
      supportingControls: [...(ctrlsOf.get(`${String(el.type)}:${el.id}`) ?? [])].sort(byTupleId).map((u: any[]) => ({
        id: u[0],
        name: u[1] ?? '',
        type: u[2] ?? null,
        category: u[3] ?? null,
      })),
    });
  }
  return out.sort((a, b) => LEDGER_ORDER[a.type] - LEDGER_ORDER[b.type] || codeUnitOrder(a.id, b.id));
}

// ── The model graph ──────────────────────────────────────────────────────────────────────────────

/**
 * The positional model graph: the folded structure from the shared read, with the canvas geometry, descriptions,
 * classes, zoning declarations, conduits and Data the report reads beside it. Every list is in id order.
 */
export function modelGraphOf(graph: RouteGraph, reads: ReportReads): ModelGraph {
  const boundaryDetails = oneById(reads.boundaryDetails);
  const componentDetails = oneById(reads.componentDetails);
  const flowDetails = oneById(reads.flowDetails);

  const conduitsByBoundary = new Map<string, ModelGraphBoundary['conduits']>();
  const seenConduit = new Set<string>();
  for (const c of reads.conduits) {
    if (typeof c.boundaryId !== 'string' || typeof c.peerId !== 'string') continue;
    const justification = textOrNull(c.justification);
    const key = JSON.stringify([c.boundaryId, c.peerId, justification]);
    if (seenConduit.has(key)) continue;
    seenConduit.add(key);
    const list = conduitsByBoundary.get(c.boundaryId) ?? [];
    list.push({ peerId: c.peerId, direction: 'OUTBOUND', justification });
    conduitsByBoundary.set(c.boundaryId, list);
  }
  for (const list of conduitsByBoundary.values()) {
    list.sort((a, b) => codeUnitOrder(a.peerId, b.peerId) || codeUnitOrder(a.justification ?? '', b.justification ?? ''));
  }

  const boundaries: ModelGraphBoundary[] = graph.boundaries.map((b) => {
    const d = boundaryDetails.get(b.id) ?? {};
    const cls = minById(tuples(d.classes));
    return {
      id: b.id,
      name: b.name,
      description: textOrNull(d.description),
      className: cls ? textOrNull(cls[1]) : null,
      classDescription: cls ? textOrNull(cls[2]) : null,
      positionX: toNum(d.positionX),
      positionY: toNum(d.positionY),
      width: toNum(d.width),
      height: toNum(d.height),
      parentBoundaryId: b.parentBoundaryId,
      representedModelId: b.representedModelId,
      zone: textOrNull(d.zone),
      planes: textList(d.planes),
      domains: textList(d.domains),
      conduits: conduitsByBoundary.get(b.id) ?? [],
    };
  });

  const components: ModelGraphComponent[] = graph.components.map((c) => {
    const d = componentDetails.get(c.id) ?? {};
    const cls = minById(tuples(d.classes).filter((t) => t[0] === c.classId));
    return {
      id: c.id,
      name: c.name,
      description: textOrNull(d.description),
      classId: c.classId,
      className: c.className,
      classDescription: cls ? textOrNull(cls[1]) : null,
      type: c.type,
      positionX: toNum(d.positionX),
      positionY: toNum(d.positionY),
      width: toNum(d.width),
      height: toNum(d.height),
      boundaryId: c.boundaryId,
      crownJewel: c.crownJewel,
      representedModelId: c.representedModelId,
      underStandIn: c.underStandIn,
    };
  });

  const flows: ModelGraphFlow[] = graph.flows.map((f) => {
    const d = flowDetails.get(f.id) ?? {};
    // A Hidden Edge flow is named by the Hidden Edge class its facts come from; any other flow by its min-id class.
    const classes = tuples(d.classes);
    const cls = minById(f.hiddenEdge ? classes.filter((t) => t[3] === HIDDEN_EDGE_CATEGORY) : classes);
    return {
      id: f.id,
      name: f.name,
      description: textOrNull(d.description),
      className: cls ? textOrNull(cls[1]) : null,
      classDescription: cls ? textOrNull(cls[2]) : null,
      sourceId: f.sourceId,
      targetId: f.targetId,
      sensitivities: [...f.sensitivities],
      dataItemCount: toNum(d.dataItemCount) ?? 0,
      hiddenEdge: f.hiddenEdge,
    };
  });

  // Handlers are kept only when the model graph holds them.
  const inGraph = new Set<string>([...boundaries.map((b) => b.id), ...components.map((c) => c.id), ...flows.map((f) => f.id)]);
  const dataNodes: ModelGraphDataNode[] = [...oneById(reads.dataNodes).values()]
    .map((d) => {
      const cls = minById(tuples(d.classes));
      return {
        id: d.id as string,
        name: textOrNull(d.name) ?? '',
        description: textOrNull(d.description),
        className: cls ? textOrNull(cls[1]) : null,
        classDescription: cls ? textOrNull(cls[2]) : null,
        sensitivity: textOrNull(d.sensitivity),
        regulatoryFlags: textList(d.regulatoryFlags),
        handledBy: [...new Set(textList(d.handledBy).filter((id) => inGraph.has(id)))].sort(codeUnitOrder),
      };
    })
    .sort((a, b) => codeUnitOrder(a.id, b.id));

  return { boundaries, components, flows, dataNodes, readGaps: graph.readGaps };
}
