/**
 * The risks left unchecked on the key parts: the rules of an element's class that the platform would neither fire nor
 * rule out on what the model states, and that a stated answer could still fire. Computed at the plan build and the
 * final read-back only.
 *
 * Per element and risk rule (each counted once):
 * - **fires**: a trigger group holds, with the platform's semantics (a negated predicate holds on an absent field):
 *   the risk is found, not unchecked;
 * - **unchecked**: no group holds, and a group is still open: none of its predicates on a stated field fails, and one
 *   of them needs a field that is not stated.
 *
 * A field held as null (not known) is not stated: it still waits for an answer. Countermeasure rules are not risks and
 * are not counted.
 */
import { evaluatePredicate, type AttributeMap } from '@dethernety/dt-module/condition-groups'
import type { KgRules } from './rules.js'

export interface KeyPart {
  id: string
  /** The element's class; an unclassed element has no rules to count. */
  classId: string | null
  /** The element's attributes as its file holds them. */
  attributes: Record<string, unknown>
}

/**
 * The count over rules read from the graph, or null when it cannot be counted exactly: a key part's class has no rules
 * read (outside the plan's module, or a mixed plan), or a rule's trigger could not be parsed whole.
 */
export function uncheckedRisks(rules: Extract<KgRules, { mode: 'kg' }>, keyParts: readonly KeyPart[]): number | null {
  let unchecked = 0
  for (const el of keyParts) {
    if (!el.classId) continue
    const classRules = rules.byClass.get(el.classId)
    if (!classRules) return null
    // Whether a group fires is judged on the attributes as stored, as the platform judges them (a stored null fails a
    // negated predicate there); whether a field waits for an answer, on what is stated (null is "not known").
    const held: AttributeMap = { ...(el.attributes ?? {}) }
    const isStated = (field: string) => Object.hasOwn(held, field) && held[field] !== null && held[field] !== undefined
    for (const rule of classRules) {
      if (rule.kind !== 'exposure') continue
      if (rule.malformed) return null
      let fires = false
      let open = false
      for (const group of rule.groups) {
        const verdicts = group.map((p) => evaluatePredicate(p, held))
        if (group.length && verdicts.every((v) => v === 'satisfied')) {
          fires = true
          break
        }
        const failsOnStated = group.some((p, i) => verdicts[i] === 'unsatisfied' && isStated(p.attribute))
        // A negated predicate already holds on an unstated field; any other one waits for an answer.
        const needsAnswer = group.some((p, i) => verdicts[i] !== 'satisfied' && !isStated(p.attribute))
        if (!failsOnStated && needsAnswer) open = true
      }
      if (!fires && open) unchecked++
    }
  }
  return unchecked
}
