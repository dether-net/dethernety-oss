/**
 * Where a control a fact describes is attached: the elements the person confirmed, never the model, never an element
 * they excepted or one likely different. A pure function over the fact, its control class and the model as the facts
 * read it; the save records and pushes what it returns.
 *
 * The row comes from the fact's kind, refined by the control class for a `reach` or `mechanism` fact:
 * - transit: the confirmed flows;
 * - at rest: the confirmed stores, and a data item only where the person's words named that data and every store
 *   holding it is confirmed (an excepted copy is never credited);
 * - entry (a web application firewall): the confirmed elements an outside flow reaches, else the place they named (a
 *   part of the system, never excepted, never likely different);
 * - segment (firewalls, segmentation, network access control) and watch (detection, logging, backup, endpoint
 *   protection): the confirmed elements' boundary when they are exactly its direct parts (no nested boundary, no flow
 *   in scope, never the root), else the confirmed elements;
 * - identity: a sign-in fact's confirmed elements where every user group reaching them is covered by this fact (the
 *   per-user-group rule); a service identity's confirmed flows and parts. An access control stated any other way has
 *   no row.
 * Data loss prevention, patch management, a missing-control marker, and an access control not stated as a sign-in or a
 * service identity have no row: where they apply is asked, never guessed.
 *
 * Placement is the engines' credit read backwards: a control on a boundary credits its direct parts only.
 */
import type { Fact } from '../record/schema.js'
import { signInCoverage, type CoverageFact, type CoverageGroup } from './groups.js'
import type { FactClass, FactModel } from './model-view.js'
import { isOutside } from './split.js'
import { fold } from '../util.js'

export type PlacementRow = 'transit' | 'at_rest' | 'entry' | 'segment' | 'identity' | 'watch'

/** Why nothing is placed. */
export type NotPlaced =
  /** The fact isn't confirmed and seen, or it was read from a record this machine can't vouch for. */
  | 'not_confirmed'
  /** The control's class has no automatic row: the person is asked where it applies. */
  | 'no_row'
  /** The row's elements are none of those the fact confirmed. */
  | 'nothing_to_place'
  /** The model can't be read exactly. */
  | 'model_unreadable'

export type Placement = { row: PlacementRow; elements: string[] } | { notPlaced: NotPlaced }

export interface PlacementInput {
  fact: Fact
  /** The control's class, as the platform describes it (name, category). */
  controlClass: FactClass
  model: FactModel
  /** For a sign-in fact: the groups and the facts the per-user-group rule reads. Absent, no element is covered. */
  groups?: readonly CoverageGroup[]
  facts?: readonly CoverageFact[]
}

/** Whether the text names one of the phrases, as whole words (case aside). */
const has = (text: string | undefined, ...phrases: string[]): boolean =>
  !!text && phrases.some((p) => new RegExp(`(^|[^a-z0-9])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(text.toLowerCase()))
const ACCESS = new Set(['Access Control', 'Access Management', 'Access Control/Management'])

/** The row a control class takes, by its kind of mechanism; null for a class with none (asked instead). */
function rowOf(fact: Fact, cls: FactClass): PlacementRow | null {
  if (has(cls.name, 'loss prevention', 'patch', 'patch management') || cls.category === 'Security Control') return null
  // An access control is placed only as a sign-in or a service identity states it: the per-user-group rule decides.
  if (ACCESS.has(cls.category ?? '') && fact.kind !== 'sign_in' && fact.kind !== 'service_identity') return null
  switch (fact.kind) {
    case 'transit':
      return 'transit'
    case 'at_rest':
      return 'at_rest'
    case 'sign_in':
    case 'service_identity':
      return 'identity'
    case 'logging':
      return 'watch'
    case 'reach':
      return cls.category === 'Application Security' ? 'entry' : 'segment'
    case 'mechanism':
      break
  }
  if (has(cls.name, 'network access')) return 'segment'
  if (has(cls.name, 'in transit', 'in-transit')) return 'transit'
  if (has(cls.name, 'at rest', 'at-rest')) return 'at_rest'
  switch (cls.category) {
    case 'Network Security':
      return 'segment'
    case 'Application Security':
      return 'entry'
    case 'Detection':
    case 'Recovery & Availability':
    case 'Policies & Procedures':
    case 'Endpoint Protection':
      return 'watch'
    default:
      return null
  }
}

/** The fact's confirmed elements, less any it excepts or holds likely different. */
function confirmedOf(fact: Fact): string[] {
  const out = excludedOf(fact)
  return [...new Set(fact.confirmed.map((c) => c.elementId))].filter((id) => !out.has(fold(id))).sort()
}

/** The elements the person excepted or holds likely different, case-folded. */
const excludedOf = (fact: Pick<Fact, 'exceptions' | 'likely_different'>): Set<string> =>
  new Set([...fact.exceptions.map((e) => fold(e.elementId)), ...fact.likely_different.map(fold)])

/**
 * The boundary whose direct parts are exactly these components, with no nested boundary and no flow among them; else
 * none. Never the root: whatever lands in it later would be credited without the person's word.
 */
function boundaryOf(model: FactModel, ids: readonly string[]): string | null {
  if (!ids.length || ids.some((id) => !model.components.has(id))) return null
  const parent = model.components.get(ids[0]!)!.parent
  if (parent === model.root) return null
  const b = model.boundaries.get(parent)
  if (!b || ids.some((id) => model.components.get(id)!.parent !== parent)) return null
  if ([...model.boundaries.values()].some((x) => x.parent === parent)) return null
  const set = new Set(ids)
  return b.components.length === set.size && b.components.every((c) => set.has(c)) ? parent : null
}

export function place(input: PlacementInput): Placement {
  const { fact, model } = input
  if (fact.state !== 'confirmed' || fact.certainty !== 'seen' || fact.quarantined) return { notPlaced: 'not_confirmed' }
  if (model.unreadable) return { notPlaced: 'model_unreadable' }
  const row = rowOf(fact, input.controlClass)
  if (!row) return { notPlaced: 'no_row' }
  const confirmed = confirmedOf(fact)
  const components = confirmed.filter((id) => model.components.has(id))
  let elements: string[]
  switch (row) {
    case 'transit':
      elements = confirmed.filter((id) => model.flows.has(id))
      break
    case 'at_rest':
      elements = components.filter((id) => model.components.get(id)!.type === 'STORE')
      break
    case 'identity':
      elements = fact.kind === 'sign_in'
        ? components.filter((id) => {
          // Every group reaching it covered by this fact: another fact's word never places this one's control.
          const cov = signInCoverage(model, input.groups ?? [], input.facts ?? [], id)
          return cov.covered && Object.values(cov.groups).every((by) => by === fact.id)
        })
        : confirmed.filter((id) => model.components.has(id) || model.flows.has(id))
      break
    case 'entry': {
      const reachedFromOutside = (id: string) => (model.into.get(id) ?? []).some((f) => {
        const src = model.components.get(f.source)
        return !src || isOutside(model, src)
      })
      elements = components.filter(reachedFromOutside)
      const place = fact.enforcing_place ? model.components.get(fact.enforcing_place) : undefined
      // The named place: a part of the system, never one the person excepted or holds likely different.
      if (!elements.length && place && !isOutside(model, place) && !excludedOf(fact).has(fold(place.id))) elements = [place.id]
      break
    }
    case 'segment':
    case 'watch': {
      // A flow in scope keeps the control on the elements: a boundary would credit what the flow is not.
      const boundary = confirmed.length === components.length ? boundaryOf(model, components) : null
      elements = boundary ? [boundary] : components
      break
    }
  }
  const out = [...new Set(elements)].sort()
  return out.length ? { row, elements: out } : { notPlaced: 'nothing_to_place' }
}

