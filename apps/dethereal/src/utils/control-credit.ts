/**
 * Which elements a model's controls credit, as the platform's coverage counts (coverage-tools, control gaps) credit
 * them (the risk assessment walks deeper; the threat report counts direct controls only): a control on an element credits
 * that element; on a boundary (the root's included), also the boundary's direct children (its components and nested
 * boundaries, one level), never deeper; on a flow or a data item, that flow or item only; on the model itself, nothing.
 *
 * And which controls count at all. The engines credit a control only with a countermeasure, which no local file holds.
 * Offline, the nearest honest sign is used: the control exists on the platform (its library file brownfield or
 * partially pushed) with at least one stated value there, from which the platform works its countermeasures out. It
 * cannot tell a secure value from an insecure one, so every count it feeds is approximate, and it feeds counts and
 * scores only: never a write, a fill or a gate, and a warning only to make it stricter (a control it doesn't count no
 * longer clears one).
 */
import { listControlFiles, readControlFile } from '@dethernety/dt-core'
import { RECORD_MAX_BYTES, validateRecord, type InterviewRecord } from '../interview/record/schema.js'
import { readRepoJson } from './state-store.js'

/** A reference as an element's `controls` list holds it. */
export interface ControlRef {
  id?: string | null
}

interface Holder {
  id?: unknown
  controls?: unknown
}
interface BoundaryLike extends Holder {
  components?: Holder[]
  boundaries?: BoundaryLike[]
}

/** The model as its files hold it: the structure's root, the flows and the data items. */
export interface CreditModel {
  root: BoundaryLike | null | undefined
  dataFlows?: readonly Holder[]
  dataItems?: readonly Holder[]
}

const refsOf = (h: Holder): ControlRef[] => (Array.isArray(h.controls) ? (h.controls as ControlRef[]) : [])
const idOf = (h: Holder): string | null => (typeof h.id === 'string' ? h.id : null)

/** The ids of the elements the model's controls credit, `credits` deciding which references count. */
export function creditedElements(model: CreditModel, credits: (ref: ControlRef) => boolean): Set<string> {
  const out = new Set<string>()
  const add = (h: Holder) => {
    const id = idOf(h)
    if (id !== null) out.add(id)
  }
  const has = (h: Holder) => refsOf(h).some(credits)
  const walk = (b: BoundaryLike) => {
    const own = has(b)
    if (own) add(b)
    for (const c of b.components ?? []) if (own || has(c)) add(c)
    for (const child of b.boundaries ?? []) {
      // A nested boundary is the parent's direct child: credited by it, its own children not.
      if (own) add(child)
      walk(child)
    }
  }
  if (model.root) walk(model.root)
  for (const h of [...(model.dataFlows ?? []), ...(model.dataItems ?? [])]) if (has(h)) add(h)
  return out
}

/** A value the platform holds as stated: anything but none, an empty text or an empty list. */
const stated = (v: unknown): boolean => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)

/**
 * Which of the model's controls count offline: those on the platform (brownfield or partially pushed, not
 * tombstoned) with a stated value there. A file that can't be read counts for nothing. A control the interview holds
 * counts as its record says: only once the save attached it with a countermeasure (`supported`), never while it waits,
 * after a changed value until the save attaches it again, or once its fact is retracted.
 */
export async function controlCredits(dir: string): Promise<(ref: ControlRef) => boolean> {
  const counted = await creditedControlIds(dir)
  return (ref) => typeof ref.id === 'string' && counted.has(ref.id)
}

/** The ids of the controls that count offline, as `controlCredits` counts them. */
export async function creditedControlIds(dir: string): Promise<Set<string>> {
  const counted = new Set<string>()
  for (const id of await listControlFiles(dir).catch(() => [] as string[])) {
    try {
      const file = (await readControlFile(dir, id)) as { lifecycle?: unknown; classes?: unknown } | null
      if (!file || (file.lifecycle !== 'brownfield' && file.lifecycle !== 'partially-pushed') || !Array.isArray(file.classes)) continue
      const values = (c: unknown): unknown[] => {
        const p = (c as { platformAttributes?: unknown } | null)?.platformAttributes
        return p && typeof p === 'object' && !Array.isArray(p) ? Object.values(p) : []
      }
      if (file.classes.some((c) => values(c).some(stated))) counted.add(id)
    } catch {
      // A file that can't be read, or isn't shaped as one, counts for nothing.
    }
  }
  const record = await readRepoJson(dir, '.dethereal/interview-record.json', { maxBytes: RECORD_MAX_BYTES })
    .then((raw): InterviewRecord | null => (raw === null ? null : validateRecord(raw)))
    .catch(() => null)
  const held = new Set<string>()
  const attached = new Set<string>()
  for (const fact of record?.facts ?? []) {
    for (const c of fact.controls ?? []) {
      if (!c.controlId) continue
      held.add(c.controlId)
      if (c.pushed === 'supported' && !c.quarantined && fact.state !== 'retracted') attached.add(c.controlId)
    }
  }
  for (const id of held) {
    if (attached.has(id)) counted.add(id)
    else counted.delete(id)
  }
  return counted
}

/** The words every offline count it feeds carries. */
export const CREDIT_APPROXIMATE_NOTE =
  'Approximate, as of the last sync: counts controls on the platform with at least one value set; the values are not checked for security. The platform credits only the countermeasures it derives from them.'

/** Whether the model names any control at all (counted or not): one is assigned, whatever it credits. */
export function anyControlReference(model: CreditModel): boolean {
  const walk = (b: BoundaryLike): boolean => refsOf(b).length > 0 || (b.components ?? []).some((c) => refsOf(c).length > 0) || (b.boundaries ?? []).some(walk)
  return (model.root ? walk(model.root) : false) || [...(model.dataFlows ?? []), ...(model.dataItems ?? [])].some((h) => refsOf(h).length > 0)
}
