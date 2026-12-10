/**
 * A flow's handles, picked by the server from where its parts sit once the map is tidied: the layout guide's table, a
 * store always side to side, a second flow along the same line on the other pair. A flow whose part moved gets both
 * picked again; any other keeps what it has, and only a missing one is picked. A second pass changes nothing.
 */
import { describe, expect, it } from 'vitest'
import { emptyRecord } from '../../record/schema.js'
import { applyChanges, type StubFilesFn } from '../apply.js'
import { parseOps } from '../ops.js'

const J = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2))
type Flow = { id: string; sourceHandle?: string; targetHandle?: string }

const stubFiles: StubFilesFn = () => ({ outcome: 'generated', attribute: '{}', templateFields: '{}', warnings: [] })

function start(): Map<string, Buffer | null> {
  return new Map<string, Buffer | null>([
    ['manifest.json', J({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'M', description: 'M', defaultBoundaryId: 'b-root' }, modules: [] })],
    ['structure.json', J({ defaultBoundary: { id: 'b-root', name: 'M', boundaries: [], components: [] } })],
    ['dataflows.json', J({ dataFlows: [] })],
    ['data-items.json', J({ dataItems: [] })],
    ['.dethereal/scope.json', null],
  ])
}

function turn(files: Map<string, Buffer | null>, ops: unknown[]) {
  const r = applyChanges({ ops: parseOps(ops), files, record: emptyRecord(), templates: new Map(), stubFiles })
  const next = new Map(files)
  for (const w of r.writes) next.set(w.rel, Buffer.from(w.content))
  const flows = (JSON.parse(next.get('dataflows.json')!.toString('utf8')) as { dataFlows: Flow[] }).dataFlows
  const handles = Object.fromEntries(flows.map((f) => [f.id, [f.sourceHandle, f.targetHandle]]))
  const layout = (r.unpushed as Array<{ element: string; class: string }>).filter((u) => u.class === 'layout' && u.element.startsWith('flow:')).map((u) => u.element)
  return { files: next, handles, layout, writes: r.writes.map((w) => w.rel) }
}

const part = (id: string, x: number, y: number, store = false) =>
  ({ op: 'element.upsert', id, kind: 'component', name: id, ...(store ? { component_type: 'STORE' } : {}), position: { x, y } })
const flow = (id: string, source: string, target: string, sh?: string, th?: string) =>
  ({ op: 'flow.upsert', id, name: id, source, target, ...(sh ? { source_handle: sh } : {}), ...(th ? { target_handle: th } : {}) })

// a and b side by side, c below a, the store s below b.
const parts = [part('c-a', 250, 50), part('c-b', 450, 50), part('c-c', 250, 250), part('c-s', 450, 250, true)]

describe('the flows\' handles', () => {
  it('follow the table: to the side right to left, below bottom to top, a store side to side, a second flow on the other pair', () => {
    const r = turn(start(), [
      ...parts,
      flow('f-ab', 'c-a', 'c-b'), flow('f-ac', 'c-a', 'c-c'), flow('f-ba', 'c-b', 'c-a'), flow('f-ca', 'c-c', 'c-a'),
      flow('f-cs', 'c-c', 'c-s'), flow('f-sa', 'c-s', 'c-a'), flow('f-bs', 'c-b', 'c-s'),
    ])
    expect(r.handles).toEqual({
      'f-ab': ['right', 'left'],
      'f-ac': ['bottom', 'top'],
      // The way back along the same line: the other pair, so the two aren't drawn over each other.
      'f-ba': ['bottom', 'top'],
      'f-ca': ['right', 'left'],
      'f-cs': ['right', 'left'],
      // A store has only side handles, even where the other part is above it.
      'f-sa': ['left', 'right'],
      'f-bs': ['right', 'left'],
    })
  })

  it('reads a part in a boundary where it sits on the map', () => {
    const r = turn(start(), [
      part('c-a', 250, 50),
      { op: 'element.upsert', id: 'b-x', kind: 'boundary', name: 'b-x', position: { x: 250, y: 300 } },
      { ...part('c-x', 50, 50), parent: 'b-x' },
      flow('f-ax', 'c-a', 'c-x'),
    ])
    // c-x is at 300, 350 on the map: below c-a, not to its left.
    expect(r.handles).toEqual({ 'f-ax': ['bottom', 'top'] })
  })

  it('keeps the handles a flow has where its parts stay, and picks only a missing one', () => {
    const first = turn(start(), [...parts, flow('f-ab', 'c-a', 'c-b', 'bottom', 'bottom'), flow('f-ac', 'c-a', 'c-c', 'left')])
    expect(first.handles).toEqual({ 'f-ab': ['bottom', 'bottom'], 'f-ac': ['left', 'top'] })
    // Another part moving leaves them as they are.
    const next = turn(first.files, [part('c-s', 650, 250, true)])
    expect(next.handles).toEqual(first.handles)
    expect(next.layout).toEqual([])
  })

  it('picks both again for a flow whose part moved, whether the write or the tidy moved it', () => {
    const first = turn(start(), [...parts, flow('f-ab', 'c-a', 'c-b', 'bottom', 'bottom'), flow('f-ac', 'c-a', 'c-c', 'top', 'top')])
    // b moved below the store: a's flow to it now runs down.
    const moved = turn(first.files, [part('c-b', 450, 450)])
    expect(moved.handles).toEqual({ 'f-ab': ['bottom', 'top'], 'f-ac': ['top', 'top'] })
    expect(moved.layout).toEqual(['flow:f-ab'])
    // c dropped onto a: the tidy moves it on, past b's old place, and its flow is picked again.
    const dropped = turn(first.files, [part('c-c', 260, 60)])
    expect(dropped.handles['f-ac']).toEqual(['right', 'left'])
    expect(dropped.layout).toEqual(['flow:f-ac'])
  })

  it('fills a flow written before the server picked them, and a second pass changes nothing', () => {
    const files = start()
    files.set('structure.json', J({ defaultBoundary: { id: 'b-root', name: 'M', boundaries: [], components: [
      { id: 'c-a', name: 'c-a', type: 'PROCESS', positionX: 250, positionY: 50 }, { id: 'c-b', name: 'c-b', type: 'PROCESS', positionX: 450, positionY: 50 },
    ] } }))
    files.set('dataflows.json', J({ dataFlows: [{ id: 'f-ab', name: 'f-ab', source: { id: 'c-a' }, target: { id: 'c-b' } }] }))
    const filled = turn(files, [{ op: 'manifest.set', description: 'again' }])
    expect(filled.handles).toEqual({ 'f-ab': ['right', 'left'] })
    expect(filled.layout).toEqual(['flow:f-ab'])
    const again = turn(filled.files, [{ op: 'manifest.set', description: 'again' }])
    expect(again.writes).toEqual([])
    expect(again.layout).toEqual([])
  })
})
