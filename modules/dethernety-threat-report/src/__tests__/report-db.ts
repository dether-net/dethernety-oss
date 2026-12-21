// A fake database for the report's reads: an in-memory model answers every statement the shared model read and the
// report declare, the way the Cypher does (one row per distinct node, tuples collected), and anything else is an
// error. The module runs unchanged on it, through `executeRead`, with the real shared read loaded.
import { GRAPH_READS } from '@dethernety/dt-core/graph-read';
import DethernetyThreatReportModule from '../DethernetyThreatReportModule';
import { REPORT_READS, type Row } from '../model-read';
import type { OperationRow } from '../operation-adapter';

export interface SimClass {
  id: string;
  name?: string;
  description?: string;
  category?: string;
}
export interface SimFlowClass extends SimClass {
  kind?: unknown;
  tier?: unknown;
  priv?: unknown;
  by?: unknown;
  techniques?: unknown;
  exposures?: unknown;
}
export interface SimBoundary {
  id: unknown;
  name?: unknown;
  root?: boolean;
  parents?: string[];
  represented?: string[];
  description?: string;
  zone?: string | null;
  planes?: unknown[] | null;
  domains?: unknown[] | null;
  classes?: SimClass[];
}
export interface SimComponent {
  id: unknown;
  name?: unknown;
  type?: unknown;
  crownJewel?: unknown;
  parents: string[];
  classes?: SimClass[];
  represented?: string[];
  description?: string;
  positionX?: unknown;
}
export interface SimFlow {
  id: unknown;
  name?: unknown;
  sources: unknown[];
  targets: unknown[];
  data?: string[];
  classes?: SimFlowClass[];
  description?: string;
}
export interface SimData {
  id: unknown;
  name?: string;
  sensitivity?: unknown;
  regulatoryFlags?: unknown[] | null;
  classes?: SimClass[];
}
export interface SimModel {
  id: string;
  name?: unknown;
  boundaries: SimBoundary[];
  components: SimComponent[];
  flows: SimFlow[];
  data?: SimData[];
  /** (element)-[:HANDLES]->(data), as [elementId, dataId]. */
  handles?: [string, string][];
  conduits?: [string, string, string | null][];
  /** Exposure signatures (`id|kind|stale`) and ledger tuples, per element id. */
  exposureSigs?: Record<string, string[]>;
  exposureScores?: Record<string, unknown[][]>;
  /** Held-finding signatures (`exposureId|dataId`) per element id, as the fingerprint's read builds them. */
  heldSigs?: Record<string, string[]>;
  findings?: Record<string, unknown[][]>;
  /** Supporting-control tuples, per element id. */
  controls?: Record<string, unknown[][]>;
  operation?: OperationRow[];
}

const tuple = (...xs: unknown[]) => xs;
const inList = (params: Record<string, unknown>, key: string) => new Set(params[key] as unknown[]);

/** Answers one declared statement over the model. */
export function answer(m: SimModel, cypher: string, params: Record<string, unknown>): Row[] {
  const name =
    Object.entries(GRAPH_READS).find(([, text]) => text === cypher)?.[0] ??
    Object.entries(REPORT_READS).find(([, text]) => text === cypher)?.[0];
  const data = m.data ?? [];
  const handlers = (dataId: unknown) => (m.handles ?? []).filter(([, d]) => d === dataId).map(([el]) => el);
  const handled = (elementId: unknown) => (m.handles ?? []).filter(([el]) => el === elementId).map(([, d]) => d);
  switch (name) {
    case 'modelExists':
      return params.modelId === m.id ? [{ id: m.id }] : [];
    case 'rootBoundaries':
      return m.boundaries.filter((b) => b.root).map((b) => ({ id: b.id }));
    case 'childBoundaries': {
      const out: Row[] = [];
      for (const parentId of params.parentIds as unknown[]) {
        for (const b of m.boundaries) if ((b.parents ?? []).includes(parentId as string)) out.push({ id: b.id, parentId });
      }
      return out;
    }
    case 'boundaries': {
      const want = inList(params, 'boundaryIds');
      return m.boundaries
        .filter((b) => want.has(b.id))
        .map((b) => ({ id: b.id, name: b.name ?? null, represented: (b.represented ?? []).map((x) => tuple(x)) }));
    }
    case 'components': {
      const want = inList(params, 'boundaryIds');
      return m.components
        .filter((c) => c.parents.some((p) => want.has(p)))
        .map((c) => ({
          id: c.id,
          name: c.name ?? null,
          type: c.type ?? null,
          crownJewel: c.crownJewel ?? null,
          parents: c.parents.map((p) => tuple(p)),
          classes: (c.classes ?? []).map((k) => tuple(k.id, k.name ?? null)),
          represented: (c.represented ?? []).map((x) => tuple(x)),
        }));
    }
    case 'flows': {
      const want = inList(params, 'componentIds');
      return m.flows
        .filter((f) => [...f.sources, ...f.targets].some((x) => want.has(x)))
        .map((f) => ({
          id: f.id,
          name: f.name ?? null,
          sources: f.sources.map((x) => tuple(x)),
          targets: f.targets.map((x) => tuple(x)),
          data: (f.data ?? []).map((d) => tuple(d, data.find((x) => x.id === d)?.sensitivity ?? null)),
          classes: (f.classes ?? []).map((k) =>
            tuple(k.id, k.category ?? null, k.kind ?? null, k.tier ?? null, k.priv ?? null, k.by ?? null, k.techniques ?? null, k.exposures ?? null),
          ),
        }));
    }
    case 'boundaryDetails': {
      const want = inList(params, 'boundaryIds');
      return m.boundaries
        .filter((b) => want.has(b.id))
        .map((b) => ({
          id: b.id,
          description: b.description ?? null,
          positionX: null,
          positionY: null,
          width: null,
          height: null,
          zone: b.zone ?? null,
          planes: b.planes ?? null,
          domains: b.domains ?? null,
          parents: b.parents ?? [],
          classes: (b.classes ?? []).map((k) => tuple(k.id, k.name ?? null, k.description ?? null)),
        }));
    }
    case 'componentDetails': {
      const want = inList(params, 'componentIds');
      return m.components
        .filter((c) => want.has(c.id))
        .map((c) => ({
          id: c.id,
          description: c.description ?? null,
          positionX: c.positionX ?? null,
          positionY: null,
          width: null,
          height: null,
          classes: (c.classes ?? []).map((k) => tuple(k.id, k.description ?? null)),
        }));
    }
    case 'flowDetails': {
      const want = inList(params, 'flowIds');
      return m.flows
        .filter((f) => want.has(f.id))
        .map((f) => ({
          id: f.id,
          description: f.description ?? null,
          dataItemCount: new Set(f.data ?? []).size,
          classes: (f.classes ?? []).map((k) => tuple(k.id, k.name ?? null, k.description ?? null, k.category ?? null)),
        }));
    }
    case 'dataNodes':
      return data.map((d) => ({
        id: d.id,
        name: d.name ?? null,
        description: null,
        sensitivity: d.sensitivity ?? null,
        regulatoryFlags: d.regulatoryFlags ?? null,
        handledBy: handlers(d.id),
        classes: (d.classes ?? []).map((k) => tuple(k.id, k.name ?? null, k.description ?? null)),
      }));
    case 'conduits': {
      const want = inList(params, 'boundaryIds');
      return (m.conduits ?? []).filter(([b]) => want.has(b)).map(([boundaryId, peerId, justification]) => ({ boundaryId, peerId, justification }));
    }
    case 'elementSigs':
    case 'ledger':
    case 'ledgerControls': {
      const els: [unknown, unknown, string][] = [
        ...m.boundaries.filter((b) => inList(params, 'boundaryIds').has(b.id)).map((b) => [b.id, b.name, 'SecurityBoundary'] as [unknown, unknown, string]),
        ...m.components.filter((c) => inList(params, 'componentIds').has(c.id)).map((c) => [c.id, c.name, 'Component'] as [unknown, unknown, string]),
        ...data.map((d) => [d.id, d.name, 'Data'] as [unknown, unknown, string]),
        ...m.flows.filter((f) => inList(params, 'flowIds').has(f.id)).map((f) => [f.id, f.name, 'DataFlow'] as [unknown, unknown, string]),
      ];
      if (name === 'elementSigs') return els.map(([id]) => ({ id, exposureSigs: m.exposureSigs?.[id as string] ?? [], exposureScores: m.exposureScores?.[id as string] ?? [], handled: handled(id), heldSigs: m.heldSigs?.[id as string] ?? [] }));
      if (name === 'ledgerControls') return els.map(([id, , type]) => ({ id, type, ctrls: m.controls?.[id as string] ?? [] }));
      return els.map(([id, elName, type]) => ({ id, name: elName ?? null, type, exs: m.findings?.[id as string] ?? [] }));
    }
    case 'operationRows': {
      const want = new Set([...(params.boundaryIds as string[]), ...(params.componentIds as string[])]);
      return (m.operation ?? []).filter((r) => want.has(r.id)).map((r) => ({ id: r.id, pairs: r.pairs }));
    }
    case 'modelName':
      return params.modelId === m.id ? [{ name: m.name ?? null }] : [];
    default:
      throw new Error(`the fake database has no answer for: ${cypher.trim().split('\n')[0]}`);
  }
}

export const logger = { log() {}, warn() {}, error() {}, debug() {}, verbose() {} };

/**
 * The report module over a simulated model. `doc()` is the snapshot it last wrote; `queries` every statement it ran.
 * Overrides replace the module's members, as the loaders of dt-core's engines in tests.
 */
export function reportOver(model: SimModel, over: Record<string, unknown> = {}) {
  let written: string | undefined;
  const queries: string[] = [];
  const tx = {
    run: async (cypher: string, params: Record<string, unknown>) => {
      queries.push(cypher);
      return { records: answer(model, cypher, params).map((row) => ({ toObject: () => row })) };
    },
  };
  const session = {
    executeRead: async (work: (t: typeof tx) => unknown) => work(tx),
    executeWrite: async (work: (t: unknown) => unknown) =>
      work({
        run: async (_q: string, params: { doc?: string }) => {
          written = params.doc;
          return { records: [{ get: () => 'a' }] };
        },
      }),
    run: async (_q: string, params: { doc?: string }) => {
      if (params?.doc !== undefined) written = params.doc;
      return { records: [{ get: () => 'a' }] };
    },
    close: async () => undefined,
  };
  const module = new DethernetyThreatReportModule({ session: () => session } as never, logger as never) as any;
  Object.assign(module, {
    loadGraphRead: () => import('@dethernety/dt-core/graph-read'),
    loadZoningEngine: () => import('@dethernety/dt-core/zone-determination'),
    loadOperationRules: async () => ({ operatorOf: () => null, hostingOf: () => null }),
    ...over,
  });
  return { module, queries, doc: () => JSON.parse(written ?? '{}') };
}
