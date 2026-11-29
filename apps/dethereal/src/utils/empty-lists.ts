/**
 * Empty lists an older platform editor drops.
 *
 * A push sends an answer such as `monitoring_tools: []` ("nothing watches it") as one key holding `[]`, and the
 * platform keeps it. A save in an older platform editor drops it, though, as a side effect of saving the element's
 * other answers; the export after a push or a pull would then replace the local bag without it. This puts each one
 * back into the attributes about to be written, and the next push sends it again.
 */

import type { ClassReference, ConsolidatedAttributesFile, ElementAttributes, SplitModel } from '@dethernety/dt-core'
import { ATTRIBUTE_KINDS, elementsByKind } from './attribute-elements.js'

/**
 * The same class on both sides: the same id, or the same name when the modules agree or either side names none —
 * looser than the push's resolver, which needs a module to match a name, since this only tells a changed class from
 * the same one on an element both sides have.
 */
function sameClass(local: ClassReference | undefined, platform: ClassReference): boolean {
  if (!local) return false
  if (local.id === platform.id) return true
  const localModule = local.module?.name
  const platformModule = platform.module?.name
  return !!local.name && local.name === platform.name && (!localModule || !platformModule || localModule === platformModule)
}

/**
 * The attributes to write, with every top-level empty list the local files held put back where the platform's bag
 * lacks it. An empty list inside a group or a list of groups is not put back: the floor keys are top-level.
 *
 * Such an absence is never a choice made in the editor: the platform's own editor saves an emptied list as `[]`, and
 * the floor keys are in no class form, so only an older editor's save leaves the key out. A key the platform holds is
 * the platform's: an editor may have set it. An element the platform no longer has, or whose class changed, keeps
 * nothing; one the platform returns with no bag at all gets a bag of only its empty lists. Nulls are not kept: the
 * platform drops them too, and every reader treats a null as a missing key.
 *
 * Neither input is changed: the returned map holds new bags wherever one was added to.
 */
export function keepEmptyLists(
  platform: Pick<SplitModel, 'structure' | 'dataFlows' | 'dataItems' | 'attributes'>,
  local: ConsolidatedAttributesFile,
): { attributes: ConsolidatedAttributesFile } {
  const elements = elementsByKind(platform)
  const attributes: ConsolidatedAttributesFile = { ...platform.attributes }
  for (const [kind, elementType] of ATTRIBUTE_KINDS) {
    const localBags = local[kind] ?? {}
    for (const element of elements[kind]) {
      const classData = element.classData
      const bag = Object.hasOwn(localBags, element.id) ? localBags[element.id] : undefined
      if (!classData?.id || !bag || !sameClass(bag.classData, classData)) continue
      const platformBag: ElementAttributes | undefined = attributes[kind]?.[element.id]
      const held = platformBag?.attributes ?? {}
      const back: string[] = []
      for (const [key, value] of Object.entries(bag.attributes ?? {})) {
        if (!Array.isArray(value) || value.length > 0) continue
        if (!Object.hasOwn(held, key)) back.push(key)
      }
      if (back.length === 0) continue
      const added = Object.fromEntries(back.map((key) => [key, []]))
      attributes[kind] = {
        ...attributes[kind],
        [element.id]: platformBag
          ? { ...platformBag, attributes: { ...held, ...added } }
          : { elementId: element.id, elementType, elementName: element.name, classData: { ...classData }, attributes: added },
      }
    }
  }
  return { attributes }
}
