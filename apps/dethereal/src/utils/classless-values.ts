/**
 * Values on an element without a class.
 *
 * The platform keeps an element's answers on its class binding, so a push skips the answers of an element that has
 * no class, and the export after a push or a pull returns no bag for it. Without this, the stale-file cleanup of the
 * model write unlinks its attribute file, and the answers are lost at the first read after they were written.
 */

import type { ClassReference, ConsolidatedAttributesFile, ElementAttributes, SplitModel } from '@dethernety/dt-core'
import { ATTRIBUTE_KINDS, elementsByKind, type AttributeKind } from './attribute-elements.js'

/** An element whose local values were kept: still without a class, or put back under the class it has since. */
export interface KeptClasslessValues {
  kind: AttributeKind
  id: string
  name: string
  keys: string[]
  /** The class the platform gave the element since its values were written; absent while it has none. */
  underClass?: string
}

const valuesOf = (attributes: Record<string, unknown> | undefined): Record<string, unknown> =>
  Object.fromEntries(Object.entries(attributes ?? {}).filter(([, value]) => value !== null && value !== undefined))

/**
 * The attributes to write, with the values of each element whose local file names no class kept.
 *
 * - The platform has the element and no class for it: its local values are kept whole (nulls left out, as the platform
 *   leaves them out). A bag already there — a push's merge keeps the local one — is left as it is.
 * - The platform has given it a class since: each local value whose key the platform's bag lacks is put back, under
 *   that class, for the next push to send. Their absence is taken as no edit, since the platform has normally never
 *   held those keys; a key the editor set wins. Not always: when, before any pull, someone gives the element a class on
 *   the platform, sets one of those keys and clears it again, the pull puts the local value back — the same family as
 *   a second clone writing the same model.
 *
 * A local file that names a class is never kept here: with no class on the platform, the editor may have removed it.
 * An element the platform no longer has keeps nothing. Neither input is changed.
 */
export function keepClasslessValues(
  platform: Pick<SplitModel, 'structure' | 'dataFlows' | 'dataItems' | 'attributes'>,
  local: ConsolidatedAttributesFile,
): { attributes: ConsolidatedAttributesFile; kept: KeptClasslessValues[] } {
  const elements = elementsByKind(platform)
  const attributes: ConsolidatedAttributesFile = { ...platform.attributes }
  const kept: KeptClasslessValues[] = []
  for (const [kind, elementType] of ATTRIBUTE_KINDS) {
    const localBags = local[kind] ?? {}
    for (const element of elements[kind]) {
      const bag = Object.hasOwn(localBags, element.id) ? localBags[element.id] : undefined
      if (!bag || bag.classData?.id) continue
      const values = valuesOf(bag.attributes)
      if (Object.keys(values).length === 0) continue
      const name = element.name ?? bag.elementName ?? element.id
      const classData: ClassReference | undefined = element.classData?.id ? element.classData : undefined
      const platformBag: ElementAttributes | undefined = attributes[kind]?.[element.id]

      if (!classData) {
        if (!platformBag) {
          attributes[kind] = {
            ...attributes[kind],
            [element.id]: { elementId: element.id, elementType: bag.elementType ?? elementType, elementName: name, attributes: values },
          }
        }
        kept.push({ kind, id: element.id, name, keys: Object.keys(values) })
        continue
      }

      // The platform's bag for its class. A class given with no answers has none in the export, and a push's merge then
      // holds the local bag, with no class, in its place: that one is not the platform's.
      const classBag = platformBag?.classData?.id ? platformBag : undefined
      const held = classBag?.attributes ?? {}
      const back = Object.keys(values).filter((key) => !Object.hasOwn(held, key))
      if (back.length === 0) continue
      const added = Object.fromEntries(back.map((key) => [key, values[key]]))
      attributes[kind] = {
        ...attributes[kind],
        [element.id]: classBag
          ? { ...classBag, attributes: { ...held, ...added } }
          : { elementId: element.id, elementType: bag.elementType ?? elementType, elementName: name, classData: { ...classData }, attributes: added },
      }
      kept.push({ kind, id: element.id, name, keys: back, underClass: classData.name ?? classData.id })
    }
  }
  return { attributes, kept }
}

/** One line for each element whose values were kept, for a tool's warnings. */
export function describeKeptClasslessValues(kept: KeptClasslessValues[]): string[] {
  return kept.map((k) =>
    k.underClass
      ? `"${k.name}" was given the class ${k.underClass} on the platform, which does not hold its values yet ` +
        `(${k.keys.join(', ')}): they were put back in the model files under that class. Push to keep them — a pull before that loses them.`
      : `"${k.name}" has no class, so the platform keeps none of its values (${k.keys.join(', ')}); ` +
        'they stay in the model files until it has one.',
  )
}
