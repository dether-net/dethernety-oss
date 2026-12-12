import { ref } from 'vue'

// The canvas library as DataFlow sees it, with no canvas behind it, for the DataFlow specs' `vi.mock('@xyflow/vue')`.
// A factory runs before the spec's own imports, so it loads this module itself:
//
//   vi.mock('@xyflow/vue', async () => {
//     const { xyflowModule, flowInstance } = await import('./canvasHarness')
//     return xyflowModule({ setupVueFlow: () => flowInstance({ fitView: flow.fitView }) })
//   })

const noop = () => {}

/** The flow instance DataFlow sets up (setupVueFlow): every action does nothing, unless the case passes its own. */
export const flowInstance = (over: Record<string, unknown> = {}) => ({
  onInit: noop,
  onNodeDrag: noop,
  onNodeDragStop: noop,
  onConnect: noop,
  onNodeDoubleClick: noop,
  onEdgeDoubleClick: noop,
  getIntersectingNodes: () => [],
  getInternalNode: () => undefined,
  getNodesBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  getNodes: ref([]),
  getEdges: ref([]),
  addSelectedNodes: noop,
  addSelectedEdges: noop,
  screenToFlowPosition: (p: unknown) => p,
  fitView: noop,
  ...over,
})

/**
 * Matches a fit-view padding that frames as a padding `fraction` did before: the framed nodes fill the viewport divided
 * by (1 + fraction), so each side keeps (1 - 1 / (1 + fraction)) / 2 of it free. Asymmetric, for use inside toEqual.
 */
export const framesAs = (fraction: number) => ({
  asymmetricMatch: (padding: unknown) =>
    typeof padding === 'string' && padding.endsWith('%')
    && Math.abs(1 - (2 * parseFloat(padding)) / 100 - 1 / (1 + fraction)) < 1e-9,
  toString: () => `a padding framing as ${fraction}`,
})

/** The module's exports DataFlow uses: the canvas a stub that renders its slot, the controls nothing. */
export const xyflowModule = (over: Record<string, unknown> = {}) => ({
  VueFlow: { name: 'VueFlow', template: '<div class="vue-flow-stub"><slot /></div>' },
  Controls: { name: 'Controls', template: '<div />' },
  ConnectionMode: { Loose: 'loose' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
  NodeChangeset: class {},
  EdgeChangeset: class {},
  setupVueFlow: () => flowInstance(),
  ...over,
})
