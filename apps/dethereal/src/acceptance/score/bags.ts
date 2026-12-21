/**
 * A run's attribute bags under the key's element ids.
 *
 * Several run elements can match one key element; each assertion must then
 * hold on all of them, so every combination is a variant, and a check takes
 * the worst variant. A merged data item that stands for several key items
 * (the key's `data_item_merges`) is read for each of them.
 */
import fs from 'node:fs'
import path from 'node:path'
import { holdingBags, holdingId, holdingOf, type ExpectedKey } from '../key.js'
import type { Matching } from './match.js'

type Bag = Record<string, unknown>

/** Attribute bags of a model directory, by element id; an unreadable file is left out (Gate 2 reports it). */
export function readBags(modelDir: string): Map<string, Bag> {
  const out = new Map<string, Bag>()
  for (const group of ['components', 'dataFlows', 'dataItems', 'boundaries']) {
    const dir = path.join(modelDir, 'attributes', group)
    let files: string[]
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    } catch {
      continue
    }
    for (const f of files) {
      try {
        const doc = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { elementId?: unknown; attributes?: unknown } | null
        if (doc && typeof doc.elementId === 'string') out.set(doc.elementId, doc.attributes && typeof doc.attributes === 'object' ? (doc.attributes as Bag) : {})
      } catch {
        // unreadable: not scored here
      }
    }
  }
  return out
}

/** The values on a model directory's holder links, by run holding id (see holdingBags); none when unreadable. */
export function readHoldings(modelDir: string): Map<string, Bag> {
  try {
    return holdingBags(JSON.parse(fs.readFileSync(path.join(modelDir, 'structure.json'), 'utf8')))
  } catch {
    return new Map()
  }
}

/** Most combinations enumerated; past it, the first run element per key id is used and `truncated` is set. */
export const MAX_VARIANTS = 256

/**
 * `holdings`: the run's holding bags, by run holding id. A holding counts under the key's holding id when its
 * holder matches a key component and its item a key data item. Holdings vary with their holder: each run holder of
 * a key component is one choice, its attributes and its own holdings together, so a holder that does not hold an
 * item gives a variant without that holding. A holder without an attribute file still holds its items. A merge reads
 * a holding for the items it stands for only where the item merge itself applies and its one item is the only merged
 * one matched.
 */
export function keyedBagVariants(bags: Map<string, Bag>, matching: Matching, key: ExpectedKey, holdings: Map<string, Bag> = new Map()): { variants: Array<Map<string, Bag>>; truncated: boolean } {
  // Each key id's choices: one slice of bags per run element that matches it (a holder's slice carries its holdings).
  const byKey = new Map<string, Array<Map<string, Bag>>>()
  const add = (keyId: string, slice: Map<string, Bag>) => byKey.set(keyId, [...(byKey.get(keyId) ?? []), slice])
  // Run holder id → key holding id → the holding bags (a holder may hold two run items that match one key item).
  const held = new Map<string, Map<string, Bag[]>>()
  for (const [runId, bag] of holdings) {
    const h = holdingOf(runId)
    const holder = h && matching.components.get(h.holder)
    const item = h && matching.dataItems.get(h.item)
    if (!h || !holder || !item) continue
    const own = held.get(h.holder) ?? new Map<string, Bag[]>()
    own.set(holdingId(holder, item), [...(own.get(holdingId(holder, item)) ?? []), bag])
    held.set(h.holder, own)
  }
  const slicesOf = (base: Map<string, Bag>, own: Map<string, Bag[]> | undefined) => {
    let out = [base]
    for (const [id, list] of own ?? []) out = out.flatMap((s) => list.map((bag) => new Map([...s, [id, bag]])))
    return out
  }
  for (const [runId, bag] of bags) {
    const keyId = matching.components.get(runId) ?? matching.flows.get(runId)?.keyId ?? matching.dataItems.get(runId)
    if (keyId && !(matching.flows.get(runId)?.reversed)) for (const s of slicesOf(new Map([[keyId, bag]]), held.get(runId))) add(keyId, s)
  }
  for (const [runId, own] of held) if (!bags.has(runId)) for (const s of slicesOf(new Map(), own)) add(matching.components.get(runId)!, s)
  const merges = (key.data_item_merges as Array<{ ids: string[] }> | undefined) ?? []
  const matchedItems = new Set(matching.dataItems.values())
  for (const m of merges) {
    const present = m.ids.filter((id) => byKey.has(id))
    if (present.length !== 1) continue
    const from = present[0]!
    for (const id of m.ids) if (!byKey.has(id)) byKey.set(id, byKey.get(from)!.map((s) => new Map([[id, s.get(from)!]])))
    // A holding follows the item merge, and only when one run item stands for them all: the one merged id with a bag
    // is also the only one matched. In each holder's slice, its holding of that item answers for the others.
    const matched = m.ids.filter((id) => matchedItems.has(id))
    if (matched.length !== 1 || matched[0] !== from) continue
    for (const slices of byKey.values()) {
      for (const s of slices) {
        for (const [id, bag] of [...s]) {
          const h = holdingOf(id)
          if (h?.item === from) for (const other of m.ids) if (!s.has(holdingId(h.holder, other))) s.set(holdingId(h.holder, other), bag)
        }
      }
    }
  }
  const lists = [...byKey.values()]
  const count = lists.reduce((n, list) => n * list.length, 1)
  if (count > MAX_VARIANTS) return { variants: [new Map(lists.flatMap((list) => [...list[0]!]))], truncated: true }
  let variants: Array<Map<string, Bag>> = [new Map()]
  for (const list of lists) variants = variants.flatMap((v) => list.map((s) => new Map([...v, ...s])))
  return { variants, truncated: false }
}
