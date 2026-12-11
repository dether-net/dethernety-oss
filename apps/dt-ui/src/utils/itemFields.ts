import type { LinkItemField } from '@dethernety/dt-core'

/** A field's choices, when it is an enumeration: each value with its title. */
export const choicesOf = (field: LinkItemField): { value: string, title: string }[] => {
  const options = (field.schema as { oneOf?: unknown }).oneOf
  if (!Array.isArray(options)) return []
  return options
    .map(option => option as { const?: unknown, title?: unknown })
    .filter(option => typeof option.const === 'string')
    .map(option => ({ value: option.const as string, title: typeof option.title === 'string' ? option.title : (option.const as string) }))
}

/** A field's title, or its key. */
export const fieldTitle = (field: LinkItemField): string => {
  const title = (field.schema as { title?: unknown }).title
  return typeof title === 'string' && title !== '' ? title : field.key
}

/** A value as the holding views show it: Not set, an enumeration's title, or the value itself. */
export const fieldText = (field: LinkItemField, value: unknown): string => {
  if (value === null || value === undefined || value === '') return 'Not set'
  const choice = choicesOf(field).find(option => option.value === value)
  return choice ? choice.title : String(value)
}
