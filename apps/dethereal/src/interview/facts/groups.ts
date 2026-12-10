/**
 * User groups: people who sign in the same way to the same part, as the person names them (staff, customers, partners,
 * contractors, admins). A service identity is never a group: a group's elements are people or their devices, which the
 * class data says by its category, read as the platform sends it.
 *
 * `signInCoverage` is the per-user-group rule: a fact covers an element's sign-in only when it covers every user group
 * the element's flows show, and every one of them is a group.
 */
import { createHash } from 'node:crypto'
import type { FactModel } from './model-view.js'
import { PEOPLE_CATEGORIES, SERVICE_CATEGORY, flowsBetween, reachedFrom } from './model-view.js'
import { split } from './split.js'

export { PEOPLE_CATEGORIES, SERVICE_CATEGORY }

export type GroupElementRefusal = 'unknown_element' | 'group_element_unclassed' | 'group_element_service' | 'group_element_not_people'

/** Why an element can't be in a user group, or null. */
export function groupElementRefusal(model: FactModel, elementId: string): GroupElementRefusal | null {
  const c = model.components.get(elementId)
  if (!c) return 'unknown_element'
  const category = c.classId ? model.classes.get(c.classId)?.category : undefined
  if (!c.classId || category === undefined) return 'group_element_unclassed'
  if (category === SERVICE_CATEGORY) return 'group_element_service'
  return PEOPLE_CATEGORIES.has(category) ? null : 'group_element_not_people'
}

/** Whether an element stands for people or their devices. */
export const isPeopleElement = (model: FactModel, elementId: string): boolean => groupElementRefusal(model, elementId) === null

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
/** Lower-case RFC 4648 base32 of the bytes, unpadded. */
export function base32(bytes: Uint8Array): string {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

/** A group name as it is compared: NFC, trimmed, single spaces, lower case. */
export const foldGroupName = (name: string): string => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/** A group's id from its name: the same name is the same group. */
export const groupId = (name: string): string => `g_${base32(createHash('sha256').update(foldGroupName(name)).digest()).slice(0, 12)}`

/** A group as the coverage reads it. */
export interface CoverageGroup {
  id: string
  elements: readonly string[]
}

/** A sign-in fact as the coverage reads it. */
export interface CoverageFact {
  id: string
  kind: string
  state: string
  certainty?: string
  quarantined?: boolean
  user_groups?: readonly string[]
  /** The parts the person named it for: its groups reach each, over however many hops */
  elements?: readonly string[]
  confirmed: ReadonlyArray<string | { elementId: string }>
}

export type SignInCoverage =
  | { covered: true; groups: Record<string, string> }
  | {
      covered: false
      groups: Record<string, string | null>
      reason: 'no_user_flow' | 'unclassed_actor' | 'ungrouped_actor' | 'not_covered' | 'conflict'
    }

/** Each fact's confirmed ids as a set, built once per fact object. */
const confirmedSets = new WeakMap<CoverageFact, ReadonlySet<string>>()
const confirmedIds = (f: CoverageFact): ReadonlySet<string> => {
  let set = confirmedSets.get(f)
  if (!set) confirmedSets.set(f, (set = new Set(f.confirmed.map((c) => (typeof c === 'string' ? c : c.elementId)))))
  return set
}

/**
 * Whether an outside party reaching an element can't be told apart as people or a service: an external entity with no
 * class, no class data, or a category that is neither.
 */
const unclassedActor = (model: FactModel, elementId: string): boolean => {
  const c = model.components.get(elementId)
  if (!c || c.type !== 'EXTERNAL_ENTITY') return false
  const category = c.classId ? model.classes.get(c.classId)?.category : undefined
  return category === undefined || (category !== SERVICE_CATEGORY && !PEOPLE_CATEGORIES.has(category))
}

/**
 * Whether an element's sign-in is covered for every user group its flows show: each element that stands for people
 * and has a direct flow into it must be in a group, and each such group needs exactly one confirmed, seen sign-in fact
 * covering the element. A live sign-in fact that names the element as one of its parts, while its groups still reach
 * it, adds them and every other group that reaches it over any number of hops. No such flow and no such fact is never
 * covered, and neither is a flow from an outside party that can't be told apart as people or a service.
 */
export function signInCoverage(model: FactModel, groups: readonly CoverageGroup[], facts: readonly CoverageFact[], elementId: string): SignInCoverage {
  const sources = [...new Set(flowsBetween(model, null, elementId).map((f) => f.source))]
  if (sources.some((s) => unclassedActor(model, s))) return { covered: false, groups: {}, reason: 'unclassed_actor' }
  const reaching = sources.filter((s) => isPeopleElement(model, s))
  // A part a fact names counts while its groups still reach it as a part of the system, as the fact's split reads it.
  const stillReached = (f: CoverageFact) => {
    const sp = split(model, { kind: 'sign_in', user_groups: f.user_groups, elements: [elementId] }, groups)
    return !('refusal' in sp) && sp.targets.includes(elementId)
  }
  const named = facts.filter((f) => f.kind === 'sign_in' && f.state !== 'retracted' && (f.elements ?? []).includes(elementId) && stillReached(f)).flatMap((f) => f.user_groups ?? [])
  if (!reaching.length && !named.length) return { covered: false, groups: {}, reason: 'no_user_flow' }
  const groupsOf = (e: string) => groups.filter((g) => g.elements.includes(e)).map((g) => g.id)
  if (reaching.some((e) => groupsOf(e).length === 0)) return { covered: false, groups: {}, reason: 'ungrouped_actor' }
  // A part a fact names is reached over any number of hops: every group that reaches it so needs its own fact too.
  const overHops = named.length ? groups.filter((g) => reachedFrom(model, g.elements).has(elementId)).map((g) => g.id) : []
  const reachingGroups = [...new Set([...reaching.flatMap(groupsOf), ...overHops])].sort()
  const entries: Array<[string, string | null]> = []
  let conflict = false
  for (const g of reachingGroups) {
    // Every live fact naming the element for the group counts toward a conflict; only a seen one, neither demoted nor
    // quarantined, covers.
    const naming = facts.filter((f) => f.kind === 'sign_in' && f.state !== 'retracted' && (f.user_groups ?? []).includes(g) && confirmedIds(f).has(elementId))
    if (naming.length > 1) conflict = true
    const covering = naming.length === 1 && naming[0]!.certainty === 'seen' && naming[0]!.state !== 'demoted' && !naming[0]!.quarantined ? naming[0]!.id : null
    entries.push([g, covering])
  }
  // Built as own keys, so a group id such as `__proto__` stays a key.
  const out = Object.fromEntries(entries) as Record<string, string | null>
  if (conflict) return { covered: false, groups: out, reason: 'conflict' }
  if (entries.some(([, v]) => v === null)) return { covered: false, groups: out, reason: 'not_covered' }
  return { covered: true, groups: out as Record<string, string> }
}
