/**
 * A class as Dethereal's own tables name one: its module's name and its own name, `<module>/<class>`. A module's class
 * ids live only in its `class.json`; Dethereal never holds them. A class whose module or name can't be told has no key,
 * so no table applies to it, which costs a question, never a value.
 */

/** The module whose classes Dethereal's tables cover. */
export const GENERAL_MODULE = 'dethernety-general'

/** A class reference as the model files hold one: its id, its name, and its module when the platform gave it. */
export interface ClassRefLike {
  id?: string | null
  name?: string | null
  module?: { name?: string | null } | null
}

/**
 * The class's key, or null. The name and the module come from what the platform's class cache says of the id, or else
 * from the class reference.
 */
export function classKey(
  classData: ClassRefLike | null | undefined,
  cached: { name?: (id: string) => string | undefined; module?: (id: string) => string | undefined } = {},
): string | null {
  if (!classData) return null
  const id = typeof classData.id === 'string' ? classData.id : undefined
  const name = (id && cached.name?.(id)) || (typeof classData.name === 'string' ? classData.name : '')
  // The cache's module first: what the platform said of the id, over what a file says.
  const module = (id && cached.module?.(id)) || (typeof classData.module?.name === 'string' ? classData.module.name : '') || ''
  return name.trim() && module.trim() ? `${module}/${name}` : null
}

/** A key of the general module's class by its name. */
export const generalClass = (name: string): string => `${GENERAL_MODULE}/${name}`
