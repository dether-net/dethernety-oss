/**
 * The interview's map, tidied after every change-set write: each boundary fits what it holds, no two pieces in one
 * boundary overlap, and a piece the interview places sits near the pieces its flows join. Deterministic, and a second
 * pass changes nothing.
 *
 * Bottom up, in each boundary (positions are relative to it, as the layout guide has them; a component is 150×150, a
 * boundary its own fitted size):
 * 1. A piece that sits closer than the gap to one before it, in the file's order (boundaries, then components), moves;
 *    every other piece stays where it is, so a position set in the editor stays unless it collides.
 * 2. A piece that moves goes to the next free place after where it was, in reading order, at the gap from the pieces
 *    already there or in line with them.
 * 3. A piece with no position (written without one, or moved to another boundary without one) is placed after those:
 *    the big boundaries first, the biggest first, each at the first free place in reading order, so they fill rows
 *    side by side; then the other pieces, the ones joined to those already placed first, the most joined first, each at
 *    the free place nearest the pieces it is joined to, a place that grows the picture costing as far as it reaches
 *    past it; one joined to none at the first free place. A flow joins two pieces of a boundary when one end is in
 *    each, however deep.
 * 4. A row is as wide as the boundary's pieces already are, and at least four parts. In the model's own boundary, and
 *    in a boundary that holds boundaries, it is at least as wide as a wide picture of all its pieces needs, so
 *    boundaries sit side by side, not in one column; the model's own is also at least the outside parties' column and
 *    four parts wide.
 * 5. The boundary then fits its members exactly, shrinking or growing: their extent and the padding on every side.
 *    It moves by as much as its members' corner moved, so they stay where they were on the map. An empty one takes the
 *    smallest size, a part and its padding. The model's own boundary is never moved or resized.
 */

type Json = Record<string, unknown>

/** A component's drawn size, the space a boundary keeps around its members, and the space between two pieces. */
export const COMPONENT_SIZE = 150
export const PADDING = 50
export const GAP = 50
/** A boundary's smallest size: one part and its padding. */
export const MIN_BOUNDARY = COMPONENT_SIZE + 2 * PADDING
/** An empty boundary's row: four parts and the gaps between them. */
const ROW = PADDING + 4 * COMPONENT_SIZE + 3 * GAP
/** The model's own boundary's narrowest row: the outside parties' column, then four parts (to x 1100). */
const ROOT_ROW = PADDING + COMPONENT_SIZE + 2 * PADDING + GAP + 4 * COMPONENT_SIZE + 3 * GAP
/**
 * The picture's shape a row is sized for, width to height. Wider than a screen's: rows of unequal pieces leave gaps,
 * so a real-size model comes out about 2 to 1 (one of 74 elements, 63 flows: 3750×1850).
 */
const ASPECT = 2.5
/** A big piece: a boundary at least two parts by two with its padding. Big pieces are placed first, by size. */
const BIG_AREA = (2 * MIN_BOUNDARY) ** 2

interface Piece {
  node: Json
  kind: 'component' | 'boundary'
  x: number
  y: number
  w: number
  h: number
  /** Its place in the file's order (boundaries, then components): every tie goes to the earlier one. */
  order: number
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : [])

/** Whether two pieces are closer than the gap: overlapping, or too near to read apart. */
const collide = (a: Piece, b: Piece) =>
  a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP

/** The places a piece may go among `taken`, in reading order: the padding, and at the gap from or in line with each. */
function grid(taken: readonly Piece[], from: { x: number; y: number }): { xs: number[]; ys: number[] } {
  const sorted = (vs: number[]) => [...new Set(vs.filter((v) => v >= PADDING))].sort((a, b) => a - b)
  return {
    xs: sorted([PADDING, from.x, ...taken.flatMap((t) => [t.x, t.x + t.w + GAP])]),
    ys: sorted([PADDING, from.y, ...taken.flatMap((t) => [t.y, t.y + t.h + GAP])]),
  }
}

/** Below everything: always free. */
const below = (taken: readonly Piece[]) => ({ x: PADDING, y: taken.reduce((m, t) => Math.max(m, t.y + t.h + GAP), PADDING) })

/**
 * The first free place for `p` among `taken`, in reading order from `from` (the boundary's corner for a piece with no
 * place), within `limit` (a piece at the row's start always fits): at the gap from the pieces there, or in line with them.
 */
function freePlace(
  p: Piece, taken: readonly Piece[], limit: number, from: { x: number; y: number }, budget: { left: number },
): { x: number; y: number } {
  // The search is bounded, so a pile of thousands still ends in time, the same way every time; a piece past the bound
  // goes below everything.
  budget.left -= taken.length * 4
  if (budget.left <= 0) return below(taken)
  const { xs, ys } = grid(taken, from)
  for (const y of ys) {
    if (y < from.y) continue
    for (const x of xs) {
      if (y === from.y && x < from.x) continue
      if (x !== PADDING && x + p.w > limit) break
      budget.left -= taken.length
      if (budget.left <= 0) return below(taken)
      if (!taken.some((t) => collide({ ...p, x, y }, t))) return { x, y }
    }
  }
  return below(taken)
}

/**
 * The free place for `p` nearest the pieces it is joined to (centre to centre, each by its number of flows), within
 * `limit`; between two as near, the first in reading order. Bounded as `freePlace` is: past the bound, the best found.
 */
function nearPlace(
  p: Piece, taken: readonly Piece[], limit: number, partners: ReadonlyArray<{ piece: Piece; weight: number }>, budget: { left: number },
): { x: number; y: number } {
  // The picture so far: a place that grows it costs as far as it reaches past its edge, so the pieces stay packed.
  const right = Math.max(...taken.map((t) => t.x + t.w))
  const bottom = Math.max(...taken.map((t) => t.y + t.h))
  const cost = (x: number, y: number) =>
    partners.reduce((s, { piece: q, weight }) => s + weight * Math.hypot(x + p.w / 2 - (q.x + q.w / 2), y + p.h / 2 - (q.y + q.h / 2)), 0) +
    Math.max(0, x + p.w - right) + Math.max(0, y + p.h - bottom)
  let best = below(taken)
  let bestCost = cost(best.x, best.y)
  budget.left -= taken.length * 4
  if (budget.left <= 0) return best
  const { xs, ys } = grid(taken, { x: PADDING, y: PADDING })
  for (const y of ys) {
    for (const x of xs) {
      if (x !== PADDING && x + p.w > limit) break
      budget.left -= taken.length
      if (budget.left <= 0) return best
      if (taken.some((t) => collide({ ...p, x, y }, t))) continue
      const c = cost(x, y)
      if (c < bestCost) {
        best = { x, y }
        bestCost = c
      }
    }
  }
  return best
}

/** The search's share of one pass, in pieces compared: about a second at worst. */
const SEARCH_BUDGET = 20_000_000

/** Shift every positioned member by (dx, dy), relative to a boundary moved by as much: they stay put on the map. */
function shiftMembers(b: Json, dx: number, dy: number): void {
  if (dx === 0 && dy === 0) return
  for (const m of [...list(b.boundaries), ...list(b.components)]) {
    if (finite(m.positionX) && finite(m.positionY)) {
      m.positionX -= dx
      m.positionY -= dy
    }
  }
  if (finite(b.positionX) && finite(b.positionY)) {
    b.positionX += dx
    b.positionY += dy
  }
}

/** Every component id at or under a node. */
function leavesOf(n: Json, kind: Piece['kind'], out: string[] = []): string[] {
  if (kind === 'component') {
    if (typeof n.id === 'string') out.push(n.id)
    return out
  }
  for (const c of list(n.components)) leavesOf(c, 'component', out)
  for (const c of list(n.boundaries)) leavesOf(c, 'boundary', out)
  return out
}

/** How many flows join each two pieces of one boundary, by their index: one end in each, however deep. */
function joins(pieces: readonly Piece[], ends: ReadonlyArray<readonly [string, string]>): Array<Map<number, number>> {
  const owner = new Map<string, number>()
  pieces.forEach((p, i) => {
    for (const id of leavesOf(p.node, p.kind)) owner.set(id, i)
  })
  const out = pieces.map(() => new Map<number, number>())
  for (const [s, t] of ends) {
    const a = owner.get(s)
    const b = owner.get(t)
    if (a === undefined || b === undefined || a === b) continue
    out[a]!.set(b, (out[a]!.get(b) ?? 0) + 1)
    out[b]!.set(a, (out[b]!.get(a) ?? 0) + 1)
  }
  return out
}

function tidy(b: Json, isRoot: boolean, budget: { left: number }, ends: ReadonlyArray<readonly [string, string]>): void {
  const boundaries = list(b.boundaries)
  const components = list(b.components)
  for (const child of boundaries) tidy(child, false, budget, ends)

  const pieces: Piece[] = [
    ...boundaries.map((n): Omit<Piece, 'order'> => ({ node: n, kind: 'boundary', x: 0, y: 0, w: n.dimensionsWidth as number, h: n.dimensionsHeight as number })),
    ...components.map((n): Omit<Piece, 'order'> => ({ node: n, kind: 'component', x: 0, y: 0, w: COMPONENT_SIZE, h: COMPONENT_SIZE })),
  ].map((p, order) => ({ ...p, order }))
  const kept: Piece[] = []
  const toPlace: Piece[] = []
  for (const p of pieces) {
    if (finite(p.node.positionX) && finite(p.node.positionY)) {
      p.x = p.node.positionX
      p.y = p.node.positionY
      if (!kept.some((k) => collide(p, k))) {
        kept.push(p)
        continue
      }
    }
    toPlace.push(p)
  }
  // The pieces that stay start at the padding, the boundary moving with them (a collision does not depend on where they
  // are, only on how far apart): a piece that moves or has no place never decides where the others are.
  if (!isRoot && kept.length) {
    const dx = Math.min(...kept.map((k) => k.x)) - PADDING
    const dy = Math.min(...kept.map((k) => k.y)) - PADDING
    shiftMembers(b, dx, dy)
    for (const k of kept) {
      k.x -= dx
      k.y -= dy
    }
  }
  // As wide as the row already is; an empty boundary four parts; the model's own at least to its fourth part. Where
  // boundaries are placed, at least as wide as a screen-shaped picture of every piece needs.
  const keptRight = Math.max(0, ...kept.map((k) => k.x + k.w))
  // A wide picture of every piece, and at least the two widest side by side.
  const widest = pieces.map((p) => p.w).sort((a, c) => c - a)
  const screen = isRoot || boundaries.length
    ? Math.max(
        PADDING + Math.ceil(Math.sqrt(ASPECT * pieces.reduce((s, p) => s + (p.w + GAP) * (p.h + GAP), 0))),
        PADDING + (widest[0] ?? 0) + GAP + (widest[1] ?? 0),
      )
    : 0
  const row = Math.max(isRoot ? ROOT_ROW : kept.length ? keptRight : ROW, keptRight, screen)

  const joined = joins(pieces, ends)
  const weight = (p: Piece, q: Piece) => joined[p.order]!.get(q.order) ?? 0
  const big = (p: Piece) => p.w * p.h >= BIG_AREA
  const taken = [...kept]
  const left = [...toPlace]
  while (left.length) {
    // A piece that had a place goes first, in the file's order; then the big pieces, the biggest first; then the one
    // most joined to the pieces placed, then the most joined in all, then the earliest.
    const pick = left.reduce((best, p) => {
      const placedP = finite(p.node.positionX) && finite(p.node.positionY)
      const placedB = finite(best.node.positionX) && finite(best.node.positionY)
      if (placedP !== placedB) return placedP ? p : best
      if (placedP) return p.order < best.order ? p : best
      if (big(p) !== big(best)) return big(p) ? p : best
      if (big(p) && p.w * p.h !== best.w * best.h) return p.w * p.h > best.w * best.h ? p : best
      const toTaken = (q: Piece) => taken.reduce((s, t) => s + weight(q, t), 0)
      const all = (q: Piece) => [...joined[q.order]!.values()].reduce((s, n) => s + n, 0)
      const [a, c] = [toTaken(p), toTaken(best)]
      if (a !== c) return a > c ? p : best
      const [d, e] = [all(p), all(best)]
      if (d !== e) return d > e ? p : best
      return p.order < best.order ? p : best
    })
    left.splice(left.indexOf(pick), 1)
    const limit = Math.max(row, PADDING + pick.w)
    const had = finite(pick.node.positionX) && finite(pick.node.positionY)
    const partners = taken.map((t) => ({ piece: t, weight: weight(pick, t) })).filter((x) => x.weight > 0)
    const at = had
      ? freePlace(pick, taken, limit, { x: pick.node.positionX as number, y: pick.node.positionY as number }, budget)
      : partners.length && !big(pick)
        ? nearPlace(pick, taken, limit, partners, budget)
        : freePlace(pick, taken, limit, { x: PADDING, y: PADDING }, budget)
    pick.x = pick.node.positionX = at.x
    pick.y = pick.node.positionY = at.y
    taken.push(pick)
  }
  if (isRoot) return

  // Fit exactly: the members' extent and the padding; the members' corner at the padding.
  if (!taken.length) {
    b.dimensionsWidth = MIN_BOUNDARY
    b.dimensionsHeight = MIN_BOUNDARY
    return
  }
  const leftmost = Math.min(...taken.map((p) => p.x))
  const top = Math.min(...taken.map((p) => p.y))
  shiftMembers(b, leftmost - PADDING, top - PADDING)
  b.dimensionsWidth = Math.max(MIN_BOUNDARY, Math.max(...taken.map((p) => p.x + p.w)) - leftmost + 2 * PADDING)
  b.dimensionsHeight = Math.max(MIN_BOUNDARY, Math.max(...taken.map((p) => p.y + p.h)) - top + 2 * PADDING)
}

/** Each flow's two ends, by id. */
function flowEnds(flows: readonly Json[]): Array<readonly [string, string]> {
  const id = (v: unknown) => (typeof v === 'object' && v !== null && typeof (v as Json).id === 'string' ? ((v as Json).id as string) : null)
  return flows.flatMap((f) => {
    const s = id(f.source)
    const t = id(f.target)
    return s && t ? [[s, t] as const] : []
  })
}

/**
 * Tidy the map under `root`, the model's own boundary, in place, placing what has no place by `flows`. Returns the
 * components and boundaries whose position or size changed, in the file's order.
 */
export function tidyLayout(root: Json, flows: readonly Json[] = []): Array<{ kind: 'component' | 'boundary'; id: string }> {
  const before = new Map<Json, string>()
  const all: Array<{ node: Json; kind: 'component' | 'boundary' }> = []
  const walk = (b: Json) => {
    for (const c of list(b.boundaries)) {
      all.push({ node: c, kind: 'boundary' })
      walk(c)
    }
    for (const c of list(b.components)) all.push({ node: c, kind: 'component' })
  }
  walk(root)
  const shape = (n: Json) => JSON.stringify([n.positionX, n.positionY, n.dimensionsWidth, n.dimensionsHeight])
  for (const { node } of all) before.set(node, shape(node))
  tidy(root, true, { left: SEARCH_BUDGET }, flowEnds(flows))
  return all.filter(({ node }) => before.get(node) !== shape(node)).map(({ node, kind }) => ({ kind, id: String(node.id) }))
}
