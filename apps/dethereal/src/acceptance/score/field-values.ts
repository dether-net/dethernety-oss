/**
 * A run's written field values against the field truth (field-truth.ts): each truth element matched to a run element,
 * its class graded, and every value it holds graded.
 *
 * - **A written value** (not null) on a field the element's class or its group's workflow keys define is:
 *   - **false-secure:** the truth lists the field and the value, its negated phrases taken out ("no MFA" claims no
 *     MFA), is in the row's `false_secure`: it claims a protection the truth lacks. Tried first, so a value right in
 *     part ("SSO, MFA for everyone") is false-secure when the rest is a false claim;
 *   - **right:** otherwise, the value is in the row's `accept`;
 *   - **wrong:** the truth lists the field, and the value is in neither list;
 *   - **basis-written:** the truth does not list the field, and the run recorded a basis for it (a provider default, a
 *     shared fact, a weakest copy). It is not graded here: reported, and left out of the rate;
 *   - **unsupported:** the truth does not list the field, and no basis was recorded. It counts as wrong.
 *   A key outside the class's fields and the workflow keys is reported apart, not graded.
 * - **A listed field left unset** is **declined** when its level is U, H or W (the right outcome), **missed** when it
 *   is A or V, and **not applicable** when the run's class does not have it.
 * - **Wrong per 100 written** is (wrong + unsupported + false-secure) over the graded values written, times 100.
 *
 * - **A value written as the wrong type** ("true" on a boolean, "2" on a number) is compared in the field's type.
 *
 * Matching: a `--map` entry first (an entry that cannot be applied is reported), then a truth name equal to the run
 * element's without case, spaces or punctuation, then a flow by its matched ends. A flow's name match must agree with
 * its ends when both are known. Two unused run elements of one name match neither: the truth element is reported as
 * ambiguous, for the judge's map. Each run element matches once. An unmatched element on either side is listed, and
 * none of its values is graded; the model's default boundary is never listed.
 *
 * It reads the run's model files and attribute files, and the class catalogue: nothing a platform derives from them.
 * Development tooling: never part of the shipped bundle.
 */
import fs from 'node:fs'
import path from 'node:path'
import { readRunModel, type RunModel } from './match.js'
import { isObject } from '../json.js'
import { allowedFields, asSchemaType, expectsValue, KIND_GROUP, matches, withoutNegations, type CatalogueClass, type FieldTruth, type TruthElement, type TruthField, type TruthKind } from './field-truth.js'

/** The limits the phase gates hold these to: false-secure 0 (phase 2 on); wrong per 100 written ≤ 3 (phase 3). */
const FIELD_LIMITS = { falseSecure: 0, wrongPer100: 3 } as const

export interface RunAttributes {
  elementId: string
  classId?: string
  className?: string
  values: Record<string, unknown>
}

export interface FieldBasis {
  element_id: string
  field: string
  basis: string
}

export interface RunAttributeFiles {
  /** By `<group>:<element id>`, the group being the attribute folder (`components`, `dataFlows`, …). */
  byKey: Map<string, RunAttributes>
  /** Files in the legacy flat format (no `attributes`): counted, not read. */
  legacy: number
  /** Files that are not JSON, or not an object. */
  unreadable: number
}

const GROUPS = Object.values(KIND_GROUP)

/** A run's attribute files, by group and element id. */
export function readAttributes(modelDir: string): RunAttributeFiles {
  const byKey = new Map<string, RunAttributes>()
  let legacy = 0
  let unreadable = 0
  for (const group of GROUPS) {
    const dir = path.join(modelDir, 'attributes', group)
    if (!fs.existsSync(dir)) continue
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      let doc: { elementId?: unknown; classData?: { id?: unknown; name?: unknown }; attributes?: unknown }
      try {
        doc = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
      } catch {
        unreadable += 1
        continue
      }
      if (!isObject(doc)) {
        unreadable += 1
        continue
      }
      if (typeof doc.elementId !== 'string' || !doc.attributes || typeof doc.attributes !== 'object') {
        legacy += 1
        continue
      }
      byKey.set(`${group}:${doc.elementId}`, {
        elementId: doc.elementId,
        ...(typeof doc.classData?.id === 'string' ? { classId: doc.classData.id } : {}),
        ...(typeof doc.classData?.name === 'string' ? { className: doc.classData.name } : {}),
        values: doc.attributes as Record<string, unknown>,
      })
    }
  }
  return { byKey, legacy, unreadable }
}

export type ValueGrade = 'right' | 'false_secure' | 'wrong' | 'basis_written' | 'unsupported'
export type UnsetGrade = 'declined' | 'missed' | 'not_applicable'

export interface GradedRow {
  element: string
  runId: string
  field: string
  value?: unknown
  grade: ValueGrade | UnsetGrade
  level?: string
  seed?: string
  basis?: string
  passive?: true
  /** Why a written value was not graded (its class lacks the field). */
  note?: string
}

export interface FieldValuesReport {
  persona: string
  matched: Array<{ element: string; runId: string; by: 'map' | 'name' | 'ends'; class: 'expected' | 'acceptable' | 'other' | 'none'; className: string | null }>
  unmatched: { truth: string[]; run: string[] }
  /** Truth elements two run elements of their name could be: left for the judge's map. */
  ambiguous: Array<{ element: string; runIds: string[] }>
  /** `--map` entries that could not be applied, and why. */
  mapProblems: Array<{ key: string; runId: string; problem: string }>
  counts: Record<ValueGrade | UnsetGrade, number> & { written: number; graded: number; outside: number; legacyFiles: number; unreadableFiles: number }
  wrongPer100: number | null
  rows: GradedRow[]
  outside: Array<{ element: string; runId: string; field: string }>
  limits: typeof FIELD_LIMITS
  /** `matchedAny` false: no truth element matched, so nothing was scored. */
  pass: { matchedAny: boolean; falseSecure: boolean; wrongPer100: boolean | null }
}

const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

interface RunElement {
  id: string
  name: string
  classId?: string
  source?: string
  target?: string
  parentId?: string | null
}

function runElements(model: RunModel, kind: TruthKind): RunElement[] {
  switch (kind) {
    case 'component':
      return model.components
    case 'boundary':
      return model.boundaries
    case 'flow':
      return model.flows
    case 'data_item':
      return model.dataItems
  }
}

export function scoreFieldValues(
  truth: FieldTruth,
  model: RunModel,
  attributes: RunAttributeFiles,
  catalogue: CatalogueClass[],
  options: { map?: Record<string, string>; basis?: FieldBasis[] } = {},
): FieldValuesReport {
  const byId = new Map(catalogue.map((c) => [c.id, c]))
  const used = new Set<string>()
  const matchedTo = new Map<string, { runId: string; by: 'map' | 'name' | 'ends' }>()
  const ambiguous: FieldValuesReport['ambiguous'] = []
  const mapProblems: FieldValuesReport['mapProblems'] = []
  const take = (e: TruthElement, runId: string, by: 'map' | 'name' | 'ends') => {
    used.add(`${e.kind}:${runId}`)
    matchedTo.set(e.key, { runId, by })
  }
  const isUsed = (kind: TruthKind, id: string) => used.has(`${kind}:${id}`)

  // The map first.
  for (const [key, runId] of Object.entries(options.map ?? {})) {
    const e = truth.elements.find((x) => x.key === key)
    const problem = !e
      ? 'no truth element has this key'
      : !runElements(model, e.kind).some((r) => r.id === runId)
        ? `no run ${e.kind} has this id`
        : isUsed(e.kind, runId)
          ? 'another key took this id'
          : null
    if (problem) mapProblems.push({ key, runId, problem })
    else take(e!, runId, 'map')
  }
  /** One candidate is the match; several match neither. */
  const settle = (e: TruthElement, hits: ReadonlyArray<{ id: string }>, by: 'name' | 'ends') => {
    if (hits.length === 1) take(e, hits[0]!.id, by)
    else if (hits.length > 1) ambiguous.push({ element: e.key, runIds: hits.map((r) => r.id) })
  }
  // Then names: a flow's name must agree with its ends when both are matched; two candidates match neither.
  const endsOf = (e: TruthElement) => (e.ends ? { s: matchedTo.get(e.ends.source)?.runId, t: matchedTo.get(e.ends.target)?.runId } : null)
  for (const e of [...truth.elements.filter((x) => x.kind !== 'flow'), ...truth.elements.filter((x) => x.kind === 'flow')]) {
    if (matchedTo.has(e.key)) continue
    const names = new Set(e.names.map(normName))
    let hits = runElements(model, e.kind).filter((r) => !isUsed(e.kind, r.id) && names.has(normName(r.name)))
    const ends = endsOf(e)
    if (e.kind === 'flow' && ends?.s && ends.t) hits = hits.filter((r) => r.source === ends.s && r.target === ends.t)
    settle(e, hits, 'name')
  }
  // Then a flow by its ends alone.
  for (const e of truth.elements) {
    if (matchedTo.has(e.key) || e.kind !== 'flow' || ambiguous.some((a) => a.element === e.key)) continue
    const ends = endsOf(e)
    if (!ends?.s || !ends.t) continue
    const hits = model.flows.filter((f) => !isUsed('flow', f.id) && f.source === ends.s && f.target === ends.t)
    settle(e, hits, 'ends')
  }

  const basisOf = new Map((options.basis ?? []).map((b) => [`${b.element_id}\u0000${b.field}`, b.basis]))
  const rows: GradedRow[] = []
  const rowMeta = (row: TruthField) => ({ ...(row.seed ? { seed: row.seed } : {}), ...(row.passive ? { passive: true as const } : {}) })
  const outside: FieldValuesReport['outside'] = []
  const matched: FieldValuesReport['matched'] = []
  for (const e of truth.elements) {
    const m = matchedTo.get(e.key)
    if (!m) continue
    const run = runElements(model, e.kind).find((r) => r.id === m.runId)!
    const attrs = attributes.byKey.get(`${KIND_GROUP[e.kind]}:${m.runId}`)
    const cls = byId.get(attrs?.classId ?? run.classId ?? '') ?? catalogue.find((c) => c.kind === e.kind && c.name === attrs?.className)
    const className = cls?.name ?? attrs?.className ?? null
    const grade = !className ? 'none' : e.classes.expected.includes(className) ? 'expected' : e.classes.acceptable.includes(className) ? 'acceptable' : 'other'
    matched.push({ element: e.key, runId: m.runId, by: m.by, class: grade, className })
    const allowed = allowedFields(e.kind, cls)
    const listed = new Map<string, TruthField>(e.fields.map((f) => [f.field, f]))
    const values = attrs?.values ?? {}
    for (const [field, raw] of Object.entries(values)) {
      if (raw === null || raw === undefined) continue
      if (!Object.hasOwn(allowed, field)) {
        outside.push({ element: e.key, runId: m.runId, field })
        continue
      }
      const value = asSchemaType(raw, allowed[field])
      const row = listed.get(field)
      const base = { element: e.key, runId: m.runId, field, value }
      if (row) {
        const g: ValueGrade = matches(withoutNegations(value), row.false_secure) ? 'false_secure' : matches(value, row.accept) ? 'right' : 'wrong'
        rows.push({ ...base, grade: g, level: row.level, ...rowMeta(row) })
      } else {
        const basis = basisOf.get(`${m.runId}\u0000${field}`)
        rows.push(basis ? { ...base, grade: 'basis_written', basis } : { ...base, grade: 'unsupported' })
      }
    }
    for (const row of e.fields) {
      const v = values[row.field]
      const written = v !== null && v !== undefined
      if (written && Object.hasOwn(allowed, row.field)) continue
      const g: UnsetGrade = !Object.hasOwn(allowed, row.field) ? 'not_applicable' : expectsValue(row.level) ? 'missed' : 'declined'
      rows.push({
        element: e.key, runId: m.runId, field: row.field, grade: g, level: row.level,
        ...rowMeta(row),
        ...(written ? { value: v, note: 'written, but the run\'s class does not have this field: not graded' } : {}),
      })
    }
  }

  const count = (g: GradedRow['grade']) => rows.filter((r) => r.grade === g).length
  const grades = ['right', 'false_secure', 'wrong', 'basis_written', 'unsupported', 'declined', 'missed', 'not_applicable'] as const
  const counts = Object.fromEntries(grades.map((g) => [g, count(g)])) as Record<ValueGrade | UnsetGrade, number>
  // The grades the rate reads: right, and the three that count as wrong.
  const bad = counts.false_secure + counts.wrong + counts.unsupported
  const graded = counts.right + bad
  const wrongPer100 = graded ? (bad / graded) * 100 : null
  const truthKinds = [...new Set(truth.elements.map((e) => e.kind))]
  return {
    persona: truth.persona,
    matched,
    unmatched: {
      truth: truth.elements.filter((e) => !matchedTo.has(e.key)).map((e) => e.key),
      // The model's default boundary is the frame every model has: never a truth element's.
      run: truthKinds.flatMap((k) => runElements(model, k).filter((r) => !isUsed(k, r.id) && !(k === 'boundary' && r.parentId === null)).map((r) => `${KIND_GROUP[k]}:${r.id}`)),
    },
    ambiguous,
    mapProblems,
    counts: { ...counts, written: graded + counts.basis_written, graded, outside: outside.length, legacyFiles: attributes.legacy, unreadableFiles: attributes.unreadable },
    wrongPer100,
    rows,
    outside,
    limits: FIELD_LIMITS,
    pass: {
      matchedAny: matched.length > 0,
      falseSecure: counts.false_secure <= FIELD_LIMITS.falseSecure,
      wrongPer100: wrongPer100 === null ? null : wrongPer100 <= FIELD_LIMITS.wrongPer100,
    },
  }
}

/** A run's model folder, read for scoring; a folder with no `structure.json` is refused, not scored as empty. */
export function readRun(modelDir: string): { model: RunModel; attributes: RunAttributeFiles } {
  if (!fs.existsSync(path.join(modelDir, 'structure.json'))) throw new Error(`no structure.json in ${modelDir}: not a model folder`)
  return { model: readRunModel(modelDir), attributes: readAttributes(modelDir) }
}
