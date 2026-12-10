/**
 * The knowledge graph's rules for the plan's classes, read only to group and order the class checks and to count the
 * risks left unchecked. Only each rule's id, kind and trigger are read: no name, threat, technique or criticality is
 * held, and nothing read here is written anywhere. Read fresh for each plan build; nothing is kept between calls.
 *
 * The build is all or nothing: a graph that is absent, refuses this caller, fails or is late for any class gives
 * `none` for the whole build, so a count is never made from part of the graph.
 */
import { gql } from '@apollo/client'
import { parseConditionGroups, type PredicateGroup } from '@dethernety/dt-module/condition-groups'
import { conditionGroupsMalformed, foldCapability, isValidationFailure, KG_CAPABILITY, type KgAbsentReason, type KgCapability } from '../../triage/kg.js'
import { Late, beforeDeadline } from '../save/deadline.js'

/** The least the plan needs of a class's rules: no name, threat, technique or criticality. */
export const KG_PLAN_RULES = gql`
  query KgPlanRules($classId: String!) {
    kgRules(where: { classId: { eq: $classId } }) {
      ruleId
      kind
      conditionGroups
    }
  }
`

export interface KgRule {
  ruleId: string
  kind: 'exposure' | 'countermeasure'
  /** OR of AND groups; empty when the rule stored none. */
  groups: PredicateGroup[]
  /** The stored trigger could not be parsed whole: the rule is still ordered by what was kept, but never counted. */
  malformed?: true
}

export type KgNoneReason = KgAbsentReason | 'unread' | 'late'

export type KgRules =
  | { mode: 'kg'; byClass: ReadonlyMap<string, readonly KgRule[]> }
  | { mode: 'none'; reason: KgNoneReason }

/** The platform client as the plan uses it. */
export interface KgClient {
  query(options: { query: unknown; variables?: Record<string, unknown>; fetchPolicy: 'no-cache' }): Promise<unknown>
}

/** The graph's share of the plan's synchronous time: about thirty times the measured cold build. */
export const KG_BUDGET_MS = 10_000
const CONCURRENCY = 4

/**
 * How many predicates a stored trigger holds, so one the parser dropped (a narrower trigger) is seen; -1 for an empty
 * group, which the parser drops although it would always hold.
 */
function predicatesStored(stored: string | null): number {
  if (stored === null) return 0
  try {
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return 0
    if (parsed.some((g) => Array.isArray(g) && g.length === 0)) return -1
    return parsed.reduce((n: number, g) => n + (Array.isArray(g) ? g.length : 0), 0)
  } catch {
    return 0
  }
}

/** One class's rules from the raw answer, deduped by id; null when the answer is not a list of rules. */
function rulesOf(raw: unknown): KgRule[] | null {
  if (!Array.isArray(raw)) return null
  const byId = new Map<string, KgRule>()
  for (const r of raw as Array<Record<string, unknown> | null>) {
    if (!r || typeof r.ruleId !== 'string' || byId.has(r.ruleId)) continue
    const stored = typeof r.conditionGroups === 'string' ? r.conditionGroups : null
    const groups = parseConditionGroups(stored)
    byId.set(r.ruleId, {
      ruleId: r.ruleId,
      // Anything not a countermeasure is counted as a risk: an unknown kind is never left out of the count.
      kind: r.kind === 'countermeasure' ? 'countermeasure' : 'exposure',
      groups,
      ...(conditionGroupsMalformed(stored) || predicatesStored(stored) !== groups.flat().length ? { malformed: true as const } : {}),
    })
  }
  return [...byId.values()]
}

/**
 * The rules of each class, or `none` with why. `deadline` is the caller's; the graph gets at most `KG_BUDGET_MS` of
 * it.
 */
export async function readKgRules(
  client: KgClient,
  classIds: readonly string[],
  opts: { deadline: number; now?: () => number },
): Promise<KgRules> {
  const now = opts.now ?? Date.now
  const until = Math.min(opts.deadline, now() + KG_BUDGET_MS)
  const ids = [...new Set(classIds)]
  try {
    const cap = (await beforeDeadline(() => client.query({ query: KG_CAPABILITY, fetchPolicy: 'no-cache' }), until, now)) as { data?: { kgCapability?: KgCapability } }
    const regime = foldCapability(cap?.data?.kgCapability)
    if (!regime) return { mode: 'none', reason: 'unread' }
    if (regime.regime === 'kg_absent') return { mode: 'none', reason: regime.reason }

    const byClass = new Map<string, KgRule[]>()
    let next = 0
    let failed = false
    const worker = async () => {
      // A failed class ends the build: the other workers start nothing more.
      while (!failed && next < ids.length) {
        const id = ids[next++]!
        const r = (await beforeDeadline(() => client.query({ query: KG_PLAN_RULES, variables: { classId: id }, fetchPolicy: 'no-cache' }), until, now)) as { data?: { kgRules?: unknown } }
        const rules = rulesOf(r?.data?.kgRules)
        if (!rules) throw new Unread()
        byClass.set(id, rules)
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, () => worker().catch((err) => {
      failed = true
      throw err
    })))
    // In the classes' own order, not the order the reads came back: the plan's order never depends on the network.
    return { mode: 'kg', byClass: new Map(ids.map((id) => [id, byClass.get(id)!])) }
  } catch (err) {
    if (err instanceof Late) return { mode: 'none', reason: 'late' }
    if (isValidationFailure(err)) return { mode: 'none', reason: 'module_not_loaded' }
    return { mode: 'none', reason: 'unread' }
  }
}

class Unread extends Error {}
