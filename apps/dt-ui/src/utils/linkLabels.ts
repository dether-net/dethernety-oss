import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'

/** The words a link field and its values are shown by, as its contribution declares them. */

/** A key's title as its contribution declares it, else the key. */
export const titleOf = (contribution: LinkAttributeContribution, key: string): string => {
  const title = (contribution.properties?.[key] as { title?: unknown } | undefined)?.title
  return typeof title === 'string' && title.trim() !== '' ? title : key
}

/**
 * A value as a list or a cell shows it: Yes or No for a boolean; an enum's short label, else its title (short labels
 * are promised only for columns); else the value as text. Never a raw constant where the contribution names it.
 */
export const shortLabelOf = (contribution: LinkAttributeContribution, key: string, value: unknown): string => {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'string') return String(value)
  const short = contribution.shortLabels?.[key]?.[value]
  if (short !== undefined) return short
  const oneOf = (contribution.properties?.[key] as { oneOf?: { const?: unknown, title?: unknown }[] } | undefined)?.oneOf
  const title = Array.isArray(oneOf) ? oneOf.find(option => option.const === value)?.title : undefined
  return typeof title === 'string' && title !== '' ? title : value
}

/** A value by its full title, where it is summed up or confirmed; short labels are for a table's cells. */
export const fullLabelOf = (contribution: LinkAttributeContribution, key: string, value: unknown): string => {
  const choice = fieldChoices(contribution, key).find(candidate => candidate.value === value)
  return choice ? choice.subtitle ?? choice.title : shortLabelOf(contribution, key, value)
}

export interface FieldChoice {
  value: string
  title: string
  subtitle?: string
}

/** A field's values for a select, each by its short label, with its full title under it where the two differ. */
export const fieldChoices = (contribution: LinkAttributeContribution, key: string): FieldChoice[] => {
  const schema = contribution.properties?.[key] as { oneOf?: { const: string, title?: string }[] } | undefined
  return schema?.oneOf?.map(option => {
    const short = shortLabelOf(contribution, key, option.const)
    const full = option.title ?? option.const
    return { value: option.const, title: short, subtitle: short === full ? undefined : full }
  }) ?? Object.entries(contribution.shortLabels?.[key] ?? {}).map(([value, title]) => ({ value, title }))
}
