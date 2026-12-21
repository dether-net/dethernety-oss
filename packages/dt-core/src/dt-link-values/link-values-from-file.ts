/**
 * The values on holder links that a model file carries, turned into the links an import or an update sends, and
 * what the run did with them turned into warnings, errors and counts.
 *
 * Each item entry goes through the same order:
 * 1. the holder maps to an element on the platform, appears once in the file, and its entries are an object;
 * 2. the item maps to a data item, its entry is an object, and the holder's own write in this run linked it;
 * 3. a key that is not a contributed key is dropped and counted, never named;
 * 4. a value that is not a string, number, boolean or null is dropped and counted;
 * 5. a text is normalised as the platform stores it, and a text left empty is null;
 * 6. a key is kept only when its value differs from the one the platform shows, "not recorded" counting as null;
 * 7. a value for a key that a show rule hides on the link as it will be after the write (the file's values over the
 *    shown ones) is dropped and counted, with one warning per run: the platform would refuse the whole entry for it.
 *    A null for such a key is still sent;
 * 8. of the keys left, a value for a key no loaded module declares is dropped, with one warning per prefix. A null
 *    for such a key is sent: the platform clears it where it is stored.
 * A link with no key left is not sent. Warnings name ids only when they are safe to show, keys only once they are
 * contributed keys, and values never.
 */

import { CONTRIBUTED_KEY_PATTERN, FORBIDDEN_DISPLAY_CHARS, hiddenLinkKeys, normalizeLinkText, type LinkAttributeContribution } from './link-fields.js'
import type { LinkScalar } from '../schemas/common.schema.js'
import type { DtLinkValues, LinkValuesEntry, LinkValuesRunResult } from './dt-link-values.js'

/** What became of the values a file carried. Links are counted for planned, written, refused and unsent. */
export interface LinkValuesCounts {
  /** Links the file's values called for; see refused and unsent for what did not reach the platform. */
  planned: number
  /** Links the platform wrote. */
  written: number
  /** Links refused, by the platform or before sending. */
  refused: number
  /**
   * Values left out: a key of the wrong shape, a value that is not a scalar, a value for a question the link's other
   * answers hide, or a value for a key no module declares.
   */
  dropped: number
  /** Item entries left out: their holder or item is not on the platform, is not an object, or was not linked by this run. */
  skipped: number
  /** Links not sent because a request failed or the run stopped. */
  unsent: number
}

/** Holder id to data item id to the values the platform shows on that link. */
export type ShownLinkValuesMap = Map<string, Map<string, Record<string, unknown>>>

/** The ids in a link list (controls or data items), whose entries are ids or `{ id }` objects. */
export const writtenLinkIds = (links: unknown): string[] =>
  Array.isArray(links)
    ? links.map((link: any) => (typeof link === 'string' ? link : link?.id)).filter((id): id is string => typeof id === 'string' && id !== '')
    : []

/**
 * Records the data items a holder write linked, as the platform returned the holder: the links whose values the
 * file may set. A write that returned nothing linked none.
 */
export function recordWrittenLinks(
  writtenLinks: Map<string, Set<string>>,
  holderId: string,
  written: { dataItems?: unknown } | null | undefined
): void {
  if (!written || !Array.isArray(written.dataItems)) return
  writtenLinks.set(holderId, new Set(writtenLinkIds(written.dataItems)))
}

/** The keys some show rule hides on a link with these values: a stored value for one of them is not an answer. */
function hiddenUnder(values: Record<string, unknown>, showRules: readonly LinkAttributeContribution[]): Set<string> {
  const hidden = new Set<string>()
  for (const rules of showRules) for (const key of hiddenLinkKeys(values, rules)) hidden.add(key)
  return hidden
}

/**
 * The platform's read as a map, keeping only links that show a value (the export uses it too). A value whose key the
 * given show rules hide is left out, since the platform would refuse it if it were sent back.
 */
export function shownLinkValues(
  links: { holderId: string; dataItemId: string; values: Record<string, unknown> }[],
  showRules: readonly LinkAttributeContribution[] = []
): ShownLinkValuesMap {
  const shown: ShownLinkValuesMap = new Map()
  for (const link of links) {
    if (!isPlainObject(link.values)) continue
    const hidden = hiddenUnder(link.values, showRules)
    const values = hidden.size === 0 ? link.values : Object.fromEntries(Object.entries(link.values).filter(([key]) => !hidden.has(key)))
    if (Object.keys(values).length === 0) continue
    const byItem = shown.get(link.holderId) ?? new Map<string, Record<string, unknown>>()
    byItem.set(link.dataItemId, values)
    shown.set(link.holderId, byItem)
  }
  return shown
}

export interface LinkValuesFromFileInput {
  /** The file's default boundary. */
  root: unknown
  /** The platform id of the default boundary, which the file's own id for it need not match. */
  rootServerId: string | undefined
  /** The platform id of another holder, from its id in the file. */
  holderServerId: (fileId: string) => string | undefined
  /** The platform id of a data item, from its id in the file. */
  itemServerId: (fileId: string) => string | undefined
  /** Holder platform id to the data item platform ids its write in this run linked. */
  writtenLinks: Map<string, Set<string>>
  /**
   * The values the platform shows; empty on a new model. Null when they could not be read: then every key the file
   * carries counts as changed, so a run that cannot send reports every value it carried, clears included.
   */
  shown: ShownLinkValuesMap | null
  /** The keys the loaded modules declare. */
  declaredKeys: { has(key: string): boolean }
  /**
   * The show rules of the loaded modules' contributions. A value for a key they hide on the
   * link as it will be after the write (the file's values over the shown ones) is not sent: the platform would refuse
   * the whole link entry for it. None given: nothing is hidden.
   */
  showRules?: readonly LinkAttributeContribution[]
}

export interface LinkValuesFromFile {
  links: LinkValuesEntry[]
  /** For each link, how a message names its holder and item. */
  labels: { holder: string; item: string }[]
  warnings: string[]
  dropped: number
  skipped: number
}

const MAX_SAFE_ID_LENGTH = 128
const NAMED_UNSENT = 5

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * How a message names an id from a file: the id, quoted, only when it is short, holds nothing that hides text, and
 * holds no quote that could end the quoting early.
 */
export const safeIdLabel = (id: unknown): string =>
  typeof id === 'string' &&
  id.length > 0 &&
  id.length <= MAX_SAFE_ID_LENGTH &&
  !FORBIDDEN_DISPLAY_CHARS.test(id) &&
  !id.includes('"')
    ? `"${id}"`
    : 'an entry'

const isScalar = (value: unknown): value is LinkScalar =>
  value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))

/** A file's scalar as the platform stores it: a text normalised, and a text left empty null. */
function normalizedValue(fileValue: LinkScalar): LinkScalar {
  if (typeof fileValue !== 'string') return fileValue
  const text = normalizeLinkText(fileValue)
  return text.trim() === '' ? null : text
}

/** The prefix of a contributed key. */
const prefixOf = (key: string): string => key.split('_')[1]

/** Whether any holder in the file carries values on its links. */
function fileHasLinkValues(root: unknown): boolean {
  const visit = (holder: unknown): boolean => {
    if (!isPlainObject(holder)) return false
    if (holder.dataItemLinkValues !== undefined) return true
    const children = [holder.components, holder.boundaries].flatMap((list) => (Array.isArray(list) ? list : []))
    return children.some(visit)
  }
  return visit(root)
}

/** The links to send for the values a file carries, in the order above. */
export function linkValuesFromFile(input: LinkValuesFromFileInput): LinkValuesFromFile {
  const result: LinkValuesFromFile = { links: [], labels: [], warnings: [], dropped: 0, skipped: 0 }
  const seenHolders = new Set<string>()
  const unregisteredPrefixes = new Map<string, number>()
  const showRules = input.showRules ?? []
  let hiddenDropped = 0

  const visit = (holder: unknown, isRoot: boolean): void => {
    if (!isPlainObject(holder)) return
    const fileId = holder.id
    const holderLabel = safeIdLabel(fileId)
    const entries = holder.dataItemLinkValues

    if (entries !== undefined) {
      const repeated = typeof fileId === 'string' && seenHolders.has(fileId)
      if (typeof fileId === 'string') seenHolders.add(fileId)
      const serverId = isRoot ? input.rootServerId : typeof fileId === 'string' ? input.holderServerId(fileId) : undefined
      const count = isPlainObject(entries) ? Object.keys(entries).length : 1

      if (!isPlainObject(entries)) {
        result.skipped += count
        result.warnings.push(`The link values of holder ${holderLabel} are not an object: skipped`)
      } else if (repeated) {
        result.skipped += count
        result.warnings.push(`Holder ${holderLabel} appears more than once in the file: the link values of its later entries were skipped (${count})`)
      } else if (serverId === undefined) {
        result.skipped += count
        result.warnings.push(`Holder ${holderLabel} is not on the platform: its link values were skipped (${count})`)
      } else {
        visitEntries(entries, serverId, holderLabel)
      }
    }

    for (const list of [holder.components, holder.boundaries]) {
      if (Array.isArray(list)) for (const child of list) visit(child, false)
    }
  }

  const visitEntries = (entries: Record<string, unknown>, holderId: string, holderLabel: string): void => {
    const written = input.writtenLinks.get(holderId)
    const shownByItem = input.shown?.get(holderId)
    const skipped = { unmapped: 0, notObject: 0, notLinked: 0 }
    let malformedKeys = 0
    let nonScalars = 0

    for (const [itemFileId, raw] of Object.entries(entries)) {
      const itemId = input.itemServerId(itemFileId)
      if (itemId === undefined) {
        skipped.unmapped++
        continue
      }
      if (!isPlainObject(raw)) {
        skipped.notObject++
        continue
      }
      if (!written?.has(itemId)) {
        skipped.notLinked++
        continue
      }

      const shown = shownByItem?.get(itemId)
      // The link as it will be after the write: the file's values over the shown ones. A key a show rule hides on it
      // is not sent.
      const after: Record<string, unknown> = { ...(shown ?? {}) }
      for (const [key, fileValue] of Object.entries(raw)) {
        if (CONTRIBUTED_KEY_PATTERN.test(key) && isScalar(fileValue)) after[key] = normalizedValue(fileValue)
      }
      const hidden = showRules.length > 0 ? hiddenUnder(after, showRules) : new Set<string>()
      const values: Record<string, LinkScalar> = Object.create(null)
      let kept = 0
      for (const [key, fileValue] of Object.entries(raw)) {
        // A key of any other shape than a contributed one is dropped unnamed.
        if (!CONTRIBUTED_KEY_PATTERN.test(key)) {
          malformedKeys++
          continue
        }
        if (!isScalar(fileValue)) {
          nonScalars++
          continue
        }
        const value = normalizedValue(fileValue)
        if (input.shown !== null) {
          const shownValue = shown !== undefined && Object.prototype.hasOwnProperty.call(shown, key) ? shown[key] : null
          if (value === (shownValue ?? null)) continue
        }
        // A clear of a hidden key is still sent: the platform accepts a null whatever the show rules say.
        if (value !== null && hidden.has(key)) {
          hiddenDropped++
          result.dropped++
          continue
        }
        if (value !== null && !input.declaredKeys.has(key)) {
          const prefix = prefixOf(key)
          unregisteredPrefixes.set(prefix, (unregisteredPrefixes.get(prefix) ?? 0) + 1)
          result.dropped++
          continue
        }
        values[key] = value
        kept++
      }
      if (kept === 0) continue
      result.links.push({ holderId, dataItemId: itemId, values })
      result.labels.push({ holder: holderLabel, item: safeIdLabel(itemFileId) })
    }

    const skippedTotal = skipped.unmapped + skipped.notObject + skipped.notLinked
    if (skippedTotal > 0) {
      const reasons = [
        skipped.unmapped > 0 ? `${skipped.unmapped} for a data item not on the platform` : '',
        skipped.notObject > 0 ? `${skipped.notObject} not an object` : '',
        skipped.notLinked > 0 ? `${skipped.notLinked} for a data item the holder's write did not link` : '',
      ].filter(Boolean)
      result.skipped += skippedTotal
      result.warnings.push(`Holder ${holderLabel}: ${skippedTotal} link value entries skipped (${reasons.join('; ')})`)
    }
    if (malformedKeys > 0) {
      result.dropped += malformedKeys
      result.warnings.push(`Holder ${holderLabel}: ${malformedKeys} link value keys that are not contributed keys were dropped`)
    }
    if (nonScalars > 0) {
      result.dropped += nonScalars
      result.warnings.push(`Holder ${holderLabel}: ${nonScalars} link values that are not a text, number, boolean or null were dropped`)
    }
  }

  visit(input.root, true)
  if (hiddenDropped > 0) {
    result.warnings.push(
      `${hiddenDropped} link values were not sent: the questions they answer are hidden by the other answers on their links`
    )
  }
  for (const [prefix, count] of unregisteredPrefixes) {
    result.warnings.push(`No loaded module declares the link fields of prefix "${prefix}": ${count} changed values were not sent`)
  }
  return result
}

/** An error code shown in a message only when it looks like one. */
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/

/** What a run did with the links: a warning per refused link, one error for the unsent ones, and the counts. */
function reportLinkValuesRun(planned: LinkValuesFromFile, run: LinkValuesRunResult): LinkValuesWriteReport {
  const warnings = run.refused.map((refusal) => {
    const label = planned.labels[refusal.index]
    const keys = refusal.keys.length > 0 ? `: ${refusal.keys.join(', ')}` : ''
    return `Link values for holder ${label.holder} and data item ${label.item} were refused (${refusal.code})${keys}`
  })
  let error: string | undefined
  if (run.unsent.length > 0) {
    const named = run.unsent.slice(0, NAMED_UNSENT).map((index) => `${planned.labels[index].holder} / ${planned.labels[index].item}`)
    const more = run.unsent.length > NAMED_UNSENT ? `, and ${run.unsent.length - NAMED_UNSENT} more` : ''
    const code = run.stopCode !== undefined && SAFE_CODE.test(run.stopCode) ? ` (${run.stopCode})` : ''
    error = `${run.unsent.length} links' values were not written, because a request failed${code}: ${named.join(', ')}${more}`
  }
  return {
    warnings,
    ...(error !== undefined ? { error } : {}),
    counts: {
      planned: planned.links.length,
      written: run.written,
      refused: new Set(run.refused.map((refusal) => refusal.index)).size,
      dropped: planned.dropped,
      skipped: planned.skipped,
      unsent: run.unsent.length,
    },
  }
}

/** A run in which nothing could be sent: every planned link is unsent. */
const unsentRun = (planned: LinkValuesFromFile): LinkValuesRunResult => ({
  written: 0,
  refused: [],
  unsent: planned.links.map((_, index) => index),
})

/** Every key, for a run whose links will not be sent anyway: they are counted as they would have gone. */
const EVERY_KEY = { has: (): boolean => true }

/** The keys a value may be sent on: those the loaded modules declare, from their contributions. */
const declaredLinkKeys = (contributions: { contribution: { properties?: Record<string, object> } }[]): Set<string> =>
  new Set(contributions.flatMap(({ contribution }) => Object.keys(contribution?.properties ?? {})))

/** The show rules a link's values are read under: each loaded module's. */
export const linkShowRules = (contributions: { contribution: unknown }[]): LinkAttributeContribution[] =>
  contributions.map(({ contribution }) => contribution as LinkAttributeContribution).filter((c) => c !== null && typeof c === 'object')

/** Where a file's link values go: the client, and the ids this run gave the file's holders and items. */
export type LinkValuesFileTarget = Omit<LinkValuesFromFileInput, 'shown' | 'declaredKeys'>

/** What writing a file's link values did: warnings, one error for unsent links, and the counts. */
export interface LinkValuesWriteReport {
  warnings: string[]
  /** Set when any link was not sent: the caller's run then fails. */
  error?: string
  counts: LinkValuesCounts
}

/**
 * Writes the values on holder links a file carries, for the links this run wrote; undefined when the file carries
 * none, which reads and sends nothing.
 * - `readShown: false` (an import): nothing is shown on a new model, so no null or emptied text is sent.
 * - `readShown: true` (an update): the values the platform shows are read now, after this run's link writes, and a
 *   key is sent only when the file's value differs from the shown one.
 * A failed read sends nothing, and plans every key the file carries as declared and, when the shown values were to
 * be read, as changed, so every value it carried, clears included, is counted unsent.
 */
export async function writeLinkValuesFromFile(
  client: Pick<DtLinkValues, 'getLinkFieldContributions' | 'getLinkValues' | 'setLinkValues'>,
  modelId: string,
  target: LinkValuesFileTarget,
  { readShown }: { readShown: boolean }
): Promise<LinkValuesWriteReport | undefined> {
  if (!fileHasLinkValues(target.root)) return undefined

  let declaredKeys: { has(key: string): boolean } = EVERY_KEY
  let shown: ShownLinkValuesMap | null = readShown ? null : new Map()
  let showRules: LinkAttributeContribution[] = []
  let readFailed = false
  try {
    const contributions = await client.getLinkFieldContributions()
    const links = readShown ? await client.getLinkValues(modelId) : undefined
    declaredKeys = declaredLinkKeys(contributions)
    showRules = linkShowRules(contributions)
    if (links !== undefined) shown = shownLinkValues(links)
  } catch {
    readFailed = true
  }

  const planned = linkValuesFromFile({ ...target, shown, declaredKeys, showRules })
  let run: LinkValuesRunResult
  if (readFailed) {
    run = unsentRun(planned)
  } else if (planned.links.length === 0) {
    run = { written: 0, refused: [], unsent: [] }
  } else {
    try {
      run = await client.setLinkValues(modelId, planned.links)
    } catch {
      run = unsentRun(planned)
    }
  }

  const report = reportLinkValuesRun(planned, run)
  return { ...report, warnings: [...planned.warnings, ...report.warnings] }
}
