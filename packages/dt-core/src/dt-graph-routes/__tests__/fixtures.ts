// Test helpers: small route graphs from edge lists, a seeded PRNG, and a synchronous run over targets.
import { BudgetExceeded } from '../types.js'
import type { RouteGraph, RouteGraphComponent, RouteGraphFlow, Sensitivity } from '../types.js'

/**
 * Compute every target in order, as a caller of the per-target queries does. The first `BudgetExceeded` marks that
 * target and every later one `not_computed`; any other error propagates.
 */
export function perTarget<T>(targets: readonly string[], compute: (t: string) => T, notComputed: (t: string) => T): T[] {
  const out: T[] = []
  let stopped = false
  for (const t of targets) {
    if (stopped) {
      out.push(notComputed(t))
      continue
    }
    try {
      out.push(compute(t))
    } catch (err) {
      if (!(err instanceof BudgetExceeded)) throw err
      stopped = true
      out.push(notComputed(t))
    }
  }
  return out
}

export interface EdgeSpec {
  from: string
  to: string
  inferred?: boolean
  id?: string
  sensitivities?: Sensitivity[]
}

export interface GraphSpec {
  nodes: string[]
  edges: EdgeSpec[]
  externals?: string[]
  jewels?: string[]
  boundaryOf?: Record<string, string>
  boundaries?: { id: string; parent?: string | null; represents?: string | null }[]
  standIn?: string[]
}

export function makeGraph(spec: GraphSpec): RouteGraph {
  const components: RouteGraphComponent[] = spec.nodes.map((id) => ({
    id,
    name: `name-${id}`,
    type: spec.externals?.includes(id) ? 'external_entity' : 'process',
    classId: `class-${id}`,
    className: 'Class',
    crownJewel: spec.jewels?.includes(id) ?? false,
    boundaryId: spec.boundaryOf?.[id] ?? null,
    representedModelId: spec.standIn?.includes(id) ? 'other-model' : null,
    underStandIn: false,
  }))
  const flows: RouteGraphFlow[] = spec.edges.map((e, i) => ({
    id: e.id ?? `f${String(i).padStart(4, '0')}`,
    name: `flow ${i}`,
    sourceId: e.from,
    targetId: e.to,
    sensitivities: e.sensitivities ?? [],
    hiddenEdge: e.inferred
      ? { kind: 'host-escape', tier: 'likely', grantedPrivilege: null, proposedBy: null, techniqueIds: [], sourceExposureIds: [] }
      : null,
  }))
  return {
    components,
    boundaries: (spec.boundaries ?? []).map((b) => ({
      id: b.id,
      name: `boundary ${b.id}`,
      parentBoundaryId: b.parent ?? null,
      representedModelId: b.represents ?? null,
    })),
    flows,
    readGaps: { droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0, multiParent: [] },
  }
}

/** mulberry32: a small seeded PRNG, so every random case is reproducible from its seed. */
export function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Ids chosen to stress code-unit order: case, `-` and `_`, digits, and prefix pairs. */
export const ID_ALPHABET = ['A', 'a', 'B', '_', '-', '0', 'a-b', 'a_b', 'Z9', 'ab']
