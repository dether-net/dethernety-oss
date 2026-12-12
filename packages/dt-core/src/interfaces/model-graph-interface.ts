/**
 * A component or boundary of a model, as dt-core produces (dumpModelData) and consumes it (create/update).
 * It describes the model's data contract only; a canvas library maps it to its own node type.
 * `data` carries the element's fields (label, description, controls, dataItems, classId, ...).
 */
export interface ModelNode {
  id: string
  /** Component type, or the boundary type marker. */
  type?: string
  position: { x: number, y: number }
  data: Record<string, any>
  /** Id of the parent boundary; an empty string means the model's default boundary. */
  parentNode?: string
  /** Boundary dimensions. */
  width?: number
  height?: number
}

/**
 * A data flow of a model; a canvas library maps it to its own edge type.
 * `data` carries the flow's fields (description, controls, dataItems).
 */
export interface ModelEdge {
  id: string
  /** The data flow's name. */
  label?: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  markerEnd?: string
  data: Record<string, any>
}

/** Update input for a node: the id plus the fields to write. An absent field is left unchanged. */
export type ModelNodeEdit = Partial<ModelNode> & { id: string }

/** Update input for an edge: the id plus the fields to write. An absent field is left unchanged. */
export type ModelEdgeEdit = Partial<ModelEdge> & { id: string }
