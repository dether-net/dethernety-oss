/**
 * Link fields: values a module records on the link between a holder (a component or a boundary) and a data item, the
 * `HANDLES` relationship. The contract a module declares them with, and the pure rules every reader shares: the
 * contributed key shape, the text normalisation, how a link's parallel edges are read as one value, and when a value
 * counts as missing.
 *
 * Keep in step: dt-core link-fields.ts and dt-module link-fields.ts hold the same code. dt-module is CommonJS and
 * cannot load ESM-only dt-core at run time; a dt-module test compares the two sources byte for byte, runs both on one
 * table and compares their types.
 */

/** The holder types a link value is read for. */
export type LinkHolderType = 'STORE' | 'PROCESS' | 'EXTERNAL_ENTITY' | 'BOUNDARY'

/** Every {@link LinkHolderType}, in the order holders are listed. */
export const LINK_HOLDER_TYPES: readonly LinkHolderType[] = Object.freeze(['STORE', 'BOUNDARY', 'PROCESS', 'EXTERNAL_ENTITY'])

/** Fields a module adds to the link between a holder and a data item. The registry checks every member before it is served. */
export interface LinkAttributeContribution {
  /** The link the fields are on: from a holder to a data item, the only one today. */
  target: 'dataItemHolder'
  /** The section heading, and the prefix of a cell's tooltip. */
  label: string
  /** Scalar and enum JSON Schema properties. Every key is `dtx_<prefix>_<name>`. An enum uses `oneOf` with titles. */
  properties: Record<string, object>
  /** Enum keys shown as read-only columns. */
  columns: string[]
  /** For each column key, a short label for each of its values. */
  shortLabels: Record<string, Record<string, string>>
  /** The holder types on which a missing column value is a gap. */
  gapHolderTypes: LinkHolderType[]
  /** Shown where a value is optional: the dash's tooltip, and the form's note on other holders. */
  optionalHint?: string
  /** For every enum key, its values from weakest to strongest: how disagreeing edges are read. */
  weakestFirst: Record<string, string[]>
  /**
   * A value of `key` that counts as incomplete until `missing` is filled, with the note shown for it. An entry without
   * `missing` counts the value itself as incomplete, whatever else is recorded.
   */
  incompleteWhen?: { key: string; equals: string[]; missing?: string; note: string }[]
  /** A field shown only while another key holds one of the given values. */
  showWhen?: Record<string, { key: string; equals: string[] }>
  /** Text templates for a string key, each with the code it sets on an enum key; `otherCode` marks typed text. */
  suggestions?: Record<string, { codeKey: string; otherCode: string; items: { text: string; code: string }[] }>
  /** Guide entries for the same keys, in the class guide shape. */
  guide?: object[]
  /**
   * Keys of this contribution, as in `properties` (`dtx_<prefix>_<name>`), whose values a data class's held rules read,
   * as `input.holding.<prefix>.<name>`. Enum keys only. A key not listed never reaches a rule.
   */
  judged?: string[]
  /** Judged keys (as in `properties`) with the values that mean there is nothing to judge: the platform asks no rule about such a copy. */
  noFinding?: Record<string, string[]>
}

/** A key whose edges disagree: the distinct values recorded, shown value first, and whether some edges lack it. */
export interface LinkConflict {
  recorded: unknown[]
  missingOnSome: boolean
}

/** A link's edges read as one value. */
export interface AggregatedLink {
  /** Contributed key to the value shown. */
  values: Record<string, unknown>
  /** Contributed key to when the shown value was recorded, where that is known. */
  recordedAt: Record<string, string>
  /** Every key whose edges disagree. */
  conflicts: Record<string, LinkConflict>
  /** How many edges the link has. */
  edgeCount: number
}

/** One link from a holder to a data item, read. */
export interface LinkValue extends AggregatedLink {
  holderId: string
  dataItemId: string
}

/** The shape of a contributed key: `dtx_<prefix>_<name>`, the prefix as the attribute hook allows it. */
export const CONTRIBUTED_KEY_PATTERN = /^dtx_[a-z][a-z0-9]{1,15}_[a-z0-9_]{1,64}$/

/** The edge property that holds when a key's value was recorded is this prefix followed by the key. */
export const RECORDED_AT_PREFIX = 'dethernety_recorded__'

/** The edge property that holds when `key`'s value was recorded. */
export const recordedAtKey = (key: string): string => `${RECORDED_AT_PREFIX}${key}`

/**
 * The characters text people type may not hold, where it is later shown, printed or logged (report details, branding,
 * keys in a log line): C0 and C1 control characters, the line and paragraph separators, the bidirectional formatting
 * characters that can reorder text on screen, and the invisible characters that can hide text from a reader:
 * zero-width spaces and joiners other than ZWNJ and ZWJ (which some scripts need), the byte-order mark, tag characters,
 * the supplementary variation selectors, and lone surrogates.
 *
 * The lone-surrogate range is meant: under the `u` flag a surrogate pair is one code point, so only a surrogate
 * without its partner matches it.
 */
// eslint-disable-next-line no-control-regex, no-misleading-character-class
export const FORBIDDEN_DISPLAY_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}\ud800-\udfff]/u

/**
 * The stricter set for contributed text: the display text a module supplies (labels, titles, hints, notes, guides) and
 * the values of contributed link fields. It is {@link FORBIDDEN_DISPLAY_CHARS} and the invisible characters that can
 * pass for a blank or hide text: the soft hyphen, the combining grapheme joiner, the Hangul fillers (U+115F, U+1160,
 * U+3164, U+FFA0), the Khmer inherent vowels U+17B4 and U+17B5, the blank Braille pattern U+2800 and the interlinear
 * annotation characters U+FFF9 to U+FFFB. The variation selectors U+FE00 to U+FE0F stay allowed: emoji need them.
 */
// eslint-disable-next-line no-control-regex, no-misleading-character-class
export const FORBIDDEN_CONTRIBUTED_TEXT_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}\ud800-\udfff]/u

// eslint-disable-next-line no-misleading-character-class
const FORBIDDEN_CONTRIBUTED_TEXT_CHARS_ALL = new RegExp(FORBIDDEN_CONTRIBUTED_TEXT_CHARS.source, 'gu')

/** The length of a string in code points, so a character outside the BMP counts once. */
export const codePoints = (text: string): number => [...text].length

/**
 * Text as it is checked, compared, stored and shown: each line break and tab becomes one space, so words never join,
 * and then every other character of {@link FORBIDDEN_CONTRIBUTED_TEXT_CHARS} is removed. Nothing is trimmed.
 */
export const normalizeLinkText = (text: string): string =>
  text.replace(/\r\n|[\r\n\t]/g, ' ').replace(FORBIDDEN_CONTRIBUTED_TEXT_CHARS_ALL, '')

const hasOwn = (record: unknown, key: string): boolean =>
  typeof record === 'object' && record !== null && Object.prototype.hasOwnProperty.call(record, key)

const own = (record: unknown, key: string): unknown => (hasOwn(record, key) ? (record as Record<string, unknown>)[key] : undefined)

/** Ordering by code point, not by UTF-16 unit: the two differ for a character outside the BMP. */
const compareCodePoints = (a: string, b: string): number => {
  const x = [...a]
  const y = [...b]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const difference = (x[i].codePointAt(0) as number) - (y[i].codePointAt(0) as number)
    if (difference !== 0) return difference
  }
  return x.length - y.length
}

interface Recorded {
  value: unknown
  json: string
  /** The latest recorded-at among the edges holding this value; undefined when none says. */
  time: string | undefined
}

/** Not recorded: absent, null, or a string that is empty once normalised and trimmed. */
export const linkValueAbsent = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && normalizeLinkText(value).trim() === '')

/** Later first; a value with no time is the earliest. Ties go to the first JSON text in code-point order. */
const byTime = (a: Recorded, b: Recorded): number => {
  if (a.time !== b.time) {
    if (a.time === undefined) return 1
    if (b.time === undefined) return -1
    return compareCodePoints(b.time, a.time)
  }
  return compareCodePoints(a.json, b.json)
}

/**
 * A link's edges read as one value, key by key.
 *
 * Only keys of the contributed shape are values. A key every edge agrees on, holding it or lacking it, is that value.
 * Otherwise the key is a conflict, and the value shown is the weakest recorded one: an enum key of a loaded
 * contribution by its `weakestFirst`, any other key the latest recorded. A value outside `weakestFirst` ranks before
 * every listed one, so an unknown value never reads safer than a known one, and two such values go by time. A value's
 * time is the latest among the edges holding it, and a missing time is the earliest. A missing value (absent, null, or
 * blank once normalised) never wins while another edge holds one. The result does not depend on the order of `edges`.
 */
export function aggregateLinkEdges(
  edges: readonly Record<string, unknown>[],
  contributions: readonly LinkAttributeContribution[],
): AggregatedLink {
  const weakestFirst = new Map<string, readonly unknown[]>()
  for (const contribution of contributions) {
    for (const [key, order] of Object.entries(contribution?.weakestFirst ?? {})) {
      if (Array.isArray(order)) weakestFirst.set(key, order)
    }
  }

  const keys = new Set<string>()
  for (const edge of edges) {
    for (const key of Object.keys(edge ?? {})) if (CONTRIBUTED_KEY_PATTERN.test(key)) keys.add(key)
  }

  const result: AggregatedLink = { values: {}, recordedAt: {}, conflicts: {}, edgeCount: edges.length }
  for (const key of [...keys].sort(compareCodePoints)) {
    const recorded = new Map<string, Recorded>()
    let missing = 0
    for (const edge of edges) {
      const value = own(edge, key)
      if (linkValueAbsent(value)) {
        missing++
        continue
      }
      const at = own(edge, recordedAtKey(key))
      const time = typeof at === 'string' ? at : undefined
      const json = JSON.stringify(value)
      const seen = recorded.get(json)
      if (seen === undefined) recorded.set(json, { value, json, time })
      else if (time !== undefined && (seen.time === undefined || compareCodePoints(time, seen.time) > 0)) seen.time = time
    }
    if (recorded.size === 0) continue

    const order = weakestFirst.get(key)
    // A value the order does not list ranks -1, before every listed one: the weakest.
    const rank = (r: Recorded): number => (order === undefined ? -1 : order.indexOf(r.value))
    const ranked = [...recorded.values()].sort((a, b) =>
      order === undefined || rank(a) === rank(b) ? byTime(a, b) : rank(a) - rank(b),
    )
    const shown = ranked[0]
    result.values[key] = shown.value
    if (shown.time !== undefined) result.recordedAt[key] = shown.time
    if (ranked.length > 1 || missing > 0) {
      result.conflicts[key] = { recorded: ranked.map((r) => r.value), missingOnSome: missing > 0 }
    }
  }
  return result
}

/**
 * The column keys a link has no value for, when its holder type is one where a missing value is a gap; otherwise none.
 * A conflicted key always has a value shown, so it is never a gap.
 */
export function linkValueGap(
  values: Record<string, unknown>,
  holderType: LinkHolderType | null,
  contribution: LinkAttributeContribution,
): string[] {
  if (holderType === null || !contribution.gapHolderTypes.includes(holderType)) return []
  return contribution.columns.filter((key) => linkValueAbsent(own(values, key)))
}

/**
 * The `incompleteWhen` entries a link meets: its `key` holds one of the values while `missing` is not recorded, or,
 * for an entry without `missing`, whenever its `key` holds one of the values. A met entry without `missing` is
 * returned without it.
 */
export function linkValueIncomplete(
  values: Record<string, unknown>,
  contribution: LinkAttributeContribution,
): { key: string; missing?: string; note: string }[] {
  return (contribution.incompleteWhen ?? [])
    .filter((entry) => {
      const value = own(values, entry.key)
      if (typeof value !== 'string' || !entry.equals.includes(value)) return false
      return entry.missing === undefined || linkValueAbsent(own(values, entry.missing))
    })
    .map(({ key, missing, note }) => (missing === undefined ? { key, note } : { key, missing, note }))
}

/**
 * The keys of a contribution that do not count on a link with these values: a key with a `showWhen` counts only while
 * the key its rule names holds one of the rule's values. Rules are one level deep (the key a rule names has no rule of
 * its own). Whatever a key that does not count stores is not an answer: a reader shows it as hidden, and the held input
 * passes it as null.
 */
export function hiddenLinkKeys(values: Record<string, unknown>, contribution: LinkAttributeContribution): Set<string> {
  const rules = contribution.showWhen ?? {}
  return new Set(
    Object.keys(contribution.properties ?? {}).filter((key) => {
      const rule = own(rules, key) as { key: string; equals: string[] } | undefined
      if (rule === undefined) return false
      const value = own(values, rule.key)
      return !(typeof value === 'string' && rule.equals.includes(value))
    }),
  )
}

/**
 * The holder type a link value is read for, or null for a holder that is none of them: the caller leaves that holder
 * out, and counts it. A boundary node is a boundary whatever its component type.
 */
export function linkHolderTypeOf(holder: { isBoundaryNode: boolean; componentType?: string | null }): LinkHolderType | null {
  if (holder.isBoundaryNode) return 'BOUNDARY'
  switch (holder.componentType) {
    case 'STORE':
    case 'PROCESS':
    case 'EXTERNAL_ENTITY':
      return holder.componentType
    case 'BOUNDARY':
    case 'SECURITY_BOUNDARY':
      return 'BOUNDARY'
    default:
      return null
  }
}
