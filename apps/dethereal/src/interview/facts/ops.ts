/**
 * A turn's shared facts and user groups: the ops that create, confirm, except, correct and retract a fact, and set or
 * remove a group, applied to the record over the model as it is now.
 *
 * The safety rule throughout: a confirmation reaches only an element the person was shown by name, and never one they
 * stated is different. A bare "yes" confirms only what the last say-back listed and the split still clearly covers; a
 * likely-different element is confirmed only by name; an excepted one never, until a correction re-opens it. A fact
 * from a record this machine could not vouch for confirms nothing until the person restates it.
 *
 * All or nothing: one refused op refuses the whole input, with every error, and nothing is written. Groups apply before
 * facts. The record that comes out can always be written: its size is checked here.
 */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { canonicalJson } from '../../utils/canonical-json.js'
import {
  CERTAINTIES, CONTROL_NAME_MAX, FACT_CONTROLS_MAX, FACT_KINDS, FACTS_MAX, FACT_LIST_MAX, GROUPS_MAX, HOP_BUCKETS, isFieldValue,
  settleFact, type Certainty, type Fact, type FactControl, type FactKind, type FieldValue, type Group, type HopBucket,
  type InterviewRecord,
} from '../record/schema.js'
import { fold, isObj, shownName, type Obj } from '../util.js'
import { base32, foldGroupName, groupElementRefusal, groupId } from './groups.js'
import type { FactModel } from './model-view.js'
import { namedPartRefusals, split, type Split } from './split.js'
import { NAME_MAX, ownerRefusal, wordsRefusal } from './words.js'
import { checkControlFields } from './control-fields.js'
import { place } from './placement.js'
import type { Class } from '@dethernety/dt-core'

/** A control's key within its fact: the record's id charset. */
const CONTROL_KEY = /^[A-Za-z0-9_-]{1,256}$/

/** The most clearly covered names a say-back lists, and so the most a bare "yes" confirms. */
export const SHOWN_MAX = 12
/** The most errors returned. */
const ERRORS_MAX = 20
/** A say-back's short form of a fact's words. */
const SHORT_MAX = 60

/** A control class as the turn looked it up before its lock, by class id; absent when it couldn't be had. */
export type ControlClasses = ReadonlyMap<string, Class>

export interface FactOpsInput {
  /** The turn's id: a fact's id is derived from it, so a retried turn makes the same ids. */
  turnId: string
  facts?: unknown[]
  groups?: unknown[]
  /** Elements this turn's own change set added: never shown, carried or bulk-confirmed in the same turn. */
  newElements?: ReadonlySet<string>
  /** The control classes this turn's `control.upsert` ops name, looked up before the lock */
  controlClasses?: ControlClasses
}

export interface FactOpError {
  in: 'facts' | 'groups'
  index: number
  code: string
  /** The elements in the model a refusal is about: those whose class keeps them out of a group, or the parts a sign-in fact names that it can't cover. */
  elements?: string[]
}

export type FactOpsResult =
  | { ok: true; record: InterviewRecord; created: Array<{ index: number; id: string }>; sayBack: string[] }
  | { ok: false; errors: FactOpError[] }

/** A fact as a result lists it: what the agent needs to name it in a later op. */
export interface ListedFact {
  id: string
  kind: FactKind
  /** The fact's words, cut to a short form */
  words: string
  state: Fact['state']
  certainty: Fact['certainty']
  quarantined?: true
  /** An open fact's list a bare "yes" confirms, by name: shown again whenever it is asked */
  shown?: string[]
  /** The fact's controls, by key: what a later upsert or a save's recreate names them by */
  controls?: Array<{ key: string; name: string; pushed: FactControl['pushed'] }>
}

/** The record's facts not retracted, as a result lists them, so an agent can name one in any later turn. */
export const listFacts = (record: InterviewRecord, nameOf: (id: string) => string = (id) => id): ListedFact[] =>
  (record.facts ?? []).filter((f) => f.state !== 'retracted').map((f) => ({
    id: f.id, kind: f.kind, words: short(f.words), state: f.state, certainty: f.certainty, ...(f.quarantined ? { quarantined: true as const } : {}),
    ...(f.state === 'open' && f.shown.length ? { shown: f.shown.map((id) => shownName(nameOf(id))) } : {}),
    ...(f.controls?.length ? { controls: f.controls.map((c) => ({ key: c.key, name: short(c.name ?? c.key), pushed: c.pushed })) } : {}),
  }))

/** A fact retracted: its words, exceptions and controls kept, nothing confirmed, shown or likely different. */
const retracted = (f: Fact): Fact => ({ ...f, state: 'retracted', confirmed: [], shown: [], likely_different: [], quarantined: undefined })

/**
 * Why a fact can't be confirmed or carry a control now, or null: one the person was told or hedged is asked whether
 * they saw it (`fact_not_seen`); one from an unvouched record, or whose place is gone, is restated (`fact_restate`).
 */
const notUsable = (f: Fact): 'fact_not_seen' | 'fact_restate' | null =>
  f.quarantined || f.state === 'demoted' ? 'fact_restate' : f.certainty !== 'seen' ? 'fact_not_seen' : null

/** The facts a turn's `create` and `correct` ops made, found again in the record by their ids. */
export function createdBy(record: InterviewRecord, turnId: string, factOps: readonly unknown[]): Array<{ index: number; id: string }> {
  const out: Array<{ index: number; id: string }> = []
  const ids = new Set((record.facts ?? []).map((f) => f.id))
  factOps.forEach((raw, i) => {
    if (!isObj(raw) || (raw.op !== 'create' && raw.op !== 'correct')) return
    for (let k = 0; k <= ids.size; k++) {
      const id = factId(turnId, i, k)
      if (ids.has(id)) {
        out.push({ index: i, id })
        break
      }
    }
  })
  return out
}

/** A fact's id: from the turn, the op's place in it, and the facts the record holds, so ids reused across machines differ. */
export const factId = (turnId: string, index: number, count: number): string =>
  `f_${base32(createHash('sha256').update(canonicalJson(['fact', turnId, index, count])).digest()).slice(0, 12)}`

const short = (words: string) => shownName(words.length > SHORT_MAX ? `${words.slice(0, SHORT_MAX - 1)}…` : words)
const listed = (names: string[]) => (names.length > SHOWN_MAX ? `${names.slice(0, SHOWN_MAX).join(', ')} and ${names.length - SHOWN_MAX} more` : names.join(', '))

/**
 * An element as the say-back names it: a component by its name, a flow by its ends' names, a data item by its name;
 * never by an id (after a pull, the platform's), unless the element has no name at all.
 */
export function factElementName(model: FactModel, id: string): string {
  const component = (x: string) => shownName(model.components.get(x)?.name || x)
  const f = model.flows.get(id)
  if (f && !model.components.has(id)) return `${component(f.source)} → ${component(f.target)}`
  const item = !model.components.has(id) ? model.dataItems.get(id) : undefined
  return item ? shownName(item.name || id) : component(id)
}
const namesOf = (model: FactModel, ids: readonly string[]) => ids.map((id) => factElementName(model, id))

/** The kinds whose facts may not overlap: per user group, per hop, or per store (two would fill one store's key). */
const PER_GROUP_OR_HOP: ReadonlySet<FactKind> = new Set(['sign_in', 'service_identity', 'transit', 'at_rest'])

/** Working state: the record's facts and groups, changed op by op. */
class Work {
  facts: Fact[]
  groups: Group[]
  constructor(record: InterviewRecord, readonly model: FactModel, readonly newElements: ReadonlySet<string>) {
    this.facts = [...(record.facts ?? [])]
    this.groups = [...(record.groups ?? [])]
  }

  fact(id: unknown): Fact | undefined {
    return typeof id === 'string' ? this.facts.find((f) => fold(f.id) === fold(id)) : undefined
  }
  put(f: Fact): void {
    const i = this.facts.findIndex((x) => fold(x.id) === fold(f.id))
    if (i < 0) this.facts.push(settleFact(f))
    else this.facts[i] = settleFact(f)
  }
  groupInUse(id: string): boolean {
    return this.facts.some((f) => f.state !== 'retracted' && (f.user_groups ?? []).some((g) => fold(g) === fold(id)))
  }
  split(f: Pick<Fact, 'kind' | 'enforcing_place' | 'user_groups' | 'hop_buckets' | 'elements'>): Split | { refusal: string } {
    return split(this.model, f, this.groups)
  }
  /** Another live fact of the same kind that confirms the element for the same group or hop: its id. */
  overlap(f: Pick<Fact, 'id' | 'kind' | 'user_groups'>, elementId: string): string | undefined {
    if (!PER_GROUP_OR_HOP.has(f.kind)) return undefined
    const other = this.facts.find((o) => fold(o.id) !== fold(f.id) && o.kind === f.kind && o.state !== 'retracted'
      && o.confirmed.some((c) => fold(c.elementId) === fold(elementId))
      && (f.kind !== 'sign_in' || (o.user_groups ?? []).some((g) => (f.user_groups ?? []).some((h) => fold(g) === fold(h)))))
    return other?.id
  }
}

/** The fields `create` and `correct` take. */
interface Statement {
  kind: FactKind
  words: string
  certainty: Certainty
  owner?: string
  enforcing_place?: string
  user_groups?: string[]
  hop_buckets?: HopBucket[]
  elements?: string[]
}

/** A statement read from an op, or the codes it is refused with. */
function statementOf(o: Obj, work: Work): Statement | string[] {
  const codes: string[] = []
  const kind = (FACT_KINDS as readonly unknown[]).includes(o.kind) ? (o.kind as FactKind) : undefined
  if (!kind) codes.push('kind_invalid')
  const words = wordsRefusal(o.words)
  if (words) codes.push(words)
  const certainty = (CERTAINTIES as readonly unknown[]).includes(o.certainty) ? (o.certainty as Certainty) : undefined
  if (!certainty) codes.push('certainty_invalid')
  if (o.owner !== undefined) {
    if (certainty !== 'told') codes.push('owner_only_for_told')
    const r = ownerRefusal(o.owner)
    if (r) codes.push(r)
  }
  if (o.enforcing_place !== undefined && (typeof o.enforcing_place !== 'string' || !o.enforcing_place)) codes.push('place_not_in_model')
  let groups: string[] | undefined
  if (o.user_groups !== undefined) {
    if (kind !== 'sign_in') codes.push('groups_only_for_sign_in')
    if (!Array.isArray(o.user_groups) || o.user_groups.length > GROUPS_MAX || !o.user_groups.every((g) => typeof g === 'string')) codes.push('unknown_group')
    else {
      groups = []
      // A group by its id, or by its name as this turn's group ops leave the groups, so one turn makes both.
      for (const g of o.user_groups as string[]) {
        const found = work.groups.find((x) => fold(x.id) === fold(g)) ?? work.groups.find((x) => foldGroupName(x.name) === foldGroupName(g))
        if (!found) codes.push('unknown_group')
        else if (!groups.some((x) => fold(x) === fold(found.id))) groups.push(found.id)
      }
    }
  }
  if (kind === 'sign_in' && !groups?.length && !codes.includes('unknown_group')) codes.push('sign_in_needs_group')
  let buckets: HopBucket[] | undefined
  if (o.hop_buckets !== undefined) {
    if (kind !== 'transit') codes.push('buckets_only_for_transit')
    if (!Array.isArray(o.hop_buckets) || !o.hop_buckets.every((b) => (HOP_BUCKETS as readonly unknown[]).includes(b))) codes.push('buckets_invalid')
    else buckets = [...new Set(o.hop_buckets as HopBucket[])]
  }
  let elements: string[] | undefined
  if (o.elements !== undefined) {
    if (kind !== 'sign_in') codes.push('elements_only_for_sign_in')
    if (!Array.isArray(o.elements) || !o.elements.length || o.elements.length > FACT_LIST_MAX || !o.elements.every((e) => typeof e === 'string')) codes.push('elements_invalid')
    else if ((o.elements as string[]).some((e) => !work.model.components.has(e))) codes.push('unknown_element')
    else elements = [...new Set(o.elements as string[])]
  }
  if (codes.length) return codes
  return {
    kind: kind!, words: o.words as string, certainty: certainty!,
    ...(o.owner !== undefined ? { owner: o.owner as string } : {}),
    ...(o.enforcing_place !== undefined ? { enforcing_place: o.enforcing_place as string } : {}),
    ...(groups ? { user_groups: groups } : {}),
    ...(buckets ? { hop_buckets: buckets } : {}),
    ...(elements ? { elements } : {}),
  }
}

/**
 * Apply a turn's group and fact ops to the record, over the model as it is now. Never throws for a refusal: it returns
 * the errors, and nothing is applied.
 */
export function applyFactOps(record: InterviewRecord, model: FactModel, input: FactOpsInput): FactOpsResult {
  const errors: FactOpError[] = []
  const err = (where: FactOpError['in'], index: number, ...codes: string[]) => {
    for (const code of codes) if (errors.length < ERRORS_MAX) errors.push({ in: where, index, code })
  }
  const groupOps = input.groups ?? []
  const factOps = input.facts ?? []
  if (!groupOps.length && !factOps.length) return { ok: true, record, created: [], sayBack: [] }
  // A retry of the turn whose ops the record already holds (its commit stopped after the record): applied once, with
  // the ids it made found again.
  if (record.facts_turn === input.turnId) return { ok: true, record, created: createdBy(record, input.turnId, factOps), sayBack: ['facts and groups: already applied'] }

  const work = new Work(record, model, input.newElements ?? new Set())
  const sayBack: string[] = []
  const created: Array<{ index: number; id: string }> = []

  groupOps.forEach((raw, i) => {
    const o = isObj(raw) ? raw : {}
    if (o.op === 'set') {
      const name = wordsRefusal(o.name, NAME_MAX)
      if (name) return err('groups', i, name)
      if (!Array.isArray(o.elements) || !o.elements.length || o.elements.length > FACT_LIST_MAX || !o.elements.every((e) => typeof e === 'string')) {
        return err('groups', i, 'elements_invalid')
      }
      const elements = [...new Set(o.elements as string[])]
      const refused = new Map<string, string[]>()
      for (const e of elements) {
        const r = groupElementRefusal(model, e)
        if (r) refused.set(r, [...(refused.get(r) ?? []), e])
      }
      if (refused.size) {
        for (const [code, ids] of refused) {
          if (errors.length < ERRORS_MAX) errors.push({ in: 'groups', index: i, code, ...(code === 'unknown_element' ? {} : { elements: ids }) })
        }
        return
      }
      const id = groupId(o.name as string)
      const at = work.groups.findIndex((g) => fold(g.id) === fold(id))
      if (at >= 0) {
        const same = work.groups[at]!.elements.length === elements.length && elements.every((e) => work.groups[at]!.elements.includes(e))
        if (same) return
        // A group a fact names never changes under it: a confirmed fact would silently widen or narrow.
        if (work.groupInUse(id)) return err('groups', i, 'group_in_use')
        work.groups[at] = { id, name: o.name as string, elements }
      } else {
        if (work.groups.length >= GROUPS_MAX) return err('groups', i, 'too_many_groups')
        work.groups.push({ id, name: o.name as string, elements })
      }
      sayBack.push(`group ${id} "${short(o.name as string)}": ${listed(namesOf(model, elements))}`)
    } else if (o.op === 'remove') {
      const at = typeof o.id === 'string' ? work.groups.findIndex((g) => fold(g.id) === fold(o.id as string)) : -1
      if (at < 0) return err('groups', i, 'unknown_group')
      if (work.groupInUse(work.groups[at]!.id)) return err('groups', i, 'group_in_use')
      sayBack.push(`group removed: "${short(work.groups[at]!.name)}"`)
      work.groups.splice(at, 1)
    } else err('groups', i, 'op_invalid')
  })
  // Facts read the groups as these ops leave them; a refused group op refuses the facts too.
  if (errors.length) return { ok: false, errors }

  /** A new fact from a statement: its split, what it shows and, with a place and seen, what it carries. */
  const make = (i: number, s: Statement, replaces?: Fact): Fact | null => {
    if (work.facts.filter((f) => f.state !== 'retracted').length >= FACTS_MAX) {
      err('facts', i, 'too_many_facts')
      return null
    }
    const id = factId(input.turnId, i, work.facts.length)
    if (work.fact(id)) {
      err('facts', i, 'fact_id_taken')
      return null
    }
    const sp = work.split(s)
    if ('refusal' in sp) {
      err('facts', i, sp.refusal)
      return null
    }
    const targets = new Set(sp.targets)
    // A part the person named that can't be a target: refused, naming each with why.
    const refused = [...namedPartRefusals(work.model, s, work.groups)].filter(([e]) => !targets.has(e))
    if (refused.length) {
      for (const code of [...new Set(refused.map(([, why]) => why))]) {
        if (errors.length < ERRORS_MAX) errors.push({ in: 'facts', index: i, code, elements: refused.filter(([, why]) => why === code).map(([e]) => e).slice(0, 50) })
      }
      return null
    }
    // A corrected fact's exceptions carry forward, for elements still among the targets.
    const exceptions = (replaces?.exceptions ?? []).filter((e) => targets.has(e.elementId))
    const excepted = new Set(exceptions.map((e) => fold(e.elementId)))
    const fresh = (id: string) => !work.newElements.has(id) && !excepted.has(fold(id))
    const covered = sp.clearly_covered.filter(fresh)
    const shown = covered.length <= SHOWN_MAX ? covered : []
    const f: Fact = {
      id, ...s, state: 'open', confirmed: [], shown, exceptions,
      likely_different: sp.likely_different.filter((x) => !excepted.has(fold(x))),
      ...(replaces ? { replaces: replaces.id } : {}),
    }
    // Carried at once only when every carried name is said back, so the person can name an exception.
    if (s.enforcing_place !== undefined && s.certainty === 'seen' && shown.length) {
      const over = shown.map((e) => work.overlap(f, e)).find((x) => x !== undefined)
      if (over !== undefined) {
        err('facts', i, 'overlaps_fact')
        return null
      }
      f.confirmed = shown.map((elementId) => ({ elementId, how: 'carried' as const }))
    }
    return settleFact(f)
  }

  const sayFact = (f: Fact, sp?: Split) => {
    const lines = [`fact ${f.id} "${short(f.words)}" (${f.kind}, ${f.certainty}${f.owner ? `, from ${shownName(f.owner)}` : ''})`]
    const carried = f.confirmed.filter((c) => c.how === 'carried').map((c) => c.elementId)
    if (carried.length) lines.push(`  carried by its place: ${listed(namesOf(model, carried))}`)
    else if (f.shown.length) lines.push(`  covers: ${listed(namesOf(model, f.shown))}`)
    else if (f.certainty === 'seen' && sp && sp.clearly_covered.length > SHOWN_MAX) lines.push(`  covers ${sp.clearly_covered.length} parts, too many to list: confirm by name, or narrow the fact`)
    if (f.likely_different.length) lines.push(`  likely different: ${listed(namesOf(model, f.likely_different))}`)
    if (f.exceptions.length) lines.push(`  exceptions: ${listed(namesOf(model, f.exceptions.map((e) => e.elementId)))}`)
    if (sp?.buckets) lines.push(`  hops: internal ${sp.buckets.internal.length}, crossing ${sp.buckets.crossing.length}, outside ${sp.buckets.outside.length}`)
    sayBack.push(...lines)
  }

  /**
   * A control the fact's mechanism is: its class (looked up before the lock), its stated fields checked against the
   * class's template, and its name. Where it applies is placed by `refreshControls`, every turn and read.
   */
  const upsertControl = (i: number, o: Obj) => {
    const f = work.fact(o.fact_id)
    if (!f) return err('facts', i, 'unknown_fact')
    if (f.state === 'retracted') return err('facts', i, 'fact_retracted')
    const unusable = notUsable(f)
    if (unusable) return err('facts', i, unusable)
    if (typeof o.key !== 'string' || !CONTROL_KEY.test(o.key)) return err('facts', i, 'control_key_invalid')
    const name = wordsRefusal(o.name, CONTROL_NAME_MAX)
    if (name) return err('facts', i, name)
    const classId = typeof o.class_id === 'string' ? o.class_id : ''
    const cls = input.controlClasses?.get(classId)
    const given = isObj(o.fields) ? o.fields : null
    if (!given) return err('facts', i, 'control_field_type')
    const check = checkControlFields(cls, given)
    if ('refused' in check) return err('facts', i, check.refused)
    // A stated field only: one with no value is left out; a value the record can't hold is refused.
    const fields: Record<string, FieldValue> = {}
    for (const [k, v] of Object.entries(given)) {
      if (!isFieldValue(v)) return err('facts', i, 'control_field_type')
      fields[k] = v
    }
    const existing = (f.controls ?? []).find((c) => fold(c.key) === fold(o.key as string))
    if (existing && existing.pushed !== 'none' && existing.classId !== classId) return err('facts', i, 'control_class_changed')
    // The platform's write merges and never clears: a field dropped from a made control would stay, and be credited.
    if (existing && existing.pushed !== 'none' && Object.keys(existing.fields).some((k) => !Object.hasOwn(fields, k))) return err('facts', i, 'control_field_removed')
    if (!existing && (f.controls ?? []).length >= FACT_CONTROLS_MAX) return err('facts', i, 'too_many_controls')
    const controlClass = { name: cls!.name, ...(typeof cls!.category === 'string' ? { category: cls!.category } : {}) }
    // A supported control whose stated fields changed goes back to created: the save sets them again, and attaches it
    // again only while a countermeasure remains.
    const changed = !!existing && !isDeepStrictEqual(existing.fields, fields)
    const pushed = existing?.pushed === 'supported' && changed ? 'created' : existing?.pushed ?? 'none'
    // An existing control keeps what the save and the platform hold of it: where it is attached, its id, a quarantine.
    const control: FactControl = {
      ...existing, key: o.key, classId, name: o.name as string, class: controlClass, fields, supports: existing?.supports ?? [], pushed,
    }
    work.put({ ...f, controls: [...(f.controls ?? []).filter((c) => c !== existing), control] })
    sayBack.push(`noted: control ${short(o.name as string)} for fact ${f.id}`)
  }

  factOps.forEach((raw, i) => {
    const o = isObj(raw) ? raw : {}
    if (o.op === 'create') {
      const s = statementOf(o, work)
      if (Array.isArray(s)) return err('facts', i, ...s)
      const f = make(i, s)
      if (!f) return
      work.put(f)
      created.push({ index: i, id: f.id })
      const sp = work.split(f)
      sayFact(f, 'refusal' in sp ? undefined : sp)
      return
    }
    if (o.op === 'control.upsert') return upsertControl(i, o)
    if (o.op !== 'confirm' && o.op !== 'except' && o.op !== 'correct' && o.op !== 'retract') return err('facts', i, 'op_invalid')
    const f = work.fact(o.id)
    if (!f) return err('facts', i, 'unknown_fact')
    if (f.state === 'retracted') return err('facts', i, 'fact_retracted')

    if (o.op === 'retract') {
      work.put(retracted(f))
      sayBack.push(`retracted ${f.id} "${short(f.words)}"`)
      return
    }

    if (o.op === 'correct') {
      const s = statementOf(o, work)
      if (Array.isArray(s)) return err('facts', i, ...s)
      // Retracted first, so the new fact's overlap check doesn't meet the one it replaces.
      const before = [...work.facts]
      work.put(retracted(f))
      const next = make(i, s, f)
      if (!next) {
        work.facts = before
        return
      }
      work.put(next)
      created.push({ index: i, id: next.id })
      sayBack.push(`corrected ${f.id} "${short(f.words)}": now ${next.id}`)
      const sp = work.split(next)
      sayFact(next, 'refusal' in sp ? undefined : sp)
      return
    }

    const excepted = new Set(f.exceptions.map((e) => fold(e.elementId)))

    if (o.op === 'except') {
      if (typeof o.element !== 'string' || !o.element) return err('facts', i, 'unknown_element')
      const element = o.element
      // A stated difference is always taken for an element the fact names, even once the split can't place it (its
      // place gone, a flow removed); otherwise for a current target.
      const named = [...f.confirmed.map((c) => c.elementId), ...f.likely_different].some((x) => fold(x) === fold(element))
      if (!named) {
        if (!model.components.has(element) && !model.flows.has(element)) return err('facts', i, 'unknown_element')
        const now = work.split(f)
        if ('refusal' in now || !now.targets.includes(element)) return err('facts', i, 'element_not_in_scope')
      }
      const words = wordsRefusal(o.words)
      if (words) return err('facts', i, words)
      const others = f.exceptions.filter((e) => fold(e.elementId) !== fold(element))
      // An exception said again keeps its first turn: the element's value from it stays the same answer, rewritten.
      const turn = f.exceptions.find((e) => fold(e.elementId) === fold(element))?.turn ?? input.turnId
      work.put({
        ...f,
        exceptions: [{ elementId: element, words: o.words as string, turn }, ...others],
        confirmed: f.confirmed.filter((c) => fold(c.elementId) !== fold(element)),
        likely_different: f.likely_different.filter((x) => fold(x) !== fold(element)),
      })
      sayBack.push(`exception to ${f.id} "${short(f.words)}": ${factElementName(model, element)}`)
      return
    }

    // confirm
    const unusable = notUsable(f)
    if (unusable) return err('facts', i, unusable)
    const sp = work.split(f)
    if ('refusal' in sp) return err('facts', i, sp.refusal)
    const targets = new Set(sp.targets)
    const bulk = o.clearly_covered === true
    const named = o.elements === undefined ? [] : o.elements
    if (o.clearly_covered !== undefined && o.clearly_covered !== true) return err('facts', i, 'confirm_invalid')
    if (!Array.isArray(named) || named.length > FACT_LIST_MAX || !named.every((e) => typeof e === 'string')) return err('facts', i, 'confirm_invalid')
    if (!bulk && !named.length) return err('facts', i, 'confirm_invalid')
    const confirmed = new Map(f.confirmed.map((c) => [fold(c.elementId), c]))
    const codes: string[] = []
    for (const e of named as string[]) {
      if (!model.components.has(e) && !model.flows.has(e)) codes.push('unknown_element')
      else if (!targets.has(e)) codes.push('element_not_in_scope')
      else if (excepted.has(fold(e))) codes.push('element_excepted')
      else if (work.overlap(f, e) !== undefined) codes.push('overlaps_fact')
      else confirmed.set(fold(e), { elementId: e, how: 'named' })
    }
    if (codes.length) return err('facts', i, ...new Set(codes))
    const skipped: string[] = []
    if (bulk) {
      // Counted as a say-back lists them: without the exceptions and this turn's new elements.
      const listable = sp.clearly_covered.filter((e) => !excepted.has(fold(e)) && !work.newElements.has(e))
      // Over the say-back's limit nothing was shown in full, so a bare "yes" confirms nothing.
      const tooMany = listable.length > SHOWN_MAX
      if (tooMany) sayBack.push(`  ${listable.length} parts, too many for a bare yes: name them, or narrow the fact`)
      const shown = new Set(f.shown.map(fold))
      // A likely-different element is confirmed only by name, even when it is still in `shown`.
      const different = new Set(f.likely_different.map(fold))
      for (const e of tooMany ? [] : listable) {
        if (!shown.has(fold(e)) || different.has(fold(e)) || confirmed.has(fold(e))) continue
        if (work.overlap(f, e) !== undefined) skipped.push(e)
        else confirmed.set(fold(e), { elementId: e, how: 'bulk' })
      }
    }
    const added = [...confirmed.values()].filter((c) => !f.confirmed.some((x) => fold(x.elementId) === fold(c.elementId) && x.how === c.how))
    const nowConfirmed = new Set(confirmed.keys())
    work.put({ ...f, confirmed: [...confirmed.values()], likely_different: f.likely_different.filter((x) => !nowConfirmed.has(fold(x))) })
    sayBack.push(`confirmed ${f.id} "${short(f.words)}": ${added.length ? listed(namesOf(model, added.map((c) => c.elementId))) : 'nothing new'}`)
    if (skipped.length) sayBack.push(`  skipped, another fact covers them: ${listed(namesOf(model, skipped))}`)
  })
  if (errors.length) return { ok: false, errors }

  const next: InterviewRecord = { ...record, facts_turn: input.turnId }
  if (work.facts.length) next.facts = work.facts
  else delete next.facts
  if (work.groups.length) next.groups = work.groups
  else delete next.groups
  return { ok: true, record: next, created, sayBack }
}

/**
 * Each live fact's controls placed again over the model and the fact as they are now: a control supports only the
 * elements its fact still confirms (never one excepted, likely different or deleted since), and one upserted before
 * its fact was confirmed is placed once it is. A retracted fact's controls stay as they were: the save withdraws them.
 */
export function refreshControls(record: InterviewRecord, model: FactModel): InterviewRecord {
  let changed = false
  const facts = (record.facts ?? []).map((f) => {
    if (f.state === 'retracted' || !f.controls?.length) return f
    let moved = false
    const controls = f.controls.map((c) => {
      const placed = place({ fact: f, controlClass: c.class, model, groups: record.groups ?? [], facts: record.facts ?? [] })
      const supports = 'elements' in placed ? [...placed.elements].sort() : []
      const before = [...c.supports].sort()
      if (supports.length === before.length && supports.every((x, i) => x === before[i])) return c
      moved = true
      // An attached control whose places changed goes back to created: the save attaches the new and detaches the gone.
      return { ...c, supports, ...(c.pushed === 'supported' ? { pushed: 'created' as const } : {}) }
    })
    if (!moved) return f
    changed = true
    return { ...f, controls }
  })
  return changed ? { ...record, facts } : record
}

/**
 * The carried confirmations re-checked against the model now: one whose element the split no longer clearly covers
 * moves to likely different, with a say-back line. A fact whose place is gone is demoted: everything it carried is
 * likely different, and it fills nothing until the person restates it. Named and bulk confirmations stay. A model that
 * can't be read exactly changes nothing.
 */
export function recheckCarried(record: InterviewRecord, model: FactModel): { record: InterviewRecord; sayBack: string[] } {
  // A model not read exactly covers nothing: nothing is taken away on it, as no placement is reset on it.
  if (model.unreadable) return { record, sayBack: [] }
  const sayBack: string[] = []
  let changed = false
  const facts = (record.facts ?? []).map((f) => {
    const carried = f.confirmed.filter((c) => c.how === 'carried')
    if (f.state === 'retracted') return f
    const sp = split(model, f, record.groups ?? [])
    const placeGone = 'refusal' in sp && sp.refusal === 'place_not_in_model'
    if (placeGone && f.state !== 'demoted') {
      changed = true
      const lost = carried.map((c) => c.elementId)
      const gone = new Set(lost.map(fold))
      sayBack.push(`demoted ${f.id} "${short(f.words)}": its enforcing place is gone`)
      return settleFact({
        ...f, state: 'demoted',
        confirmed: f.confirmed.filter((c) => !gone.has(fold(c.elementId))),
        shown: f.shown.filter((x) => !gone.has(fold(x))),
        likely_different: [...f.likely_different, ...lost],
      })
    }
    if (!carried.length) return f
    const still = 'refusal' in sp ? new Set<string>() : new Set(sp.clearly_covered)
    const lost = carried.filter((c) => !still.has(c.elementId)).map((c) => c.elementId)
    if (!lost.length) return f
    changed = true
    const gone = new Set(lost.map(fold))
    sayBack.push(`no longer carried by ${f.id} "${short(f.words)}": ${listed(namesOf(model, lost))}`)
    return settleFact({
      ...f,
      confirmed: f.confirmed.filter((c) => !gone.has(fold(c.elementId))),
      shown: f.shown.filter((x) => !gone.has(fold(x))),
      likely_different: [...f.likely_different, ...lost],
    })
  })
  return changed ? { record: { ...record, facts }, sayBack } : { record, sayBack }
}
