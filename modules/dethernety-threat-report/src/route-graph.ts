/**
 * The snapshot's model graph as the graph-routes engine's input. Pure: the report's frontend imports it beside the
 * engine (`@dethernety/dt-core/graph-routes`), and the backend tests import it too. Types only from dt-core, so the
 * CommonJS build loads nothing.
 *
 * A snapshot from 2.6.0 on is already the shared read's fold, and passes through unchanged. An older one is read with
 * the same rules where it can be:
 * - a missing `representedModelId` is null and a missing `underStandIn` false, so stand-ins under-report until the
 *   report is generated again;
 * - missing read gaps are none; a flow whose ends are not two different components of the snapshot is left out and
 *   counted as dropped, as the shared read does;
 * - a sensitivity outside the contract's set is `UNCLASSIFIED`;
 * - a Hidden Edge flow recorded as `true`, or with only some facts, has the rest as null or empty.
 */
import type {
  GraphToolsHiddenEdgeFacts as HiddenEdgeFacts,
  GraphToolsReadGaps as ReadGaps,
  GraphToolsRouteGraph as RouteGraph,
  GraphToolsSensitivity as Sensitivity,
} from '@dethernety/dt-core';

/**
 * dt-core's sensitivity order, copied: this file is also compiled to CommonJS, which cannot import dt-core's values.
 * A test keeps the two equal.
 */
export const SENSITIVITY_ORDER: readonly Sensitivity[] = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED', 'UNCLASSIFIED'];

type Loose = Record<string, unknown>;
const list = (v: unknown): Loose[] => (Array.isArray(v) ? v.filter((x): x is Loose => x !== null && typeof x === 'object') : []);
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const count = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);

function sensitivitiesOf(v: unknown): Sensitivity[] {
  const seen = new Set<Sensitivity>();
  for (const s of Array.isArray(v) ? v : []) {
    seen.add(typeof s === 'string' && (SENSITIVITY_ORDER as readonly string[]).includes(s) ? (s as Sensitivity) : 'UNCLASSIFIED');
  }
  return SENSITIVITY_ORDER.filter((s) => seen.has(s));
}

export function hiddenEdgeOf(v: unknown): HiddenEdgeFacts | null {
  // Any falsy value is a modeled flow, as the report's views read it.
  if (!v) return null;
  const f: Loose = typeof v === 'object' ? (v as Loose) : {};
  return {
    kind: text(f.kind),
    tier: text(f.tier),
    grantedPrivilege: text(f.grantedPrivilege),
    proposedBy: text(f.proposedBy),
    techniqueIds: texts(f.techniqueIds),
    sourceExposureIds: texts(f.sourceExposureIds),
  };
}

export function readGapsOf(v: unknown): ReadGaps {
  const g: Loose = v !== null && typeof v === 'object' ? (v as Loose) : {};
  return {
    droppedFlows: count(g.droppedFlows),
    droppedElements: count(g.droppedElements),
    boundaryDepthCut: count(g.boundaryDepthCut),
    multiParent: texts(g.multiParent),
  };
}

/** The engine's input for a snapshot's model graph. */
export function routeGraphOf(modelGraph: unknown): RouteGraph {
  const mg: Loose = modelGraph !== null && typeof modelGraph === 'object' ? (modelGraph as Loose) : {};
  const components = list(mg.components)
    .filter((c) => typeof c.id === 'string')
    .map((c) => ({
      id: c.id as string,
      name: text(c.name) ?? '',
      type: text(c.type)?.toLowerCase() ?? null,
      classId: text(c.classId),
      className: text(c.className),
      crownJewel: c.crownJewel === true,
      boundaryId: text(c.boundaryId),
      representedModelId: text(c.representedModelId),
      underStandIn: c.underStandIn === true,
    }));
  const boundaries = list(mg.boundaries)
    .filter((b) => typeof b.id === 'string')
    .map((b) => ({
      id: b.id as string,
      name: text(b.name) ?? '',
      parentBoundaryId: text(b.parentBoundaryId),
      representedModelId: text(b.representedModelId),
    }));

  const componentIds = new Set(components.map((c) => c.id));
  const readGaps = readGapsOf(mg.readGaps);
  const flows: RouteGraph['flows'] = [];
  for (const f of list(mg.flows)) {
    const s = text(f.sourceId);
    const t = text(f.targetId);
    if (typeof f.id !== 'string' || s === null || t === null || !componentIds.has(s) || !componentIds.has(t) || s === t) {
      readGaps.droppedFlows += 1;
      continue;
    }
    flows.push({
      id: f.id,
      name: text(f.name) ?? '',
      sourceId: s,
      targetId: t,
      sensitivities: sensitivitiesOf(f.sensitivities),
      hiddenEdge: hiddenEdgeOf(f.hiddenEdge),
    });
  }
  return { components, boundaries, flows, readGaps };
}

/**
 * How complete the snapshot's model graph is, for the flag every surface shows: what the model read left out. Zero
 * everywhere means nothing was dropped, never that the model is complete.
 */
export function completenessOf(modelGraph: unknown): ReadGaps {
  return routeGraphOf(modelGraph).readGaps;
}
