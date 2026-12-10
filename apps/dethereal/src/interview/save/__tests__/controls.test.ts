/**
 * The control step against an in-memory record and entry: its time, the marker a stopped run leaves, and a record the
 * journal does not vouch for.
 */
import { describe, expect, it } from 'vitest'
import { emptyRecord, type InterviewRecord } from '../../record/schema.js'
import { stepControls, type ControlCommit, type ControlRef, type ControlStepDeps } from '../controls.js'
import { fakeControls } from './fake-controls.js'
import { mergeReexport } from '../merge.js'
import { detachments } from '../detach.js'

const fact = (keys: string[]) => ({
  id: 'f-1', kind: 'reach' as const, words: 'w', certainty: 'seen' as const, state: 'confirmed' as const,
  confirmed: [{ elementId: 'c-1', how: 'named' as const }], shown: [], exceptions: [], likely_different: [],
  controls: keys.map((key) => ({ key, classId: 'cls', name: 'Control', class: { name: 'Control' }, fields: { on: true }, supports: ['c-1'], pushed: 'none' as const })),
})

function harness(keys: string[], opts: { creating?: ControlRef; clock?: { t: number } } = {}) {
  const controls = fakeControls()
  const state = { record: { ...emptyRecord(), facts: [fact(keys)] } as InterviewRecord, creating: opts.creating, commits: 0 }
  const clock = opts.clock ?? { t: 0 }
  const deps: ControlStepDeps = {
    platform: controls.methods as never,
    modelId: 'm-1',
    mapping: new Map([['c-1', 'p-1']]),
    recreate: [],
    async commit<T>(build: (r: InterviewRecord, c: ControlRef | undefined) => ControlCommit<T>) {
      const built = build(state.record, state.creating)
      if (built.record) state.record = built.record
      if (built.creating !== undefined) state.creating = built.creating ?? undefined
      state.commits++
      return built.result
    },
    call: (run) => run(),
    deadline: 100_000,
    createReserveMs: 10_000,
    now: () => clock.t,
  }
  return { controls, state, deps, clock }
}

describe('the control step', () => {
  it('attaches to the elements as the platform knows them', async () => {
    const h = harness(['k-1'])
    expect(await stepControls(h.deps)).toEqual({ stepped: { supported: 1, awaiting: 0, unknown: 0, failed: 0 }, supported: new Set(['p-1']) })
    expect(h.controls.calls.at(-1)).toEqual({ op: 'supportControl', args: ['ctl-new-1', ['p-1']] })
    // Recorded in the record's ids, as its elements are; the platform's are what was sent.
    expect(h.state.record.facts![0]!.controls![0]).toMatchObject({ pushed: 'supported', attached: ['c-1'] })
  })

  it('starts no making without the time it needs, and leaves the rest to the next save', async () => {
    const h = harness(['k-1', 'k-2', 'k-3'])
    // Each making takes 30 s of the 100 s: the third would start with 40 s left, under its 50 s reserve.
    h.controls.set.create = async () => { h.clock.t += 30_000; return `ctl-${h.clock.t}` }
    const r = await stepControls({ ...h.deps, createReserveMs: 50_000 })
    expect(r.stepped).toEqual({ supported: 2, awaiting: 0, unknown: 0, failed: 1 })
    expect(h.controls.calls.filter((c) => c.op === 'createControl')).toHaveLength(2)
    expect(h.state.record.facts![0]!.controls!.map((c) => c.pushed)).toEqual(['supported', 'supported', 'none'])
    expect(h.state.creating).toBeUndefined()
  })

  it('a step past its deadline stops the step there, the control kept where it stood', async () => {
    const h = harness(['k-1'])
    h.controls.set.create = async () => { h.clock.t = 200_000; return 'ctl-late' }
    expect((await stepControls(h.deps)).stepped).toEqual({ supported: 0, awaiting: 0, unknown: 0, failed: 1 })
    expect(h.controls.calls.map((c) => c.op)).toEqual(['modelFolder', 'createControl'])
    expect(h.state.record.facts![0]!.controls![0]).toMatchObject({ pushed: 'created', controlId: 'ctl-late' })
  })

  it('a marker a stopped run left: that control is not known, the marker cleared, the others stepped', async () => {
    const h = harness(['k-1', 'k-2'], { creating: { fact: 'F-1', key: 'K-1' } })
    const r = await stepControls({ ...h.deps, recreate: [{ fact: 'f-1', key: 'k-1' }] })
    expect(r.stepped).toEqual({ supported: 1, awaiting: 0, unknown: 1, failed: 0 })
    expect(h.state.record.facts![0]!.controls!.map((c) => c.pushed)).toEqual(['unknown', 'supported'])
    expect(h.state.creating).toBeUndefined()
  })

  it('attaches nothing a turn withdrew or changed while a call ran; the next save steps it from the record then', async () => {
    for (const change of [
      (f: any) => ({ ...f, state: 'retracted', confirmed: [] }),
      (f: any) => ({ ...f, controls: [{ ...f.controls[0], supports: ['c-1', 'c-2'] }] }),
      (f: any) => ({ ...f, controls: [{ ...f.controls[0], fields: { on: false } }] }),
    ]) {
      const h = harness(['k-1'])
      h.controls.set.create = async () => {
        h.state.record = { ...h.state.record, facts: [change(h.state.record.facts![0])] }
        return 'ctl-1'
      }
      expect((await stepControls(h.deps)).stepped).toMatchObject({ supported: 0, failed: 1 })
      expect(h.controls.calls.map((c) => c.op)).not.toContain('supportControl')
      expect(h.state.record.facts![0]!.controls![0]).toMatchObject({ pushed: 'created', controlId: 'ctl-1' })
    }
  })

  it('an attachment sent and not confirmed is still the save\'s own write', async () => {
    const h = harness(['k-1'])
    h.controls.set.support = false
    const r = await stepControls(h.deps)
    expect(r.stepped).toMatchObject({ supported: 0, failed: 1 })
    expect(r.supported).toEqual(new Set(['p-1']))
    expect(h.state.record.facts![0]!.controls![0]).toMatchObject({ pushed: 'created' })
  })

})

describe('the re-export\'s controls rule', () => {
  const split = (name: string, controls: Array<{ id: string }>): any => ({
    manifest: { format: 'split', model: { name: 'M' } },
    structure: { defaultBoundary: { id: 'root', components: [{ id: 'c-1', name, type: 'PROCESS', controls }] } },
    dataFlows: [], dataItems: [], attributes: {},
  })
  const kept = (m: any) => m.structure.defaultBoundary.components[0]

  it('an element changed locally keeps the platform\'s controls when its own are as pushed', () => {
    const r = mergeReexport(split('Renamed', [{ id: 'a' }]), split('Web', [{ id: 'a' }]), split('Web', [{ id: 'a' }, { id: 'new' }]), new Map()) as any
    expect(kept(r.split)).toMatchObject({ name: 'Renamed', controls: [{ id: 'a' }, { id: 'new' }] })
  })

  it('keeps its own controls when it changed them, or when the base is the files themselves', () => {
    const own = mergeReexport(split('Renamed', [{ id: 'mine' }]), split('Web', [{ id: 'a' }]), split('Web', [{ id: 'a' }, { id: 'new' }]), new Map()) as any
    expect(kept(own.split).controls).toEqual([{ id: 'mine' }])
    const local = split('Renamed', [{ id: 'mine' }])
    const replay = mergeReexport(local, local, split('Web', [{ id: 'a' }]), new Map(), { keep: new Set(['c-1']), filesWon: true }) as any
    expect(kept(replay.split).controls).toEqual([{ id: 'mine' }])
  })
})

describe('what a save takes off', () => {
  const c = (over: Record<string, unknown> = {}) => ({ key: 'k', classId: 'cls', fields: {}, supports: ['c-1'], pushed: 'supported' as const, controlId: 'ctl', attached: ['b-1', 'c-1'], ...over })
  const f = (id: string, control: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({ ...fact([]), id, controls: [c(control)], ...over })
  const rec = (...facts: unknown[]) => ({ ...emptyRecord(), facts }) as never
  it('the elements it attached that the placement no longer gives; all of them for a retracted fact', () => {
    expect(detachments(rec(f('f-1')))).toEqual(new Map([['ctl', new Set(['b-1'])]]))
    expect(detachments(rec(f('f-1', {}, { state: 'retracted', confirmed: [] })))).toEqual(new Map([['ctl', new Set(['b-1', 'c-1'])]]))
    expect(detachments(rec(f('f-1', { attached: ['C-1'] })))).toEqual(new Map())
  })
  it('a control held by several facts stays where any live fact places it; a quarantined one is not acted on', () => {
    expect(detachments(rec(f('f-old', {}, { state: 'retracted', confirmed: [] }), f('f-new', { supports: ['b-1'], attached: [] })))).toEqual(new Map([['ctl', new Set(['c-1'])]]))
    expect(detachments(rec(f('f-1', { quarantined: true })))).toEqual(new Map())
  })
})
