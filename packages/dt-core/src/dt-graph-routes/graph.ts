/**
 * The projection of a `RouteGraph` onto a component-to-component digraph, and the helpers every query shares.
 *
 * - Parallel flows between the same two components collapse into one hop. The hop keeps every edge, its basis over
 *   all of them (`flow` when any declared flow covers it), and its listing order.
 * - Adjacency is sorted by neighbour id. Every comparison is by UTF-16 code unit, never locale-aware, and every
 *   id-keyed structure is a `Map`, so ids such as `__proto__` are ordinary ids.
 * - The projection drops nothing: the read has already scoped and checked every flow.
 */
import type { Budget, Crossing, HopBasis, RouteGraph, RouteGraphBoundary, RouteGraphComponent, Sensitivity } from './types.js'
import { BudgetExceeded } from './types.js'

/** Code-unit order: the one comparison every ordering in the engine uses. */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Element-wise code-unit order on id sequences, shorter first on a common prefix. */
export function cmpSeq(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const c = cmp(a[i], b[i])
    if (c !== 0) return c
  }
  return a.length - b.length
}

/** A key for a node sequence. `\u0000` cannot occur in an id, so the key is unambiguous. */
export function seqKey(nodes: readonly string[]): string {
  return nodes.join('\u0000')
}

export interface EdgeInfo {
  id: string
  name: string
  sourceId: string
  targetId: string
  inferred: boolean
  sensitivities: Sensitivity[]
}

/** One hop between two components: every parallel edge, in listing order. */
export interface HopEdges {
  /** The neighbour: the target for forward adjacency, the source for reverse adjacency. */
  node: string
  basis: HopBasis
  /** Listing order: the min-id declared flow, the min-id Hidden Edge flow, then declared by id, then inferred by id. */
  edges: EdgeInfo[]
}

/** Which edges a traversal follows: every edge, or declared flows only. */
export type EdgeSet = 'all' | 'flows'

export interface Projection {
  components: Map<string, RouteGraphComponent>
  boundaries: Map<string, RouteGraphBoundary>
  /** Every component id, in code-unit order. */
  componentIds: string[]
  edges: Map<string, EdgeInfo>
  /** source → hops out of it, sorted by target id. */
  out: Map<string, HopEdges[]>
  /** target → hops into it, sorted by source id. */
  in: Map<string, HopEdges[]>
  graph: RouteGraph
}

/** Order the edges of one hop for listing, and give the hop's basis. */
export function orderHopEdges(edges: EdgeInfo[]): { basis: HopBasis; edges: EdgeInfo[] } {
  const declared = edges.filter((e) => !e.inferred).sort((a, b) => cmp(a.id, b.id))
  const inferred = edges.filter((e) => e.inferred).sort((a, b) => cmp(a.id, b.id))
  const head: EdgeInfo[] = []
  if (declared.length) head.push(declared[0])
  if (inferred.length) head.push(inferred[0])
  return {
    basis: declared.length ? 'flow' : 'inferred',
    edges: [...head, ...declared.slice(1), ...inferred.slice(1)],
  }
}

export function project(graph: RouteGraph): Projection {
  const components = new Map<string, RouteGraphComponent>()
  for (const c of graph.components) components.set(c.id, c)
  const boundaries = new Map<string, RouteGraphBoundary>()
  for (const b of graph.boundaries) boundaries.set(b.id, b)
  const componentIds = [...components.keys()].sort(cmp)

  const edges = new Map<string, EdgeInfo>()
  const pairs = new Map<string, Map<string, EdgeInfo[]>>() // source → target → edges
  for (const f of graph.flows) {
    // The read guarantees in-model, distinct endpoints. A projection built from an old snapshot may not; such flows
    // are not traversable and are left to the caller's own count.
    if (!components.has(f.sourceId) || !components.has(f.targetId) || f.sourceId === f.targetId) continue
    const e: EdgeInfo = {
      id: f.id,
      name: f.name,
      sourceId: f.sourceId,
      targetId: f.targetId,
      inferred: f.hiddenEdge !== null,
      sensitivities: f.sensitivities,
    }
    edges.set(e.id, e)
    let byTarget = pairs.get(f.sourceId)
    if (!byTarget) pairs.set(f.sourceId, (byTarget = new Map()))
    let list = byTarget.get(f.targetId)
    if (!list) byTarget.set(f.targetId, (list = []))
    list.push(e)
  }

  const out = new Map<string, HopEdges[]>()
  const inn = new Map<string, HopEdges[]>()
  for (const [source, byTarget] of pairs) {
    for (const [target, list] of byTarget) {
      const { basis, edges: ordered } = orderHopEdges(list)
      push(out, source, { node: target, basis, edges: ordered })
      push(inn, target, { node: source, basis, edges: ordered })
    }
  }
  for (const list of out.values()) list.sort((a, b) => cmp(a.node, b.node))
  for (const list of inn.values()) list.sort((a, b) => cmp(a.node, b.node))

  return { components, boundaries, componentIds, edges, out, in: inn, graph }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k)
  if (list) list.push(v)
  else m.set(k, [v])
}

/**
 * The hops out of (or into) a node, restricted to an edge set. Filtering to declared flows scans every hop, so a
 * budget given here is charged for the whole list.
 */
export function neighbours(p: Projection, node: string, set: EdgeSet, reverse = false, budget?: Budget): HopEdges[] {
  const list = (reverse ? p.in : p.out).get(node) ?? []
  if (set === 'all') return list
  budget?.step(list.length)
  return list.filter((h) => h.basis === 'flow')
}

/** The hop from `a` to `b`, or undefined. */
export function hopBetween(p: Projection, a: string, b: string): HopEdges | undefined {
  const list = p.out.get(a)
  if (!list) return undefined
  // Binary search over the sorted neighbour list.
  let lo = 0
  let hi = list.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const c = cmp(list[mid].node, b)
    if (c === 0) return list[mid]
    if (c < 0) lo = mid + 1
    else hi = mid - 1
  }
  return undefined
}

// ── Budget ───────────────────────────────────────────────────────────────────────────────────────

export interface BudgetOptions {
  /** Most steps before `BudgetExceeded`. Unbounded when omitted. */
  maxSteps?: number
  /** An absolute deadline, in the clock's milliseconds. */
  deadline?: number
  now?: () => number
}

/** A step budget that checks its deadline every 1024 steps, and at every explicit `check()`. */
export function createBudget(opts: BudgetOptions = {}): Budget & { readonly steps: number } {
  const maxSteps = opts.maxSteps ?? Number.POSITIVE_INFINITY
  const now = opts.now ?? Date.now
  let steps = 0
  let sinceCheck = 0
  const budget = {
    get steps() {
      return steps
    },
    step(n = 1) {
      steps += n
      sinceCheck += n
      if (steps > maxSteps) throw new BudgetExceeded()
      if (sinceCheck >= 1024) budget.check()
    },
    check() {
      sinceCheck = 0
      if (opts.deadline !== undefined && now() > opts.deadline) throw new BudgetExceeded()
    },
  }
  return budget
}

/** A budget that never runs out. */
export const UNLIMITED: Budget = { step() {}, check() {} }

// ── Boundaries and crossings ─────────────────────────────────────────────────────────────────────

/** Ancestor boundary stacks, innermost first, with a guard against cycles and dangling parents. */
export function makeBoundaryStacks(p: Projection): (componentId: string) => string[] {
  const byBoundary = new Map<string, string[]>()
  const stackOf = (start: string | null): string[] => {
    if (start === null) return []
    const cached = byBoundary.get(start)
    if (cached) return cached
    const chain: string[] = []
    const seen = new Set<string>()
    let cursor: string | null = start
    while (cursor !== null && !seen.has(cursor)) {
      const b = p.boundaries.get(cursor)
      if (!b) break
      seen.add(cursor)
      chain.push(cursor)
      cursor = b.parentBoundaryId
    }
    byBoundary.set(start, chain)
    return chain
  }
  return (componentId) => stackOf(p.components.get(componentId)?.boundaryId ?? null)
}

/** The boundaries crossed on the way from `a` into `b`: exits innermost first, then entries outermost first. */
export function crossingsBetween(stacks: (id: string) => string[], a: string, b: string): Crossing[] {
  const sa = stacks(a)
  const sb = stacks(b)
  const inB = new Set(sb)
  const inA = new Set(sa)
  const out: Crossing[] = []
  for (const id of sa) if (!inB.has(id)) out.push({ op: 'EXIT', boundaryId: id })
  for (let i = sb.length - 1; i >= 0; i--) if (!inA.has(sb[i])) out.push({ op: 'ENTER', boundaryId: sb[i] })
  return out
}

/** True when a component stands in for another model, or sits under a stand-in boundary (from any parent). */
export function isStandIn(p: Projection, componentId: string): boolean {
  const c = p.components.get(componentId)
  return !!c && (c.representedModelId !== null || c.underStandIn)
}
