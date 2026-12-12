import { describe, it, expect } from 'vitest'
import type { CanvasNode as Node } from '@/utils/canvasModel'
import { resolveEffectiveZone as resolveInCore, type StructureBoundary } from '@dethernety/dt-core'
import { resolveEffectiveZone, DEFAULT_ZONE } from '../effectiveZone'

const DEFAULT_ID = 'root'

// Build a getBoundary from a flat map of id -> { zone, parentId }.
const makeGraph = (defs: Record<string, { zone?: string | null; parentId?: string }>) => {
  const nodes: Record<string, Node> = {}
  for (const [id, d] of Object.entries(defs)) {
    nodes[id] = { id, type: 'BOUNDARY', position: { x: 0, y: 0 }, data: { zone: d.zone ?? null }, parentId: d.parentId } as any
  }
  return (id: string) => nodes[id]
}

describe('resolveEffectiveZone', () => {
  it('reports a zone declared on the boundary itself', () => {
    const get = makeGraph({ b1: { zone: 'PUBLIC', parentId: '' } })
    expect(resolveEffectiveZone('b1', get, DEFAULT_ID)).toEqual({ zone: 'PUBLIC', source: 'declared' })
  })

  it('inherits the nearest ancestor zone and reports `from`', () => {
    const get = makeGraph({
      child: { zone: null, parentId: 'mid' },
      mid: { zone: null, parentId: 'top' },
      top: { zone: 'RESTRICTED', parentId: '' },
    })
    expect(resolveEffectiveZone('child', get, DEFAULT_ID)).toEqual({ zone: 'RESTRICTED', source: 'inherited', from: 'top' })
  })

  it('falls back to INTERNAL/default when no ancestor declares a zone (root reached)', () => {
    const get = makeGraph({
      child: { zone: null, parentId: '' }, // '' → root
      [DEFAULT_ID]: { zone: null, parentId: '' }, // root has no zone and self-loops via ''
    })
    const r = resolveEffectiveZone('child', get, DEFAULT_ID)
    expect(r).toEqual({ zone: DEFAULT_ZONE, source: 'default' })
  })

  it("treats a '' parentId as the default boundary", () => {
    const get = makeGraph({
      child: { zone: null, parentId: '' },
      [DEFAULT_ID]: { zone: 'EXPOSED', parentId: '' },
    })
    expect(resolveEffectiveZone('child', get, DEFAULT_ID)).toEqual({ zone: 'EXPOSED', source: 'inherited', from: DEFAULT_ID })
  })

  it('treats no parentId (a canvas node at the root) as the default boundary', () => {
    const get = makeGraph({
      child: { zone: null },
      [DEFAULT_ID]: { zone: 'EXPOSED' },
    })
    expect(resolveEffectiveZone('child', get, DEFAULT_ID)).toEqual({ zone: 'EXPOSED', source: 'inherited', from: DEFAULT_ID })
  })

  it('terminates on a cycle and returns default', () => {
    const get = makeGraph({
      a: { zone: null, parentId: 'b' },
      b: { zone: null, parentId: 'a' },
    })
    expect(resolveEffectiveZone('a', get, DEFAULT_ID)).toEqual({ zone: DEFAULT_ZONE, source: 'default' })
  })

  it('falls back to default when an ancestor is unhydrated (getBoundary returns undefined)', () => {
    const get = makeGraph({ child: { zone: null, parentId: 'missing' } }) // 'missing' not in graph
    expect(resolveEffectiveZone('child', get, DEFAULT_ID)).toEqual({ zone: DEFAULT_ZONE, source: 'default' })
  })
})

// A copy of dt-core's resolver, over the canvas's nodes: the two must answer alike, since the canvas and the zoning
// overview read this one and the report reads dt-core's.
describe('parity with dt-core', () => {
  const graphs: Array<Record<string, { zone?: string | null; parentId?: string }>> = [
    { root: { zone: null }, b: { zone: null, parentId: '' } },
    { root: { zone: 'VENDOR' }, b: { zone: null, parentId: '' } },
    { root: { zone: 'VENDOR' }, b: { zone: null, parentId: 'root' } },
    { root: { zone: 'INTERNAL' }, a: { zone: 'VENDOR', parentId: '' }, b: { zone: null, parentId: 'a' } },
    { root: { zone: null }, a: { zone: 'PUBLIC', parentId: '' }, b: { zone: 'VENDOR', parentId: 'a' } },
  ]

  it('gives the same zone for every boundary', () => {
    for (const defs of graphs) {
      const canvas = makeGraph(defs)
      const structure = new Map<string, StructureBoundary>(Object.entries(defs).map(([id, d]) => [id, {
        id,
        name: id,
        zone: (d.zone ?? undefined) as StructureBoundary['zone'],
        parentBoundary: id === DEFAULT_ID ? undefined : { id: d.parentId || DEFAULT_ID, name: '' },
      }]))
      for (const id of Object.keys(defs)) {
        expect(resolveEffectiveZone(id, canvas, DEFAULT_ID).zone, id).toBe(resolveInCore(id, structure, DEFAULT_ID).zone)
      }
    }
  })
})
