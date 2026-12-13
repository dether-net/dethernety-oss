/**
 * The shape of the values a holder (a component or a boundary) carries on its links to data items, in
 * `structure.json`: `dataItemLinkValues`, data item id to contributed key to a text, number, boolean or null. The
 * platform's modules declare the keys and its Settings window sets the values; a pull writes them, and a push sends
 * the ones that changed. Checked offline: whether a loaded module declares a key is the push's to report.
 */

import { CONTRIBUTED_KEY_PATTERN, FORBIDDEN_DISPLAY_CHARS } from '@dethernety/dt-core/link-fields'
import type { ModelStructure } from '@dethernety/dt-core'
import { flattenStructure } from '@dethernety/dt-core'
import { idSet } from './platform-baseline.js'

export interface LinkValueIssue {
  /** Where, by holder, data item and key. */
  path: string
  message: string
}

const MAX_LABEL = 128

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** An id or key as a message names it: as written when short and plain, otherwise a stand-in. Values are never named. */
const label = (s: string): string => (s.length > 0 && s.length <= MAX_LABEL && !FORBIDDEN_DISPLAY_CHARS.test(s) ? s : '(unprintable)')

const isLinkScalar = (v: unknown): boolean =>
  v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))

/** What is wrong with the link values in a structure; empty when nothing is. */
export function linkValueIssues(structure: ModelStructure): LinkValueIssue[] {
  const issues: LinkValueIssue[] = []
  const { boundaries, components } = flattenStructure(structure)
  for (const holder of [...boundaries, ...components]) {
    const entries = (holder as { dataItemLinkValues?: unknown }).dataItemLinkValues
    if (entries === undefined) continue
    const where = `${label(String(holder.name || holder.id))}.dataItemLinkValues`
    if (!isPlainObject(entries)) {
      issues.push({ path: where, message: 'dataItemLinkValues must be an object of data item ids to values' })
      continue
    }
    const listed: unknown = holder.dataItemIds
    if (listed !== undefined && listed !== null && !Array.isArray(listed)) {
      issues.push({ path: `${label(String(holder.name || holder.id))}.dataItemIds`, message: 'dataItemIds must be a list of data item ids' })
      continue
    }
    // Read as the platform-change check reads it: ids as strings or as { id }.
    const linked = new Set(idSet(listed as unknown[] | null | undefined))
    for (const [itemId, values] of Object.entries(entries)) {
      const at = `${where}.${label(itemId)}`
      if (!linked.has(itemId)) {
        issues.push({ path: at, message: `Link values for data item ${label(itemId)}, which this holder's dataItemIds does not list` })
      }
      if (!isPlainObject(values)) {
        issues.push({ path: at, message: `The link values for data item ${label(itemId)} must be an object of keys to values` })
        continue
      }
      for (const [key, value] of Object.entries(values)) {
        if (!CONTRIBUTED_KEY_PATTERN.test(key)) {
          issues.push({ path: `${at}.${label(key)}`, message: `${label(key)} is not a contributed key (dtx_<prefix>_<name>)` })
        } else if (!isLinkScalar(value)) {
          issues.push({ path: `${at}.${key}`, message: `The value of ${key} must be a text, a number, a boolean or null` })
        }
      }
    }
  }
  return issues
}
