/**
 * The interview's load measures (score/timing.ts) and the forms they are read from (score/timing-sources.ts):
 * hand-counted synthetic turns, events, pane captures, OpenCode exports and Codex rollouts, and the transcript
 * fixtures of each harness for the tool naming.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseRun, type Harness } from '../transcripts/index.js'
import type { TranscriptEvent } from '../transcripts/types.js'
import { compareToBaseline, countedCalls, dethereal, gateStart, percentile, recoveries, RETRY_CODES, timingReport, turnKind, words, type TimingCall, type TimingTurn } from '../score/timing.js'
import { RETRYABLE } from '../../interview/turn/turn.js'
import { approvalTimes, dialogWindows, joinSessions, timingCall, turnsFromClaudePane, turnsFromCodexRollout, turnsFromEvents, turnsFromOpenCodeExport } from '../score/timing-sources.js'
import { runTimingCli } from '../score/timing-cli.js'

const S = 1000
const turn = (over: Partial<TimingTurn> & { calls?: TimingCall[] | null } = {}): TimingTurn => ({
  person: true,
  waitMs: 10 * S,
  waitResolution: 'ms',
  gapBeforeMs: 30 * S,
  gapResolution: 'ms',
  calls: [],
  callCount: over.calls?.length ?? 0,
  question: 'A question?',
  dialogMs: 0,
  ...over,
})
const calls = (...tools: string[]): TimingCall[] => tools.map((tool) => ({ tool }))

describe('the measures', () => {
  it('names a Dethereal tool from any harness, and nothing else', () => {
    expect(dethereal('dethereal.interview_save')).toBe('interview_save')
    expect(dethereal('mcp__plugin_dethereal_dethereal__interview_turn')).toBe('interview_turn')
    expect(dethereal('mcp__dethereal__list_folders')).toBe('list_folders')
    expect(dethereal('dethereal_interview_read')).toBe('interview_read')
    expect(dethereal('Read')).toBeNull()
  })

  it('takes a refused turn as a recovery by the server\'s own retry codes', () => {
    expect([...RETRY_CODES].sort()).toEqual([...RETRYABLE].sort())
  })

  it('counts calls by the rules: class lookups, auth before a save and the recoveries are not counted', () => {
    expect(countedCalls(turn({ calls: calls() }))).toBe(0)
    expect(countedCalls(turn({ calls: calls('interview_turn') }))).toBe(1)
    expect(countedCalls(turn({ calls: calls('interview_turn', 'interview_turn') }))).toBe(2)
    expect(countedCalls(turn({ calls: calls('match_classes', 'get_classes', 'interview_turn') }))).toBe(1)
    expect(countedCalls(turn({ calls: calls('auth_status', 'interview_turn', 'interview_save') }))).toBe(2)
    expect(countedCalls(turn({ calls: calls('auth_status', 'interview_turn') }))).toBe(2)
    const recovery: TimingCall[] = [{ tool: 'interview_read', result: '{"code":"save_unfinished"}' }, { tool: 'interview_save' }, { tool: 'interview_read' }, { tool: 'interview_turn' }]
    expect(countedCalls(turn({ calls: recovery }))).toBe(2)
    const resaved: TimingCall[] = [{ tool: 'interview_turn' }, { tool: 'interview_save', result: '{"code":"still_saving"}' }, { tool: 'interview_save' }]
    expect(countedCalls(turn({ calls: resaved }))).toBe(2)
    const waited: TimingCall[] = [{ tool: 'interview_turn' }, { tool: 'interview_save', result: '{"kind":"busy","save_id":"s1"}' }, { tool: 'interview_save' }]
    expect(countedCalls(turn({ calls: waited }))).toBe(2)
    const refusedBusy: TimingCall[] = [{ tool: 'interview_turn' }, { tool: 'interview_save', result: '{"error":"busy"}' }, { tool: 'interview_save' }]
    expect(countedCalls(turn({ calls: refusedBusy }))).toBe(3)
    expect(countedCalls(turn({ calls: null, callCount: 3 }))).toBeNull()
  })

  it('tells a boundary, an opening and an answer turn apart; a recovery save marks no boundary', () => {
    expect(turnKind(turn({ calls: calls('interview_turn', 'interview_save') }))).toBe('boundary')
    expect(turnKind(turn({ calls: calls('update_model') }))).toBe('boundary')
    expect(turnKind(turn({ calls: calls('interview_read') }))).toBe('opening')
    expect(turnKind(turn({ calls: [{ tool: 'model_state', action: 'merge_pulled' }] }))).toBe('opening')
    expect(turnKind(turn({ calls: [{ tool: 'model_state', action: 'get' }] }))).toBe('answer')
    expect(turnKind(turn({ calls: [{ tool: 'interview_read', result: 'save_unfinished' }, { tool: 'interview_save' }, { tool: 'interview_read' }] }))).toBe('opening')
    expect(turnKind(turn({ calls: null, callCount: 2, boundaryMarker: true }))).toBe('boundary')
    expect(turnKind(turn({ calls: null, callCount: 2 }))).toBe('answer')
  })

  it('gates answer turns at one call, and a boundary with its own opening at four', () => {
    const ok = timingReport([
      turn({ calls: calls('interview_turn') }),
      turn({ calls: calls('interview_turn', 'interview_save') }),
      turn({ person: false, calls: calls('interview_read', 'interview_turn') }),
    ])
    expect(ok.calls).toMatchObject({ named: true, answerMax: 1, boundaryMax: 4, pass: { answer: true, boundary: true } })
    const over = timingReport([
      turn({ calls: calls('interview_turn', 'interview_turn') }),
      turn({ calls: calls('interview_turn', 'interview_save', 'interview_read') }),
      turn({ person: false, calls: calls('interview_read', 'interview_turn') }),
    ])
    expect(over.calls).toMatchObject({ answerMax: 2, answerOver: 1, answerOverTurns: [0], boundaryMax: 5, boundaryOver: 1, pass: { answer: false, boundary: false } })
    const unnamed = timingReport([turn({ calls: null, callCount: 3 })])
    expect(unnamed.calls).toMatchObject({ named: false, answerMax: null, pass: { answer: null, boundary: null } })
  })

  it('starts the call gate at Part 1\'s first question: the set-up\'s calls are reported apart, never gated', () => {
    const setup = [
      turn({ calls: calls('model_state'), question: 'Name, purpose, stage?' }),
      turn({ calls: calls('model_state', 'auth_status', 'list_folders'), question: 'Save as we go, in your last folder?' }),
      turn({ calls: calls('interview_turn'), question: 'Part 1 of 6: how it\'s used. Walk me through a customer\'s day.' }),
    ]
    const r = timingReport([...setup, turn({ calls: calls('interview_turn') }), turn({ calls: calls('interview_turn', 'interview_turn') })])
    expect(r.calls).toMatchObject({ gateFrom: 3, setupTurns: 3, setupCalls: [1, 3, 1], answerMax: 2, answerOverTurns: [4], pass: { answer: false } })
    expect(timingReport([...setup, turn({ calls: calls('interview_turn') })]).calls).toMatchObject({ answerMax: 1, answerOver: 0, pass: { answer: true } })
    // Only a title opens Part 1: "before Part 1:" in a sentence does not; "**Part 1: …**" on a line of its own does.
    expect(gateStart([turn({ question: 'Two more quick things before Part 1: who answers?' })])).toBeNull()
    expect(gateStart([turn({ question: 'Thanks.\n\n**Part 1: how it\'s used**\nWalk me through it.' })])).toBe(1)
    // No question opens Part 1 (another language): every turn is gated, and the report says so.
    const other = timingReport([turn({ calls: calls('auth_status', 'model_state'), question: 'Első rész?' })])
    expect(other.calls).toMatchObject({ gateFrom: null, setupTurns: 0, answerMax: 2 })
    // An explicit start replaces the opening found.
    expect(timingReport([...setup, turn({ calls: calls('interview_turn', 'interview_turn') })], { gateFrom: 5 }).calls).toMatchObject({ gateFrom: 5, setupTurns: 4, answerMax: 0 })
  })

  it('splits parts at the boundaries, merges back-to-back boundaries, and numbers Part 5', () => {
    const answer = () => turn({ calls: calls('interview_turn') })
    const save = () => turn({ calls: calls('interview_turn', 'interview_save') })
    // Parts of 3 (a save retried right after the boundary closes no new part), 2, 3, 2, 4 and 1 person turns.
    const turns = [
      answer(), save(), save(),
      answer(), save(),
      answer(), answer(), save(),
      answer(), save(),
      answer(), answer(), answer(), save(),
      answer(),
    ]
    const r = timingReport(turns)
    expect(r.personTurns.perPart).toEqual([3, 2, 3, 2, 4])
    expect(r.personTurns).toMatchObject({ trailing: 1, numbered: true, part5: 4, pass: { part5: true } })
    // Six closed parts and the sign-off's reply after them: still numbered.
    const complete = timingReport([...Array.from({ length: 6 }, () => [answer(), save()]).flat(), answer()])
    expect(complete.personTurns).toMatchObject({ perPart: [2, 2, 2, 2, 2, 2], trailing: 1, numbered: true, part5: 2 })
    // Boundaries separated by answer turns are seven parts: not numbered.
    const seven = timingReport(Array.from({ length: 7 }, () => [answer(), save()]).flat())
    expect(seven.personTurns).toMatchObject({ numbered: false, part5: null })
  })

  it('takes the turn percentiles over the person turns only', () => {
    const waits = [5, 7, 9, 11, 13, 15, 20, 30, 45, 61].map((s) => turn({ waitMs: s * S }))
    const r = timingReport([...waits, turn({ person: false, waitMs: 500 * S })])
    expect(r.turns).toMatchObject({ count: 11, person: 10, notPerson: 1, p50Ms: 13 * S, p90Ms: 45 * S, maxMs: 61 * S, pass: { p50: true, p90: true, max: true } })
    expect(percentile([], 50)).toBeNull()
  })

  it('gates the turns at p50 30 s, p90 90 s and a max of 150 s, each limit itself passing', () => {
    const report = (secs: number[]) => timingReport(secs.map((s) => turn({ waitMs: s * S }))).turns
    expect(report([5, 10, 15, 20, 30, 40, 50, 60, 90, 150])).toMatchObject({ p50Ms: 30 * S, p90Ms: 90 * S, maxMs: 150 * S, pass: { p50: true, p90: true, max: true } })
    expect(report([5, 10, 15, 20, 31, 40, 50, 60, 91, 151])).toMatchObject({ p50Ms: 31 * S, p90Ms: 91 * S, maxMs: 151 * S, pass: { p50: false, p90: false, max: false } })
  })

  it('gates the part-end turns at a max of 150 s, the limit itself passing', () => {
    const boundary = (secs: number) => timingReport([turn({ waitMs: secs * S, calls: calls('interview_turn', 'interview_save') })]).boundary
    expect(boundary(149)).toMatchObject({ count: 1, maxMs: 149 * S, pass: true })
    expect(boundary(150)).toMatchObject({ maxMs: 150 * S, pass: true })
    expect(boundary(151)).toMatchObject({ maxMs: 151 * S, pass: false })
  })

  it('measures the boundary share and the assistant share of active time, a gap counted up to its cap', () => {
    const turns = [
      turn({ waitMs: 10 * S, gapBeforeMs: null }),
      turn({ waitMs: 20 * S, gapBeforeMs: 40 * S, calls: calls('interview_turn', 'interview_save') }),
      turn({ waitMs: 10 * S, gapBeforeMs: 60 * 60 * S }),
    ]
    const r = timingReport(turns)
    // Active: 40 s of waits + 40 s + a gap capped at 600 s.
    expect(r.waiting).toMatchObject({ activeMs: 680 * S, boundaryMs: 20 * S, assistantMs: 40 * S, gapsUnknown: 1 })
    expect(r.waiting.boundaryShare).toBeCloseTo(20 / 680)
    expect(r.waiting.assistantShare).toBeCloseTo(40 / 680)
    expect(r.options.gapCapMs).toBe(600 * S)
    expect(timingReport(turns, { gapCapMs: 60 * S }).waiting.activeMs).toBe(140 * S)
    expect(r.boundary).toMatchObject({ count: 1, waitsMs: [20 * S], maxMs: 20 * S, pass: true, calls: [['interview_turn', 'interview_save']] })
  })

  it('counts words per question and per read-back, and the pace prompts', () => {
    expect(words('  one two\nthree  ')).toBe(3)
    const r = timingReport([
      turn({ question: 'a b c' }),
      turn({ question: Array.from({ length: 300 }, () => 'w').join(' ') }),
      turn({ calls: calls('interview_save'), question: '[interview-stop] The rest — now, later, or hand it on?' }),
    ])
    expect(r.words).toMatchObject({ questionP90: 300, readbackMax: 300, pass: { question: false, readback: false } })
    expect(r.pacePrompts).toEqual({ count: 1, pass: true })
    expect(timingReport([turn({ question: '[interview-faster] x' })], { paceTags: ['interview-faster'] }).pacePrompts.count).toBe(1)
  })

  it('says whether the dialog wait was taken out', () => {
    expect(timingReport([turn({ dialogMs: 0 })]).dialogWait).toBe('removed')
    expect(timingReport([turn({ dialogMs: null })]).dialogWait).toBe('not_removed')
  })
})

describe('the recovery calls', () => {
  const refused = (code: string): TimingCall => ({ tool: 'interview_turn', result: JSON.stringify({ success: false, error: code, data: { retryable: true } }) })
  const applied = (over: Record<string, unknown> = {}): TimingCall => ({ tool: 'interview_turn', result: JSON.stringify({ success: true, data: { status: 'applied', checks: 'not_run', ...over } }) })

  it.each(['busy', 'push_running', 'deadline', 'ids_changed', 'files_changed', 'changed'])('a turn refused with %s, then sent again: one call, one recovery', (code) => {
    const t = turn({ calls: [refused(code), applied()] })
    expect(countedCalls(t)).toBe(1)
    expect(recoveries(t)).toEqual({ [code]: 1 })
    expect(turnKind(t)).toBe('answer')
  })

  it('a plan built again in an answer turn is a recovery; at a boundary or an opening it is counted', () => {
    const again = turn({ calls: [{ tool: 'interview_plan' }, applied()] })
    expect(countedCalls(again)).toBe(1)
    expect(recoveries(again)).toEqual({ plan_again: 1 })
    expect(recoveries(turn({ calls: calls('interview_save', 'interview_read', 'interview_plan', 'interview_turn') }))).toEqual({})
    expect(recoveries(turn({ calls: calls('interview_read', 'interview_plan', 'interview_turn') }))).toEqual({})
  })

  it('a turn refused with a code not to send again as it is counts both calls', () => {
    const t = turn({ calls: [refused('op_invalid'), applied()] })
    expect(countedCalls(t)).toBe(2)
    expect(recoveries(t)).toEqual({})
  })

  it('save_first: the refused turn and the save after it are recoveries, the re-sent turn is the turn\'s own call, and no boundary is made', () => {
    const t = turn({ calls: [refused('save_first'), { tool: 'auth_status' }, { tool: 'interview_save' }, applied()] })
    expect(countedCalls(t)).toBe(1)
    expect(recoveries(t)).toEqual({ save_first: 2 })
    expect(turnKind(t)).toBe('answer')
  })

  it('not_run: the state and validation calls right after the turn are recoveries, as many as the sign-off walks', () => {
    const t = turn({ calls: [applied(), { tool: 'model_state', action: 'transition' }, { tool: 'model_state', action: 'transition' }, { tool: 'validate_model_json' }] })
    expect(countedCalls(t)).toBe(1)
    expect(recoveries(t)).toEqual({ not_run: 3 })
    // A state call that follows no turn is counted.
    expect(countedCalls(turn({ calls: [{ tool: 'model_state', action: 'get' }] }))).toBe(1)
  })

  it('a part sent in pieces counts its last piece only, and a refusal for size is a recovery', () => {
    const piece = (n: number): TimingCall => ({ ...applied(), split: true, action: undefined, tool: 'interview_turn', result: `{"part":${n}}` })
    const t = turn({ calls: [refused('part_too_large'), piece(1), piece(2), piece(3), { tool: 'interview_save' }] })
    expect(countedCalls(t)).toBe(2)
    expect(recoveries(t)).toEqual({ split: 3 })
    expect(turnKind(t)).toBe('boundary')
  })

  it('an element redrawn as another kind: the turn adding back the id the turn before removed is a recovery', () => {
    const removed = applied({ changes: { ops: { 'element.remove': 1 }, added: [], removed: ['queue'], stubs: 0 } })
    const back = applied({ changes: { ops: { 'element.upsert': 1 }, added: ['queue'], removed: [], stubs: 1 } })
    expect(recoveries(turn({ calls: [removed, back] }))).toEqual({ kind_change: 1 })
    expect(countedCalls(turn({ calls: [removed, back] }))).toBe(1)
    const other = applied({ changes: { ops: {}, added: ['cache'], removed: [], stubs: 0 } })
    expect(countedCalls(turn({ calls: [removed, other] }))).toBe(2)
  })

  it('a refused save taken up at the part\'s end: its read, re-apply and save are recoveries, and the save still ends the part', () => {
    const t = turn({
      calls: [
        applied(),
        { tool: 'interview_read', refusalMode: true, result: '{"refusal":{"code":"PLATFORM_CHANGED_SINCE_SYNC","changed_ids":["db"]}}' },
        applied(),
        { tool: 'auth_status' },
        { tool: 'interview_save' },
      ],
    })
    expect(countedCalls(t)).toBe(1)
    expect(recoveries(t)).toEqual({ refusal_path: 3 })
    expect(turnKind(t)).toBe('boundary')
    const r = timingReport([turn({ question: 'Part 1 of 6: how it is used' }), t, turn()])
    expect(r.calls.refusalPaths).toBe(1)
    expect(r.calls.recoveries).toEqual({ refusal_path: 3 })
    expect(r.boundary.count).toBe(1)
  })

  it('a save outcome riding on an ordinary read is no refused save\'s path', () => {
    const outcome = '{"push_outcome":{"status":"refused","code":"PLATFORM_CHANGED_SINCE_SYNC"}}'
    const t = turn({ calls: [applied(), { tool: 'interview_save' }, { tool: 'interview_read', result: outcome }, applied()] })
    expect(recoveries(t)).toEqual({})
    expect(countedCalls(t)).toBe(4)
    expect(turnKind(t)).toBe('boundary')
  })

  it('carries a save_first and a refused save\'s path into a later turn, where the person answered first', () => {
    const later = timingReport([
      turn({ question: 'Part 1 of 6: how it is used' }),
      turn({ calls: [refused('save_first')], question: 'Save now?' }),
      turn({ calls: [{ tool: 'auth_status' }, { tool: 'interview_save' }, applied()] }),
      turn({ calls: [applied()] }),
    ])
    expect(later.calls.recoveries).toEqual({ save_first: 2 })
    expect(later.boundary.count).toBe(0)
    expect(later.calls.answerMax).toBe(1)

    const path = timingReport([
      turn({ question: 'Part 1 of 6: how it is used' }),
      turn({ calls: [applied(), { tool: 'interview_read', refusalMode: true, result: '{"refusal":{"baseline":"unverified"}}' }], question: 'Add them to the picture as it is now?' }),
      turn({ calls: [applied(), { tool: 'interview_save' }] }),
      turn({ calls: [applied()] }),
    ])
    expect(path.calls.recoveries).toEqual({ refusal_path: 3 })
    expect(path.calls.refusalPaths).toBe(1)
    expect(path.boundary.count).toBe(1)
    expect(path.calls.boundaryMax).toBe(0)
    expect(path.calls.answerMax).toBe(1)
  })

  it('a kind change\'s re-add, refused once and sent again, is still a recovery', () => {
    const removed = applied({ changes: { ops: {}, added: [], removed: ['queue'], stubs: 0 } })
    const back = applied({ changes: { ops: {}, added: ['queue'], removed: [], stubs: 1 } })
    const t = turn({ calls: [removed, refused('busy'), back] })
    expect(recoveries(t)).toEqual({ busy: 1, kind_change: 1 })
    expect(countedCalls(t)).toBe(1)
  })

  it('leaves out at most three transitions and one validation after a not_run turn, and never a state read', () => {
    const t = turn({
      calls: [applied(), ...Array.from({ length: 4 }, () => ({ tool: 'model_state', action: 'transition' })), { tool: 'validate_model_json' }],
    })
    expect(recoveries(t)).toEqual({ not_run: 3 })
    expect(recoveries(turn({ calls: [applied(), { tool: 'model_state', action: 'get' }] }))).toEqual({})
  })

  it('lists the turns over their limit where calls are not named, for a reading by hand', () => {
    const r = timingReport([
      turn({ calls: null, callCount: 1, question: 'Part 1 of 6: x' }),
      turn({ calls: null, callCount: 2 }),
      turn({ calls: null, callCount: 5, boundaryMarker: true }),
      turn({ calls: null, callCount: 1 }),
    ])
    expect(r.calls.unnamedOver).toEqual({ answer: [1], boundary: [2] })
    expect(timingReport([turn({ calls: calls('interview_turn', 'interview_turn') })]).calls.unnamedOver).toBeNull()
  })

  it('reports the recoveries of the gated turns only, by kind', () => {
    const r = timingReport([
      turn({ calls: [refused('busy'), applied()], question: 'Set-up?' }),
      turn({ question: 'Part 1 of 6: how it is used' }),
      turn({ calls: [refused('busy'), applied()] }),
      turn({ calls: [refused('deadline'), refused('deadline'), applied()] }),
    ])
    expect(r.calls.recoveries).toEqual({ busy: 1, deadline: 2 })
    expect(r.calls.answerMax).toBe(1)
  })

  it('counts the approvals per part, as the person\'s turns are, and says when the source records none', () => {
    const save = calls('interview_turn', 'interview_save')
    const r = timingReport([
      turn({ approvals: 0 }),
      turn({ calls: save, approvals: 1 }),
      turn({ approvals: 0 }),
      turn({ approvals: 1 }),
      turn({ calls: save, approvals: 1 }),
      turn({ approvals: 2 }),
    ])
    expect(r.approvals).toEqual({ setup: 0, perPart: [1, 2], trailing: 2, other: 0 })
    expect(timingReport([turn(), turn({ calls: save })]).approvals).toEqual({ setup: null, perPart: null, trailing: null, other: null })
    // The set-up's dialogs are apart, and so are other tools'.
    const gatedRun = timingReport([
      turn({ approvals: 1, question: 'Part 1 of 6: how it is used' }),
      turn({ calls: save, approvals: 1, otherApprovals: 1 }),
    ])
    expect(gatedRun.approvals).toEqual({ setup: 1, perPart: [1], trailing: 0, other: 1 })
  })

  it('puts a run beside its baseline, with the gate\'s limits and the tracked measures', () => {
    const save = calls('interview_turn', 'interview_save')
    const run = timingReport([turn({ question: 'Part 1 of 6: x' }), turn({ calls: calls('interview_turn') }), turn({ calls: save, waitMs: 20 * S })])
    const base = timingReport([turn({ question: 'Part 1 of 6: x' }), turn({ calls: calls('interview_turn', 'interview_turn') }), turn({ calls: save, waitMs: 90 * S })])
    const rows = compareToBaseline(run, base)
    expect(rows.boundaryMaxMs).toEqual({ run: 20 * S, baseline: 90 * S, limit: 150 * S })
    expect(rows.callsPerAnswerTurnMax).toEqual({ run: 1, baseline: 2, limit: 1 })
    expect(rows.turnP50Ms!.limit).toBeNull()
    expect(rows.personTurnsPerPart).toEqual({ run: [3], baseline: [3], limit: null })
    expect(rows.setupTurns).toEqual({ run: 1, baseline: 1, limit: null })
  })
})

describe('turns from the unified event stream', () => {
  let seq = 0
  const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, s)).toISOString()
  const ev = (s: number, kind: TranscriptEvent['kind'], over: Partial<TranscriptEvent> = {}): TranscriptEvent =>
    ({ seq: seq++, harness: 'claude', ts: at(s), actor: 'main', actorId: 'm', kind, ...over }) as TranscriptEvent

  it('runs a turn from a reply to the next question, and names its Dethereal calls with their action and result', () => {
    const turns = turnsFromEvents([
      ev(0, 'user', { text: 'start' }),
      ev(2, 'tool_call', { tool: 'mcp__plugin_dethereal_dethereal__model_state', callId: 'a', input: { action: 'merge_pulled' } }),
      ev(3, 'tool_result', { callId: 'a', text: 'ok' }),
      ev(4, 'tool_call', { tool: 'Read', callId: 'b' }),
      ev(9, 'assistant', { text: 'First question?' }),
      ev(30, 'user', { text: 'answer' }),
      ev(32, 'tool_call', { tool: 'dethereal.interview_turn', callId: 'c', actor: 'subagent-x' }),
      ev(40, 'assistant', { text: 'Second question?' }),
    ])
    expect(turns.map((t) => [t.person, t.waitMs, t.gapBeforeMs, t.question])).toEqual([
      [true, 9 * S, null, 'First question?'],
      [true, 10 * S, 21 * S, 'Second question?'],
    ])
    expect(turns[0]!.calls).toEqual([{ tool: 'model_state', action: 'merge_pulled', result: 'ok' }])
    expect(turns[1]!.calls).toEqual([{ tool: 'interview_turn' }])
  })

  it('counts no /compact, no kit reply, no failed, rejected or dismissed dialog as a person turn', () => {
    const turns = turnsFromEvents(
      [
        ev(0, 'user', { text: 'go' }),
        ev(5, 'assistant', { text: 'First?' }),
        ev(10, 'user', { source: 'command', text: '<command-name>/compact</command-name>' }),
        ev(20, 'user', { text: 'Continue the threat-model workflow.' }),
        ev(25, 'ask', { callId: 'd1', input: { questions: [{ question: 'Pick one', options: [{ label: 'yes' }, { label: 'no' }] }] } }),
        ev(26, 'answer', { callId: 'd1', inputRejected: true }),
        ev(27, 'ask', { callId: 'd4', input: { questions: [{ question: 'Failed', options: [] }] } }),
        ev(28, 'answer', { callId: 'd4', isError: true }),
        ev(29, 'ask', { callId: 'd2', input: { questions: [{ question: 'Pick again', options: [{ label: 'yes' }] }] } }),
        ev(50, 'answer', { callId: 'd2', dismissed: true }),
        ev(55, 'assistant', { text: 'Second?' }),
        ev(70, 'answer', { callId: 'd3', answers: ['yes'] }),
        ev(80, 'assistant', { text: 'Third?' }),
      ],
      { kitReplies: ['Continue the threat-model workflow.'] },
    )
    expect(turns.map((t) => [t.person, t.question])).toEqual([
      [true, 'First? Pick again yes'],
      [false, 'Second?'],
      [true, 'Third?'],
    ])
    expect(timingReport(turns).personTurns.total).toBe(2)
  })

  it('takes the approval dialogs and the operator waits out of a turn, as cost.ts reads them', () => {
    const { windows, undated } = dialogWindows(
      [
        { ts: at(2), tool: 't', decision: 'approve', decidedAt: at(6) },
        { ts: at(3), tool: 't', decision: 'approve', autopilotRule: 'mcp-plugin-prompt-tier', decidedAt: at(5) },
        { ts: at(7), tool: 't', decision: 'approve' },
      ],
      [{ start: at(7), end: at(8), kind: 'dialog', what: 'x' }],
    )
    expect(undated).toBe(1)
    const turns = turnsFromEvents([ev(0, 'user', { text: 'go' }), ev(10, 'assistant', { text: 'Q?' })], { windows })
    expect(turns[0]).toMatchObject({ waitMs: 5 * S, dialogMs: 5 * S })
  })

  it('reads a piece of a part from its input, and counts the approvals shown in each turn', () => {
    expect(timingCall('interview_turn', { part: 1, parts: 2, turn_id: 't' }, '')).toEqual({ tool: 'interview_turn', split: true })
    expect(timingCall('interview_save', { overwrite_changed: ['x'] }, 'ok')).toEqual({ tool: 'interview_save', result: 'ok' })
    const times = approvalTimes([
      { ts: at(2), tool: 'mcp__plugin_dethereal_dethereal__interview_save', decision: 'approve', autopilotRule: 'mcp-plugin-prompt-tier' },
      { ts: at(31), tool: 'dethereal_interview_save', decision: 'decline' },
      { ts: at(33), tool: 'Write', decision: 'approve' },
      { ts: 'not a time', tool: 'dethereal_interview_save', decision: 'approve' },
    ])
    expect(times.dethereal).toHaveLength(2)
    expect(times.other).toHaveLength(1)
    const turns = turnsFromEvents(
      [ev(0, 'user', { text: 'go' }), ev(10, 'assistant', { text: 'Q?' }), ev(30, 'user', { text: 'a' }), ev(40, 'assistant', { text: 'Next?' })],
      { approvalTimes: times },
    )
    expect(turns.map((t) => [t.approvals, t.otherApprovals])).toEqual([
      [1, 0],
      [1, 1],
    ])
    expect(timingCall('interview_read', { directory_path: 'm', after_refused_save: true })).toEqual({ tool: 'interview_read', refusalMode: true })
    expect(turnsFromEvents([ev(0, 'user', { text: 'go' }), ev(10, 'assistant', { text: 'Q?' })])[0]!.approvals).toBeUndefined()
  })

  it.each([
    ['claude', 'claude/project-dir'],
    ['codex', 'codex'],
    ['opencode', 'opencode'],
  ] as const)('reads the %s fixture, its Dethereal call by its own name', (harness, dir) => {
    const run = parseRun(harness as Harness, path.resolve(import.meta.dirname, '..', 'fixtures', 'transcripts', dir))
    const turns = turnsFromEvents(run.events)
    expect(turns.length).toBeGreaterThan(0)
    const tools = turns.flatMap((t) => t.calls ?? []).map((c) => c.tool)
    for (const t of tools) expect(t, harness).not.toMatch(/^(dethereal\.|mcp__|dethereal_)/)
    if (harness !== 'opencode') expect(tools).toContain('generate_attribute_stubs')
  })
})

describe('turns from a Claude Code pane capture', () => {
  const pane = [
    '❯ /dethereal:interview',
    '',
    '⏺ Hi! Tell me the name.',
    '  And what it does?',
    '',
    '✻ Crunched for 17s · done 11:58 PM',
    '',
    '❯ Tallyroom. invoicing',
    '  for agencies.',
    '',
    '⏺ Update(threat-models/t/.dethereal/interview.json)',
    '      49 +  "unpushed": [],',
    '  Called plugin:dethereal:dethereal 3 times (ctrl+o to expand)',
    '⏺ Saved. Does the picture match?',
    '  Read 2 files (ctrl+o to expand)',
    '',
    '✻ Sautéed for 1m 24s · done 12:02 AM',
    '',
    '⏺ Background task done.',
    '',
    '✻ Brewed for 5s · done 12:03 AM',
    '',
    '❯ yes',
    '',
    '  Read 1 file, called plugin:dethereal:dethereal (ctrl+o to expand)',
    '⏺ Next question?',
    '',
    '✻ Baked for 9s · done 12:06 AM',
  ].join('\n')

  it('times each turn to the second, each gap to the minute across midnight, counts calls unnamed and finds the save', () => {
    const turns = turnsFromClaudePane(pane)
    expect(turns.map((t) => [t.person, t.waitMs, t.callCount, t.boundaryMarker ?? false, t.question])).toEqual([
      [true, 17 * S, 0, false, 'Hi! Tell me the name.\nAnd what it does?'],
      [true, 84 * S, 3, true, 'Saved. Does the picture match?'],
      [false, 5 * S, 0, false, 'Background task done.'],
      [true, 9 * S, 1, false, 'Next question?'],
    ])
    // 11:58 PM → the next turn starts at 12:02 AM − 84 s: a gap of 2.6 min, to the minute.
    expect(turns[1]).toMatchObject({ gapBeforeMs: 156 * S, gapResolution: 'minute', waitResolution: 'second', calls: null })
    expect(turns[3]!.gapBeforeMs).toBe(171 * S)
    const r = timingReport(turns)
    expect(r.boundary.count).toBe(1)
    expect(r.calls.named).toBe(false)
  })

  it('keeps a turn a declined dialog cut short, its wait unknown, and ends at a command that is not the interview\'s', () => {
    const cut = [
      '❯ go', '', '  Called plugin:dethereal:dethereal 3 times (ctrl+o to expand)', '⏺ Pick one?', '',
      '❯ /dethereal:login', '', '⏺ Signed in. Next?', '', '✻ Baked for 9s · done 1:00 PM', '',
      '❯ ok', '', '⏺ Done.', '', '✻ Baked for 4s · done 1:02 PM', '',
      '❯ /dethereal:threat-model --full', '', '⏺ Step 8.', '', '✻ Baked for 20m 0s · done 1:30 PM',
    ].join('\n')
    const turns = turnsFromClaudePane(cut)
    expect(turns.map((t) => [t.person, t.waitUnknown ?? false, t.callCount, t.question])).toEqual([
      [true, true, 3, 'Pick one?'],
      [true, false, 0, 'Signed in. Next?'],
      [true, false, 0, 'Done.'],
    ])
    expect(timingReport(turns).turns).toMatchObject({ person: 3, unknownWait: 1, maxMs: 9 * S })
    expect(turnsFromClaudePane(cut, { wholePane: true })).toHaveLength(4)
  })

  it('marks no save without a Dethereal call in the turn (the sidecar written at set-up)', () => {
    const setup = ['❯ go', '', '⏺ Write(.dethereal/interview.json)', '      3 +  "unpushed": [],', '⏺ Q?', '', '✻ Baked for 9s · done 1:00 PM'].join('\n')
    expect(turnsFromClaudePane(setup)[0]!.boundaryMarker).toBeUndefined()
  })
})

describe('turns from an OpenCode export and a Codex rollout', () => {
  it('reads an OpenCode export: user messages, Dethereal tool parts, a question tool and its answer', () => {
    const exported = {
      info: {},
      messages: [
        { info: { role: 'user', time: { created: 1000 } }, parts: [{ type: 'text', text: 'go' }] },
        {
          info: { role: 'assistant', time: { created: 1500, completed: 9000 } },
          parts: [
            { type: 'tool', tool: 'dethereal_interview_turn', state: { status: 'completed', input: {}, output: 'ok', time: { start: 2000, end: 2500 } } },
            { type: 'text', text: 'First question?' },
          ],
        },
        { info: { role: 'user', time: { created: 15_000 } }, parts: [{ type: 'text', text: 'a reminder', synthetic: true }] },
        { info: { role: 'assistant', mode: 'compaction', summary: true, time: { created: 16_000, completed: 18_000 } }, parts: [{ type: 'text', text: 'A long summary.' }] },
        { info: { role: 'user', time: { created: 20_000 } }, parts: [{ type: 'text', text: 'answer' }] },
        {
          info: { role: 'assistant', time: { created: 20_500, completed: 40_000 } },
          parts: [
            { type: 'tool', tool: 'dethereal_model_state', state: { status: 'completed', input: { action: 'merge_pulled' }, time: { start: 21_000, end: 21_500 } } },
            { type: 'tool', tool: 'dethereal_interview_save', state: { status: 'error', input: {}, error: 'still_saving', time: { start: 22_000, end: 22_100 } } },
            { type: 'tool', tool: 'question', state: { status: 'completed', input: { questions: [] }, time: { start: 30_000, end: 35_000 } } },
          ],
        },
      ],
    }
    const turns = turnsFromOpenCodeExport(exported)
    expect(turns.map((t) => [t.waitMs, t.gapBeforeMs, t.calls?.map((c) => c.tool)])).toEqual([
      [8000, null, ['interview_turn']],
      [10_000, 11_000, ['model_state', 'interview_save']],
    ])
    expect(turns[1]!.calls![0]).toMatchObject({ action: 'merge_pulled' })
    expect(turns[1]!.calls![1]).toMatchObject({ result: 'still_saving' })
  })

  it('reads a Codex rollout: user messages, Dethereal MCP calls with their arguments, and agent messages', () => {
    const item = (type: string, start: number, end: number, extra: Record<string, unknown> = {}) =>
      JSON.stringify({ timestamp: new Date(end).toISOString(), type: 'event_msg', payload: { type: 'item_completed', started_at_ms: start, completed_at_ms: end, item: { type, ...extra } } })
    const jsonl = [
      item('UserMessage', 1000, 1000),
      item('McpToolCall', 2000, 2100, { server: 'dethereal', tool: 'model_state', arguments: { action: 'merge_pulled' }, result: { content: [] } }),
      item('McpToolCall', 2150, 2190, { server: 'dethereal', tool: 'update_model', arguments: { model_id: 'm' }, result: { content: [] } }),
      item('McpToolCall', 2200, 2300, { server: 'other', tool: 'x' }),
      item('CommandExecution', 2400, 2500),
      item('AgentMessage', 2600, 6000, { content: [{ type: 'Text', text: 'Saved.' }, { type: 'Text', text: 'Next?' }] }),
      'not json',
      item('UserMessage', 16_000, 16_000),
      item('AgentMessage', 17_000, 19_000, { text: 'Q?' }),
    ].join('\n')
    const turns = turnsFromCodexRollout(jsonl)
    expect(turns.map((t) => [t.waitMs, t.gapBeforeMs, t.calls?.map((c) => c.tool), t.question])).toEqual([
      [5000, null, ['model_state', 'update_model'], 'Saved. Next?'],
      [3000, 10_000, [], 'Q?'],
    ])
    expect(turns[0]!.calls![0]).toMatchObject({ action: 'merge_pulled' })
    expect(timingReport(turns).boundary.count).toBe(1)
  })

  it('joins a run\'s sessions with no gap counted across them', () => {
    const a = [turn({ gapBeforeMs: null }), turn({ gapBeforeMs: 5 * S })]
    const b = [turn({ gapBeforeMs: 999 * S }), turn({ gapBeforeMs: 7 * S })]
    expect(joinSessions([a, b]).map((t) => t.gapBeforeMs)).toEqual([null, 5 * S, null, 7 * S])
  })
})

describe('the CLI', () => {
  it('scores pane captures as one run, and a run directory with its dialog record', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'timing-cli-'))
    try {
      const pane = path.join(tmp, 'transcript.md')
      fs.writeFileSync(pane, ['❯ go', '', '⏺ Q?', '', '✻ Baked for 9s · done 1:00 PM'].join('\n'))
      const out = runTimingCli(['--pane', pane, '--pane', pane, '--gap-cap', '60'])
      expect(out).toMatchObject({ source: 'pane', sessions: 2, dialogUndated: null })
      expect(out.report.options.gapCapMs).toBe(60 * S)
      expect(out.report.turns.count).toBe(2)
      expect(out.report.waiting.gapsUnknown).toBe(2)

      const run = path.join(tmp, 'run')
      fs.cpSync(path.resolve(import.meta.dirname, '..', 'fixtures', 'transcripts', 'codex'), path.join(run, 'transcripts'), { recursive: true })
      fs.writeFileSync(path.join(run, 'approvals.jsonl'), `${JSON.stringify({ ts: '2026-01-01T00:00:00Z', tool: 't', decision: 'approve' })}\n`)
      const fromRun = runTimingCli(['--run-dir', run, '--harness', 'codex'])
      expect(fromRun).toMatchObject({ source: 'run-dir:codex', dialogUndated: 1 })
      expect(fromRun.report.dialogWait).toBe('removed')
      // A run set up by hand has no dialog record: its dialogs' time stays in the turns, and the report says so.
      fs.rmSync(path.join(run, 'approvals.jsonl'))
      const unrecorded = runTimingCli(['--run-dir', run, '--harness', 'codex'])
      expect(unrecorded.report.dialogWait).toBe('not_removed')
      expect(unrecorded.report.approvals).toMatchObject({ perPart: null })
      expect(() => runTimingCli(['--run-dir', run])).toThrow(/--harness/)
      expect(() => runTimingCli([])).toThrow(/give one source/)
      expect(() => runTimingCli(['--pane', pane, '--gap-cap', 'x'])).toThrow(/--gap-cap/)

      const baseline = path.join(tmp, 'baseline.json')
      fs.writeFileSync(baseline, JSON.stringify(out))
      const beside = runTimingCli(['--pane', pane, '--baseline', baseline])
      expect(beside.baseline?.boundaryShare).toMatchObject({ limit: 0.1 })
      expect(beside.baseline?.turnP50Ms).toMatchObject({ run: 9 * S, baseline: 9 * S, limit: null })
      fs.writeFileSync(baseline, '{}')
      expect(() => runTimingCli(['--pane', pane, '--baseline', baseline])).toThrow(/--baseline/)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
