/**
 * The interim fill: a confirmed shared fact fills the floor key its kind answers, on the elements it was confirmed for,
 * until the class check answers fields one by one.
 *
 * A fill is written only:
 * - from a seen fact that is open or confirmed, not quarantined;
 * - on an element confirmed for it (carried, bulk or by name), of the kind its row names;
 * - when the fact's words read as a plain statement of one mechanism the key's vocabulary knows; the value written is
 *   that mechanism's canonical form, never the words, which the gates' readers would take at their word;
 * - where no higher source holds the field, the person has not declined it, and no conflict over it is open;
 * - where no other fact would fill the same field.
 *
 * An exception is the person's own words about one element: when they read the same way, they are that element's
 * value, as the person's answer.
 *
 * The fills are computed afresh at every turn and read, and the record is reconciled with them: a value a fill no
 * longer justifies is cleared, so a retraction, a demotion, an exception, an un-carry, a deleted confirmation or a
 * changed sign-in coverage needs no trigger of its own.
 */
import { conceptRowsFor, type ConceptRow } from '../coverage-table/concept-rows.js'
import { factCovers, FILLER_WORDS, normaliseFactWords, phrasesIn, statementWords } from '../coverage-table/types.js'
import { classKey } from '../../utils/class-key.js'
import type { ClassTemplates } from '../../utils/gates.js'
import type { FactKind, FieldValue, InterviewRecord, RecordValue } from '../record/schema.js'
import type { InterviewTx } from '../record/transaction.js'
import { attributeFile, attributeFileThere, CLEARED_BASIS, clearHeld, stagedSeeds, stageField, type ModelElement } from '../turn/clears.js'
import { bumpGen, fieldAt as at, fold, hashOf, holds } from '../util.js'
import { signInCoverage } from './groups.js'
import type { FactModel } from './model-view.js'

/**
 * The floor key each fact kind fills, and on what: only with a plain statement of absence ("no TLS"), the insecure
 * value the gates' floor readers take as a negation. A mechanism's value goes to the class fields that carry it.
 */
const ROWS: Readonly<Partial<Record<FactKind, { key: string; on: 'process' | 'flow' | 'store' }>>> = {
  sign_in: { key: 'authentication_type', on: 'process' },
  transit: { key: 'encryption_in_transit', on: 'flow' },
  at_rest: { key: 'encryption_at_rest', on: 'store' },
}

/** The floor key a fact of this kind fills, or null. */
export const factFloorKey = (kind: FactKind): string | null => ROWS[kind]?.key ?? null

/**
 * An element's concept rows: those of its class, by the class's module and name (the class cache's word over the
 * model file's), each only while the cached class declares its field, and the transit rule where the class asks it as
 * a choice (`conceptRowsFor`). An element with no class, or a class no row names, has none.
 */
export function conceptRowsOf(model: FactModel, cache?: Pick<ClassTemplates, 'templates' | 'modules'>): (elementId: string) => readonly ConceptRow[] {
  return (elementId) => {
    const classId = model.components.get(elementId)?.classId ?? model.flows.get(elementId)?.classId
    if (!classId) return []
    const cls = model.classes.get(classId)
    const key = classKey({ id: classId, name: cls?.name ?? null, module: { name: cls?.module ?? null } }, {
      name: (id) => cache?.templates.get(id)?.name,
      module: (id) => cache?.modules?.get(id)?.name,
    })
    return conceptRowsFor(key, cache?.templates.get(classId))
  }
}

/**
 * The value a plain statement of absence writes ("no login", "no TLS", "unencrypted"): the insecure one, which the
 * gates' readers take as a negation. Filling it can never be wrongly secure.
 */
const NONE = 'none'
/** A negator followed straight by punctuation: an answer to a question, not part of a statement of absence. */
const NEGATOR_THEN_MARK = /(^|[^\p{L}])(no|not|without)\s*[^\p{L}\p{N}\s]/iu

/** Each key's mechanisms: the phrases that name one, and the canonical value written for it. */
const VOCABULARY: Readonly<Record<string, ReadonlyArray<{ phrases: readonly string[]; value: string }>>> = {
  encryption_in_transit: [
    { phrases: ['no tls', 'no encryption', 'unencrypted', 'not encrypted', 'plain http', 'cleartext', 'plaintext'], value: NONE },
    { phrases: ['mtls', 'mutual tls'], value: 'mTLS' },
    { phrases: ['tls', 'https', 'tls 1.2', 'tls 1.3', 'tls 1.2 or later', 'tls 1.2 and up'], value: 'TLS' },
  ],
  encryption_at_rest: [
    { phrases: ['no encryption', 'unencrypted', 'not encrypted', 'not encrypted at rest', 'plaintext'], value: NONE },
    { phrases: ['kms', 'encrypted with kms', 'kms encrypted', 'kms keys', 'kms managed keys'], value: 'encrypted (KMS)' },
    { phrases: ['aes 256', 'aes256', 'encrypted with aes 256'], value: 'encrypted (AES-256)' },
    { phrases: ['encrypted at rest', 'encrypted'], value: 'encrypted' },
  ],
  authentication_type: [
    { phrases: ['no login', 'no logins', 'no authentication', 'no auth', 'no sign in', 'without a login', 'without login', 'anonymous', 'anonymously'], value: NONE },
    { phrases: ['entra', 'entra id', 'azure ad', 'microsoft entra'], value: 'SSO (Entra ID)' },
    { phrases: ['okta'], value: 'SSO (Okta)' },
    { phrases: ['google sign in', 'google workspace', 'google login'], value: 'SSO (Google)' },
    { phrases: ['single sign on', 'sso'], value: 'SSO' },
    { phrases: ['oidc', 'openid connect'], value: 'OIDC' },
    { phrases: ['saml'], value: 'SAML' },
    { phrases: ['passkeys', 'passkey'], value: 'passkeys' },
    { phrases: ['username and password', 'passwords', 'password'], value: 'password' },
  ],
}

/**
 * Words that name what a fact is about, by kind: they may stand beside the mechanism. Anything else — a negation, a
 * hedge, a tense, a scope such as "only at the edge", another language — leaves the field to a question.
 */
const SCOPE_WORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  authentication_type: new Set(['sign', 'signs', 'in', 'into', 'log', 'logs', 'login', 'logins', 'single', 'on', 'their', 'account', 'accounts']),
  encryption_in_transit: new Set(['traffic', 'services', 'service', 'hops', 'calls', 'connections', 'requests', 'encrypted', 'with', 'over', 'or', 'later', 'and', 'up']),
  encryption_at_rest: new Set(['data', 'databases', 'database', 'stores', 'store', 'storage', 'disks', 'disk', 'buckets', 'bucket', 'at', 'rest', 'keys', 'managed']),
}

/**
 * Same-key mechanisms where one's phrase holds the other's ("encrypted with kms" holds "encrypted"): the shorter is no
 * second mechanism where it is named only inside the longer. Named on its own beside it ("TLS or mTLS"), it is.
 */
const SUBSUMED: Readonly<Record<string, ReadonlyArray<[string, string]>>> = {
  encryption_in_transit: [['mTLS', 'TLS']],
  encryption_at_rest: [['encrypted (KMS)', 'encrypted'], ['encrypted (AES-256)', 'encrypted']],
}
/** The generic named beside the provider that gives it ("SSO through Entra"): one mechanism, the provider's. */
const GENERIC_BESIDE: Readonly<Record<string, ReadonlyArray<[string, string]>>> = {
  authentication_type: [['SSO (Entra ID)', 'SSO'], ['SSO (Okta)', 'SSO'], ['SSO (Google)', 'SSO']],
}

/** The words a transit fact's hops may be named by. */
const BUCKET_WORDS: Readonly<Record<string, readonly string[]>> = {
  internal: ['internal', 'inside'],
  crossing: ['between', 'zones', 'boundaries', 'across'],
  outside: ['external', 'outside', 'public', 'internet'],
}

/**
 * The words a fact itself may be named by beside its mechanism: a sign-in fact's user groups' names, a transit fact's
 * hops. A statement naming a group or a hop the fact is not about reads as no statement of it.
 */
function factScopeWords(record: InterviewRecord, f: { kind: FactKind; user_groups?: readonly string[]; hop_buckets?: readonly string[] }): Set<string> {
  const out = new Set<string>()
  if (f.kind === 'sign_in') {
    for (const g of record.groups ?? []) {
      if (!(f.user_groups ?? []).some((id) => fold(id) === fold(g.id))) continue
      for (const w of normaliseFactWords(g.name).split(' ')) if (w) out.add(w)
    }
  }
  if (f.kind === 'transit') for (const b of f.hop_buckets ?? []) for (const w of BUCKET_WORDS[b] ?? []) out.add(w)
  return out
}

/**
 * The canonical value a key takes from a statement, or null: the words must be a plain statement, name exactly one
 * mechanism of the key's vocabulary (one named inside another counts once), and hold nothing else but filler, the
 * key's scope words, `also` (the fact's own groups or hops), and `name`, an exception's element's name, taken only
 * whole: its words never supply the mechanism, and never stand alone.
 */
export function readFillValue(key: string, words: string, also: ReadonlySet<string> = new Set(), name?: string): string | null {
  const vocabulary = VOCABULARY[key]
  if (!vocabulary) return null
  const said = statementWords(words)
  if (!said) return null
  // The element's whole name, wherever it stands, is blanked out: what it says is its name, not the mechanism.
  const read = [...said]
  const named = new Array<boolean>(read.length).fill(false)
  const nameRun = name ? normaliseFactWords(name).split(' ').filter(Boolean) : []
  if (nameRun.length) {
    for (let i = 0; i + nameRun.length <= read.length; i++) {
      if (!nameRun.every((w, j) => read[i + j] === w)) continue
      for (let j = 0; j < nameRun.length; j++) {
        named[i + j] = true
        read[i + j] = '\u0000'
      }
    }
  }
  // Each mechanism found, with the words its phrases cover.
  const found = new Map<string, boolean[]>()
  for (const m of vocabulary) {
    const r = phrasesIn(read, m.phrases)
    if (r.found.length) found.set(m.value, r.covered)
  }
  // A mechanism named only inside another ("mutual TLS" holds "TLS") is not a second one; named on its own, it is.
  for (const [more, less] of SUBSUMED[key] ?? []) {
    const outer = found.get(more)
    const inner = found.get(less)
    if (outer && inner && inner.every((c, i) => !c || outer[i])) found.delete(less)
  }
  // A mechanism named only inside a statement of its absence ("no TLS") is the absence, not a second mechanism.
  const absent = found.get(NONE)
  if (absent) for (const [value, c] of [...found]) if (value !== NONE && c.every((x, i) => !x || absent[i])) found.delete(value)
  for (const [specific, generic] of GENERIC_BESIDE[key] ?? []) if (found.has(specific) && found.has(generic)) {
    const c = found.get(specific)!.map((x, i) => x || found.get(generic)![i]!)
    found.delete(generic)
    found.set(specific, c)
  }
  const values = [...found.keys()]
  const covered = read.map((_, i) => [...found.values()].some((c) => c[i]))
  if (values.length !== 1) return null
  const scope = SCOPE_WORDS[key] ?? new Set<string>()
  // A "no" that answers a question ("No, TLS everywhere") is not an absence: the matching drops the punctuation.
  if (values[0] === NONE && NEGATOR_THEN_MARK.test(words.normalize('NFKC'))) return null
  // "Yet" beside an absence still states the present: "no TLS yet" is no TLS now.
  const yet = values[0] === NONE ? (w: string) => w === 'yet' : () => false
  return read.every((w, i) => named[i] || covered[i] || FILLER_WORDS.has(w) || scope.has(w) || also.has(w) || yet(w)) ? values[0]! : null
}

/** One value the facts justify now. */
export interface Fill {
  elementId: string
  kind: 'component' | 'flow' | 'data_item'
  key: string
  value: FieldValue
  basis: 'fact' | 'person' | 'weakest_copy'
  source: string
}

/** Which values a reconcile owns: the facts' (their fills and exceptions'), or the weakest copy's. */
export type FillScope = 'facts' | 'weakest'


/** Whether an element is of the kind a row fills. */
function fitsRow(model: FactModel, elementId: string, on: 'process' | 'flow' | 'store'): 'component' | 'flow' | null {
  if (on === 'flow') return model.flows.has(elementId) && !model.components.has(elementId) ? 'flow' : null
  const c = model.components.get(elementId)
  return c && c.type === (on === 'process' ? 'PROCESS' : 'STORE') ? 'component' : null
}

/** The facts that may fill: seen, open or confirmed, not quarantined. */
const filling = (record: InterviewRecord) =>
  (record.facts ?? []).filter((f) => f.certainty === 'seen' && (f.state === 'open' || f.state === 'confirmed') && !f.quarantined)

/**
 * The facts whose exceptions may fill: seen, not retracted, not quarantined (a demoted fact's exceptions still stand).
 * A told or hedged fact's exceptions are what the person was told, or a hedge: never a value.
 */
const excepting = (record: InterviewRecord) => (record.facts ?? []).filter((f) => f.certainty === 'seen' && f.state !== 'retracted' && !f.quarantined)

/**
 * The values the facts justify now, by element and key. `blocked`: the element and key the person declined, or an open
 * conflict covers, as the sidecar holds them after this turn.
 */
export function computeFills(
  record: InterviewRecord, model: FactModel, blocked: (elementId: string, key: string, value: FieldValue) => boolean,
  declined?: Array<{ elementId: string; key: string }>,
  rowsOf: (elementId: string) => readonly ConceptRow[] = () => [],
): Map<string, Fill> {
  const groups = record.groups ?? []
  const facts = record.facts ?? []
  // An element's sign-in coverage depends on the element only: computed once each.
  const coverage = new Map<string, ReturnType<typeof signInCoverage>>()
  const coverageOf = (el: string) => {
    let c = coverage.get(el)
    if (!c) coverage.set(el, (c = signInCoverage(model, groups, facts, el)))
    return c
  }
  const candidates = new Map<string, Fill[]>()
  const add = (f: Fill) => candidates.set(at(f.elementId, f.key), [...(candidates.get(at(f.elementId, f.key)) ?? []), f])

  /** An element of a class field's kind: a component or a flow. */
  const partKind = (el: string): 'component' | 'flow' | null => (model.components.has(el) ? 'component' : model.flows.has(el) ? 'flow' : null)
  /**
   * The class fields a statement answers on an element: the row's yes value (`true`, or a class's choice) where its
   * words literally name the mechanism, its no value (`false`, or the choice that says none) where they state the
   * mechanism's absence. A statement doing both gives two candidates, so neither fills.
   */
  const classFields = (el: string, kind: FactKind, words: string, absent: boolean, add1: (key: string, value: FieldValue) => void) => {
    for (const row of rowsOf(el)) {
      if (row.fact?.kind !== kind) continue
      if (factCovers(row, { kind, words })) add1(row.field, row.yes_value)
      if (absent) add1(row.field, row.no_value ?? false)
    }
  }
  /** The floor key a row's fill would put "none" on, unless one of the element's class's own rows already answers it. */
  const floorOf = (el: string, row: { key: string; on: 'process' | 'flow' | 'store' }) =>
    rowsOf(el).some((r) => r.field === row.key) ? null : fitsRow(model, el, row.on)

  for (const f of filling(record)) {
    const row = ROWS[f.kind]
    const value = row ? readFillValue(row.key, f.words, factScopeWords(record, f)) : null
    for (const c of f.confirmed) {
      if (f.kind === 'sign_in') {
        // Every group that reaches the element is covered, each by this fact.
        const cov = coverageOf(c.elementId)
        if (!cov.covered || !Object.values(cov.groups).every((id) => id === f.id)) continue
      }
      const source = `fact:${f.id}`
      const kind = partKind(c.elementId)
      if (kind) classFields(c.elementId, f.kind, f.words, value === NONE, (key, v) => add({ elementId: c.elementId, kind, key, value: v, basis: 'fact', source }))
      const floor = row && value === NONE ? floorOf(c.elementId, row) : null
      if (row && floor) add({ elementId: c.elementId, kind: floor, key: row.key, value: NONE, basis: 'fact', source })
    }
  }

  for (const f of excepting(record)) {
    const row = ROWS[f.kind]
    for (const e of f.exceptions) {
      if (e.turn === undefined) continue
      if (f.kind === 'sign_in') {
        // Only where the fact speaks for every group reaching the element.
        const cov = coverageOf(e.elementId)
        const reaching = Object.keys(cov.groups)
        if (!reaching.length || !reaching.every((g) => (f.user_groups ?? []).some((h) => fold(h) === fold(g)))) continue
      }
      // An exception names its element: its whole name may stand beside the mechanism.
      const value = row ? readFillValue(row.key, e.words, factScopeWords(record, f), model.components.get(e.elementId)?.name) : null
      const source = `turn:${e.turn}`
      const kind = partKind(e.elementId)
      if (kind) classFields(e.elementId, f.kind, e.words, value === NONE, (key, v) => add({ elementId: e.elementId, kind, key, value: v, basis: 'person', source }))
      const floor = row && value === NONE ? floorOf(e.elementId, row) : null
      if (row && floor) add({ elementId: e.elementId, kind: floor, key: row.key, value: NONE, basis: 'person', source })
    }
  }

  const out = new Map<string, Fill>()
  for (const [k, list] of candidates) {
    // Two sources for one field fill neither.
    if (list.length !== 1) continue
    const fill = list[0]!
    if (blocked(fill.elementId, fill.key, fill.value)) {
      declined?.push({ elementId: fill.elementId, key: fill.key })
      continue
    }
    out.set(k, fill)
  }
  return out
}

/**
 * The values a fill owns: any fact's (by its source), and an exception's while the exception stands, on its own
 * element and key only (by element, key and source).
 */
function ownership(record: InterviewRecord, scope: FillScope = 'facts'): (v: RecordValue, elementId: string, key: string) => boolean {
  if (scope === 'weakest') return (v) => v.basis === 'weakest_copy' && v.source === 'weakest_copy'
  const facts = new Set((record.facts ?? []).map((f) => `fact:${f.id}`))
  // An exception's values, on its element: the floor key and the class fields it answers, all under its turn's source.
  // A class-check answer's source (`answer:`) is never an exception's.
  const exceptions = new Set<string>()
  for (const f of excepting(record)) for (const e of f.exceptions) if (e.turn !== undefined) exceptions.add(`${fold(e.elementId)}\u0000turn:${e.turn}`)
  return (v, elementId) =>
    (v.basis === 'fact' && facts.has(v.source)) || (v.basis === 'person' && exceptions.has(`${fold(elementId)}\u0000${v.source}`))
}

/** The bases a fill writes over: lower sources, and the server's own null. */
const BELOW_A_FACT: ReadonlySet<string> = new Set(['library', 'provider_default'])

export interface FillOutcome {
  record: InterviewRecord
  written: Fill[]
  cleared: Array<{ elementId: string; kind: Fill['kind']; key: string; source: string }>
  /** Fills a higher source kept out: its element and key */
  kept: Array<{ elementId: string; key: string }>
  /** Files left for the next turn's or read's recompute */
  more: number
  /** Fills not written because the element's attribute file is there but can't be read: never written over */
  unreadable: Array<{ elementId: string; kind: Fill['kind']; key: string }>
  /** The elements to add to `unpushed` */
  unpushed: Array<{ element: string; class: 'attributes' }>
}

/** The most attribute files one fill writes; the rest wait for the next recompute. */
export const FILL_FILES_MAX = 100

/**
 * Reconcile the record and the attribute files with the fills the facts justify now: write what is justified and
 * allowed, clear what the fill owns and no longer justifies. Staged in `tx`; the record returned carries the values
 * and a raised `unpushed_gen` when anything changed.
 */
export async function applyFills(tx: InterviewTx, record: InterviewRecord, model: FactModel, fills: ReadonlyMap<string, Fill>, scope: FillScope = 'facts'): Promise<FillOutcome> {
  const owned = ownership(record, scope)
  const values: InterviewRecord['values'] = { ...record.values }
  const written: FillOutcome['written'] = []
  const cleared: FillOutcome['cleared'] = []
  const kept: FillOutcome['kept'] = []
  const touched = new Set<string>()
  let more = 0
  const fileBudget = (elementId: string) => {
    if (touched.has(fold(elementId))) return true
    if (touched.size >= FILL_FILES_MAX) return false
    touched.add(fold(elementId))
    return true
  }
  const recordKey = (elementId: string) => Object.keys(values).find((k) => fold(k) === fold(elementId)) ?? elementId
  // The model's own id for a record key, compared case-folded as the record compares ids.
  const modelIds = new Map<string, { id: string; kind: Fill['kind'] }>()
  for (const id of model.dataItems.keys()) modelIds.set(fold(id), { id, kind: 'data_item' })
  for (const id of model.flows.keys()) modelIds.set(fold(id), { id, kind: 'flow' })
  for (const id of model.components.keys()) modelIds.set(fold(id), { id, kind: 'component' })
  /**
   * The file an element begins with when it has none: a data item's as the change set begins one, a classed part's or
   * flow's as a pull with a value would have written it (a pull leaves none for an element with no value yet).
   */
  let seeds: Map<string, Record<string, unknown>> | null | undefined
  const seedOf = async (kind: Fill['kind'], id: string) => {
    if (kind !== 'data_item') return (seeds === undefined ? (seeds = await stagedSeeds(tx)) : seeds)?.get(fold(id))
    const item = model.dataItems.get(id)
    return item ? { elementId: id, elementType: 'dataItem', elementName: item.name || id, ...(item.classData ? { classData: item.classData } : {}) } : undefined
  }
  const unreadable: FillOutcome['unreadable'] = []

  // The values the fill owns that no fill justifies now: cleared, while the file still holds them.
  for (const [el, fields] of Object.entries(record.values)) {
    for (const [key, v] of Object.entries(fields)) {
      if (!owned(v, el, key) || v.edited || v.quarantined) continue
      // A fill for the field rewrites it below, from this source or another.
      if (fills.has(at(el, key))) continue
      const m = modelIds.get(fold(el))
      if (!m) continue // a deleted element keeps its values until the person settles it
      const kind = m.kind
      if (!fileBudget(el)) {
        more++
        continue
      }
      const file = await attributeFile(tx, kind, m.id)
      if (!file) continue
      const entry = clearHeld(tx, file, key, v)
      if (!entry) continue
      values[el] = { ...values[el], [key]: entry }
      cleared.push({ elementId: m.id, kind, key, source: v.source })
    }
  }

  for (const fill of fills.values()) {
    const rk = recordKey(fill.elementId)
    const cur = values[rk]?.[fill.key]
    if (cur && cur.basis === fill.basis && cur.source === fill.source && cur.value === fill.value) continue
    if (cur && (cur.edited || cur.quarantined)) {
      kept.push({ elementId: fill.elementId, key: fill.key })
      continue
    }
    const mayWrite = !cur || cur.basis === CLEARED_BASIS || BELOW_A_FACT.has(cur.basis) || owned(cur, fill.elementId, fill.key)
    if (!mayWrite) {
      kept.push({ elementId: fill.elementId, key: fill.key })
      continue
    }
    if (!fileBudget(fill.elementId)) {
      more++
      continue
    }
    const file = await attributeFile(tx, fill.kind, fill.elementId, await seedOf(fill.kind, fill.elementId))
    if (!file) {
      // None, with no class to begin one from, is as the model has it; one that is there but can't be read is said.
      if (await attributeFileThere(tx, fill.kind, fill.elementId)) unreadable.push({ elementId: fill.elementId, kind: fill.kind, key: fill.key })
      continue
    }
    const current = Object.hasOwn(file.attributes, fill.key) ? file.attributes[fill.key] : undefined
    // A value in the file the record doesn't name, or over the server's own null, was written by hand or by an agent:
    // the person's or the editor's.
    if ((!cur || cur.basis === CLEARED_BASIS) && current !== undefined && current !== null) {
      kept.push({ elementId: fill.elementId, key: fill.key })
      continue
    }
    // The record's value no longer in the file: the editor changed it; the read marks it.
    if (cur && cur.basis !== CLEARED_BASIS && current !== undefined && current !== null && !holds(current, cur)) {
      kept.push({ elementId: fill.elementId, key: fill.key })
      continue
    }
    stageField(tx, file, fill.key, fill.value)
    const entry: RecordValue = { basis: fill.basis, value: fill.value as FieldValue, source: fill.source, written_by_server: true }
    values[rk] = { ...values[rk], [fill.key]: entry }
    written.push(fill)
  }

  const changedEls = new Set([...written.map((w) => `${w.kind}:${w.elementId}`), ...cleared.map((c) => `${c.kind}:${c.elementId}`)])
  if (!changedEls.size) return { record, written, cleared, kept, more, unreadable, unpushed: [] }
  return {
    record: bumpGen({ ...record, values }),
    written, cleared, kept, more, unreadable,
    unpushed: [...changedEls].map((element) => ({ element, class: 'attributes' as const })),
  }
}

/** The element kinds the fill writes, as `unpushed` names them. */
export type FillElementKind = Extract<ModelElement['kind'], 'component' | 'flow'>

/**
 * Whether the change set must not write a key on an element: the key a live fact's kind fills, on an element that
 * fact excepts (this turn's `except` ops included), or holds as likely different while it is not demoted.
 */
export function exceptedByFact(record: InterviewRecord, pending: ReadonlyArray<{ factId: string; elementId: string }> = []): (elementId: string, key: string) => boolean {
  const blocked = new Set<string>()
  const live = (record.facts ?? []).filter((f) => f.state !== 'retracted')
  for (const f of live) {
    const key = factFloorKey(f.kind)
    if (!key) continue
    for (const e of f.exceptions) blocked.add(at(e.elementId, key))
    if (f.state !== 'demoted') for (const x of f.likely_different) blocked.add(at(x, key))
  }
  for (const p of pending) {
    const f = live.find((x) => fold(x.id) === fold(p.factId))
    const key = f ? factFloorKey(f.kind) : null
    if (key) blocked.add(at(p.elementId, key))
  }
  return (elementId, key) => blocked.has(at(elementId, key))
}

/** A told fact's open question for one element, as the sidecar's `open_questions` holds it. */
export interface ToldEntry {
  element: string
  field?: string
  role: string
  fact: string
  question: string
}

/** The role a told fact's question names when the person gave no unit. */
const DEFAULT_ROLE = 'the unit that configures it'

/**
 * A told fact's open questions: for each element of its clearly covered set, each field its kind fills that holds no
 * value; one entry with no field for an element whose every such field holds one. `keyOf` gives the sidecar's element
 * key (`<kind>:<name>`), or null when the key names more than one element.
 */
export function toldEntries(
  record: InterviewRecord,
  clearlyCovered: (factId: string) => readonly string[],
  hasValue: (elementId: string, key: string) => boolean,
  keyOf: (elementId: string) => string | null,
): ToldEntry[] {
  const out: ToldEntry[] = []
  for (const f of record.facts ?? []) {
    if (f.certainty !== 'told' || f.state === 'retracted' || f.quarantined) continue
    const key = factFloorKey(f.kind)
    const role = f.owner ?? DEFAULT_ROLE
    const question = `have you seen that setting, or is it what ${role} told you? (they said: ${f.words})`
    for (const el of clearlyCovered(f.id)) {
      const element = keyOf(el)
      if (!element) continue
      if (key && !hasValue(el, key)) out.push({ element, field: key, role, fact: f.id, question })
      else out.push({ element, role, fact: f.id, question })
    }
  }
  return out
}
