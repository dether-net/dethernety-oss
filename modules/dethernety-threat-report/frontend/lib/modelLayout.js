// frontend/lib/modelLayout.js: the model's hand-laid diagram in absolute coordinates, for the report's maps. Pure.
// Positions are stored relative to the parent boundary; a parent chain that loops stops at the loop.

const listOf = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])
const NODE = { w: 60, h: 40 }
const PAD = 20

/**
 * The boundaries a person sees on the diagram: all but the model's own root, the one without a parent that holds the
 * others. The editor does not draw it, and its stored size means nothing.
 */
export function drawnBoundaries(modelGraph) {
  const all = listOf(modelGraph?.boundaries)
  const ids = new Set(all.map((b) => b.id))
  const tops = all.filter((b) => !ids.has(b.parentBoundaryId))
  const root = tops.length === 1 && all.some((b) => b.parentBoundaryId === tops[0].id) ? tops[0] : null
  return all.filter((b) => b !== root)
}

export function modelLayout(modelGraph) {
  const boundaries = listOf(modelGraph?.boundaries)
  const components = listOf(modelGraph?.components)
  const byId = new Map(boundaries.map((b) => [b.id, b]))

  const originOf = (id) => {
    let x = 0
    let y = 0
    let depth = 0
    const seen = new Set()
    for (let b = byId.get(id); b && !seen.has(b.id); b = byId.get(b.parentBoundaryId)) {
      seen.add(b.id)
      x += b.positionX || 0
      y += b.positionY || 0
      depth++
    }
    return { x, y, depth }
  }

  const placed = components.map((c) => {
    const o = originOf(c.boundaryId)
    return {
      id: c.id,
      name: c.name || '',
      boundaryId: c.boundaryId ?? null,
      x: o.x + (c.positionX || 0) + (c.width || NODE.w) / 2,
      y: o.y + (c.positionY || 0) + (c.height || NODE.h) / 2,
    }
  })
  const boxes = drawnBoundaries(modelGraph)
    .map((b) => {
      const o = originOf(b.id)
      return { id: b.id, parentId: b.parentBoundaryId, name: b.name || '', x: o.x, y: o.y, w: b.width || 0, h: b.height || 0, depth: o.depth }
    })
    .sort((a, b) => b.depth - a.depth)
  // A boundary without a size of its own is drawn around what stands in it; the inner ones come first, to have theirs.
  for (const box of boxes) {
    if (box.w && box.h) continue
    const inside = [
      ...placed.filter((c) => c.boundaryId === box.id).map((c) => ({ x: c.x + NODE.w, y: c.y + NODE.h })),
      ...boxes.filter((b) => b.parentId === box.id).map((b) => ({ x: b.x + b.w, y: b.y + b.h })),
    ]
    box.w ||= inside.reduce((w, p) => Math.max(w, p.x - box.x + PAD), 160)
    box.h ||= inside.reduce((h, p) => Math.max(h, p.y - box.y + PAD), 100)
  }
  boxes.reverse()

  const xs = [...boxes.flatMap((b) => [b.x, b.x + b.w]), ...placed.flatMap((c) => [c.x - NODE.w, c.x + NODE.w])]
  const ys = [...boxes.flatMap((b) => [b.y, b.y + b.h]), ...placed.flatMap((c) => [c.y - NODE.h, c.y + NODE.h])]
  if (xs.length === 0) return { boundaries: [], components: [], bounds: { x: 0, y: 0, w: 300, h: 200 } }
  const x = Math.min(...xs) - PAD
  const y = Math.min(...ys) - PAD
  return { boundaries: boxes, components: placed, bounds: { x, y, w: Math.max(...xs) + PAD - x, h: Math.max(...ys) + PAD - y } }
}
