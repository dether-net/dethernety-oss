/** A line of the list of a dialog that chooses one thing out of many (`ChooserDialog`). */
export interface ChooserRow {
  id: string
  name: string
  /** What stands under the name. */
  line?: string
  lineIcon?: string
  /** The whole line, where `line` is a shortened one. */
  lineTitle?: string
  /** What stands at the end of the line, always whole. */
  lineEnd?: string
  /** A mark beside the name: Current, Added. */
  badge?: string
  /** How deep it is nested. */
  depth?: number
  disabled?: boolean
  /** The heading it stands under; written over the first row of each. */
  group?: string
}

/** What a search looks through, the most telling first. */
export interface Searched {
  /** Any of its names: a MITRE entry has its id and its name. */
  names: string[]
  line?: string
  description?: string | null
}

/**
 * How well something matches a search: 1 a name that starts with it, 2 a name that has it, 3 the line under the name,
 * 4 the description, and 0 not at all. Without a search everything matches alike.
 */
export function matchRank(query: string, item: Searched): 0 | 1 | 2 | 3 | 4 {
  const text = query.trim().toLowerCase()
  if (text === '') return 1
  const names = item.names.map(name => name.toLowerCase())
  if (names.some(name => name.startsWith(text))) return 1
  if (names.some(name => name.includes(text))) return 2
  if (item.line?.toLowerCase().includes(text)) return 3
  return item.description?.toLowerCase().includes(text) ? 4 : 0
}

/** The matches of a search, the best first; those that match alike stay in the order they came in. */
export function bestFirst<T>(query: string, items: readonly T[], searched: (item: T) => Searched): T[] {
  return items
    .map(item => ({ item, rank: matchRank(query, searched(item)) }))
    .filter(({ rank }) => rank > 0)
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ item }) => item)
}

export interface FilterOption {
  value: string
  title: string
  count: number
}

/**
 * The values a filter offers, each with how many of the items have it. The chosen ones are always among them, also when
 * the other filters leave none, so they can be taken back.
 */
export function filterOptions<T>(
  items: readonly T[],
  optionOf: (item: T) => { value: string, title: string } | null,
  all: readonly T[],
  chosen: readonly string[],
): FilterOption[] {
  const options = new Map<string, FilterOption>()
  for (const item of all) {
    const option = optionOf(item)
    if (option && chosen.includes(option.value)) options.set(option.value, { ...option, count: 0 })
  }
  for (const item of items) {
    const option = optionOf(item)
    if (option) options.set(option.value, { ...option, count: (options.get(option.value)?.count ?? 0) + 1 })
  }
  return [...options.values()].toSorted((a, b) => a.title.localeCompare(b.title))
}

/** "249 classes", or "22 of 249 classes" while the search or a filter leaves some out. */
export const countText = (shown: number, all: number, noun: string): string =>
  (shown === all ? `${all} ${noun}` : `${shown} of ${all} ${noun}`)
