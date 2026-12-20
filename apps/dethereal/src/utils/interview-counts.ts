/**
 * The interview's counts, from the server: each floor field of Gate 3's C8 population in exactly one bucket, read
 * from the model files and the interview's sidecar (`.dethereal/interview.json`), never from the conversation.
 *
 * The sidecar is written by the interview, so its entries are checked, not trusted: only an entry naming one element
 * (by its sidecar key or its `platform_ids` entry) and one floor key exactly is counted, and a decline or an open
 * question on a floor field counts only when the sidecar's `asked` log shows a question that named the field. What this
 * cannot see is whether that question named the field on screen: the log is the interview's own record.
 */

import { flattenStructure } from '@dethernety/dt-core'
import { FLOOR_KEYS, floorPopulation, keyParts, type FloorFieldState, type GateInput } from './gates.js'
import { readRepoJson, StateFileError } from './state-store.js'
import type { PartState } from '../interview/plan/state.js'
import { isInterviewBuilt } from '../interview/record/built.js'

const SIDECAR = '.dethereal/interview.json'
const SIDECAR_MAX_BYTES = 1024 * 1024

/** The sidecar's keys, as the interview defines them; any other is reported. */
export const SIDECAR_KEYS: ReadonlySet<string> = new Set([
  'version', 'stage', 'pending', 'names_language', 'status', 'sides', 'consent', 'always_ask', 'notes', 'assumptions',
  'inferred', 'declined', 'does_not_apply', 'open_questions', 'open_decisions', 'planned', 'conflicts', 'rules', 'zones',
  'not_covered', 'proposed_classes', 'unpushed', 'signed_off', 'resume_items', 'asked', 'platform_ids', 'not_asked',
])

/** The lists whose entries can name a floor field. */
const FIELD_LISTS = ['declined', 'does_not_apply', 'open_decisions', 'assumptions', 'open_questions', 'conflicts', 'planned', 'asked'] as const
type FieldList = (typeof FIELD_LISTS)[number]

/** A floor key named in any spelling: any case, with spaces or hyphens for its underscores, alone or inside other words. */
const FLOOR_MENTION = new RegExp(`(?<![a-z])(${Object.keys(FLOOR_KEYS).map((k) => k.replaceAll('_', '[_ -]')).join('|')})`, 'i')

/** How many unknown top-level keys are named back, and the spelling a key must have to be named: the rest are counted. */
const UNKNOWN_KEYS_SHOWN = 50
const KEY_SPELLING = /^[a-z][a-z0-9_]{0,63}$/

export interface InterviewCounts {
  /** C8's population: the Tier 1–2 components, the flows with one at an end, and their floor fields. */
  population: { components: number; flows: number; fields: number }
  counts: {
    stated: number
    stated_built: number
    stated_planned: number
    provider_default: number
    not_known: number
    does_not_apply: number
    still_to_decide: number
    not_reached: number
  }
  /** Each field no counted sidecar entry names, by the element's sidecar key. */
  not_reached: Array<{ element: string; field: string }>
  /** Gate 1's unzoned components, by sidecar key, with their tier: those in Tier 1–2 are in the population. */
  unzoned: Array<{ element: string; tier: number }>
  /**
   * Entries that mention a floor key but are not counted: a field not named exactly, an element that does not resolve,
   * or one outside C8's population (a Tier 3 component, a boundary, a hidden edge).
   */
  unmatched: Array<{ list: FieldList; index: number; reason: 'inexact_field' | 'unresolved_element' | 'outside_population' }>
  /** Top-level sidecar keys outside the interview's list, as written when they are spelled like a key. */
  unknown_keys: string[]
  /** Unknown keys not named back: spelled unlike a key, or past the first ones shown. */
  unknown_keys_other: number
}

/**
 * The counts of a model the interview built, read from its record: each key part's shared facts (one per fact kind, and
 * per user group for sign-in) and its class checks. `not_reached` lists the check fields still open, by element: the
 * stop waits on them.
 */
export interface InterviewBuiltCounts {
  basis: 'interview'
  population: { components: number; flows: number }
  counts: {
    facts: { confirmed: number; excepted: number; not_assessed: number }
    /**
     * Key parts by their checks: none open, handed to a role, or open. `handed_to` gives, by each role a line was handed
     * to, how many key parts have one handed to it: a part counts under every role it has a line handed to, an open one
     * included.
     */
    checks: { asked: number; handed: number; open: number; handed_to: Record<string, number> }
  }
  not_reached: Array<{ element: string; field: string }>
  /** Gate 1's unzoned components, by sidecar key, with their tier. */
  unzoned: Array<{ element: string; tier: number }>
}

export interface InterviewUnavailable {
  code: 'no_sidecar' | 'sidecar_malformed' | 'sidecar_refused' | 'gate3_not_computed' | 'record_unavailable'
  message: string
}

type Entry = Record<string, unknown>

const isObject = (v: unknown): v is Entry => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Every element's sidecar key: `<kind>:<name>`, a flow as `flow:<source> → <target>: <name>`. */
export function elementKeys(input: Pick<GateInput, 'structure' | 'dataFlows'>): { keyOf: Map<string, string>; idsOf: Map<string, string[]> } {
  const { boundaries, components } = flattenStructure(input.structure)
  const names = new Map<string, string>()
  for (const e of [...boundaries, ...components]) if (e?.id) names.set(e.id, e.name)
  const keyOf = new Map<string, string>()
  for (const b of boundaries) if (b?.id) keyOf.set(b.id, `boundary:${b.name}`)
  for (const c of components) if (c?.id) keyOf.set(c.id, `component:${c.name}`)
  for (const f of input.dataFlows) {
    if (f?.id) keyOf.set(f.id, `flow:${names.get(f.source?.id) ?? '?'} → ${names.get(f.target?.id) ?? '?'}: ${f.name}`)
  }
  const idsOf = new Map<string, string[]>()
  for (const [id, key] of keyOf) {
    const ids = idsOf.get(key)
    if (ids) ids.push(id)
    else idsOf.set(key, [id])
  }
  return { keyOf, idsOf }
}

/**
 * The counts, or why they cannot be given: no sidecar, a sidecar that cannot be read or is not an object, or a
 * Gate 3 that is not computed (C8's population is Gate 3's; the loop-back guard can hold it back). The model is
 * loaded only once the sidecar has been read.
 */
export async function interviewCounts(
  dirPath: string,
  load: () => Promise<{ input: GateInput; gate3Computed: boolean }>,
): Promise<InterviewCounts | InterviewBuiltCounts | { unavailable: InterviewUnavailable }> {
  if (await isInterviewBuilt(dirPath)) {
    // The gate input reads the record of an interview-built model (`loadGateInput`): nothing to read again here.
    const { input } = await load()
    const reading = input.interview
    if (!reading || 'unavailable' in reading) {
      return { unavailable: { code: 'record_unavailable', message: 'the interview record could not be read, so nothing is counted from it' } }
    }
    return builtCounts(input, reading.parts)
  }
  let sidecar: Entry | null
  try {
    sidecar = await readRepoJson(dirPath, SIDECAR, { maxBytes: SIDECAR_MAX_BYTES })
  } catch (err) {
    const why = err instanceof StateFileError ? err.code : 'io'
    // Not JSON, or not an object: malformed. Anything else is the guarded read refusing it (a link, too large, …).
    const code = why === 'invalid_json' || why === 'not_object' ? 'sidecar_malformed' : 'sidecar_refused'
    return { unavailable: { code, message: `${SIDECAR} could not be read (${why})` } }
  }
  if (sidecar === null) return { unavailable: { code: 'no_sidecar', message: `${SIDECAR} does not exist: this model has no interview` } }
  const { input, gate3Computed } = await load()
  if (!gate3Computed) {
    return { unavailable: { code: 'gate3_not_computed', message: 'Gate 3 is not computed, so C8 has no population to count over' } }
  }
  const population = floorPopulation(input)
  const inPopulation = new Set(population.fields.map((f) => f.id))

  const { keyOf, idsOf } = elementKeys(input)
  const platformIds = isObject(sidecar.platform_ids) ? sidecar.platform_ids : {}
  const resolve = (key: unknown): string | undefined => {
    if (typeof key !== 'string') return undefined
    const byPlatform = Object.hasOwn(platformIds, key) ? platformIds[key] : undefined
    if (typeof byPlatform === 'string' && keyOf.has(byPlatform)) return byPlatform
    const ids = idsOf.get(key)
    return ids?.length === 1 ? ids[0] : undefined
  }

  // Each counted (element, floor key) pair, by the lists naming it.
  const named = new Map<string, Map<FieldList, Entry[]>>()
  const unmatched: InterviewCounts['unmatched'] = []
  for (const list of FIELD_LISTS) {
    const entries = sidecar[list]
    if (!Array.isArray(entries)) continue
    entries.forEach((entry, index) => {
      if (!isObject(entry)) return
      const field = entry.field
      if (typeof field !== 'string' || !Object.hasOwn(FLOOR_KEYS, field)) {
        // Not a floor field: not the counts' business, unless it names one in a way they cannot read.
        // A field given in another shape (a list, or a `fields` key) is read as text; prose elsewhere in the entry is not.
        const other = field ?? entry.fields
        const text = typeof field === 'string' ? field : other === undefined ? '' : JSON.stringify(other)
        if (FLOOR_MENTION.test(text)) unmatched.push({ list, index, reason: 'inexact_field' })
        return
      }
      const id = resolve(entry.element)
      if (!id) { unmatched.push({ list, index, reason: 'unresolved_element' }); return }
      if (!inPopulation.has(id)) { unmatched.push({ list, index, reason: 'outside_population' }); return }
      const pair = `${id}\u0000${field}`
      const byList = named.get(pair) ?? new Map<FieldList, Entry[]>()
      const entries = byList.get(list)
      if (entries) entries.push(entry)
      else byList.set(list, [entry])
      named.set(pair, byList)
    })
  }

  const counts: InterviewCounts['counts'] = {
    stated: 0, stated_built: 0, stated_planned: 0, provider_default: 0, not_known: 0, does_not_apply: 0, still_to_decide: 0, not_reached: 0,
  }
  const notReached: InterviewCounts['not_reached'] = []
  for (const f of population.fields) {
    const lists = named.get(`${f.id}\u0000${f.key}`) ?? new Map<FieldList, Entry[]>()
    const bucket = bucketOf(f, lists)
    counts[bucket]++
    if (bucket === 'stated_built' || bucket === 'stated_planned') counts.stated++
    if (bucket === 'not_reached') notReached.push({ element: keyOf.get(f.id) ?? f.id, field: f.key })
  }

  return {
    population: { components: population.components.length, flows: population.flows.length, fields: population.fields.length },
    counts,
    not_reached: notReached,
    unzoned: population.unzoned.map((u) => ({ element: keyOf.get(u.id) ?? u.id, tier: u.tier })),
    unmatched,
    ...unknownKeys(Object.keys(sidecar).filter((k) => !SIDECAR_KEYS.has(k))),
  }
}

/** The unknown keys to name back: those spelled like a key, the first ones only, so no sidecar text is echoed at length. */
function unknownKeys(keys: string[]): Pick<InterviewCounts, 'unknown_keys' | 'unknown_keys_other'> {
  const shown = keys.filter((k) => KEY_SPELLING.test(k)).slice(0, UNKNOWN_KEYS_SHOWN)
  return { unknown_keys: shown, unknown_keys_other: keys.length - shown.length }
}

type Bucket = 'stated_built' | 'stated_planned' | 'provider_default' | 'not_known' | 'does_not_apply' | 'still_to_decide' | 'not_reached'

/**
 * One field's bucket, as the interview's counts define them: a value is stated or a provider default; a null is placed
 * by the sidecar; a placeholder, or a string that is none of the class's choices, which C8 refuses whatever the sidecar
 * says, is not reached.
 */
function bucketOf(f: FloorFieldState, lists: Map<FieldList, Entry[]>): Bucket {
  const has = (list: FieldList, test: (e: Entry) => boolean = () => true) => (lists.get(list) ?? []).some(test)
  // A string that is none of the class's choices is refused by C8 the same way.
  if (f.state === 'placeholder' || f.state === 'not_a_choice') return 'not_reached'
  if (f.state === 'ok') {
    if (f.notApplicable) return 'does_not_apply'
    if (has('assumptions', (e) => e.written === true)) return 'provider_default'
    return has('planned') ? 'stated_planned' : 'stated_built'
  }
  if (has('does_not_apply')) return 'does_not_apply'
  if (has('open_decisions')) return 'still_to_decide'
  // A decline or an open question on a floor field comes from a question that named it: only the `asked` log shows one.
  // A hedged provider default and a conflict come from the person's own answers.
  const asked = has('asked')
  const fromQuestion = (has('declined') || has('open_questions')) && asked
  const leftOpen = has('assumptions', (e) => e.written !== true) || has('conflicts', (e) => e.status !== 'settled')
  return fromQuestion || leftOpen ? 'not_known' : 'not_reached'
}

/** The counts of an interview-built model, from its key parts' state. */
function builtCounts(input: GateInput, parts: readonly PartState[]): InterviewBuiltCounts {
  // The population by kind: the parts' state carries no kind.
  const kinds = keyParts(input)
  const facts = { confirmed: 0, excepted: 0, not_assessed: 0 }
  const checks = { asked: 0, handed: 0, open: 0 }
  const handedTo = new Map<string, number>()
  for (const p of parts) {
    for (const state of Object.values(p.facts)) facts[state]++
    checks[p.checks]++
    for (const role of p.handedTo) handedTo.set(role, (handedTo.get(role) ?? 0) + 1)
  }
  const { keyOf } = elementKeys(input)
  const notReached = parts.flatMap((p) => p.open.map((field) => ({ element: keyOf.get(p.elementId) ?? p.elementId, field })))
  return {
    basis: 'interview',
    population: { components: kinds.filter((k) => k.kind === 'component').length, flows: kinds.filter((k) => k.kind === 'flow').length },
    // Own keys whatever the role is called (`fromEntries` defines them), in the roles' order.
    counts: { facts, checks: { ...checks, handed_to: Object.fromEntries([...handedTo].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) } },
    not_reached: notReached,
    unzoned: floorPopulation(input).unzoned.map((u) => ({ element: keyOf.get(u.id) ?? u.id, tier: u.tier })),
  }
}
