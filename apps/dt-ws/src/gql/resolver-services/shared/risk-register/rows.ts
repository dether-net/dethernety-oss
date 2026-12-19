// The register's read projections. Stored values pass through: a field the node or edge does not hold reads null
// (or its documented default), never a value invented for it.

import neo4j from 'neo4j-driver';
import { RISK_EVIDENCE_PLATFORM_FIELDS, RISK_PLATFORM_SOURCE, evidenceKeyKind } from '@dethernety/dt-module';
import { NativeKey, parseNativeKey } from './native-key';

/** A driver value as plain JSON: Integer → number, temporal → ISO string, lists and maps converted inside. */
export function plain(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (neo4j.isInt(value)) {
    const n = value as unknown as { inSafeRange(): boolean; toNumber(): number; toString(): string };
    return n.inSafeRange() ? n.toNumber() : n.toString();
  }
  if (
    neo4j.isDate(value) ||
    neo4j.isDateTime(value) ||
    neo4j.isLocalDateTime(value) ||
    neo4j.isTime(value) ||
    neo4j.isLocalTime(value) ||
    neo4j.isDuration(value)
  ) {
    return String(value);
  }
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

/**
 * One edge as the read returns it: its properties, and what it points at: the anchor's role ('model', 'exposure' or
 * 'element'), its id, and an exposure's disposition.
 */
export interface StoredEdge {
  props: Record<string, unknown>;
  anchor?: string;
  anchorId?: unknown;
  dispositionKind?: unknown;
  dispositionedBy?: unknown;
  dispositionedAt?: unknown;
}

export type LiveState = 'present' | 'gone' | 'dispositioned';

/** The live state of platform-judged evidence, worked out at read time from what its edges still point at. */
export interface EvidenceLive {
  state: LiveState;
  /** Set whenever the exposure carries a disposition, AFFIRMED included. */
  disposition: { kind: string; by: string | null; at: string | null } | null;
}

export interface EvidenceRow {
  evidenceKey: string;
  kind: string | null;
  source: string | null;
  label: string;
  evidenceSentence: string;
  linkedBy: string | null;
  linkedAt: string | null;
  /** The ids of the anchors the key's edges point at, the model left out: deduplicated, in code-unit order. */
  anchorIds: string[];
  /** Platform-judged exposure rows only: the exposure's score when linked. */
  scoreAtLink?: number | null;
  /** Platform-judged rows only. */
  live?: EvidenceLive;
  [value: string]: unknown;
}

export interface EvidenceSummary {
  /** Evidence rows (distinct keys). */
  total: number;
  /** Rows per stored source, 'platform' included. */
  bySource: Record<string, number>;
  /** Rows whose edge carries no source. */
  unknownSource: number;
  /** Platform-judged rows by live state. */
  live: Record<LiveState, number>;
}

export interface RiskRow {
  riskId: string;
  modelId: string;
  modelName: string | null;
  refId: string | null;
  causeText: string;
  eventText: string;
  impactText: string;
  origin: string | null;
  assessedLikelihood: string | null;
  assessedImpact: string | null;
  owner: string | null;
  reviewBy: string | null;
  notes: string | null;
  treatment: string;
  treatmentPlan: string | null;
  treatmentDue: string | null;
  treatmentSetBy: string | null;
  treatmentSetAt: string | null;
  status: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  rev: number;
  evidence: EvidenceRow[];
}

/** A stored value as a string, whatever its type (a number becomes its digits); null and absent stay null. */
const stringifiedOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const PLATFORM_FIELDS = new Set<string>(RISK_EVIDENCE_PLATFORM_FIELDS);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The one disposition kind that keeps an exposure live: reviewed and confirmed a real risk. */
const AFFIRMED = 'AFFIRMED';

/**
 * The live state of platform-judged evidence, from the edges of its key as read now. Deleting an element or an
 * exposure deletes its edges, and the edge to the model keeps the row, so a missing edge means the anchor is gone.
 * Element evidence is present while an edge points at an element. Exposure evidence is gone without an edge to the
 * exposure, and also, when the exposure hangs off an element (not the model), without an edge to that element: an
 * element can be deleted while its exposure survives. Otherwise it is dispositioned while the exposure carries a
 * disposition other than AFFIRMED, and present.
 */
function liveOf(key: NativeKey, modelId: string, edges: StoredEdge[]): EvidenceLive {
  const hasElement = edges.some((e) => e.anchor === 'element');
  if (key.kind === 'element') return { state: hasElement ? 'present' : 'gone', disposition: null };
  const exposure = edges.find((e) => e.anchor === 'exposure');
  if (!exposure || (key.elementId !== modelId && !hasElement)) return { state: 'gone', disposition: null };
  const dispositionKind = stringifiedOrNull(plain(exposure.dispositionKind));
  if (!dispositionKind) return { state: 'present', disposition: null };
  return {
    state: dispositionKind === AFFIRMED ? 'present' : 'dispositioned',
    disposition: {
      kind: dispositionKind,
      by: stringifiedOrNull(plain(exposure.dispositionedBy)),
      at: stringifiedOrNull(plain(exposure.dispositionedAt)),
    },
  };
}

/** One key's row, from its most recently linked edge's properties and every edge of the key. */
function toEvidenceRow(evidenceKey: string, modelId: string, p: Record<string, unknown>, edges: StoredEdge[]): EvidenceRow {
  // Module values pass through flat and as stored; a stored property named like a platform field never does.
  const values = Object.fromEntries(Object.entries(p).filter(([key]) => !PLATFORM_FIELDS.has(key)));
  const kind = evidenceKeyKind(evidenceKey);
  const source = stringifiedOrNull(p.source);
  const anchorIds = [
    ...new Set(
      edges
        .filter((e) => e.anchor !== 'model')
        .map((e) => plain(e.anchorId))
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  ].sort(byCodeUnit);
  const row: EvidenceRow = {
    ...values,
    evidenceKey,
    kind,
    source,
    label: String(p.label ?? ''),
    evidenceSentence: String(p.evidenceSentence ?? ''),
    linkedBy: stringifiedOrNull(p.linkedBy),
    linkedAt: stringifiedOrNull(p.linkedAt),
    anchorIds,
  };
  // Platform-judged: stored by the platform, under a native key. Any other row is a module's, read as stored.
  const nativeKey = source === RISK_PLATFORM_SOURCE ? parseNativeKey(evidenceKey) : null;
  if (nativeKey) {
    if (nativeKey.kind === 'exposure') row.scoreAtLink = typeof p.scoreAtLink === 'number' ? p.scoreAtLink : null;
    row.live = liveOf(nativeKey, modelId, edges);
  }
  return row;
}

/**
 * One evidence row per key. The edges of one link carry the same properties; should two differ (edges written apart),
 * the most recently linked is read, and between two linked at the same instant the one whose canonical JSON sorts
 * first, so the answer never depends on the order the database collected them in. The anchors and the live state
 * come from every edge of the key. Rows are ordered by key.
 */
export function toEvidenceRows(edges: unknown, modelId: string): EvidenceRow[] {
  // Read defensively once, here: only object edges count, and an edge's properties read {} when not an object.
  const read = (Array.isArray(edges) ? edges : []).filter(isObject).map((raw) => {
    const props = plain(raw.props);
    const edge = { ...raw, props: isObject(props) ? props : {} } as StoredEdge;
    const p = edge.props;
    return { edge, p, linkedAt: String(p.linkedAt ?? ''), canonical: canonicalEdges([p]) };
  });
  read.sort((a, b) => byCodeUnit(b.linkedAt, a.linkedAt) || byCodeUnit(a.canonical, b.canonical));
  const byKey = new Map<string, { newest: Record<string, unknown>; edges: StoredEdge[] }>();
  for (const { edge, p } of read) {
    const evidenceKey = String(p.evidenceKey ?? '');
    const group = byKey.get(evidenceKey);
    if (group) group.edges.push(edge);
    else byKey.set(evidenceKey, { newest: p, edges: [edge] });
  }
  return [...byKey]
    .map(([evidenceKey, group]) => toEvidenceRow(evidenceKey, modelId, group.newest, group.edges))
    .sort((a, b) => byCodeUnit(a.evidenceKey, b.evidenceKey));
}

/** The counts the cross-model read gives in place of the evidence rows. */
export function summarizeEvidence(rows: EvidenceRow[]): EvidenceSummary {
  const bySource = new Map<string, number>();
  let unknownSource = 0;
  const live: Record<LiveState, number> = { present: 0, gone: 0, dispositioned: 0 };
  for (const row of rows) {
    if (row.source === null) unknownSource++;
    else bySource.set(row.source, (bySource.get(row.source) ?? 0) + 1);
    if (row.live) live[row.live.state]++;
  }
  // fromEntries defines own properties, so a stored source such as "__proto__" stays a count.
  return { total: rows.length, bySource: Object.fromEntries([...bySource].sort(([a], [b]) => byCodeUnit(a, b))), unknownSource, live };
}

/** A risk as the register reads it. */
export function toRiskRow(modelId: unknown, modelName: unknown, riskProps: Record<string, unknown>, edges: StoredEdge[]): RiskRow {
  const r = plain(riskProps ?? {}) as Record<string, unknown>;
  const model = String(plain(modelId) ?? '');
  return {
    riskId: String(r.riskId ?? ''),
    modelId: model,
    modelName: stringifiedOrNull(plain(modelName)),
    refId: stringifiedOrNull(r.refId),
    causeText: String(r.causeText ?? ''),
    eventText: String(r.eventText ?? ''),
    impactText: String(r.impactText ?? ''),
    origin: stringifiedOrNull(r.origin),
    assessedLikelihood: stringifiedOrNull(r.assessedLikelihood),
    assessedImpact: stringifiedOrNull(r.assessedImpact),
    owner: stringifiedOrNull(r.owner),
    reviewBy: stringifiedOrNull(r.reviewBy),
    notes: stringifiedOrNull(r.notes),
    // A risk stored before treatments existed has none: it is undecided.
    treatment: stringifiedOrNull(r.treatment) ?? 'undecided',
    treatmentPlan: stringifiedOrNull(r.treatmentPlan),
    treatmentDue: stringifiedOrNull(r.treatmentDue),
    treatmentSetBy: stringifiedOrNull(r.treatmentSetBy),
    treatmentSetAt: stringifiedOrNull(r.treatmentSetAt),
    status: stringifiedOrNull(r.status) ?? 'open',
    createdBy: String(r.createdBy ?? ''),
    createdAt: String(r.createdAt ?? ''),
    updatedBy: String(r.updatedBy ?? ''),
    updatedAt: String(r.updatedAt ?? ''),
    rev: typeof r.rev === 'number' ? r.rev : Number(r.rev ?? 0),
    evidence: toEvidenceRows(edges, model),
  };
}

export type RiskSummaryRow = Omit<RiskRow, 'evidence'> & { evidenceSummary: EvidenceSummary };

/** A risk as the cross-model read gives it: every risk field, and a summary of its evidence in place of the rows. */
export function toSummaryRow(modelId: unknown, modelName: unknown, riskProps: Record<string, unknown>, edges: StoredEdge[]): RiskSummaryRow {
  // The summary read brings each edge's key, source, link time and anchor. toEvidenceRows reads one edge per key for
  // the source, but every edge of a key shares one source (a link writes them together, a relink refuses mixed
  // sources), so which edge it reads cannot change these counts. The live state reads every edge of the key.
  const { evidence, ...risk } = toRiskRow(modelId, modelName, riskProps, edges);
  return { ...risk, evidenceSummary: summarizeEvidence(evidence) };
}

/** Canonical JSON of a set of stored edges: keys sorted, edges sorted, so two reads of the same edges compare equal. */
export function canonicalEdges(edges: Record<string, unknown>[]): string {
  const canonical = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (v && typeof v === 'object') {
      const entries = Object.keys(v as object)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`);
      return `{${entries.join(',')}}`;
    }
    return JSON.stringify(v ?? null);
  };
  return `[${edges.map((e) => canonical(plain(e))).sort().join(',')}]`;
}
