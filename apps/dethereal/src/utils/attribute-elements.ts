/**
 * The platform's elements by attribute kind, for the steps that compare its attributes with the local files'.
 */

import { flattenStructure, type SplitModel } from '@dethernety/dt-core'

/** Each attribute-file kind and the element type its bags carry. */
export const ATTRIBUTE_KINDS = [
  ['boundaries', 'boundary'],
  ['components', 'component'],
  ['dataFlows', 'dataFlow'],
  ['dataItems', 'dataItem'],
] as const

export type AttributeKind = (typeof ATTRIBUTE_KINDS)[number][0]

/** The model's elements under the attribute kind that holds their bags: the structure flattened, flows and items as they are. */
export function elementsByKind(model: Pick<SplitModel, 'structure' | 'dataFlows' | 'dataItems'>) {
  const { boundaries, components } = flattenStructure(model.structure)
  return { boundaries, components, dataFlows: model.dataFlows ?? [], dataItems: model.dataItems ?? [] }
}
