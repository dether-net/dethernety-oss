/**
 * The name of an element as the editor shows it. A component, a boundary and a data item keep it in `data.label`; a data
 * flow keeps it in `label`, as Vue Flow does for an edge. Null when there is none.
 */
export function elementName(item: unknown): string | null {
  if (typeof item !== 'object' || item === null) return null
  const data = (item as { data?: unknown }).data
  const fromData = typeof data === 'object' && data !== null ? (data as { label?: unknown }).label : undefined
  if (typeof fromData === 'string' && fromData !== '') return fromData
  const isFlow = 'source' in item && 'target' in item
  const label = (item as { label?: unknown }).label
  return isFlow && typeof label === 'string' && label !== '' ? label : null
}
