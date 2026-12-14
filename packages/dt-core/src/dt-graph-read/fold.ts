/**
 * The fold: the read's rows into the engine's `RouteGraph`. Every choice the model leaves open is made here by a fixed
 * rule, never by row order, so the same model always folds to the same graph:
 *
 *  1. ids are deduplicated by id value, never by node;
 *  2. a component, boundary or flow whose id fails the id pattern is dropped and counted in `droppedElements`;
 *  3. a flow is kept only with exactly one source and one target, both kept components, and different: any other is
 *     dropped and counted in `droppedFlows`;
 *  4. a flow with any Hidden Edge class is a Hidden Edge flow, its facts from the min-id Hidden Edge class;
 *  5. single values by min id: a component's boundary among its parents in this model, a boundary's parent at the
 *     level above it, levels counted over kept links from the roots and then from the boundaries whose parents were
 *     all dropped (those are top-level), then from the min-id member of each parent-link loop left none of whose
 *     members has a parent outside it (top-level); a link from a boundary to itself is left out; a
 *     represented model, a class (ties on the id broken by the whole tuple); several parents are counted in
 *     `multiParent`;
 *  6. the stand-in flag from any parent, at any depth;
 *  7. values made safe: control characters and lone surrogates replaced, names cut to 256 code units, closed facts
 *     checked against their pattern, fact id lists filtered and capped;
 *  8. sensitivities mapped to the contract's set, a null or unknown level becoming `UNCLASSIFIED`;
 *  9. `type` lower-cased;
 * 10. integers from the driver converted only when safe;
 * 11. every list sorted by code unit.
 */
import type { HiddenEdgeFacts, RouteGraph, RouteGraphBoundary, RouteGraphComponent, RouteGraphFlow, Sensitivity } from '../dt-graph-routes/types.js'
import { SENSITIVITY_ORDER } from '../dt-graph-routes/types.js'
import { cmp } from '../dt-graph-routes/graph.js'
import { FACT_PATTERN, ID_PATTERN, NAME_MAX, TECHNIQUE_ID_PATTERN } from '../dt-graph-routes/validate.js'
import type { GraphRows, Row } from './reads.js'
import { HIDDEN_EDGE_CATEGORY, READ_CAPS, ReadCapExceeded } from './reads.js'

export const TECHNIQUE_IDS_MAX = 10
export const SOURCE_EXPOSURE_IDS_MAX = 50

// ── Values ───────────────────────────────────────────────────────────────────────────────────────

// C0 and C1 control characters, and surrogates that are not part of a pair.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g

/** Text made safe and cut to `NAME_MAX` code units; a cut that splits a pair leaves no lone surrogate behind. */
export function safeText(v: unknown): string {
  if (typeof v !== 'string') return ''
  let s = v.replace(UNSAFE, '?')
  if (s.length > NAME_MAX) {
    s = s.slice(0, NAME_MAX)
    if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1) + '?'
  }
  return s
}

const safeTextOrNull = (v: unknown): string | null => (typeof v === 'string' ? safeText(v) : null)

export const isId = (v: unknown): v is string => typeof v === 'string' && ID_PATTERN.test(v)

/** A closed fact: kept when it matches its pattern, otherwise null. Checked, never cut. */
export const fact = (v: unknown): string | null => (typeof v === 'string' && FACT_PATTERN.test(v) ? v : null)

/** A fact id list: well-formed entries only, distinct, in stored order, at most `max`. */
function factIds(v: unknown, pattern: RegExp, max: number): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    if (out.length >= max) break
    if (typeof x === 'string' && pattern.test(x) && !out.includes(x)) out.push(x)
  }
  return out
}

/** A count from the driver: a number, a bigint or a driver Integer, converted only when safe. */
export function toCount(v: unknown): number {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return v
  if (typeof v === 'bigint' && v >= 0n && v <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(v)
  if (v !== null && typeof v === 'object') {
    const i = v as { inSafeRange?: () => boolean; toNumber?: () => number }
    if (typeof i.inSafeRange === 'function' && typeof i.toNumber === 'function' && i.inSafeRange()) {
      const n = i.toNumber()
      if (Number.isSafeInteger(n) && n >= 0) return n
    }
  }
  throw new TypeError('not a safe count')
}

/** The first element of each collected tuple, skipping nulls; tuples keep a null value visible to `collect`. */
function tupleHeads(v: unknown): unknown[] {
  return Array.isArray(v) ? v.filter(Array.isArray).map((t) => (t as unknown[])[0]) : []
}

function tuples(v: unknown): unknown[][] {
  return Array.isArray(v) ? (v.filter(Array.isArray) as unknown[][]) : []
}

const minString = (xs: unknown[]): string | null => {
  let best: string | null = null
  for (const x of xs) if (typeof x === 'string' && (best === null || cmp(x, best) < 0)) best = x
  return best
}

/**
 * Where to cut the parent-link loops neither the roots nor the cut-off boundaries reach. `left` is every boundary
 * still without a level: each has a kept parent, and all its kept parents are left too, so it lies in or under a
 * loop. A loop none of whose members has a parent outside it (a source strongly connected component of what is left,
 * over child links) is cut at its min-id member. Every boundary left lies under one of those, so walking from them all together keeps the nesting of the
 * rest of each loop and of what lies under it, other loops included. Depends on the links alone, never on row order.
 */
function loopCuts(left: string[], parentsOf: Map<string, Set<string>>, childrenOf: Map<string, Set<string>>): string[] {
  if (left.length === 0) return []
  const isLeft = new Set(left)
  const kidsOf = (v: string) => [...(childrenOf.get(v) ?? [])].filter((c) => isLeft.has(c)).sort(cmp)
  // Kosaraju, without recursion: the finish order over child links, then components over parent links in reverse.
  const finished: string[] = []
  const seen = new Set<string>()
  for (const s of left) {
    if (seen.has(s)) continue
    seen.add(s)
    const stack = [{ v: s, kids: kidsOf(s), i: 0 }]
    while (stack.length > 0) {
      const top = stack[stack.length - 1]
      if (top.i < top.kids.length) {
        const c = top.kids[top.i++]
        if (seen.has(c)) continue
        seen.add(c)
        stack.push({ v: c, kids: kidsOf(c), i: 0 })
      } else {
        finished.push(top.v)
        stack.pop()
      }
    }
  }
  const componentOf = new Map<string, number>()
  const components: string[][] = []
  for (let i = finished.length - 1; i >= 0; i--) {
    if (componentOf.has(finished[i])) continue
    const k = components.length
    const members = [finished[i]]
    componentOf.set(finished[i], k)
    for (let j = 0; j < members.length; j++) {
      for (const p of parentsOf.get(members[j]) ?? []) {
        if (isLeft.has(p) && !componentOf.has(p)) {
          componentOf.set(p, k)
          members.push(p)
        }
      }
    }
    components.push(members)
  }
  return components
    .filter((members, k) => members.every((v) => [...(parentsOf.get(v) ?? [])].every((p) => componentOf.get(p) === k)))
    .map((members) => minString(members)!)
    .sort(cmp)
}

/** The tuple with the smallest key, ties broken by the whole tuple; tuples whose key is null are skipped. */
function minTuple(ts: unknown[][], key: (t: unknown[]) => string | null): unknown[] | null {
  let best: unknown[] | null = null
  let bestKey = ''
  for (const t of ts) {
    const k = key(t)
    if (k === null) continue
    const d = best === null ? -1 : cmp(k, bestKey)
    if (d < 0 || (d === 0 && cmp(canonical(t), canonical(best)) < 0)) {
      best = t
      bestKey = k
    }
  }
  return best
}

const SENSITIVITY_SET = new Set<string>(SENSITIVITY_ORDER)

function sensitivities(data: unknown): Sensitivity[] {
  const seen = new Set<Sensitivity>()
  for (const t of tuples(data)) {
    const level = t[1]
    seen.add(typeof level === 'string' && SENSITIVITY_SET.has(level) && level !== 'UNCLASSIFIED' ? (level as Sensitivity) : 'UNCLASSIFIED')
  }
  return SENSITIVITY_ORDER.filter((s) => seen.has(s))
}

// ── Deduplication by id ──────────────────────────────────────────────────────────────────────────

/** A canonical text for a row or tuple, to order rows that share an id. */
function canonical(r: unknown): string {
  return JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v))
}

/**
 * Rows grouped by id value. Rows sharing an id merge: list columns are unioned, scalar columns come from the row with
 * the smallest canonical text. Rows with a non-string id are returned apart, one each.
 */
function byId(rows: Row[], listColumns: string[]): { merged: Map<string, Row>; idless: number } {
  const groups = new Map<string, Row[]>()
  let idless = 0
  for (const r of rows) {
    if (typeof r.id !== 'string') {
      idless++
      continue
    }
    const g = groups.get(r.id)
    if (g) g.push(r)
    else groups.set(r.id, [r])
  }
  const merged = new Map<string, Row>()
  for (const [id, g] of groups) {
    if (g.length === 1) {
      merged.set(id, g[0])
      continue
    }
    const sorted = [...g].sort((a, b) => cmp(canonical(a), canonical(b)))
    const out: Row = { ...sorted[0] }
    for (const col of listColumns) out[col] = sorted.flatMap((r) => (Array.isArray(r[col]) ? (r[col] as unknown[]) : []))
    merged.set(id, out)
  }
  return { merged, idless }
}

// ── The fold ─────────────────────────────────────────────────────────────────────────────────────

export function foldGraphRows(rows: GraphRows): RouteGraph {
  let droppedElements = 0
  let droppedFlows = 0
  const multiParent: string[] = []

  // Boundaries: every value the walk saw, kept when its id is well-formed and its row was read.
  const seen = new Set<unknown>([...rows.rootBoundaryIds, ...rows.boundaryLinks.map(([child]) => child)])
  for (const v of seen) if (!isId(v)) droppedElements++
  const boundaryRows = byId(rows.boundaries, ['represented']).merged
  const kept = new Set<string>([...boundaryRows.keys()].filter((id) => isId(id) && seen.has(id)))

  const roots = new Set(rows.rootBoundaryIds.filter(isId))
  const parentsOf = new Map<string, Set<string>>()
  const childrenOf = new Map<string, Set<string>>()
  for (const [child, parent] of rows.boundaryLinks) {
    // A boundary listed as its own parent nests in nothing: that link is left out.
    if (!isId(child) || !isId(parent) || child === parent || !kept.has(child) || !kept.has(parent)) continue
    parentsOf.set(child, (parentsOf.get(child) ?? new Set<string>()).add(parent))
    childrenOf.set(parent, (childrenOf.get(parent) ?? new Set<string>()).add(child))
  }

  // Levels over kept links only: first from the kept roots, then from the kept boundaries a dropped one cut off (no
  // kept parent), so their own subtrees keep their nesting. A parent always sits one level above its child, so the
  // parent links form a forest; last, the parent-link loops neither reached are cut (`loopCuts`).
  const level = new Map<string, number>()
  const walk = (seeds: string[]) => {
    for (const id of seeds) level.set(id, 0)
    for (let i = 0; i < seeds.length; i++) {
      const b = seeds[i]
      for (const c of childrenOf.get(b) ?? []) {
        if (level.has(c)) continue
        level.set(c, level.get(b)! + 1)
        seeds.push(c)
      }
    }
  }
  walk([...roots].filter((id) => kept.has(id)))
  walk([...kept].filter((id) => !level.has(id) && !parentsOf.has(id)).sort(cmp))
  walk(loopCuts([...kept].filter((id) => !level.has(id)).sort(cmp), parentsOf, childrenOf))

  const boundaries: RouteGraphBoundary[] = []
  const standInBoundary = new Set<string>()
  for (const id of kept) {
    const r = boundaryRows.get(id)!
    const parents = [...(parentsOf.get(id) ?? [])]
    const own = level.get(id)
    const parentBoundaryId = roots.has(id) || own === undefined ? null : minString(parents.filter((p) => level.get(p) === own - 1))
    if (parents.length + (roots.has(id) ? 1 : 0) > 1) multiParent.push(id)
    const representedModelId = minString(tupleHeads(r.represented))
    if (representedModelId !== null) standInBoundary.add(id)
    boundaries.push({ id, name: safeText(r.name), parentBoundaryId, representedModelId })
  }

  // The stand-in flag runs down every child link from each stand-in boundary, whatever parent the child keeps.
  const underStandIn = new Set<string>()
  const queue = [...standInBoundary]
  for (const b of queue) {
    if (underStandIn.has(b)) continue
    underStandIn.add(b)
    for (const c of childrenOf.get(b) ?? []) if (!underStandIn.has(c)) queue.push(c)
  }

  // Components.
  const comp = byId(rows.components, ['parents', 'classes', 'represented'])
  droppedElements += comp.idless
  const components: RouteGraphComponent[] = []
  for (const [id, r] of comp.merged) {
    if (!isId(id)) {
      droppedElements++
      continue
    }
    const parents = [...new Set(tupleHeads(r.parents).filter((p): p is string => typeof p === 'string' && kept.has(p)))]
    if (parents.length > 1) multiParent.push(id)
    const cls = minTuple(tuples(r.classes), (t) => (typeof t[0] === 'string' ? t[0] : null))
    components.push({
      id,
      name: safeText(r.name),
      type: typeof r.type === 'string' ? safeText(r.type).toLowerCase() : null,
      classId: cls ? (cls[0] as string) : null,
      className: cls ? safeTextOrNull(cls[1]) : null,
      crownJewel: r.crownJewel === true,
      boundaryId: minString(parents),
      representedModelId: minString(tupleHeads(r.represented)),
      underStandIn: parents.some((p) => underStandIn.has(p)),
    })
  }
  const componentIds = new Set(components.map((c) => c.id))

  // Flows.
  const fl = byId(rows.flows, ['sources', 'targets', 'data', 'classes'])
  droppedElements += fl.idless
  const flows: RouteGraphFlow[] = []
  let hiddenEdgeFlows = 0
  for (const [id, r] of fl.merged) {
    if (!isId(id)) {
      droppedElements++
      continue
    }
    const sources = [...new Set(tupleHeads(r.sources))]
    const targets = [...new Set(tupleHeads(r.targets))]
    const [s] = sources
    const [t] = targets
    if (sources.length !== 1 || targets.length !== 1 || typeof s !== 'string' || typeof t !== 'string' || !componentIds.has(s) || !componentIds.has(t) || s === t) {
      droppedFlows++
      continue
    }
    const he = minTuple(tuples(r.classes), (c) => (c[1] !== HIDDEN_EDGE_CATEGORY ? null : typeof c[0] === 'string' ? c[0] : ''))
    let hiddenEdge: HiddenEdgeFacts | null = null
    if (he) {
      hiddenEdgeFlows++
      hiddenEdge = {
        kind: fact(he[2]),
        tier: fact(he[3]),
        grantedPrivilege: fact(he[4]),
        proposedBy: fact(he[5]),
        techniqueIds: factIds(he[6], TECHNIQUE_ID_PATTERN, TECHNIQUE_IDS_MAX),
        sourceExposureIds: factIds(he[7], ID_PATTERN, SOURCE_EXPOSURE_IDS_MAX),
      }
    }
    flows.push({ id, name: safeText(r.name), sourceId: s, targetId: t, sensitivities: sensitivities(r.data), hiddenEdge })
  }
  if (hiddenEdgeFlows > READ_CAPS.hiddenEdgeFlows) throw new ReadCapExceeded('hiddenEdgeFlows')

  return {
    components: components.sort((a, b) => cmp(a.id, b.id)),
    boundaries: boundaries.sort((a, b) => cmp(a.id, b.id)),
    flows: flows.sort((a, b) => cmp(a.id, b.id)),
    readGaps: {
      droppedFlows,
      droppedElements,
      boundaryDepthCut: rows.boundaryDepthCut,
      multiParent: [...new Set(multiParent)].sort(cmp),
    },
  }
}

/** The exposure count of each crown jewel, from the jewel-exposures read. */
export function foldJewelExposures(rows: Row[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows) if (isId(r.id)) out.set(r.id, (out.get(r.id) ?? 0) + toCount(r.exposures))
  return out
}
