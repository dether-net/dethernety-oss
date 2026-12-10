/**
 * A flow's handles, picked from where its two parts sit on the map once it is tidied, as the layout guide's table has
 * them: right to left when the target is to the side (left to right when it is to the left), bottom to top when it is
 * below (top to bottom above). A store has only side handles, so a flow with a store at either end always runs from side
 * to side. A second flow along the same line between the same two parts takes the other pair, so the two don't draw over
 * each other.
 *
 * A flow whose part moved in this write gets both handles picked again, whatever it held; any other keeps the handles it
 * has, and only a missing one is picked.
 */

type Json = Record<string, unknown>
type Handle = 'top' | 'right' | 'bottom' | 'left'

interface Place {
  x: number
  y: number
  store: boolean
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Each part's place on the map, by id: its position plus its boundaries' positions (the model's own boundary at 0,0). */
export function placesOf(root: Json): Map<string, Place> {
  const out = new Map<string, Place>()
  const walk = (b: Json, ox: number, oy: number) => {
    for (const c of Array.isArray(b.components) ? b.components : []) {
      if (isObj(c) && typeof c.id === 'string' && finite(c.positionX) && finite(c.positionY)) {
        out.set(c.id, { x: ox + c.positionX, y: oy + c.positionY, store: c.type === 'STORE' })
      }
    }
    for (const child of Array.isArray(b.boundaries) ? b.boundaries : []) {
      if (isObj(child) && finite(child.positionX) && finite(child.positionY)) walk(child, ox + child.positionX, oy + child.positionY)
    }
  }
  walk(root, 0, 0)
  return out
}

/** The table's pair for a flow from `s` to `t`; `across` asks for the other pair, where the ends allow one. */
function pick(s: Place, t: Place, across: boolean): [Handle, Handle] {
  const dx = t.x - s.x
  const dy = t.y - s.y
  const side = s.store || t.store || Math.abs(dx) >= Math.abs(dy)
  const sideways = side !== (across && !s.store && !t.store)
  if (sideways) return dx >= 0 ? ['right', 'left'] : ['left', 'right']
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom']
}

/**
 * Pick the handles of `flows` over the tidied map, `before` being each part's place before this write. Returns the ids
 * of the flows whose handles changed.
 */
export function pickHandles(root: Json, flows: Json[], before: ReadonlyMap<string, Place>): string[] {
  const now = placesOf(root)
  const moved = (id: string) => {
    const was = before.get(id)
    const is = now.get(id)
    return was !== undefined && is !== undefined && (was.x !== is.x || was.y !== is.y)
  }
  /** The lines already drawn: a part and its handle at each end, either way round. */
  const lines = new Set<string>()
  const line = (a: string, ah: unknown, b: string, bh: unknown) => [`${a}\u0000${String(ah)}`, `${b}\u0000${String(bh)}`].sort().join('\u0001')
  const changed: string[] = []
  for (const f of flows) {
    const sId = isObj(f.source) ? f.source.id : undefined
    const tId = isObj(f.target) ? f.target.id : undefined
    if (typeof sId !== 'string' || typeof tId !== 'string') continue
    const s = now.get(sId)
    const t = now.get(tId)
    if (!s || !t || sId === tId) continue
    const again = moved(sId) || moved(tId)
    let [sh, th] = pick(s, t, false)
    if (lines.has(line(sId, sh, tId, th))) [sh, th] = pick(s, t, true)
    const next: [unknown, unknown] = again ? [sh, th] : [f.sourceHandle ?? sh, f.targetHandle ?? th]
    if (next[0] !== f.sourceHandle || next[1] !== f.targetHandle) {
      f.sourceHandle = next[0]
      f.targetHandle = next[1]
      if (typeof f.id === 'string') changed.push(f.id)
    }
    lines.add(line(sId, next[0], tId, next[1]))
  }
  return changed
}
