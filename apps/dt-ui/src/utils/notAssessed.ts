import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'

/** Something no check has looked at, said above the findings: without it, an empty list would read as a clean one. */
export interface NotAssessed {
  text: string
  /** Linking a data item to the element is what it needs. */
  linkData?: boolean
}

export const NO_CLASS: NotAssessed = { text: 'Not assessed: no class found.' }

/**
 * What is not assessed on an element, from what the model already holds. A boundary or an external entity with no data or
 * no flow is normal, so only a store and a process are asked about them.
 * @param hasClass - Whether a class was found; null while that is not known, or does not apply
 */
export function notAssessedOf(item: Node | Edge | null, { edges, hasClass }: { edges: readonly Edge[], hasClass: boolean | null }): NotAssessed[] {
  if (!item) return []
  const type = 'type' in item && 'position' in item ? item.type : null
  const lines: NotAssessed[] = hasClass === false ? [NO_CLASS] : []
  if (type === 'STORE' && !((item.data?.dataItems ?? []) as unknown[]).length) {
    lines.push({ text: 'Stored data is not assessed: no data item is linked to this store.', linkData: true })
  }
  if ((type === 'STORE' || type === 'PROCESS') && !edges.some(edge => edge.target === item.id)) {
    lines.push({ text: 'Connections are not assessed: no flow leads to this element.' })
  }
  return lines
}
