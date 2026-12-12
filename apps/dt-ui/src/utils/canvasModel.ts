import type { Edge, Node } from '@xyflow/vue'
import type { ModelEdge, ModelEdgeEdit, ModelNode, ModelNodeEdit } from '@dethernety/dt-core'

/**
 * The editor's canvas works on the canvas library's own node and edge shapes; dt-core reads and writes the model's
 * (ModelNode, ModelEdge). This module is the one place where the two meet. An element's own fields (label,
 * description, controls, data items, ...) ride `data` in both, unchanged.
 *
 * Where the shapes differ:
 * - Parent. dt-core's `parentNode` is the parent boundary's id, `''` for the model's default boundary. The canvas's
 *   `parentId` names a parent canvas node, and the default boundary is no canvas node, so what sits at the root has
 *   none. An edit that moves a node to the root names `parentId: ''`, which the canvas also reads as no parent.
 * - Size. A size travels only when it is set: an unset or zero width or height leaves the stylesheet's size on the
 *   canvas (a zero would draw the node with no size at all).
 * - Edge label and marker. The canvas allows a component as a label and an object as a marker; the model holds text.
 */

/** A component or boundary as the canvas holds it. */
export type CanvasNode = Node<Record<string, any>>
/** A data flow as the canvas holds it. Its fields always ride `data`, so an edge always has one. */
export type CanvasEdge = Edge<Record<string, any>> & { data: Record<string, any> }
/** An edit of a node: the id plus the fields being written. */
export type CanvasNodeEdit = Partial<CanvasNode> & { id: string }
/** An edit of an edge: the id plus the fields being written. */
type CanvasEdgeEdit = Partial<CanvasEdge> & { id: string }

const has = (value: object, key: string) => Object.hasOwn(value, key)

/**
 * The canvas parent of a node whose parent boundary is `parentBoundaryId`: none at the default boundary, whether that
 * is named by its id, by `''`, or not at all.
 */
export function canvasParentOf (parentBoundaryId: string | null | undefined, defaultBoundaryId?: string): string | undefined {
  return parentBoundaryId && parentBoundaryId !== defaultBoundaryId ? parentBoundaryId : undefined
}

/** A width or height as the canvas takes it: none when unset or zero, so the stylesheet's size holds. */
export function canvasSize (size: number | null | undefined): number | undefined {
  return size || undefined
}

/** A node dt-core read, as the canvas draws it. */
export function toCanvasNode (node: ModelNode): CanvasNode {
  const canvas: CanvasNode = { id: node.id, position: node.position, data: node.data }
  if (node.type !== undefined) canvas.type = node.type
  const parentId = canvasParentOf(node.parentNode)
  if (parentId) canvas.parentId = parentId
  const width = canvasSize(node.width)
  if (width) canvas.width = width
  const height = canvasSize(node.height)
  if (height) canvas.height = height
  return canvas
}

/** A canvas node, whole, as dt-core creates it: no parent is the default boundary. */
export function toModelNode (node: CanvasNode): ModelNode {
  const model: ModelNode = { id: node.id, position: node.position, data: node.data, parentNode: node.parentId || '' }
  if (node.type !== undefined) model.type = node.type
  const width = canvasSize(node.width)
  if (width) model.width = width
  const height = canvasSize(node.height)
  if (height) model.height = height
  return model
}

/**
 * A canvas edit as dt-core writes it. A field the edit does not name stays absent, so the write leaves it alone; a
 * `parentId` the edit names, empty or not, is written (empty: the default boundary).
 */
export function toModelNodeEdit (edit: CanvasNodeEdit): ModelNodeEdit {
  const model: ModelNodeEdit = { id: edit.id }
  if (has(edit, 'type')) model.type = edit.type
  if (has(edit, 'position')) model.position = edit.position
  if (has(edit, 'data')) model.data = edit.data
  if (has(edit, 'parentId')) model.parentNode = edit.parentId || ''
  if (has(edit, 'width')) model.width = edit.width
  if (has(edit, 'height')) model.height = edit.height
  return model
}

/** An edge dt-core read, as the canvas draws it. */
export function toCanvasEdge (edge: ModelEdge): CanvasEdge {
  const canvas: CanvasEdge = { id: edge.id, source: edge.source, target: edge.target, data: edge.data }
  if (edge.label !== undefined) canvas.label = edge.label
  if (edge.sourceHandle !== undefined) canvas.sourceHandle = edge.sourceHandle
  if (edge.targetHandle !== undefined) canvas.targetHandle = edge.targetHandle
  if (edge.markerEnd !== undefined) canvas.markerEnd = edge.markerEnd
  return canvas
}

const labelText = (label: CanvasEdge['label']): string | undefined => (typeof label === 'string' ? label : undefined)
const markerName = (marker: CanvasEdge['markerEnd']): string | undefined =>
  typeof marker === 'string' ? marker : marker?.type

/** A canvas edge, whole, as dt-core creates it. */
export function toModelEdge (edge: CanvasEdge): ModelEdge {
  const model: ModelEdge = { id: edge.id, source: edge.source, target: edge.target, data: edge.data }
  const label = labelText(edge.label)
  if (label !== undefined) model.label = label
  if (edge.sourceHandle !== undefined) model.sourceHandle = edge.sourceHandle
  if (edge.targetHandle !== undefined) model.targetHandle = edge.targetHandle
  const marker = markerName(edge.markerEnd)
  if (marker !== undefined) model.markerEnd = marker
  return model
}

/** A canvas edge edit as dt-core writes it; as for nodes, a field the edit does not name stays absent. */
export function toModelEdgeEdit (edit: CanvasEdgeEdit): ModelEdgeEdit {
  const model: ModelEdgeEdit = { id: edit.id }
  if (has(edit, 'label')) model.label = labelText(edit.label)
  if (has(edit, 'source')) model.source = edit.source
  if (has(edit, 'target')) model.target = edit.target
  if (has(edit, 'sourceHandle')) model.sourceHandle = edit.sourceHandle
  if (has(edit, 'targetHandle')) model.targetHandle = edit.targetHandle
  if (has(edit, 'markerEnd')) model.markerEnd = markerName(edit.markerEnd)
  if (has(edit, 'data')) model.data = edit.data
  return model
}
