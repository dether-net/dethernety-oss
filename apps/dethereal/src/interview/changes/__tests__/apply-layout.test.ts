/**
 * The map tidied after every change-set write: each boundary fits what it holds exactly (a component 150×150, a
 * nested boundary its own size, 50 of padding), no two pieces in one boundary sit closer than the gap, only a piece
 * that collides moves, and a piece written without a position is placed. A second pass changes nothing.
 */
import { describe, expect, it } from 'vitest'
import { emptyRecord } from '../../record/schema.js'
import { applyChanges, type StubFilesFn } from '../apply.js'
import { tidyLayout } from '../layout.js'
import { parseOps } from '../ops.js'

const J = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2))
type Node = { id: string; name?: string; type?: string; positionX?: number; positionY?: number; dimensionsWidth?: number; dimensionsHeight?: number; components?: Node[]; boundaries?: Node[] }

const stubFiles: StubFilesFn = () => ({ outcome: 'generated', attribute: '{}', templateFields: '{}', warnings: [] })

function start(root: Partial<Node> = {}): Map<string, Buffer | null> {
  return new Map<string, Buffer | null>([
    ['manifest.json', J({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'M', description: 'M', defaultBoundaryId: 'b-root' }, modules: [] })],
    ['structure.json', J({ defaultBoundary: { id: 'b-root', name: 'M', boundaries: [], components: [], ...root } })],
    ['dataflows.json', J({ dataFlows: [] })],
    ['data-items.json', J({ dataItems: [] })],
    ['.dethereal/scope.json', null],
  ])
}

/** One turn: the ops applied to the files, the files as written after it, and the set's unpushed entries. */
function turn(files: Map<string, Buffer | null>, ops: unknown[]) {
  const r = applyChanges({ ops: parseOps(ops), files, record: emptyRecord(), templates: new Map(), stubFiles })
  const next = new Map(files)
  for (const w of r.writes) next.set(w.rel, Buffer.from(w.content))
  const root = (JSON.parse(next.get('structure.json')!.toString('utf8')) as { defaultBoundary: Node }).defaultBoundary
  return { files: next, root, unpushed: r.unpushed, writes: r.writes.map((w) => w.rel) }
}
const describeOnly = [{ op: 'manifest.set', description: 'described again' }]

const part = (id: string, parent: string, x?: number, y?: number) =>
  ({ op: 'element.upsert', id, kind: 'component', name: id, parent, ...(x === undefined ? {} : { position: { x, y } }) })
const boundary = (id: string, parent: string, x?: number, y?: number) =>
  ({ op: 'element.upsert', id, kind: 'boundary', name: id, parent, ...(x === undefined ? {} : { position: { x, y } }) })
const comp = (id: string, x: number, y: number): Node => ({ id, name: id, type: 'PROCESS', positionX: x, positionY: y })
const box = (id: string, x: number, y: number, w: number, h: number, members: { components?: Node[]; boundaries?: Node[] } = {}): Node =>
  ({ id, name: id, positionX: x, positionY: y, dimensionsWidth: w, dimensionsHeight: h, components: [], boundaries: [], ...members })

const find = (root: Node, id: string): Node => {
  const walk = (b: Node): Node | undefined => {
    for (const x of [...(b.boundaries ?? []), ...(b.components ?? [])]) if (x.id === id) return x
    for (const x of b.boundaries ?? []) {
      const hit = walk(x)
      if (hit) return hit
    }
    return undefined
  }
  const hit = walk(root)
  if (!hit) throw new Error(`no ${id}`)
  return hit
}
/** Where a piece is on the map: its position plus every enclosing boundary's, the model's own at 0, 0. */
function onMap(root: Node, id: string): { x: number; y: number } {
  const walk = (b: Node, ox: number, oy: number): { x: number; y: number } | undefined => {
    for (const x of [...(b.boundaries ?? []), ...(b.components ?? [])]) if (x.id === id) return { x: ox + x.positionX!, y: oy + x.positionY! }
    for (const x of b.boundaries ?? []) {
      const hit = walk(x, ox + x.positionX!, oy + x.positionY!)
      if (hit) return hit
    }
    return undefined
  }
  return walk(root, 0, 0)!
}
const size = (n: Node) => ({ w: n.dimensionsWidth, h: n.dimensionsHeight })
const layoutOf = (unpushed: unknown[]) => (unpushed as Array<{ element: string; class: string }>).filter((u) => u.class === 'layout').map((u) => u.element)

/** Every member inside its boundary with the padding, and no two siblings closer than the gap, at every level. */
function tidy(root: Node): void {
  const check = (b: Node, isRoot: boolean) => {
    const ps = [
      ...(b.boundaries ?? []).map((x) => ({ id: x.id, x: x.positionX!, y: x.positionY!, w: x.dimensionsWidth!, h: x.dimensionsHeight! })),
      ...(b.components ?? []).map((c) => ({ id: c.id, x: c.positionX!, y: c.positionY!, w: 150, h: 150 })),
    ]
    for (const p of ps) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y), `${p.id} placed`).toBe(true)
      if (!isRoot) {
        expect(p.x, `${p.id} in ${b.id}`).toBeGreaterThanOrEqual(50)
        expect(p.y, `${p.id} in ${b.id}`).toBeGreaterThanOrEqual(50)
        expect(p.x + p.w + 50, `${p.id} in ${b.id}`).toBeLessThanOrEqual(b.dimensionsWidth!)
        expect(p.y + p.h + 50, `${p.id} in ${b.id}`).toBeLessThanOrEqual(b.dimensionsHeight!)
      }
    }
    for (const [i, a] of ps.entries()) {
      for (const c of ps.slice(i + 1)) {
        const near = a.x < c.x + c.w + 50 && c.x < a.x + a.w + 50 && a.y < c.y + c.h + 50 && c.y < a.y + a.h + 50
        expect(near, `${a.id} and ${c.id} in ${b.id}`).toBe(false)
      }
    }
    for (const x of b.boundaries ?? []) check(x, false)
  }
  check(root, true)
}

describe('the map is tidied after every write', () => {
  it('the outside parties\' box shrinks to the one party left once four move out to their own organisations', () => {
    // Part 1: five outside parties in one column of the outside parties' box, as tall as five.
    const column = Array.from({ length: 5 }, (_, n) => comp(`x-${n}`, 50, 50 + 200 * n))
    const files = start({ boundaries: [box('b-out', 50, 50, 250, 1050, { components: column })], components: [comp('c-app', 400, 50)] })
    const shipperOnMap = onMap(turn(files, describeOnly).root, 'x-0')
    // Part 4: each of the other four moves into its own organisation's boundary, drawn below.
    const t = turn(files, [1, 2, 3, 4].flatMap((n) => [boundary(`b-org-${n}`, 'b-root', 50, 50 + 300 * n), part(`x-${n}`, `b-org-${n}`, 50, 50)]))
    expect(size(find(t.root, 'b-out'))).toEqual({ w: 250, h: 250 })
    expect(layoutOf(t.unpushed)).toContain('boundary:b-out')
    // The party left stays where it was on the map; the organisations' boxes are no longer inside the outside one.
    expect(onMap(t.root, 'x-0')).toEqual(shipperOnMap)
    for (const n of [1, 2, 3, 4]) expect(size(find(t.root, `b-org-${n}`))).toEqual({ w: 250, h: 250 })
    tidy(t.root)
  })

  it('two boxes that a grown sibling now overlaps move to the next free place; the grown one and the rest stay', () => {
    const files = start({ boundaries: [
      box('b-cloud', 400, 50, 600, 250, { boundaries: [box('b-run', 50, 50, 250, 250, { components: [comp('c-portal', 50, 50)] })] }),
      box('b-office', 400, 450, 450, 250, { components: [comp('c-desk', 50, 50), comp('c-desk-db', 250, 50)] }),
      box('b-phones', 1100, 450, 250, 250, { components: [comp('c-driver', 50, 50)] }),
      box('b-okta', 1400, 50, 250, 250, { components: [comp('x-okta', 50, 50)] }),
    ] })
    // The cloud project gains two stores to the right and below: it grows over the office and the phones.
    const t = turn(files, [part('c-bucket', 'b-cloud', 700, 100), part('c-backups', 'b-cloud', 700, 300)])
    expect(size(find(t.root, 'b-cloud'))).toEqual({ w: 900, h: 500 })
    expect(find(t.root, 'b-cloud')).toMatchObject({ positionX: 400, positionY: 50 })
    expect(find(t.root, 'b-office')).not.toMatchObject({ positionX: 400, positionY: 450 })
    expect(find(t.root, 'b-phones')).not.toMatchObject({ positionX: 1100, positionY: 450 })
    // A piece that collides with nothing is never moved, and nothing is written for it.
    expect(find(t.root, 'b-okta')).toMatchObject({ positionX: 1400, positionY: 50 })
    expect(layoutOf(t.unpushed)).not.toContain('boundary:b-okta')
    expect(layoutOf(t.unpushed)).toEqual(expect.arrayContaining(['boundary:b-cloud', 'boundary:b-office', 'boundary:b-phones']))
    // The boxes moved whole: their parts did not move within them.
    expect(find(t.root, 'c-desk-db')).toMatchObject({ positionX: 250, positionY: 50 })
    tidy(t.root)
  })

  it('a nested pair fits from the inside out, growing and then shrinking with what it holds', () => {
    const files = start({ boundaries: [box('b-outer', 50, 50, 350, 350, { boundaries: [box('b-inner', 50, 50, 250, 250, { components: [comp('c-1', 50, 50)] })] })] })
    let t = turn(files, [part('c-2', 'b-inner', 250, 250)])
    expect(size(find(t.root, 'b-inner'))).toEqual({ w: 450, h: 450 })
    expect(size(find(t.root, 'b-outer'))).toEqual({ w: 550, h: 550 })
    tidy(t.root)
    // The part leaves the inner boundary for the outer one, at a free place there: both shrink back to fit.
    t = turn(t.files, [part('c-2', 'b-outer', 400, 50)])
    expect(size(find(t.root, 'b-inner'))).toEqual({ w: 250, h: 250 })
    expect(size(find(t.root, 'b-outer'))).toEqual({ w: 600, h: 350 })
    tidy(t.root)
  })

  it('is idempotent: a tidy map is never rewritten, and a second pass changes nothing', () => {
    const files = start({ boundaries: [box('b-a', 50, 50, 900, 900, { components: [comp('c-1', 300, 300), comp('c-2', 320, 320)] })], components: [comp('c-x', 0, 0)] })
    const t = turn(files, describeOnly)
    expect(t.writes).toContain('structure.json')
    // The box wraps the part that stays, which keeps its place on the map; the one dropped on it goes below it.
    expect(onMap(t.root, 'c-1')).toEqual({ x: 350, y: 350 })
    expect(find(t.root, 'c-2')).toMatchObject({ positionX: 50, positionY: 250 })
    expect(find(t.root, 'b-a')).toMatchObject({ positionX: 300, positionY: 300, dimensionsWidth: 250, dimensionsHeight: 450 })
    tidy(t.root)
    const again = turn(t.files, describeOnly)
    expect(again.writes).not.toContain('structure.json')
    expect(layoutOf(again.unpushed)).toEqual([])
    expect(tidyLayout(t.root as never)).toEqual([])
  })

  it('a piece the person moved in the editor stays where they put it while it collides with nothing', () => {
    // The person dragged the API far to the right: nothing is near it.
    const files = start({ components: [comp('c-web', 400, 50), comp('c-api', 1730, 615)] })
    const t = turn(files, [part('c-db', 'b-root', 600, 50)])
    expect(find(t.root, 'c-api')).toMatchObject({ positionX: 1730, positionY: 615 })
    expect(layoutOf(t.unpushed)).not.toContain('component:c-api')
    // Dragged onto another part, it moves; the one it landed on stays.
    const onto = turn(start({ components: [comp('c-web', 400, 50), comp('c-api', 420, 80)] }), describeOnly)
    expect(find(onto.root, 'c-web')).toMatchObject({ positionX: 400, positionY: 50 })
    // It goes to the next free place after where it was dropped, not to the top of the map.
    expect(find(onto.root, 'c-api')).toMatchObject({ positionX: 600, positionY: 80 })
    expect(layoutOf(onto.unpushed)).toEqual(['component:c-api'])
    // Closer than the gap counts too: their names would run together.
    const near = turn(start({ components: [comp('c-web', 400, 50), comp('c-api', 570, 50)] }), describeOnly)
    expect(find(near.root, 'c-api')).toMatchObject({ positionX: 600, positionY: 50 })
  })

  it('places a piece written without a position at the next free place in its boundary, four to a row', () => {
    const files = start({ boundaries: [box('b-out', 50, 50, 250, 450, { components: [comp('x-1', 50, 50), comp('x-2', 50, 250)] })] })
    const row = turn(files, ['c-1', 'c-2', 'c-3', 'c-4', 'c-5'].map((id) => part(id, 'b-root')))
    // Right of the outside parties' box, at the gap, a row of four; the fifth starts the next row.
    expect(['c-1', 'c-2', 'c-3', 'c-4', 'c-5'].map((id) => [find(row.root, id).positionX, find(row.root, id).positionY]))
      .toEqual([[350, 50], [550, 50], [750, 50], [950, 50], [350, 250]])
    // An outside party with no position goes below the others in its box: the box is one part wide.
    const party = turn(row.files, [{ op: 'element.upsert', id: 'x-3', kind: 'external_entity', name: 'x-3', parent: 'b-out' }])
    expect(find(party.root, 'x-3')).toMatchObject({ positionX: 50, positionY: 450 })
    expect(size(find(party.root, 'b-out'))).toEqual({ w: 250, h: 650 })
    // A part moved to another boundary without a position is placed there; a new boundary with none is placed too.
    const moved = turn(party.files, [boundary('b-new', 'b-root'), part('c-5', 'b-new')])
    expect(find(moved.root, 'c-5')).toMatchObject({ positionX: 50, positionY: 50 })
    expect(size(find(moved.root, 'b-new'))).toEqual({ w: 250, h: 250 })
    expect(layoutOf(moved.unpushed)).toEqual(expect.arrayContaining(['component:c-5', 'boundary:b-new']))
    tidy(moved.root)
  })

  it('a pile of a thousand parts on one spot still ends tidy, in bounded time, and stays so', () => {
    const root = { id: 'b-root', boundaries: [], components: Array.from({ length: 1200 }, (_, i) => comp(`c-${i}`, 0, 0)) }
    const started = Date.now()
    expect(tidyLayout(root as never)).toHaveLength(1199)
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(root.components.slice(0, 2).map((c) => [c.positionX, c.positionY])).toEqual([[0, 0], [200, 50]])
    expect(tidyLayout(root as never)).toEqual([])
    tidy(root as never)
  })

  it('places big boundaries side by side, not in one column, the biggest first', () => {
    // Two environments' subscriptions, each four parts wide and two deep, and a hub, all written without a position.
    const env = (id: string) => ({ id, name: id, boundaries: [], components: Array.from({ length: 8 }, (_, n) => ({ id: `${id}-c${n}`, name: `${id}-c${n}`, type: 'PROCESS' })) })
    const root = { id: 'b-root', boundaries: [env('b-prod'), env('b-test'), { id: 'b-hub', name: 'b-hub', boundaries: [], components: [{ id: 'c-fw', name: 'c-fw', type: 'PROCESS' }] }], components: [] }
    tidyLayout(root as never)
    tidy(root as never)
    const [prod, test] = [find(root as never, 'b-prod'), find(root as never, 'b-test')]
    // One row: the second beside the first, at the same height.
    expect(prod).toMatchObject({ positionX: 50, positionY: 50 })
    expect(test.positionY).toBe(50)
    expect(test.positionX).toBe(50 + prod.dimensionsWidth! + 50)
    // Wider than tall.
    const right = Math.max(...(root.boundaries as Node[]).map((b) => b.positionX! + b.dimensionsWidth!))
    const bottom = Math.max(...(root.boundaries as Node[]).map((b) => b.positionY! + b.dimensionsHeight!))
    expect(right).toBeGreaterThan(bottom)
  })

  it('places a piece with no position next to the pieces its flows join, the same way every time', () => {
    const files = start({ components: Array.from({ length: 8 }, (_, n) => comp(`c-${n}`, 50 + 200 * (n % 4), 50 + 200 * Math.floor(n / 4))) })
    // A store the last part of the second row writes to: placed beside it, not at the first free place in reading order.
    const flow = { op: 'flow.upsert', id: 'f-1', name: 'writes', source: 'c-7', target: 'c-db' }
    const t = turn(files, [part('c-db', 'b-root'), flow])
    const db = onMap(t.root, 'c-db')
    const writer = onMap(t.root, 'c-7')
    expect(Math.hypot(db.x - writer.x, db.y - writer.y)).toBeLessThanOrEqual(200 * Math.SQRT2)
    tidy(t.root)
    // The same input places it at the same spot, and a second pass changes nothing.
    expect(onMap(turn(files, [part('c-db', 'b-root'), flow]).root, 'c-db')).toEqual(db)
    expect(turn(t.files, describeOnly).writes).not.toContain('structure.json')
  })

  it('an empty boundary takes the smallest size; the model\'s own boundary is never moved or resized', () => {
    const t = turn(start(), [boundary('b-empty', 'b-root', 50, 50), part('c-top', 'b-root', 400, 50)])
    expect(size(find(t.root, 'b-empty'))).toEqual({ w: 250, h: 250 })
    expect(t.root).not.toHaveProperty('dimensionsWidth')
    expect(t.root).not.toHaveProperty('positionX')
  })
})
