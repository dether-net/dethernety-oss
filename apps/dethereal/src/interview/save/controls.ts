/**
 * The save's control step, after the model's push: each control a confirmed fact states is made on the platform, its
 * stated fields set (the platform derives its countermeasures from them), and only once it has a countermeasure is it
 * attached to the elements its fact placed it on. Each control's progress is the record's (`pushed`, `controlId`),
 * committed as it moves, so a later run takes it up where it stood; a control is never made twice on the save's own:
 * one whose making was sent with no id recorded is `unknown`, made again only when the person names it.
 */
import type { FactControl, InterviewRecord } from '../record/schema.js'
import { canonicalJson } from '../../utils/canonical-json.js'
import { fold } from '../util.js'
import { Late, beforeDeadline } from './deadline.js'
import type { ControlsStepped } from './entry.js'
import type { SavePlatform } from './platform.js'

/** A fact's control, by the fact's id and the control's key. */
export interface ControlRef {
  fact: string
  key: string
}

const sameRef = (a: ControlRef, b: ControlRef) => fold(a.fact) === fold(b.fact) && fold(a.key) === fold(b.key)

/** A control as the record holds it now: null when its fact or the control is gone. */
function controlAt(record: InterviewRecord, ref: ControlRef): FactControl | null {
  const fact = (record.facts ?? []).find((f) => fold(f.id) === fold(ref.fact))
  return fact?.controls?.find((c) => fold(c.key) === fold(ref.key)) ?? null
}

/**
 * Whether the control is still as it was stepped: its fact confirmed and seen, neither quarantined, its class, fields
 * and elements unchanged. A turn may have withdrawn it while a call ran.
 */
function asStepped(record: InterviewRecord, ref: ControlRef, was: FactControl): boolean {
  const fact = (record.facts ?? []).find((f) => fold(f.id) === fold(ref.fact))
  const c = controlAt(record, ref)
  if (!fact || !c || fact.state !== 'confirmed' || fact.certainty !== 'seen' || fact.quarantined || c.quarantined) return false
  const ids = (x: FactControl) => [...x.supports].map(fold).sort()
  return c.classId === was.classId && canonicalJson(c.fields) === canonicalJson(was.fields) && canonicalJson(ids(c)) === canonicalJson(ids(was))
}

/**
 * The record with one control's platform state set (its id dropped unless given; the elements the save attached kept
 * unless given): null when the control is gone.
 */
export function withControlState(record: InterviewRecord, ref: ControlRef, state: Pick<FactControl, 'pushed' | 'controlId' | 'attached'>): InterviewRecord | null {
  if (!controlAt(record, ref)) return null
  return withControls(record, (f, c) => (fold(f) !== fold(ref.fact) || fold(c.key) !== fold(ref.key) ? c : (() => {
    const { controlId: _id, attached, ...rest } = c
    const keep = state.attached ?? attached
    return { ...rest, pushed: state.pushed, ...(state.controlId !== undefined ? { controlId: state.controlId } : {}), ...(keep?.length ? { attached: keep } : {}) }
  })()))
}

/** The record with each fact's controls mapped. */
function withControls(record: InterviewRecord, map: (factId: string, c: FactControl) => FactControl): InterviewRecord {
  return { ...record, facts: (record.facts ?? []).map((f) => (f.controls ? { ...f, controls: f.controls.map((c) => map(f.id, c)) } : f)) }
}

/**
 * The controls a save steps, in the record's order: those of a confirmed, seen fact, placed, not yet attached and not
 * quarantined. One not made yet is made only with a stated field; one whose making is not known only when the person
 * named it (`recreate`).
 */
export function controlsToStep(record: InterviewRecord, recreate: readonly ControlRef[]): Array<{ ref: ControlRef; control: FactControl }> {
  const out: Array<{ ref: ControlRef; control: FactControl }> = []
  for (const fact of record.facts ?? []) {
    if (fact.state !== 'confirmed' || fact.certainty !== 'seen' || fact.quarantined) continue
    for (const control of fact.controls ?? []) {
      const ref = { fact: fact.id, key: control.key }
      if (control.quarantined || !control.supports.length || control.pushed === 'supported') continue
      if (control.pushed === 'unknown' && !recreate.some((r) => sameRef(r, ref))) continue
      if (control.pushed !== 'created' && !Object.keys(control.fields).length) continue
      if (control.pushed === 'created' && !control.controlId) continue
      out.push({ ref, control })
    }
  }
  return out
}

/** What a commit under the save's compare-and-set builds: the record (unchanged when absent) and the entry's marker. */
export interface ControlCommit<T> {
  record?: InterviewRecord
  /** The control whose making is about to be sent; null clears the marker; absent leaves it. */
  creating?: ControlRef | null
  result: T
}

export interface ControlStepDeps {
  platform: SavePlatform
  modelId: string
  /** Local → platform ids from the push: a control's elements as the platform knows them. */
  mapping: ReadonlyMap<string, string>
  /** Whether the pushed payload carried a control on an element (unknown on a replay without the payload). */
  payloadCarries?: (controlId: string, elementId: string) => boolean
  /** The controls whose making is not known that the person named to be made again. */
  recreate: readonly ControlRef[]
  /**
   * A commit under the save's compare-and-set, built from the record as it is (quarantined when the journal doesn't
   * vouch for it: nothing quarantined is stepped) and the entry's marker.
   */
  commit<T>(build: (record: InterviewRecord, creating: ControlRef | undefined) => ControlCommit<T>): Promise<T>
  /** A platform call through the save's fault hook. */
  call<T>(run: () => Promise<T>): Promise<T>
  /** The step's own deadline: past it, nothing more is started (the push's fetch has its time after it). */
  deadline: number
  /** The least time a control's making is started with: once sent, it is waited for. */
  createReserveMs: number
  now: () => number
}

export interface ControlsDone {
  stepped: ControlsStepped
  /** Platform ids of the elements a control's attachment was sent for in this run: the save's own writes. */
  supported: Set<string>
}

/** The step, from the record's state and the entry's marker; never throws for a platform failure (counted instead). */
export async function stepControls(d: ControlStepDeps): Promise<ControlsDone> {
  const stepped: ControlsStepped = { supported: 0, awaiting: 0, unknown: 0, failed: 0 }
  const supported = new Set<string>()
  // A marker left by a run that stopped after sending a making: that control is not known, and not made again in
  // this run whatever the person named.
  let unknownHere: ControlRef | undefined
  const todo = await d.commit((record, creating) => {
    let next = record
    // The elements the push no longer carried a control on came off with it. Not known without the payload (a
    // replay): left for the next save.
    const carries = d.payloadCarries
    if (carries) {
      next = withControls(next, (_f, c) => {
        if (!c.controlId || c.quarantined || !c.attached?.length) return c
        const still = c.attached.filter((id) => carries(c.controlId!, id))
        if (still.length === c.attached.length) return c
        const { attached: _was, ...rest } = c
        return still.length ? { ...rest, attached: still } : rest
      })
    }
    if (creating) {
      const c = controlAt(record, creating)
      if (c && c.pushed !== 'supported' && c.pushed !== 'created') next = withControlState(next, creating, { pushed: 'unknown' }) ?? next
      unknownHere = creating
    }
    const list = controlsToStep(next, d.recreate).filter((x) => !unknownHere || !sameRef(x.ref, unknownHere))
    return { ...(canonicalJson(next) !== canonicalJson(record) ? { record: next } : {}), ...(creating ? { creating: null } : {}), result: list }
  })
  if (unknownHere) stepped.unknown++

  let folder: string | null | 'unread' | undefined
  const timely = <T>(run: () => Promise<T>) => beforeDeadline(() => d.call(run), d.deadline, d.now)
  const to = (id: string) => d.mapping.get(id) ?? id
  for (let i = 0; i < todo.length; i++) {
    const { ref, control } = todo[i]!
    try {
      let controlId = control.pushed === 'created' ? control.controlId! : null
      if (!controlId) {
        if (folder === undefined) folder = await timely(() => d.platform.modelFolder(d.modelId))
        if (folder === 'unread') {
          stepped.failed++
          continue
        }
        // Once sent, the making is waited for: one cut short could be made again.
        if (d.deadline - d.now() < d.createReserveMs) throw new Late()
        const marked = await d.commit((record) =>
          asStepped(record, ref, control) && controlAt(record, ref)!.pushed === control.pushed ? { creating: ref, result: true } : { result: false })
        if (!marked) continue
        const made = await d.call(() => d.platform.createControl(nameOf(control), control.classId, folder === null ? undefined : (folder as string)))
        const state = made === 'unknown' ? { pushed: 'unknown' as const } : { pushed: 'created' as const, controlId: made }
        await d.commit((record) => {
          const next = withControlState(record, ref, state)
          return { ...(next ? { record: next } : {}), creating: null, result: undefined }
        })
        if (made === 'unknown') {
          stepped.unknown++
          continue
        }
        controlId = made
      }
      if (!(await timely(() => d.platform.setControlAttributes(controlId!, control.classId, control.fields)))) {
        stepped.failed++
        continue
      }
      const countermeasures = await timely(() => d.platform.controlCountermeasures(controlId!))
      if (countermeasures === 'unread') {
        stepped.failed++
        continue
      }
      // Not attached until it has a countermeasure: a control that counters nothing credits nothing.
      if (countermeasures === 0) {
        stepped.awaiting++
        continue
      }
      // Not attached if a turn withdrew or changed it meanwhile: the next save steps it from the record as it is then.
      const elements = [...new Set(control.supports.map(to))]
      // Sent, the edges may land whatever the answer: the save's own write either way, recorded before it is sent.
      const sending = await d.commit((record) => {
        const now = controlAt(record, ref)
        if (!now || !asStepped(record, ref, control)) return { result: false }
        // In the record's own ids, as `supports` is: the remap after the push carries both alike.
        const attached = [...new Set([...(now.attached ?? []), ...control.supports])].sort()
        const next = withControlState(record, ref, { pushed: now.pushed, controlId: now.controlId, attached })
        return { ...(next ? { record: next } : {}), result: true }
      })
      if (!sending) {
        stepped.failed++
        continue
      }
      for (const e of elements) supported.add(e)
      if (!(await timely(() => d.platform.supportControl(controlId!, elements)))) {
        stepped.failed++
        continue
      }
      const id = controlId
      await d.commit((record) => {
        const next = withControlState(record, ref, { pushed: 'supported', controlId: id })
        return { ...(next ? { record: next } : {}), result: undefined }
      })
      stepped.supported++
    } catch (err) {
      if (!(err instanceof Late)) throw err
      // Out of time: this control and the rest are taken up by the next save.
      stepped.failed += todo.length - i
      break
    }
  }
  return { stepped, supported }
}

/** The control's name on the platform: the one the person gave it. */
const nameOf = (control: FactControl): string => (control as FactControl & { name?: string }).name ?? control.key
