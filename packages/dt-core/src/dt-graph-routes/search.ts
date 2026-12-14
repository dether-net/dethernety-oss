/**
 * The searches the queries are built from: breadth-first search, Yen's k shortest node paths, a bounded route count,
 * and dominator trees (Cooper, Harvey and Kennedy).
 *
 * Several origins act as one virtual source σ that feeds every origin. Routes are minimal: a route starts at an
 * origin and never passes through another one. In the "minimal graph" every search here runs on, the origins' in-edges
 * are therefore removed, except σ's.
 *
 * Every search charges its work to a `Budget`.
 */
import type { Budget } from './types.js'
import type { EdgeSet, Projection } from './graph.js'
import { cmp, cmpSeq, neighbours, seqKey } from './graph.js'

/** The virtual source. `\u0000` cannot occur in an id. */
export const SIGMA = '\u0000σ'

// ── Breadth-first search ──────────────────────────────────────────────────────────────────────────

export interface BfsTree {
  dist: Map<string, number>
  parent: Map<string, string>
  /** The source each reached node descends from. */
  root: Map<string, string>
}

export interface BfsOptions {
  set: EdgeSet
  reverse?: boolean
  /** Nodes never entered (they may still be sources). */
  blocked?: ReadonlySet<string>
  /** Stop expanding past this depth. */
  maxDepth?: number
  /** Stop as soon as this node is reached. */
  stopAt?: string
}

/**
 * Multi-source BFS, with an index pointer and first-discoverer parents. With the sources in code-unit order and sorted
 * adjacency, the path it gives to each node is the lexicographically smallest shortest path.
 */
export function bfs(p: Projection, sources: readonly string[], budget: Budget, opts: BfsOptions): BfsTree {
  const dist = new Map<string, number>()
  const parent = new Map<string, string>()
  const root = new Map<string, string>()
  const queue: string[] = []
  for (const s of [...new Set(sources)].sort(cmp)) {
    dist.set(s, 0)
    root.set(s, s)
    queue.push(s)
  }
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]
    const d = dist.get(cur)!
    if (opts.stopAt !== undefined && cur === opts.stopAt) break
    if (opts.maxDepth !== undefined && d >= opts.maxDepth) continue
    for (const h of neighbours(p, cur, opts.set, opts.reverse, budget)) {
      budget.step()
      if (dist.has(h.node) || opts.blocked?.has(h.node)) continue
      dist.set(h.node, d + 1)
      parent.set(h.node, cur)
      root.set(h.node, root.get(cur)!)
      queue.push(h.node)
    }
  }
  return { dist, parent, root }
}

/** The node path from the tree's source to `t`, or null when `t` was not reached. */
export function pathTo(tree: BfsTree, t: string): string[] | null {
  if (!tree.dist.has(t)) return null
  const path = [t]
  let c = t
  while (tree.parent.has(c)) {
    c = tree.parent.get(c)!
    path.push(c)
  }
  return path.reverse()
}

// ── Yen's k shortest node paths ──────────────────────────────────────────────────────────────────

/** Successors in the minimal graph: σ feeds the origins; no other node enters an origin. */
function minimalSuccessors(p: Projection, origins: readonly string[], originSet: ReadonlySet<string>, set: EdgeSet, budget: Budget) {
  return (v: string): string[] =>
    v === SIGMA ? [...origins] : neighbours(p, v, set, false, budget).map((h) => h.node).filter((n) => !originSet.has(n))
}

/**
 * The shortest path from `from` to `t` whose edge count is at most `maxEdges`, avoiding `blocked` nodes and the first
 * steps in `removedFirst`. With sorted successors and first-discoverer parents, it is the lexicographically smallest of
 * the shortest.
 */
function spurPath(
  succ: (v: string) => string[],
  from: string,
  t: string,
  maxEdges: number,
  blocked: ReadonlySet<string>,
  removedFirst: ReadonlySet<string>,
  budget: Budget,
): string[] | null {
  if (from === t) return [from]
  const dist = new Map<string, number>([[from, 0]])
  const parent = new Map<string, string>()
  const queue = [from]
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]
    const d = dist.get(cur)!
    if (d >= maxEdges) continue
    for (const n of succ(cur)) {
      budget.step()
      if (dist.has(n) || blocked.has(n)) continue
      if (cur === from && removedFirst.has(n)) continue
      dist.set(n, d + 1)
      parent.set(n, cur)
      if (n === t) {
        const path = [t]
        let c = t
        while (parent.has(c)) {
          c = parent.get(c)!
          path.push(c)
        }
        return path.reverse()
      }
      queue.push(n)
    }
  }
  return null
}

/** Order of routes: hop count first, then the node sequence by code unit. */
export function cmpRoute(a: readonly string[], b: readonly string[]): number {
  return a.length - b.length || cmpSeq(a, b)
}

/**
 * The k shortest minimal routes from the origins to `t`, of at most `maxHops` hops, as node sequences starting at an
 * origin, ordered by (hop count, node sequence). `t` must not be an origin.
 */
export function kShortestRoutes(
  p: Projection,
  origins: readonly string[],
  t: string,
  k: number,
  maxHops: number,
  budget: Budget,
  set: EdgeSet = 'all',
): string[][] {
  const sorted = [...origins].sort(cmp)
  const originSet = new Set(sorted)
  const succ = minimalSuccessors(p, sorted, originSet, set, budget)
  // Full paths start at σ; a path of h hops has h + 2 nodes and h + 1 edges.
  const maxEdges = maxHops + 1
  const first = spurPath(succ, SIGMA, t, maxEdges, new Set(), new Set(), budget)
  if (!first) return []
  const found: string[][] = [first]
  const foundKeys = new Set([seqKey(first)])
  const candidates = new Map<string, string[]>()

  while (found.length < k) {
    const prev = found[found.length - 1]
    for (let i = 0; i < prev.length - 1; i++) {
      budget.step()
      const spurNode = prev[i]
      const root = prev.slice(0, i + 1)
      const removedFirst = new Set<string>()
      for (const q of found) {
        if (q.length > i + 1 && cmpSeq(q.slice(0, i + 1), root) === 0) removedFirst.add(q[i + 1])
      }
      const blocked = new Set(root.slice(0, i))
      const spur = spurPath(succ, spurNode, t, maxEdges - i, blocked, removedFirst, budget)
      if (!spur) continue
      const total = [...root.slice(0, i), ...spur]
      const key = seqKey(total)
      if (!foundKeys.has(key) && !candidates.has(key)) candidates.set(key, total)
    }
    if (candidates.size === 0) break
    let bestKey = ''
    let best: string[] | null = null
    for (const [key, c] of candidates) {
      if (best === null || cmpRoute(c, best) < 0) {
        best = c
        bestKey = key
      }
    }
    candidates.delete(bestKey)
    found.push(best!)
    foundKeys.add(bestKey)
  }
  return found.map((f) => f.slice(1))
}

// ── Counting routes ──────────────────────────────────────────────────────────────────────────────

export interface CountCeilings {
  routes: number
  steps: number
}

export const DEFAULT_COUNT_CEILINGS: CountCeilings = { routes: 2000, steps: 100000 }

/**
 * The number of minimal routes from the origins to `t` with at most `maxHops` hops, or null with `ceilingHit` when a
 * ceiling stopped the count: more routes than `ceilings.routes`, or more search steps than `ceilings.steps`. A count of
 * exactly `ceilings.routes` is complete and is returned. `t` must not be an origin. The ceilings never touch which
 * routes are shown, or the outcome.
 */
export function countRoutes(
  p: Projection,
  origins: readonly string[],
  t: string,
  maxHops: number,
  budget: Budget,
  ceilings: CountCeilings = DEFAULT_COUNT_CEILINGS,
): { total: number | null; ceilingHit: boolean } {
  const originSet = new Set(origins)
  // Distance to t in the minimal graph, walked backwards. An origin is never passed through, so it is not expanded.
  const toT = new Map<string, number>([[t, 0]])
  const queue = [t]
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]
    if (originSet.has(cur)) continue
    const d = toT.get(cur)!
    if (d >= maxHops) continue
    for (const h of neighbours(p, cur, 'all', true)) {
      budget.step()
      if (toT.has(h.node)) continue
      toT.set(h.node, d + 1)
      queue.push(h.node)
    }
  }

  let total = 0
  let steps = 0
  let hit = false
  const visited = new Set<string>()
  const dfs = (v: string, depth: number): void => {
    if (hit) return
    if (v === t) {
      total++
      if (total > ceilings.routes) hit = true
      return
    }
    for (const h of neighbours(p, v, 'all')) {
      budget.step()
      if (++steps > ceilings.steps) {
        hit = true
        return
      }
      const w = h.node
      if (originSet.has(w) || visited.has(w)) continue
      const rest = toT.get(w)
      if (rest === undefined || depth + 1 + rest > maxHops) continue
      visited.add(w)
      dfs(w, depth + 1)
      visited.delete(w)
      if (hit) return
    }
  }
  for (const o of [...originSet].sort(cmp)) {
    const rest = toT.get(o)
    if (rest === undefined || rest > maxHops) continue
    visited.add(o)
    dfs(o, 0)
    visited.delete(o)
    if (hit) break
  }
  return hit ? { total: null, ceilingHit: true } : { total, ceilingHit: false }
}

// ── Dominators ───────────────────────────────────────────────────────────────────────────────────

export interface DominatorTree {
  /** Immediate dominator of each node reachable from σ (σ maps to itself). */
  idom: Map<string, string>
}

/**
 * The dominator tree of the minimal graph rooted at σ, over one edge set (Cooper, Harvey and Kennedy). The post-order
 * DFS is iterative; predecessors not reachable from σ are skipped.
 */
export function dominatorTree(p: Projection, origins: readonly string[], set: EdgeSet, budget: Budget): DominatorTree {
  const sorted = [...origins].sort(cmp)
  const originSet = new Set(sorted)
  const succ = minimalSuccessors(p, sorted, originSet, set, budget)

  // Iterative post-order from σ.
  const po = new Map<string, number>()
  const order: string[] = []
  const seen = new Set<string>([SIGMA])
  const stack: { v: string; next: string[]; i: number }[] = [{ v: SIGMA, next: succ(SIGMA), i: 0 }]
  while (stack.length) {
    const top = stack[stack.length - 1]
    if (top.i < top.next.length) {
      const w = top.next[top.i++]
      budget.step()
      if (!seen.has(w)) {
        seen.add(w)
        stack.push({ v: w, next: succ(w), i: 0 })
      }
    } else {
      po.set(top.v, order.length)
      order.push(top.v)
      stack.pop()
    }
  }

  const preds = (v: string): string[] => {
    if (originSet.has(v)) return [SIGMA]
    return neighbours(p, v, set, true, budget)
      .map((h) => h.node)
      .filter((u) => po.has(u))
  }

  const idom = new Map<string, string>([[SIGMA, SIGMA]])
  const intersect = (a: string, b: string): string => {
    let x = a
    let y = b
    while (x !== y) {
      while (po.get(x)! < po.get(y)!) {
        budget.step()
        x = idom.get(x)!
      }
      while (po.get(y)! < po.get(x)!) {
        budget.step()
        y = idom.get(y)!
      }
    }
    return x
  }
  const rpo = [...order].reverse()
  let changed = true
  while (changed) {
    changed = false
    for (const b of rpo) {
      if (b === SIGMA) continue
      let next: string | undefined
      for (const u of preds(b)) {
        budget.step()
        if (!idom.has(u)) continue
        next = next === undefined ? u : intersect(u, next)
      }
      if (next !== undefined && idom.get(b) !== next) {
        idom.set(b, next)
        changed = true
      }
    }
  }
  return { idom }
}

/** The dominators of `t` strictly between σ and `t`, in chain order from the origins; null when σ does not reach `t`. */
export function dominatorChain(tree: DominatorTree, t: string): string[] | null {
  if (!tree.idom.has(t)) return null
  const chain: string[] = []
  let c = tree.idom.get(t)!
  while (c !== SIGMA) {
    chain.push(c)
    c = tree.idom.get(c)!
  }
  return chain.reverse()
}
