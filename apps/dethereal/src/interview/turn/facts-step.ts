/**
 * The turn's shared-facts step, under its lock, after the change set and the server's clears: the group and fact ops,
 * the carried re-check, the fills and their clears, and the told facts' open questions, all over the model as the
 * change set leaves it. A refused op refuses the whole turn.
 */
import type { InterviewRecord } from '../record/schema.js'
import type { InterviewTx } from '../record/transaction.js'
import { translateId } from '../record/remap.js'
import { MODEL_FILE_MAX } from '../changes/index.js'
import { factModel } from '../facts/model-view.js'
import { applyFactOps, factElementName, type ControlClasses } from '../facts/ops.js'
import { toldEntries } from '../facts/fill.js'
import { reconcileFacts } from '../facts/reconcile.js'
import { split } from '../facts/split.js'
import { keptPlaces, placementRefusal, placesOf } from '../facts/weakest.js'
import { dataItemFloor, floorIsFixed, SENSITIVITY_SCALE, sensitivityRank, type ClassTemplates } from '../../utils/gates.js'
import { fold, isObj, shownName, type Obj } from '../util.js'
import { modelElementKeys, stagedJson } from './clears.js'

export interface FactsStep {
  record: InterviewRecord
  sayBack: string[]
  /** The facts this turn's `create` and `correct` ops made, by the op's index */
  created: Array<{ index: number; id: string }>
  unpushed: Array<{ element: string; class: 'attributes' }>
  /** `asked` entries for the told facts' fields */
  asked: unknown[]
  /** The sidecar's `open_questions` with the server's entries recomputed; undefined when unchanged */
  openQuestions?: unknown[]
  /** The sidecar's `conflicts` with the server's below-floor entries recomputed; undefined when unchanged */
  conflicts?: unknown[]
}

/** The reason that marks the server's own conflict entries: a data item's sensitivity below its class's floor. */
export const BELOW_FLOOR = 'below_class_floor'


const flowList = (file: unknown): unknown[] => (Array.isArray(file) ? file : isObj(file) && Array.isArray(file.dataFlows) ? file.dataFlows : [])
const itemList = (file: unknown): unknown[] => (Array.isArray(file) ? file : isObj(file) && Array.isArray(file.dataItems) ? file.dataItems : [])

/** The model as this turn's change set leaves it, as the facts read it; null when a model file can't be read. */
export async function stagedFactModel(tx: InterviewTx): Promise<ReturnType<typeof factModel> | null> {
  const structureFile = await stagedJson(tx, 'structure.json')
  const flowsFile = await stagedJson(tx, 'dataflows.json')
  const itemsFile = await stagedJson(tx, 'data-items.json')
  if (!structureFile || !flowsFile || !itemsFile) return null
  return factModel(structureFile.value, flowList(flowsFile.value), undefined, itemList(itemsFile.value))
}

/** The ops with the element ids they name translated through the record's ids, as the change set's are. */
function translated(ops: unknown[] | undefined, tr: (id: unknown) => unknown): unknown[] | undefined {
  return ops?.map((op) => {
    if (!isObj(op)) return op
    const out: Obj = { ...op }
    for (const k of ['element', 'enforcing_place'] as const) if (k in out) out[k] = tr(out[k])
    if (Array.isArray(out.elements)) out.elements = out.elements.map(tr)
    return out
  })
}

/**
 * The fields the person declined, or an open conflict covers, as the sidecar holds them: by element id, through the
 * sidecar's element keys (`<kind>:<name>`); a key that names more than one element blocks none of them.
 */
export function blockedFields(sidecar: Obj | null | undefined, idsOf: ReadonlyMap<string, readonly string[]>): (elementId: string, key: string) => boolean {
  const blocked = new Set<string>()
  for (const [list, open] of [['declined', false], ['conflicts', true]] as const) {
    const entries = sidecar?.[list]
    if (!Array.isArray(entries)) continue
    for (const e of entries) {
      if (!isObj(e) || typeof e.element !== 'string' || typeof e.field !== 'string') continue
      if (open && e.status !== 'open') continue
      const named = idsOf.get(e.element)
      if (named?.length === 1) blocked.add(`${fold(named[0]!)}\u0000${e.field}`)
    }
  }
  return (elementId, key) => blocked.has(`${fold(elementId)}\u0000${key}`)
}

const listed = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', '))

/** What a refusal's detail may hold (the turn drops any other): names that don't fit it are left to the error's `elements`. */
const DETAIL_SAFE = /^[A-Za-z0-9_ ,;:'().]{1,600}$/
const PEOPLE_CATEGORY_WORDS = 'External Actors, User Devices or Client Devices'

/** A group refusal's one sentence, about the elements named: what keeps them out of a group, and what to do. */
export function groupRefusalDetail(code: string, names: readonly string[]): string | undefined {
  const one = names.length === 1
  const sentence = (who: string) => {
    if (code === 'group_element_unclassed') {
      return one
        ? `${who} has no class: in this same turn, before the groups op, send a class.set giving it a class of its type whose category is ${PEOPLE_CATEGORY_WORDS}, such as End User`
        : `${who} have no class: in this same turn, before the groups op, send a class.set for each, giving it a class of its type whose category is ${PEOPLE_CATEGORY_WORDS}, such as End User`
    }
    if (code === 'group_element_service') return `${who} ${one ? 'is an outside service by its' : 'are outside services by their'} class: a group holds people or their devices only, so leave ${one ? 'it' : 'them'} out of the group`
    if (code === 'group_element_not_people') return `${who} ${one ? 'is' : 'are'} not people or their devices by ${one ? 'its' : 'their'} class: leave ${one ? 'it' : 'them'} out of the group, or correct the class if it is wrong`
    return undefined
  }
  return withNames(names, sentence)
}

/** The sentence about the elements by name when their names fit a detail, else about "the elements listed". */
function withNames(names: readonly string[], sentence: (who: string) => string | undefined): string | undefined {
  const named = sentence(names.length > 1 ? `${listed(names.slice(0, -1))} and ${names[names.length - 1]}` : names[0] ?? '')
  if (named && DETAIL_SAFE.test(named)) return named
  return sentence(names.length === 1 ? 'The element listed' : 'The elements listed')
}

/** A sign-in fact's refusal of the parts it names, in one sentence: why it can't cover them, and what to do. */
export function namedPartRefusalDetail(code: string, names: readonly string[]): string | undefined {
  const one = names.length === 1
  return withNames(names, (who) => {
    // With no named part left the fact is not sent: without its parts it would cover another scope.
    const without = `send the fact without ${one ? 'it' : 'them'}, and not at all if no part it names is left`
    if (code === 'element_outside') return `${who} ${one ? 'is' : 'are'} outside the system, so the fact can't cover ${one ? 'it' : 'them'}: ${without}`
    if (code === 'element_store') return `${who} ${one ? 'is a store' : 'are stores'}: the fact covers the processes people sign in to, so ${without}`
    if (code === 'element_not_reached') return `No drawn flow reaches ${who} from the group's elements: ask the person how those people get there`
    if (code === 'element_unclassed') return `${who} ${one ? 'has' : 'have'} no class: propose one, and on a yes send its class.set in the fact's turn, before it`
    return undefined
  })
}

export async function factsStep(
  tx: InterviewTx,
  record: InterviewRecord,
  beforeIds: ReadonlySet<string>,
  input: { turn_id: string; facts?: unknown; groups?: unknown; placements?: unknown; read_back?: boolean; ends_part?: number; signs_off?: boolean; controlClasses?: ControlClasses },
  sidecar: Obj | null,
  /** The platform's class cache, so a floor reads as the gates read it, and a class's category the files lack is known */
  classes?: Pick<ClassTemplates, 'templates' | 'modules' | 'categories'>,
): Promise<FactsStep | { refusal: string; errors?: Array<{ index?: number; code: string; detail?: string; elements?: string[] }> }> {
  const structureFile = await stagedJson(tx, 'structure.json')
  const flowsFile = await stagedJson(tx, 'dataflows.json')
  const itemsFile = await stagedJson(tx, 'data-items.json')
  if (!structureFile || !flowsFile || !itemsFile) return { refusal: 'file_unreadable' }
  const structure = structureFile.value
  const flows = flowList(flowsFile.value)
  const items = itemList(itemsFile.value)
  const model = factModel(structure, flows, undefined, items, classes?.categories)
  const keys = modelElementKeys(structure, flows, [...model.dataItems.values()].map((d) => ({ id: d.id, name: d.name })))
  if (!keys) return { refusal: 'file_unreadable' }
  const ids = new Set<string>([...model.components.keys(), ...model.flows.keys(), ...model.boundaries.keys(), ...model.dataItems.keys()])
  const tr = (id: unknown) => (typeof id === 'string' ? translateId(record, id, ids) ?? id : id)
  const newElements = new Set([...ids].filter((id) => !beforeIds.has(id)))
  const nameOf = (id: string) => factElementName(model, id)

  const ops = applyFactOps(record, model, {
    turnId: input.turn_id,
    facts: translated(Array.isArray(input.facts) ? input.facts : undefined, tr),
    groups: translated(Array.isArray(input.groups) ? input.groups : undefined, tr),
    newElements,
    ...(input.controlClasses ? { controlClasses: input.controlClasses } : {}),
  })
  if (!ops.ok) {
    const sentOps = { groups: Array.isArray(input.groups) ? input.groups : [], facts: Array.isArray(input.facts) ? input.facts : [] }
    return {
      refusal: 'fact_op_refused',
      errors: ops.errors.map((e) => {
        if (!e.elements?.length) return { index: e.index, code: `${e.in}:${e.code}` }
        // The elements as the turn sent them, and named, so the caller can fix the very ones refused.
        const op = sentOps[e.in][e.index]
        const sent = isObj(op) && Array.isArray(op.elements) ? op.elements : []
        const elements = [...new Set(sent.filter((x): x is string => typeof x === 'string' && e.elements!.includes(tr(x) as string)))]
        const detail = (e.in === 'groups' ? groupRefusalDetail : namedPartRefusalDetail)(e.code, e.elements.map(nameOf))
        return { index: e.index, code: `${e.in}:${e.code}`, elements, ...(detail ? { detail } : {}) }
      }),
    }
  }
  const sayBack = [...ops.sayBack]
  let next = ops.record

  // The placements the person confirmed this turn, each over the places they were shown.
  const placementOps = Array.isArray(input.placements) ? input.placements : []
  const placementErrors: Array<{ index?: number; code: string; detail?: string }> = []
  const confirmed: Record<string, { places: string[] }> = { ...(next.placements ?? {}) }
  placementOps.forEach((raw, i) => {
    const o = isObj(raw) ? raw : {}
    const item = typeof o.data_item === 'string' ? (tr(o.data_item) as string) : ''
    const shown = Array.isArray(o.places) && o.places.every((p) => typeof p === 'string') ? (o.places as string[]).map((p) => tr(p) as string) : null
    if (!shown || o.complete !== true) return void placementErrors.push({ index: i, code: 'placements:placement_invalid' })
    const refused = placementRefusal(model, item, shown)
    if (refused) {
      // What differs from what the person was shown, by name: shown again and asked again, never extended silently.
      const said = [
        ...(refused.added ? [`not shown: ${listed(refused.added.map(nameOf))}`] : []),
        ...(refused.gone ? [`no longer a place: ${listed(refused.gone.map(nameOf))}`] : []),
      ]
      return void placementErrors.push({ index: i, code: `placements:${refused.code}`, ...(said.length ? { detail: said.join('; ') } : {}) })
    }
    const places = placesOf(model, item)!
    confirmed[item] = { places }
    const n = keptPlaces(places)
    sayBack.push(`placement confirmed: ${shownName(model.dataItems.get(item)?.name || item)} (${n} place${n === 1 ? '' : 's'})`)
  })
  if (placementErrors.length) return { refusal: 'fact_op_refused', errors: placementErrors.slice(0, 20) }
  if (placementOps.length) next = { ...next, placements: confirmed, facts_turn: input.turn_id }

  // The fields the person declined, or an open conflict covers, are blocked as the sidecar holds them after this turn.
  const rc = await reconcileFacts(tx, next, model, blockedFields(sidecar, keys.idsOf), classes)
  next = rc.record
  const { fills: fo, weakest: wo, declined, weakestAt } = rc
  sayBack.push(...rc.sayBack)
  for (const v of rc.voided) sayBack.push(`class changed: ${listed([nameOf(v.elementId)])}: ${v.fields.length} answered value${v.fields.length === 1 ? '' : 's'} cleared, asked again`)
  for (const item of rc.reset) sayBack.push(`placement no longer complete: ${shownName(model.dataItems.get(item)?.name || item)} (its places changed): asked again`)
  // What a fill left alone is said only in a turn that changed facts or groups: every turn recomputes them.
  const byValue = new Map<string, string[]>()
  for (const w of fo.written) byValue.set(`${w.key} ← ${w.value}`, [...(byValue.get(`${w.key} ← ${w.value}`) ?? []), nameOf(w.elementId)])
  for (const [what, names] of byValue) sayBack.push(`filled: ${what.replace(' ← ', ' × ' + listed(names) + ' ← ')}`)
  if (fo.cleared.length) sayBack.push(`cleared: ${listed(fo.cleared.map((c) => `${c.key} × ${nameOf(c.elementId)}`))} (no longer what a fact says)`)
  const changedFacts = (Array.isArray(input.facts) && input.facts.length > 0) || (Array.isArray(input.groups) && input.groups.length > 0)
  if (changedFacts && fo.kept.length) sayBack.push(`kept: ${listed(fo.kept.map((k) => `${k.key} × ${nameOf(k.elementId)}`))} (already answered)`)
  if (changedFacts && declined.length) sayBack.push(`declined: ${listed(declined.map((k) => `${k.key} × ${nameOf(k.elementId)}`))} (not filled)`)
  if (fo.more) sayBack.push(`${fo.more} more to fill at the next turn`)
  const unreadable = [...fo.unreadable, ...wo.unreadable]
  if (unreadable.length) sayBack.push(`not filled: ${listed(unreadable.map((u) => `${u.key} × ${nameOf(u.elementId)}`))} (its attribute file can't be read: never written over)`)

  // The data items' class fields from the weakest copy: one line per item that changed, saying what holds everywhere,
  // or where its weakest copy is.
  const itemName = (id: string) => shownName(model.dataItems.get(id)?.name || id)
  const placeName = (id: string) => shownName(model.components.get(id)?.name || (model.flows.has(id) ? 'a flow' : id))
  for (const item of new Set([...wo.written, ...wo.cleared].map((w) => w.elementId))) {
    const held = wo.written.filter((w) => w.elementId === item).map((w) => w.key)
    const at = weakestAt.get(item)
    sayBack.push(held.length
      ? `${itemName(item)}: ${listed(held)} hold in every place it is kept`
      : `${itemName(item)}: weakest copy${at ? ` in ${placeName(at)}` : ''}, not shown to hold there`)
  }

  // The told facts' open questions, recomputed: the server's entries are the ones with a `fact`.
  const current = Array.isArray(sidecar?.open_questions) ? (sidecar!.open_questions as unknown[]) : []
  const theirs = current.filter((e) => !(isObj(e) && typeof e.fact === 'string'))
  const keyOf = (id: string) => {
    const key = keys.keyOf.get(id)
    return key && keys.idsOf.get(key)?.length === 1 ? key : null
  }
  const hasValue = (el: string, key: string) => {
    const v = Object.entries(next.values).find(([k]) => fold(k) === fold(el))?.[1]?.[key]
    return !!v && (v.sha256 !== undefined || (v.value !== null && v.value !== undefined))
  }
  const clearlyCovered = (factId: string) => {
    const f = next.facts?.find((x) => x.id === factId)
    if (!f) return []
    const sp = split(model, f, next.groups ?? [])
    return 'refusal' in sp ? [] : sp.clearly_covered
  }
  const told = toldEntries(next, clearlyCovered, hasValue, keyOf)
  const merged = [...theirs, ...told]
  const openQuestions = JSON.stringify(merged) === JSON.stringify(current) ? undefined : merged
  if (told.length && openQuestions) sayBack.push(`still open, as ${listed([...new Set(told.map((t) => t.role))])} told it: ${told.length} question${told.length === 1 ? '' : 's'}`)
  const asked = told.filter((t) => t.field !== undefined).map((t) => ({ element: t.element, field: t.field }))

  // A data item's stated sensitivity below a fixed floor (a stock class's, or a flag's): an open conflict, the server's
  // own, rewritten at a read-back, when the person can act on it; other turns leave the list as it is. A floor from the
  // class-name rule alone is Gate 3's waiver question, not a conflict.
  const templates = classes?.templates ?? new Map()
  const conflictsNow = Array.isArray(sidecar?.conflicts) ? (sidecar!.conflicts as unknown[]) : []
  const readBack = input.read_back === true || input.ends_part !== undefined || input.signs_off === true
  const agentConflicts = conflictsNow.filter((e) => !(isObj(e) && e.reason === BELOW_FLOOR))
  const floorConflicts: unknown[] = []
  for (const raw of items) {
    if (!isObj(raw) || typeof raw.id !== 'string') continue
    const rank = sensitivityRank(raw.sensitivity)
    const floor = dataItemFloor(raw as never, templates, classes?.modules)
    if (rank < 0 || rank >= floor || !floorIsFixed(raw as never, templates, classes?.modules)) continue
    const element = keyOf(raw.id)
    if (!element) continue
    floorConflicts.push({ element, field: 'sensitivity', status: 'open', reason: BELOW_FLOOR, floor: SENSITIVITY_SCALE[floor] })
  }
  const conflictsNext = [...agentConflicts, ...floorConflicts]
  const conflicts = !readBack || JSON.stringify(conflictsNext) === JSON.stringify(conflictsNow) ? undefined : conflictsNext
  if (floorConflicts.length && conflicts) sayBack.push(`below its class's floor: ${floorConflicts.length} data item${floorConflicts.length === 1 ? '' : 's'}, asked as a conflict`)

  return {
    record: next, sayBack, created: ops.created, unpushed: [...fo.unpushed, ...wo.unpushed, ...rc.voided.map((v) => ({ element: `${v.kind}:${v.elementId}`, class: 'attributes' as const }))], asked,
    ...(openQuestions ? { openQuestions } : {}), ...(conflicts ? { conflicts } : {}),
  }
}
