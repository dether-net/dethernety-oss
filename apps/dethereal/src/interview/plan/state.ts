/**
 * Where the interview stands for each key part: what its shared facts say of it, and its class checks. The exit, the
 * counts, C8 and the quality score of an interview-built model read it.
 *
 * It reads the model's key parts and the record only, and imports nothing that reaches the platform: the gates load it
 * in a worker bundle.
 */
import type { InterviewRecord } from '../record/schema.js'

/** A key part: a Tier 1–2 component or a flow touching one, with its current class. */
export interface KeyPart {
  id: string
  kind: 'component' | 'flow'
  classId?: string
}

/** What a fact says of an element: confirmed for it, stated different there, or not settled for it. */
export type FactCheck = 'confirmed' | 'excepted' | 'not_assessed'
/** A key part's class checks: a line handed out and not answered, handed to a role, or nothing open. */
export type ChecksState = 'open' | 'handed' | 'asked'

export interface PartState {
  elementId: string
  /** By fact kind, and by user group for sign-in (`sign_in:<group id>`) */
  facts: Record<string, FactCheck>
  checks: ChecksState
  /** The fields whose line was handed out and not answered, sorted */
  open: string[]
  /** The lines answered: neither open nor handed to a role */
  answered: number
  /** The roles its lines were handed to, as the person named them (blanks folded to one space), sorted */
  handedTo: string[]
}

const HANDED = 'handed:'
/** The role a `handed:<role>` verdict names, as the turn says it back. */
const roleOf = (verdict: string) => verdict.slice(HANDED.length).replace(/\s+/g, ' ').trim()

const RANK: Record<FactCheck, number> = { not_assessed: 0, confirmed: 1, excepted: 2 }
const fold = (s: string) => s.toLowerCase()

/**
 * Each key part's state, in the key parts' order. A stated difference outranks a confirmation, and a confirmation an
 * unsettled scope, so what the person said differs is never hidden. A line that was cut, or never handed out, holds
 * no element open: its field stays not assessed. A line whose field was since edited in the editor (or can't be
 * vouched for) is closed, as the editor's: it is never asked again. An answer given under another class than the
 * element's now is ignored: the class change voided it.
 */
export function planState(model: { keyParts: readonly KeyPart[] }, record: InterviewRecord): PartState[] {
  const facts = new Map<string, Record<string, FactCheck>>()
  const put = (elementId: string, key: string, state: FactCheck) => {
    const at = fold(elementId)
    const row = facts.get(at) ?? {}
    if (row[key] === undefined || RANK[state] > RANK[row[key]!]) row[key] = state
    facts.set(at, row)
  }
  for (const f of record.facts ?? []) {
    if (f.state === 'retracted') continue
    const keys = f.kind === 'sign_in' && f.user_groups?.length ? f.user_groups.map((g) => `sign_in:${g}`) : [f.kind]
    // A quarantined or demoted fact confirms nothing; a demoted fact's exceptions still stand, as the fill keeps them.
    const settled = !f.quarantined && f.state !== 'demoted'
    for (const key of keys) {
      for (const c of f.confirmed) put(c.elementId, key, settled ? 'confirmed' : 'not_assessed')
      for (const e of f.exceptions) put(e.elementId, key, f.quarantined ? 'not_assessed' : 'excepted')
      for (const el of [...f.likely_different, ...f.shown]) put(el, key, 'not_assessed')
    }
  }
  const valuesOf = new Map(Object.entries(record.values).map(([el, fields]) => [fold(el), fields]))
  return model.keyParts.map((p) => {
    const answers = (record.answers ?? []).filter((a) => fold(a.elementId) === fold(p.id) && a.classId === p.classId)
    const editors = (field: string) => {
      const v = valuesOf.get(fold(p.id))?.[field]
      return !!(v?.edited || v?.quarantined)
    }
    const open = [...new Set(answers.filter((a) => a.verdict === 'open' && !editors(a.field)).map((a) => a.field))].sort()
    const handedTo = [...new Set(answers.filter((a) => a.verdict.startsWith(HANDED)).map((a) => roleOf(a.verdict)))].sort()
    const answered = answers.filter((a) => a.verdict !== 'open' && !a.verdict.startsWith(HANDED)).length
    const checks: ChecksState = open.length ? 'open' : handedTo.length ? 'handed' : 'asked'
    return { elementId: p.id, facts: facts.get(fold(p.id)) ?? {}, checks, open, answered, handedTo }
  })
}
