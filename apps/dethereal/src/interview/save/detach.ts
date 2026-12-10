/**
 * The attachments a save made that the control's placement no longer gives, taken out of the model's files before the
 * push: a push replaces each element's controls, so the platform drops them there, and another model's elements are
 * never touched. Only elements the save attached (`attached`) come off, whatever took them out of `supports` (an
 * exception, a retraction, a placement that shrank); an attachment made in the platform's editor is never removed.
 */
import type { InterviewRecord } from '../record/schema.js'
import { fold } from '../util.js'

/** By control id: the elements (case-folded) it comes off. */
export type Detachments = Map<string, Set<string>>

export function detachments(record: InterviewRecord): Detachments {
  const off: Detachments = new Map()
  // A control held by several facts stays where any live fact places it.
  const kept = new Map<string, Set<string>>()
  for (const fact of record.facts ?? []) {
    for (const c of fact.controls ?? []) {
      // A control whose platform reference this machine can't vouch for is not acted on.
      if (!c.controlId || c.quarantined) continue
      const supports = fact.state === 'retracted' ? new Set<string>() : new Set(c.supports.map(fold))
      if (fact.state !== 'retracted') kept.set(c.controlId, new Set([...(kept.get(c.controlId) ?? []), ...supports]))
      const gone = (c.attached ?? []).map(fold).filter((id) => !supports.has(id))
      if (gone.length) off.set(c.controlId, new Set([...(off.get(c.controlId) ?? []), ...gone]))
    }
  }
  for (const [id, set] of off) {
    for (const k of kept.get(id) ?? []) set.delete(k)
    if (!set.size) off.delete(id)
  }
  return off
}

/** A model file's JSON with the detachments taken out of its elements' `controls`; null when nothing changed. */
export function withoutDetached(doc: unknown, detach: Detachments): unknown | null {
  if (!detach.size) return null
  let changed = false
  const visit = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(visit)
    if (!v || typeof v !== 'object') return v
    const o = v as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(o)) out[k] = visit(x)
    if (typeof o.id === 'string' && Array.isArray(o.controls)) {
      const id = fold(o.id)
      const kept = (o.controls as unknown[]).filter((ref) => {
        const cid = (ref as { id?: unknown } | null)?.id
        return !(typeof cid === 'string' && detach.get(cid)?.has(id))
      })
      if (kept.length !== o.controls.length) {
        changed = true
        out.controls = kept
      }
    }
    return out
  }
  const next = visit(doc)
  return changed ? next : null
}
