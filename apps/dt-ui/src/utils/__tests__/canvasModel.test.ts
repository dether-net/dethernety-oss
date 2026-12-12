import { describe, it, expect } from 'vitest'
import { h } from 'vue'
import type { ModelEdge, ModelNode } from '@dethernety/dt-core'
import {
  canvasParentOf, canvasSize, toCanvasEdge, toCanvasNode, toModelEdge, toModelEdgeEdit, toModelNode, toModelNodeEdit,
  type CanvasEdge, type CanvasNode,
} from '../canvasModel'

// The one place the model's shapes (dt-core) and the canvas's meet. A model element must survive the trip to the
// canvas and back unchanged; the canvas's own state (selection, measurements, classes) never travels to the model.

const component = (over: Partial<ModelNode> = {}): ModelNode => ({
  id: 'c1',
  type: 'PROCESS',
  position: { x: 10, y: 20 },
  data: { label: 'Web', description: 'd', controls: ['ctl-1'], dataItems: ['di-1'] },
  parentNode: 'b1',
  ...over,
})
const boundary = (over: Partial<ModelNode> = {}): ModelNode => ({
  id: 'b1',
  type: 'BOUNDARY',
  position: { x: 0, y: 0 },
  data: { label: 'DMZ', minWidth: 120, minHeight: 90 },
  parentNode: '',
  width: 300,
  height: 200,
  ...over,
})
const flow = (over: Partial<ModelEdge> = {}): ModelEdge => ({
  id: 'f1',
  label: 'Orders',
  source: 'c1',
  target: 'c2',
  sourceHandle: 'right',
  targetHandle: 'left',
  markerEnd: 'arrowclosed',
  data: { description: 'd', controls: [], dataItems: ['di-1'] },
  ...over,
})

describe('toCanvasNode', () => {
  it('names the parent boundary as the canvas parent', () => {
    expect(toCanvasNode(component())).toEqual({
      id: 'c1',
      type: 'PROCESS',
      position: { x: 10, y: 20 },
      data: { label: 'Web', description: 'd', controls: ['ctl-1'], dataItems: ['di-1'] },
      parentId: 'b1',
    })
  })

  it('gives a node at the default boundary no canvas parent', () => {
    const node = toCanvasNode(boundary())
    expect(node).not.toHaveProperty('parentId')
    expect(node).not.toHaveProperty('parentNode')
    expect(toCanvasNode(component({ parentNode: undefined }))).not.toHaveProperty('parentId')
  })

  it('carries a set size, and leaves an unset or zero size to the stylesheet', () => {
    expect(toCanvasNode(boundary())).toMatchObject({ width: 300, height: 200 })
    const unsized = toCanvasNode(boundary({ width: 0, height: undefined }))
    expect(unsized).not.toHaveProperty('width')
    expect(unsized).not.toHaveProperty('height')
  })

  it('leaves out an absent type', () => {
    expect(toCanvasNode(component({ type: undefined }))).not.toHaveProperty('type')
  })

  it('keeps the element fields as they are', () => {
    const model = component()
    expect(toCanvasNode(model).data).toBe(model.data)
  })
})

describe('toModelNode', () => {
  it('round-trips a node through the canvas unchanged', () => {
    for (const model of [component(), boundary(), component({ parentNode: '' })]) {
      expect(toModelNode(toCanvasNode(model))).toEqual(model)
    }
  })

  it('places a node with no canvas parent, or an empty one, at the default boundary', () => {
    const { parentId: _drop, ...atRoot } = toCanvasNode(component())
    expect(toModelNode(atRoot).parentNode).toBe('')
    expect(toModelNode({ ...atRoot, parentId: '' }).parentNode).toBe('')
  })

  it('leaves the canvas state behind', () => {
    const drawn: CanvasNode = {
      ...toCanvasNode(component()),
      selected: true,
      dragging: false,
      measured: { width: 80, height: 80 },
      class: 'crown-jewel',
    }
    expect(Object.keys(toModelNode(drawn)).sort()).toEqual(['data', 'id', 'parentNode', 'position', 'type'])
  })
})

describe('toModelNodeEdit', () => {
  it('names only the fields the edit names', () => {
    expect(toModelNodeEdit({ id: 'c1' })).toEqual({ id: 'c1' })
    expect(toModelNodeEdit({ id: 'c1', data: { label: 'x' } })).toEqual({ id: 'c1', data: { label: 'x' } })
    expect(toModelNodeEdit({ id: 'b1', width: 400, height: 300, position: { x: 5, y: 5 } }))
      .toEqual({ id: 'b1', width: 400, height: 300, position: { x: 5, y: 5 } })
  })

  it('writes a parent the edit names, and none it does not', () => {
    expect(toModelNodeEdit({ id: 'c1', parentId: 'b2' })).toEqual({ id: 'c1', parentNode: 'b2' })
    expect(toModelNodeEdit({ id: 'c1', position: { x: 1, y: 1 } })).not.toHaveProperty('parentNode')
  })

  it('writes a move to the root as the default boundary', () => {
    expect(toModelNodeEdit({ id: 'c1', parentId: '' })).toEqual({ id: 'c1', parentNode: '' })
    expect(toModelNodeEdit({ id: 'c1', parentId: undefined })).toEqual({ id: 'c1', parentNode: '' })
  })
})

describe('toCanvasEdge and toModelEdge', () => {
  it('round-trips a data flow through the canvas unchanged', () => {
    for (const model of [flow(), flow({ sourceHandle: null, targetHandle: null })]) {
      expect(toModelEdge(toCanvasEdge(model))).toEqual(model)
    }
  })

  it('leaves out what the model does not hold', () => {
    const edge = toCanvasEdge({ id: 'f2', source: 'a', target: 'b', data: {} })
    expect(edge).toEqual({ id: 'f2', source: 'a', target: 'b', data: {} })
    expect(toModelEdge(edge)).toEqual({ id: 'f2', source: 'a', target: 'b', data: {} })
  })

  it('sends text for a label and a marker name, and leaves the canvas state behind', () => {
    const drawn: CanvasEdge = {
      ...toCanvasEdge(flow()),
      label: h('span', 'Orders'),
      markerEnd: { type: 'arrowclosed', color: '#fff' } as CanvasEdge['markerEnd'],
      selected: true,
    }
    const model = toModelEdge(drawn)
    expect(model).not.toHaveProperty('label')
    expect(model.markerEnd).toBe('arrowclosed')
    expect(model).not.toHaveProperty('selected')
  })
})

describe('toModelEdgeEdit', () => {
  it('names only the fields the edit names', () => {
    expect(toModelEdgeEdit({ id: 'f1' })).toEqual({ id: 'f1' })
    expect(toModelEdgeEdit({ id: 'f1', source: 'c3', target: 'c4', sourceHandle: 'top', targetHandle: null }))
      .toEqual({ id: 'f1', source: 'c3', target: 'c4', sourceHandle: 'top', targetHandle: null })
    expect(toModelEdgeEdit({ id: 'f1', label: 'Renamed', data: { description: 'e' } }))
      .toEqual({ id: 'f1', label: 'Renamed', data: { description: 'e' } })
  })
})

describe('canvasParentOf', () => {
  it('names a parent boundary, and none for the default boundary however it is named', () => {
    expect(canvasParentOf('b1', 'root')).toBe('b1')
    expect(canvasParentOf('root', 'root')).toBeUndefined()
    expect(canvasParentOf('', 'root')).toBeUndefined()
    expect(canvasParentOf(null, 'root')).toBeUndefined()
    expect(canvasParentOf(undefined)).toBeUndefined()
  })
})

describe('canvasSize', () => {
  it('gives no size for an unset or zero one, so the stylesheet holds', () => {
    expect(canvasSize(150)).toBe(150)
    expect(canvasSize(0)).toBeUndefined()
    expect(canvasSize(null)).toBeUndefined()
    expect(canvasSize(undefined)).toBeUndefined()
  })
})
