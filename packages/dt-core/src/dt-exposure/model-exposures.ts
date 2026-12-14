/**
 * The model-wide exposure read's fold: every exposure of a model once, with its element and its disposition
 * lifecycle. The platform's answer is checked before anything is built from it, and a malformed one is refused whole.
 */
import type { DispositionKind } from '../interfaces/core-types-interface.js'
import type {
  ExposureAttackVector,
  ExposureLifecycle,
  ModelExposureElement,
  ModelExposureElementKind,
  ModelExposureLimits,
  ModelExposureList,
  ModelExposureReadErrorCode,
  ModelExposureRow,
} from '../interfaces/model-exposure-interface.js'

/** The model-wide exposure read's default bounds: 60 s, and 4 MiB of JSON. */
export const MODEL_EXPOSURE_LIMITS: Readonly<ModelExposureLimits> = Object.freeze({ timeoutMs: 60_000, resultChars: 4 * 1024 * 1024 })

/** Why the model-wide exposure read gave no result. */
export class ModelExposureReadError extends Error {
  constructor(readonly code: ModelExposureReadErrorCode, message: string) {
    super(message)
    this.name = 'ModelExposureReadError'
  }
}

/**
 * The lifecycle the disposition fields imply: AFFIRMED is confirmed only with someone who authored it, and pending
 * without; any other kind is disposed; with no kind, a user-authored exposure is confirmed and any other pending.
 */
export function exposureLifecycle(e: { dispositionKind: DispositionKind | null; dispositionedBy: string | null; createdBy: string | null }): ExposureLifecycle {
  if (e.dispositionKind === 'AFFIRMED') return e.dispositionedBy ? 'confirmed' : 'pending'
  if (e.dispositionKind != null) return 'disposed'
  return e.createdBy === 'USER' ? 'confirmed' : 'pending'
}

const PLATFORM_ID = /^[A-Za-z0-9_-]{1,128}$/
const DISPOSITION_KINDS: readonly string[] = ['NOT_APPLICABLE', 'FALSE_POSITIVE', 'COMPENSATING_CONTROL', 'RISK_ACCEPTED', 'WAIVED', 'SUPERSEDED', 'AFFIRMED']
const ATTACK_VECTORS: readonly string[] = ['NETWORK', 'ADJACENT', 'LOCAL', 'PHYSICAL', 'UNSPECIFIED']

type Obj = Record<string, unknown>

const bad = (what: string): never => {
  throw new ModelExposureReadError('bad_answer', `the platform's model exposure answer is malformed: ${what}`)
}
const objectAt = (v: unknown, what: string): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : bad(what))
const listAt = (v: unknown, what: string): unknown[] => (Array.isArray(v) ? v : bad(what))
/** An absent list field reads as empty. */
const optionalList = (v: unknown, what: string): unknown[] => (v === undefined || v === null ? [] : listAt(v, what))
const idAt = (v: unknown, what: string): string => (typeof v === 'string' && PLATFORM_ID.test(v) ? v : bad(what))
const textAt = (v: unknown, what: string): string => (typeof v === 'string' ? v : bad(what))
const nullableText = (v: unknown, what: string): string | null => (v === undefined || v === null ? null : textAt(v, what))
const nullableOf = <T extends string>(list: readonly string[], v: unknown, what: string): T | null =>
  v === undefined || v === null ? null : typeof v === 'string' && list.includes(v) ? (v as T) : bad(what)

interface CheckedElement {
  id: string
  name: string
  class: { id: string; name: string } | null
  exposures: unknown[]
}

const CLASS_FIELD: Record<ModelExposureElementKind, string> = {
  component: 'componentClass',
  securityBoundary: 'securityBoundaryClass',
  dataFlow: 'dataFlowClass',
  dataItem: 'dataClass',
}

function elementOf(v: unknown, kind: ModelExposureElementKind): CheckedElement {
  const e = objectAt(v, `a ${kind} is no object`)
  const classes = optionalList(e[CLASS_FIELD[kind]], `a ${kind} class list is no list`).map((c) => {
    const o = objectAt(c, `a ${kind} class is no object`)
    return { id: idAt(o.id, `a ${kind} class id`), name: textAt(o.name, `a ${kind} class name`) }
  })
  return {
    id: idAt(e.id, `a ${kind} id`),
    name: textAt(e.name, `a ${kind} name`),
    class: classes[0] ?? null,
    exposures: optionalList(e.exposures, `a ${kind} exposure list is no list`),
  }
}

function techniqueIds(v: unknown, field: 'attack_id' | 'atlas_id'): string[] {
  const ids: string[] = []
  for (const t of optionalList(v, `a technique list is no list`)) {
    const id = nullableText(objectAt(t, 'a technique is no object')[field], `a technique ${field}`)
    if (id != null) ids.push(id)
  }
  return ids
}

function rowOf(v: unknown, element: CheckedElement, kind: ModelExposureElementKind): ModelExposureRow {
  const r = objectAt(v, 'an exposure is no object')
  const score = r.score
  if (score !== undefined && score !== null && !(typeof score === 'number' && Number.isFinite(score))) bad('an exposure score')
  const stale = r.dispositionStale
  if (stale !== undefined && stale !== null && typeof stale !== 'boolean') bad('an exposure stale flag')
  const unresolved = r.unresolvedReferences === undefined || r.unresolvedReferences === null
    ? null
    : listAt(r.unresolvedReferences, 'unresolved references are no list').map((x) => textAt(x, 'an unresolved reference'))
  const fields = {
    dispositionKind: nullableOf<DispositionKind>(DISPOSITION_KINDS, r.dispositionKind, 'a disposition kind'),
    dispositionedBy: nullableText(r.dispositionedBy, 'dispositionedBy'),
    createdBy: nullableText(r.createdBy, 'createdBy'),
  }
  const dispositionStale = (stale ?? null) as boolean | null
  return {
    id: idAt(r.id, 'an exposure id'),
    name: textAt(r.name, 'an exposure name'),
    description: nullableText(r.description, 'an exposure description'),
    type: nullableText(r.type, 'an exposure type'),
    category: nullableText(r.category, 'an exposure category'),
    score: (score ?? null) as number | null,
    attackVector: nullableOf<ExposureAttackVector>(ATTACK_VECTORS, r.attackVector, 'an attack vector'),
    createdBy: fields.createdBy,
    authoredBy: nullableText(r.authoredBy, 'authoredBy'),
    dispositionKind: fields.dispositionKind,
    dispositionReason: nullableText(r.dispositionReason, 'a disposition reason'),
    dispositionedBy: fields.dispositionedBy,
    dispositionedAt: nullableText(r.dispositionedAt, 'dispositionedAt'),
    dispositionStale,
    unresolvedReferences: unresolved,
    lifecycle: exposureLifecycle(fields),
    stale: dispositionStale === true,
    attackIds: techniqueIds(r.exploitedBy, 'attack_id'),
    atlasIds: techniqueIds(r.exploitedByAtlas, 'atlas_id'),
    element: { id: element.id, name: element.name, kind, class: element.class },
  }
}

/**
 * Every exposure of the model the answer holds, once each (an exposure reached through two elements keeps the
 * first), with the totals and the elements that have none. Throws `bad_answer` on a malformed answer, and
 * `model_not_found` when the answer holds no model.
 */
export function foldModelExposures(data: unknown, modelId: string): ModelExposureList {
  const models = listAt(objectAt(data, 'the answer is no object').models, 'models is no list')
  if (models.length === 0) throw new ModelExposureReadError('model_not_found', `the platform has no model ${modelId}`)
  const model = objectAt(models[0], 'the model is no object')
  const id = idAt(model.id, 'the model id')
  const name = textAt(model.name, 'the model name')
  const anchors = optionalList(model.defaultBoundary, 'the anchor boundary is no list').map((a) => objectAt(a, 'the anchor boundary is no object'))
  const descendants = (field: string) => anchors.flatMap((a) => optionalList(a[field], `${field} is no list`))
  const collections: Array<{ elements: unknown[]; kind: ModelExposureElementKind }> = [
    { elements: optionalList(model.dataItems, 'dataItems is no list'), kind: 'dataItem' },
    { elements: anchors, kind: 'securityBoundary' },
    { elements: descendants('allDescendantBoundaries'), kind: 'securityBoundary' },
    { elements: descendants('allDescendantComponents'), kind: 'component' },
    { elements: descendants('allDescendantDataFlows'), kind: 'dataFlow' },
  ]
  const rows: ModelExposureRow[] = []
  const elements: ModelExposureElement[] = []
  const without: ModelExposureElement[] = []
  const seenRows = new Set<string>()
  const seenElements = new Set<string>()
  for (const { elements: raw, kind } of collections) {
    for (const v of raw) {
      const element = elementOf(v, kind)
      if (seenElements.has(element.id)) continue
      seenElements.add(element.id)
      elements.push({ id: element.id, name: element.name, kind })
      if (element.exposures.length === 0) without.push({ id: element.id, name: element.name, kind })
      for (const e of element.exposures) {
        const row = rowOf(e, element, kind)
        if (seenRows.has(row.id)) continue
        seenRows.add(row.id)
        rows.push(row)
      }
    }
  }
  const totals = { pending: 0, confirmed: 0, disposed: 0, stale: 0, user: 0, system: 0 }
  for (const r of rows) {
    totals[r.lifecycle]++
    if (r.stale) totals.stale++
    if (r.createdBy === 'USER') totals.user++
    else totals.system++
  }
  return { modelId: id, modelName: name, rows, totals, elements, elementsWithoutExposures: without }
}
