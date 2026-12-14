/**
 * Fact digests: what a finding records about each element it rests on, so a later `list` can say what changed
 * without the file holding a readable value.
 *
 * Each digest is a keyed MAC, never a plain hash: a plain hash of a small value (an encryption setting, a list of
 * monitoring tools) could be reversed by trying every value. The key is this machine's, through its own subkey
 * (`MAC_TAGS.findingFacts`). Each finding records the key's id (`factKeyId`) beside its digests, so on another
 * machine it reads "can't tell (recorded on another machine)" until a recheck there adopts that machine's key. The
 * MAC covers the platform model id, the element id, the category and the canonical value.
 *
 * The categories are fixed and recorded for every id, whatever the element's kind: where a category doesn't apply
 * (encryption on a component), its value is null and is still recorded. Whether a change is reported is the
 * freshness rule's choice (`claims.ts`), never the recording's.
 */

import { MAC_TAGS, macHex, subkey, waiverKeyState, type WaiverKeyCode } from '../../utils/gates.js'
import { FACT_CATEGORIES, type FactCategory } from './schema.js'

/** The kinds an element can be, for what a finding rests on. */
export type ElementKind = 'component' | 'data_item' | 'boundary' | 'flow' | 'hidden_flow'

/** One element's facts, as its canonical values per category; null where a category doesn't apply. */
export interface ElementFacts {
  kind: ElementKind
  values: Readonly<Record<FactCategory, unknown>>
  /** The element's name now, for the lines that show it; never digested. */
  name?: string
}

export type FactKey = { key: Buffer; code?: undefined } | { key: null; code: WaiverKeyCode }

/** The digest key, or why there is none. `create` makes this machine's key on first use (an `add`). */
export async function factKey(create: boolean): Promise<FactKey> {
  const state = await waiverKeyState(create)
  return state.key ? { key: subkey(state.key, MAC_TAGS.findingFacts) } : { key: null, code: state.code }
}

/** What a key id is the MAC of. */
const KEY_ID_LABEL = 'dethereal/finding-facts-key-id/v1'

/**
 * A short public tag of the digest key, written with a finding's digests so another machine can tell they were made
 * with a key it doesn't have, rather than read every category as changed. 64 bits of a MAC over a fixed label: it
 * names the key and reveals nothing of it.
 */
export function factKeyId(key: Buffer): string {
  return macHex(key, KEY_ID_LABEL).slice(0, 16)
}

/** A value as one string: objects with their keys sorted, so the same value always gives the same digest. */
export function canonical(value: unknown): string {
  return JSON.stringify(value === undefined ? null : sortKeys(value))
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]))
  }
  return value
}

/** The digest of one category's value: 128 bits of the MAC, as hex. */
export function factDigest(key: Buffer, modelId: string, elementId: string, category: FactCategory, value: unknown): string {
  return macHex(key, JSON.stringify([modelId, elementId, category, canonical(value)])).slice(0, 32)
}

/** Every category's digest for one element. */
export function factDigests(key: Buffer, modelId: string, elementId: string, facts: ElementFacts): Record<FactCategory, string> {
  return Object.fromEntries(FACT_CATEGORIES.map((c) => [c, factDigest(key, modelId, elementId, c, facts.values[c])])) as Record<FactCategory, string>
}

/** The categories whose digest no longer matches; a category missing from `stored` counts as changed. */
export function changedCategories(key: Buffer, modelId: string, elementId: string, stored: Partial<Record<FactCategory, string>>, facts: ElementFacts): FactCategory[] {
  return FACT_CATEGORIES.filter((c) => stored[c] !== factDigest(key, modelId, elementId, c, facts.values[c]))
}
