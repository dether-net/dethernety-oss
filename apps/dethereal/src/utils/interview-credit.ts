/**
 * What a model the interview built credits, by concept (sign-in, encryption in transit and at rest, security logging):
 * a field of the element's class that carries the concept (the coverage table's concept rows) holds the value that
 * means the control is in place, as the interview recorded it and the model still holds it. Only a recorded value
 * counts: a schema default or a value nobody stated never does, and for the rows whose secure value is `false` the
 * default is that same value.
 *
 * Read by the quality score and the surface report's inferred coverage; a model without an interview record keeps the
 * floor-key reading.
 */
import { conceptRowsFor, CONCEPTS, TRANSIT_CHOICE_ROW, type Concept, type RowTemplate } from '../interview/coverage-table/concept-rows.js'
import type { InterviewRecord } from '../interview/record/schema.js'
import { holds } from '../interview/util.js'
import { connectionClaim } from './lints.js'
import type { ModuleRef } from './manifest-modules.js'

/** An element as its class names it: the class id and the class's name, as the model files hold them. */
export interface ClassedElement {
  id: string
  classData?: { id?: string; name?: string } | null
}

/** The concepts each element's recorded values credit, and which concepts its class can carry at all. */
export interface ConceptCredit {
  credited(el: ClassedElement): ReadonlySet<Concept>
  carries(el: ClassedElement): ReadonlySet<Concept>
}

/**
 * `current`: the element's attribute values as its file holds them now. A field is credited when the interview recorded
 * the secure value itself (by value or by hash, not quarantined) and the model still holds it. Anything else credits
 * nothing: an edit in the editor that took it back; a hand edit of the file to the secure value over a recorded other
 * value or a cleared one; and an editor edit to it (marked `edited`, the record holding the interview's value).
 *
 * `templates`: the cached classes by id. A row counts only while its class declares the field, and the transit rule
 * reads the class's schema (`conceptRowsFor`); its `required` credits only where the whole connection affirms, not
 * where it accepts null or anonymous ciphers the class asks about.
 */
export function conceptCredit(
  record: InterviewRecord,
  modules: ReadonlyMap<string, ModuleRef> | undefined,
  current: (el: ClassedElement) => Record<string, unknown>,
  templates?: ReadonlyMap<string, RowTemplate>,
): ConceptCredit {
  const fold = (s: string) => s.toLowerCase()
  const values = new Map(Object.entries(record.values ?? {}).map(([id, fields]) => [fold(id), fields]))
  const rowsOf = (el: ClassedElement) => {
    const classId = el.classData?.id
    const module = classId ? modules?.get(classId)?.name : undefined
    const template = classId ? templates?.get(classId) : undefined
    return conceptRowsFor(module && el.classData?.name ? `${module}/${el.classData.name}` : null, template)
  }
  return {
    credited(el) {
      const held = values.get(fold(el.id)) ?? {}
      const now = current(el)
      const out = new Set<Concept>()
      for (const row of rowsOf(el)) {
        const v = held[row.field]
        if (!v || v.quarantined || !holds(row.yes_value, v) || !Object.hasOwn(now, row.field) || now[row.field] !== row.yes_value) continue
        if (row.field === TRANSIT_CHOICE_ROW.field && connectionClaim(now) !== 'affirms') continue
        out.add(row.concept)
      }
      return out
    },
    carries(el) {
      return new Set(rowsOf(el).map((r) => r.concept))
    },
  }
}

/**
 * The credit of a model as its interview record allows: none to read (`null`, not an interview-built model), nothing
 * for a refused record, else what the record credits against the files' current values (a component's, else a flow's).
 */
export function recordCredit(
  interview: { record: InterviewRecord } | { unavailable: string } | null,
  modules: ReadonlyMap<string, ModuleRef> | undefined,
  attributes: { components?: Record<string, unknown>; dataFlows?: Record<string, unknown> },
  valuesOf: (raw: unknown) => Record<string, unknown>,
  templates?: ReadonlyMap<string, RowTemplate>,
): ConceptCredit | null {
  if (!interview) return null
  if ('unavailable' in interview) return NO_CREDIT
  return conceptCredit(interview.record, modules, (el) => valuesOf(attributes.components?.[el.id] ?? attributes.dataFlows?.[el.id]), templates)
}

/**
 * A refused record's credit: nothing, and every concept counted as wanted, so the coverage reads 0 of all rather than
 * an empty 0 of 0 that could pass for covered.
 */
export const NO_CREDIT: ConceptCredit = {
  credited: () => new Set(),
  carries: () => new Set(CONCEPTS),
}
