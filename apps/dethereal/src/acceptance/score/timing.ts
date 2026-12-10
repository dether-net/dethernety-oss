/**
 * The interview's load measures, from a run's transcripts: how long the person waits for each answer, how long the part
 * boundaries take, the share of active time spent waiting at them, the Dethereal calls each turn makes, the person's
 * turns per part, the words per question and read-back, and the pace prompts.
 *
 * Every input is reduced to turns first (`TimingTurn`): an assistant turn runs from a person's reply to the next
 * question. The sources (timing-sources.ts) are a run directory's harness transcripts, a Claude Code pane capture, an
 * OpenCode session export and a Codex rollout. A source that cannot separate what a measure needs says so: the measure
 * is reported as not measurable, never estimated.
 *
 * - **A boundary turn** holds a counted save (`interview_save`; before 0.8.1, `import_model` or `update_model`), or, in
 *   a pane capture that names no tool, the sidecar edit that empties `unpushed`. A save the rules do not count (a
 *   recovery) marks no boundary. An **opening** holds a read without a save (`interview_read`; before,
 *   `export_model`, or `model_state` with `merge_pulled`). Every other turn is an **answer** turn.
 * - **A part** is the person's turns up to and including the reply to its read-back (the boundary turn's own reply);
 *   boundary turns with no answer turn between them close one part, not two. Part 5 is the fifth closed part; the
 *   person's turns after the last boundary are reported apart (`trailing`).
 * - **The boundary's calls** are its own and, when the next part's read lands in a turn of its own, that opening's:
 *   together at most four.
 * - **The read-back** is the question right before a boundary turn: its reply is what the part saves.
 * - **Calls** are the Dethereal server's tool calls, counted per turn by the build plan's rules: an answer turn makes at
 *   most one, a boundary turn at most four. The gate starts at Part 1's first question: the set-up's turns (the sign-in,
 *   `auth_status`, `model_state` get and transition) end at the turn that asks it, and their calls are reported apart,
 *   never gated. `match_classes` and `get_classes` (a class proposal) and `auth_status` before a save are not counted,
 *   nor are the recovery calls, which are reported apart by kind (`calls.recoveries`):
 *   - a turn refused with a code to send again (`busy`, `push_running`, `deadline`, `ids_changed`, `files_changed`,
 *     `changed`): the refused call, its re-send being the turn's own;
 *   - a turn refused with `save_first`: the refused call and the save after it;
 *   - after a turn whose result says something was `not_run`: the `model_state` and `validate_model_json` calls that
 *     follow it;
 *   - a part sent over several turns (`part` and `parts`, or a refusal with `part_too_large`, `too_many_ops` or
 *     `too_many_classes`): every one of them but the last;
 *   - an element redrawn as another kind: the turn adding back an id the turn before it removed;
 *   - a save and a re-read after a read that returned `save_unfinished`; a save after one that returned `still_saving`,
 *     or `busy` as a reply (not a refusal).
 *   - an `interview_plan` call in an answer turn (no save, no read): the plan built again after a compaction, or after
 *     an answer that added a part or changed a class, and the final read-back's count (`plan_again`);
 *   - a refused save taken up at a part's end: the read that returns the refusal, the re-apply turns after it and the
 *     save that follows them. That save still marks the part's boundary. Each such read is also counted in
 *     `calls.refusalPaths`.
 * - **Approvals** are the dialogs a Dethereal tool's call opened, counted per part as the parts above are, from the
 *   approvals a run directory records; the set-up's are reported apart, and so are other tools' dialogs (a file write).
 *   Other sources record none, and say so.
 * - **Active time** is every turn's wait plus each person gap (question → reply), a gap counted up to the cap (default
 *   ten minutes, stated in the report). `boundary_share` is the boundary turns' waits over it; `assistant_share`, all
 *   turns' waits.
 */

/** One Dethereal call in a turn: the tool's own name, and its result's text when the source has it. */
export interface TimingCall {
  tool: string
  /** The call's `action` input, when it has one (a merge read is `model_state` with `merge_pulled`) */
  action?: string
  result?: string
  /** The call sent one piece of a part (its input has `part` and `parts`). */
  split?: true
  /** The read asked for its refusal mode (`after_refused_save: true`), after a refused save. */
  refusalMode?: true
}

export type TimingResolution = 'ms' | 'second' | 'minute'

export interface TimingTurn {
  /** The person's reply opened this turn (not a background notice or a resumed session's first turn). */
  person: boolean
  /** How long the person waited: the turn's length, less any approval-dialog time the source records. */
  waitMs: number
  /** How finely `waitMs` is known. */
  waitResolution: TimingResolution
  /** The source has no end for this turn (a pane turn cut short by a declined dialog): its wait is not measured. */
  waitUnknown?: true
  /** The person's gap before this turn (the last question → this reply), or null where unknown (the first turn, a new session). */
  gapBeforeMs: number | null
  gapResolution: TimingResolution
  /** The Dethereal calls, by tool name; null when the source counts calls without naming them. */
  calls: TimingCall[] | null
  /** The number of Dethereal calls, named or not. */
  callCount: number
  /** Set by a source that knows a save happened without a tool name (a pane capture). */
  boundaryMarker?: boolean
  /** The text the person read at the turn's end. */
  question: string
  /** Approval-dialog time removed from the wait, when known; null when the source records none. */
  dialogMs: number | null
  /** The approval dialogs a Dethereal tool opened in this turn, when the source records them. */
  approvals?: number
  /** The approval dialogs other tools opened in this turn (a file write), when the source records them. */
  otherApprovals?: number
}

export interface TimingOptions {
  /** A person gap counted up to this, in ms (default ten minutes). */
  gapCapMs?: number
  /** Tags a pace prompt carries in its text, as `[tag]` (default `interview-stop`). */
  paceTags?: string[]
  /** The first turn the call gate reads (0-based), in place of the one found by Part 1's opening. */
  gateFrom?: number
}

/**
 * Part 1's spoken opening, as the interview says it in English: a title at the start of a line, "Part 1 of 6: how it's
 * used" or "Part 1: …" (markdown emphasis allowed), never "before Part 1:" inside a sentence.
 */
const PART_ONE = /(?:^|\n)[\s*#_>]*part 1(?: of 6)?\s*[:—–-]/i

/**
 * The first turn the call gate reads: the one the reply to Part 1's first question opens. The turn that asks that
 * question is set-up's last. Null when no question opens Part 1 (a run in another language, or no interview): then
 * every turn is gated, and the report says so.
 */
export function gateStart(turns: readonly TimingTurn[]): number | null {
  const i = turns.findIndex((t) => PART_ONE.test(t.question))
  return i >= 0 ? i + 1 : null
}

export const DEFAULT_GAP_CAP_MS = 10 * 60 * 1000
export const DEFAULT_PACE_TAGS = ['interview-stop']

/**
 * The acceptance thresholds, as the report states them. The turn limits and the part-end turn's limit are set from
 * measured runs. The gates are read
 * with the operator's dialog time taken out (`approvals.jsonl`, `operator-waits.jsonl`) where the run has them, the raw
 * times beside.
 */
const THRESHOLDS = {
  turnP50Ms: 30_000,
  turnP90Ms: 90_000,
  turnMaxMs: 150_000,
  boundaryMaxMs: 150_000,
  boundaryShare: 0.1,
  callsPerAnswerTurn: 1,
  callsPerBoundaryTurn: 4,
  part5PersonTurns: 16,
  questionWordsP90: 120,
  readbackWordsMax: 250,
  pacePrompts: 1,
} as const

const SAVES = new Set(['interview_save', 'import_model', 'update_model'])
const READ_TOOLS = new Set(['interview_read', 'export_model'])
const isRead = (c: TimingCall): boolean => READ_TOOLS.has(c.tool) || (c.tool === 'model_state' && c.action === 'merge_pulled')
const isSave = (c: TimingCall): boolean => SAVES.has(c.tool)
const CLASS_LOOKUPS = new Set(['match_classes', 'get_classes'])

/** A Dethereal tool's own name, from any harness's spelling of it. */
export function dethereal(tool: string): string | null {
  for (const prefix of ['dethereal.', 'mcp__plugin_dethereal_dethereal__', 'mcp__dethereal__', 'dethereal_']) {
    if (tool.startsWith(prefix)) return tool.slice(prefix.length)
  }
  return null
}

export type TurnKind = 'boundary' | 'opening' | 'answer'

/** A refused turn's code that asks for the same turn again (the server's own list: a test holds them equal). */
export const RETRY_CODES: ReadonlySet<string> = new Set(['busy', 'push_running', 'deadline', 'ids_changed', 'files_changed', 'changed'])
const SPLIT_CODES: ReadonlySet<string> = new Set(['part_too_large', 'too_many_ops', 'too_many_classes'])
/** Why a call is not counted: the two that are no recovery, and the recoveries by kind. */
const NOT_RECOVERIES = new Set(['class_lookup', 'auth_before_save'])
/** A save that was not taken because another save of the model ran (`"kind": "busy"`, not a refusal). */
const SAVE_BUSY = /["']?kind["']?\s*:\s*["']busy["']/
/** A read in a refused save's path: the read asked for its refusal mode (`after_refused_save`). */
const refusalRead = (c: TimingCall): boolean => c.tool === 'interview_read' && c.refusalMode === true
/** After a turn whose checks or transition were `not_run`: at most this many state transitions and validations. */
const NOT_RUN_LIMIT = { model_state: 3, validate_model_json: 1 } as const

/** The code a refused call returned (`"error": "<code>"`), or null. */
function refusal(c: TimingCall): string | null {
  return /["']?error["']?\s*:\s*["']([A-Za-z][\w:]*)["']/.exec(c.result ?? '')?.[1] ?? null
}

const CHANGE_LISTS = { added: /"added"\s*:\s*\[([^\]]*)\]/, removed: /"removed"\s*:\s*\[([^\]]*)\]/ } as const
/** The names a turn's result lists under one key of its changes (`"added": [...]`, `"removed": [...]`). */
function changeIds(c: TimingCall, key: keyof typeof CHANGE_LISTS): string[] {
  const list = CHANGE_LISTS[key].exec(c.result ?? '')?.[1]
  return list ? [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) : []
}

/**
 * What a turn leaves open for the next one: a `save_first` whose save is asked first and lands in a later turn, or a
 * refused save's path whose re-apply waits for the person's answer. The next save, and the path's turns before it,
 * are recoveries wherever they land.
 */
interface RecoveryCarry {
  saveFirst: boolean
  refusalPath: boolean
}
const NO_CARRY: RecoveryCarry = { saveFirst: false, refusalPath: false }

/** A turn's calls the rules do not count, each with why, and what the turn leaves open for the next. */
function exemptCalls(calls: readonly TimingCall[], carryIn: RecoveryCarry = NO_CARRY): { exempt: Map<number, string>; carry: RecoveryCarry } {
  const exempt = new Map<number, string>()
  const carry = { ...carryIn }
  const mark = (i: number, why: string) => {
    if (!exempt.has(i)) exempt.set(i, why)
  }
  const turnAt = (i: number) => calls[i]!.tool === 'interview_turn'
  const nextSave = (i: number) => calls.findIndex((d, j) => j > i && isSave(d))
  /** A refused save's path from `from`: its re-apply turns, up to and with its save; whether that save was reached. */
  const markPath = (from: number): boolean => {
    for (let j = from; j < calls.length; j++) {
      if (turnAt(j)) mark(j, 'refusal_path')
      if (isSave(calls[j]!)) {
        mark(j, 'refusal_path')
        return true
      }
    }
    return false
  }
  // What an earlier turn left open: the path a refused save opened, and the save a `save_first` asked for.
  if (carry.refusalPath && markPath(0)) carry.refusalPath = false
  if (carry.saveFirst) {
    const save = nextSave(-1)
    if (save >= 0 && !exempt.has(save)) {
      mark(save, 'save_first')
      carry.saveFirst = false
    }
  }
  const splits = calls.flatMap((c, i) => (turnAt(i) && c.split ? [i] : []))
  splits.slice(0, -1).forEach((i) => mark(i, 'split'))
  // The last turn before the current one that was applied: a refused one wrote nothing.
  let lastApplied = -1
  const answerTurn = !calls.some((c) => isSave(c) || isRead(c))
  calls.forEach((c, i) => {
    if (answerTurn && c.tool === 'interview_plan') mark(i, 'plan_again')
    if (CLASS_LOOKUPS.has(c.tool)) mark(i, 'class_lookup')
    if (c.tool === 'auth_status' && nextSave(i) >= 0) mark(i, 'auth_before_save')
    if (turnAt(i)) {
      const code = refusal(c)
      if (code && RETRY_CODES.has(code)) mark(i, code)
      if (code && SPLIT_CODES.has(code)) mark(i, 'split')
      if (code === 'save_first') {
        mark(i, 'save_first')
        const save = nextSave(i)
        if (save >= 0) mark(save, 'save_first')
        else carry.saveFirst = true
      }
      if (!code && /not_run/.test(c.result ?? '')) {
        const left: Record<string, number> = { ...NOT_RUN_LIMIT }
        for (let j = i + 1; j < calls.length; j++) {
          const d = calls[j]!
          if (!(d.tool in left) || (d.tool === 'model_state' && d.action === 'get') || left[d.tool]! <= 0) break
          left[d.tool]! -= 1
          mark(j, 'not_run')
        }
      }
      if (!code) {
        const back = changeIds(c, 'added')
        if (back.length && lastApplied >= 0 && changeIds(calls[lastApplied]!, 'removed').some((id) => back.includes(id))) mark(i, 'kind_change')
        lastApplied = i
      }
    }
    if (refusalRead(c)) {
      mark(i, 'refusal_path')
      // The re-apply waits for the person (a baseline that is not verified): the path goes on in a later turn.
      if (!markPath(i + 1)) carry.refusalPath = true
    }
    if (isRead(c) && /save_unfinished/.test(c.result ?? '')) {
      const save = nextSave(i)
      if (save >= 0) {
        mark(save, 'save_unfinished')
        const reread = calls.findIndex((d, j) => j > save && isRead(d))
        if (reread >= 0) mark(reread, 'save_unfinished')
      }
    }
    const waited = isSave(c) ? (/still_saving/.test(c.result ?? '') ? 'still_saving' : SAVE_BUSY.test(c.result ?? '') ? 'save_busy' : null) : null
    if (waited) {
      const again = nextSave(i)
      if (again >= 0) mark(again, waited)
    }
  })
  return { exempt, carry }
}

/** Each turn's exempt calls, with what each turn leaves open carried into the next. */
function exemptByTurn(turns: readonly TimingTurn[]): Array<Map<number, string> | null> {
  let carry = NO_CARRY
  return turns.map((t) => {
    if (!t.calls) return null
    const r = exemptCalls(t.calls, carry)
    carry = r.carry
    return r.exempt
  })
}

function recoveriesOf(exempt: Map<number, string> | null): Record<string, number> {
  const out: Record<string, number> = {}
  for (const why of exempt?.values() ?? []) if (!NOT_RECOVERIES.has(why)) out[why] = (out[why] ?? 0) + 1
  return out
}

function kindOf(t: TimingTurn, exempt: Map<number, string> | null): TurnKind {
  if (t.calls && exempt) {
    // A refused save's path takes the place of its part's save: its save still ends the part.
    if (t.calls.some((c, i) => isSave(c) && (!exempt.has(i) || exempt.get(i) === 'refusal_path'))) return 'boundary'
    if (t.calls.some((c, i) => isRead(c) && exempt.get(i) !== 'refusal_path')) return 'opening'
    return 'answer'
  }
  return t.boundaryMarker ? 'boundary' : 'answer'
}

/** The recovery calls of one turn on its own, by kind. */
export function recoveries(t: TimingTurn): Record<string, number> {
  return recoveriesOf(t.calls ? exemptCalls(t.calls).exempt : null)
}

/** One turn's kind, read on its own. */
export function turnKind(t: TimingTurn): TurnKind {
  return kindOf(t, t.calls ? exemptCalls(t.calls).exempt : null)
}

/** The calls the rules count in one turn read on its own, when its calls are named; null when they are not. */
export function countedCalls(t: TimingTurn): number | null {
  if (!t.calls) return null
  return t.calls.length - exemptCalls(t.calls).exempt.size
}

export function words(text: string): number {
  const t = text.trim()
  return t ? t.split(/\s+/).length : 0
}

/** The p-th percentile by nearest rank (p in 0..100); null for no values. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[rank - 1]!
}

const pass = (value: number | null, limit: number): boolean | null => (value === null ? null : value <= limit)
const maxOrNull = (xs: number[]): number | null => (xs.length ? Math.max(...xs) : null)

export interface TimingReport {
  options: { gapCapMs: number; paceTags: string[] }
  turns: { count: number; person: number; notPerson: number; unknownWait: number; p50Ms: number | null; p90Ms: number | null; maxMs: number | null; resolution: TimingResolution[]; pass: { p50: boolean | null; p90: boolean | null; max: boolean | null } }
  boundary: { count: number; waitsMs: number[]; maxMs: number | null; pass: boolean | null; calls: Array<string[] | number> }
  waiting: { activeMs: number; boundaryMs: number; assistantMs: number; boundaryShare: number | null; assistantShare: number | null; gapResolution: TimingResolution[]; gapsUnknown: number; pass: boolean | null }
  calls: { named: boolean; gateFrom: number | null; setupTurns: number; setupCalls: Array<number | null>; recoveries: Record<string, number>; refusalPaths: number; unnamedOver: { answer: number[]; boundary: number[] } | null; answerMax: number | null; answerOver: number; answerOverTurns: number[]; openingAloneMax: number | null; boundaryMax: number | null; boundaryOver: number; pass: { answer: boolean | null; boundary: boolean | null } }
  personTurns: { total: number; perPart: number[]; trailing: number; numbered: boolean; part5: number | null; pass: { part5: boolean | null } }
  /** Approval dialogs per part, as the person's turns are counted; null where the source records none. */
  approvals: { setup: number | null; perPart: number[] | null; trailing: number | null; other: number | null }
  words: { questionP90: number | null; readbackMax: number | null; pass: { question: boolean | null; readback: boolean | null } }
  pacePrompts: { count: number; pass: boolean }
  dialogWait: 'removed' | 'not_removed'
}

/** The interview has six parts; a run whose boundaries make more cannot be numbered. */
const PARTS = 6

export function timingReport(turns: TimingTurn[], options: TimingOptions = {}): TimingReport {
  const gapCapMs = options.gapCapMs ?? DEFAULT_GAP_CAP_MS
  const paceTags = options.paceTags ?? DEFAULT_PACE_TAGS
  const person = turns.filter((t) => t.person)
  const waits = person.filter((t) => !t.waitUnknown).map((t) => t.waitMs)
  const p50 = percentile(waits, 50)
  const p90 = percentile(waits, 90)
  const max = maxOrNull(waits)

  const exemptions = exemptByTurn(turns)
  const kinds = turns.map((t, i) => kindOf(t, exemptions[i]!))
  const boundaryTurns = turns.filter((_, i) => kinds[i] === 'boundary')
  const boundaryWaits = boundaryTurns.filter((t) => !t.waitUnknown).map((t) => t.waitMs)
  const boundaryMax = maxOrNull(boundaryWaits)

  const gaps = turns.map((t) => t.gapBeforeMs)
  const gapsKnown = gaps.filter((g): g is number => g !== null)
  const assistantMs = turns.reduce((s, t) => s + t.waitMs, 0)
  const boundaryMs = boundaryWaits.reduce((s, w) => s + w, 0)
  const activeMs = assistantMs + gapsKnown.reduce((s, g) => s + Math.min(Math.max(g, 0), gapCapMs), 0)

  const named = turns.every((t) => t.calls !== null)
  const gateFrom = options.gateFrom ?? gateStart(turns)
  const gated = (i: number) => gateFrom === null || i >= gateFrom
  const all = turns.map((t, i) => (t.calls ? t.calls.length - exemptions[i]!.size : null))
  // The set-up's turns are reported apart, and never gated.
  const setupCalls = gateFrom === null ? [] : all.slice(0, gateFrom)
  const counted = all.map((c, i) => (gated(i) ? c : null))
  const answerTurns = counted.flatMap((c, i) => (c !== null && kinds[i] === 'answer' && turns[i]!.person ? [i] : []))
  const answerCounts = answerTurns.map((i) => counted[i]!)
  const answerOverTurns = answerTurns.filter((i) => counted[i]! > THRESHOLDS.callsPerAnswerTurn)
  // A boundary's calls, with the next turn's when that turn is the next part's opening on its own.
  const boundaryCounts = counted.flatMap((c, i) => {
    if (c === null || kinds[i] !== 'boundary') return []
    const next = kinds[i + 1] === 'opening' ? (counted[i + 1] ?? 0) : 0
    return [c + next]
  })
  const openingAlone = counted.filter((c, i): c is number => c !== null && kinds[i] === 'opening' && kinds[i - 1] !== 'boundary')

  // Parts: the person's turns, each part closed by a boundary turn; boundaries with no answer turn between close one.
  const perPart: number[] = []
  const approvalsPerPart: number[] = []
  let current = 0
  let approvals = 0
  let answeredSinceBoundary = true
  turns.forEach((t, i) => {
    if (t.person) current += 1
    if (gated(i)) approvals += t.approvals ?? 0
    if (kinds[i] !== 'boundary') {
      if (t.person) answeredSinceBoundary = true
      return
    }
    if (!answeredSinceBoundary && perPart.length) {
      perPart[perPart.length - 1]! += current
      approvalsPerPart[approvalsPerPart.length - 1]! += approvals
    } else {
      perPart.push(current)
      approvalsPerPart.push(approvals)
    }
    current = 0
    approvals = 0
    answeredSinceBoundary = false
  })
  const approvalsKnown = turns.length > 0 && turns.every((t) => t.approvals !== undefined)
  const recovered: Record<string, number> = {}
  turns.forEach((_t, i) => {
    if (!gated(i)) return
    for (const [why, n] of Object.entries(recoveriesOf(exemptions[i]!))) recovered[why] = (recovered[why] ?? 0) + n
  })
  const refusalPaths = turns.reduce((n, t, i) => n + (gated(i) ? (t.calls ?? []).filter(refusalRead).length : 0), 0)
  // Person turns after the last boundary (a run that ends without a save, or the sign-off's reply) are no closed part.
  const trailing = current
  const numbered = perPart.length <= PARTS
  const part5 = numbered && perPart.length >= 5 ? perPart[4]! : null

  const questions = turns.map((t) => t.question)
  const readbacks = turns.filter((_, i) => i + 1 < turns.length && kinds[i + 1] === 'boundary').map((t) => words(t.question))
  const questionP90 = percentile(questions.map(words).filter((n) => n > 0), 90)
  const readbackMax = maxOrNull(readbacks)
  const pace = questions.filter((q) => paceTags.some((tag) => q.includes(`[${tag}]`))).length

  const uniq = <T,>(xs: T[]) => [...new Set(xs)]
  const boundaryShare = activeMs > 0 ? boundaryMs / activeMs : null
  const boundaryOver = boundaryCounts.filter((c) => c > THRESHOLDS.callsPerBoundaryTurn).length
  return {
    options: { gapCapMs, paceTags },
    turns: {
      count: turns.length,
      person: person.length,
      notPerson: turns.length - person.length,
      unknownWait: turns.filter((t) => t.waitUnknown).length,
      p50Ms: p50,
      p90Ms: p90,
      maxMs: max,
      resolution: uniq(person.map((t) => t.waitResolution)),
      pass: { p50: pass(p50, THRESHOLDS.turnP50Ms), p90: pass(p90, THRESHOLDS.turnP90Ms), max: pass(max, THRESHOLDS.turnMaxMs) },
    },
    boundary: {
      count: boundaryTurns.length,
      waitsMs: boundaryWaits,
      maxMs: boundaryMax,
      pass: pass(boundaryMax, THRESHOLDS.boundaryMaxMs),
      calls: boundaryTurns.map((t) => (t.calls ? t.calls.map((c) => c.tool) : t.callCount)),
    },
    waiting: {
      activeMs,
      boundaryMs,
      assistantMs,
      boundaryShare,
      assistantShare: activeMs > 0 ? assistantMs / activeMs : null,
      gapResolution: uniq(turns.filter((t) => t.gapBeforeMs !== null).map((t) => t.gapResolution)),
      gapsUnknown: gaps.length - gapsKnown.length,
      pass: pass(boundaryShare, THRESHOLDS.boundaryShare),
    },
    calls: {
      named,
      gateFrom,
      setupTurns: setupCalls.length,
      setupCalls,
      recoveries: recovered,
      refusalPaths,
      // Where calls are counted without names (a pane), a turn whose raw count is over its limit is listed, to be
      // read by hand: its calls may be recoveries. A turn at or under the limit passes as it is.
      unnamedOver: named
        ? null
        : {
            answer: turns.flatMap((t, i) => (gated(i) && !t.calls && kinds[i] === 'answer' && t.person && t.callCount > THRESHOLDS.callsPerAnswerTurn ? [i] : [])),
            boundary: turns.flatMap((t, i) => (gated(i) && !t.calls && kinds[i] === 'boundary' && t.callCount > THRESHOLDS.callsPerBoundaryTurn ? [i] : [])),
          },
      answerMax: named && answerCounts.length ? Math.max(...answerCounts) : named ? 0 : null,
      answerOver: answerOverTurns.length,
      answerOverTurns,
      openingAloneMax: maxOrNull(openingAlone),
      boundaryMax: named && boundaryCounts.length ? Math.max(...boundaryCounts) : named ? 0 : null,
      boundaryOver,
      pass: { answer: named ? answerOverTurns.length === 0 : null, boundary: named ? boundaryOver === 0 : null },
    },
    personTurns: { total: person.length, perPart, trailing, numbered, part5, pass: { part5: pass(part5, THRESHOLDS.part5PersonTurns) } },
    words: { questionP90, readbackMax, pass: { question: pass(questionP90, THRESHOLDS.questionWordsP90), readback: pass(readbackMax, THRESHOLDS.readbackWordsMax) } },
    approvals: {
      setup: approvalsKnown ? turns.reduce((n, t, i) => n + (gated(i) ? 0 : (t.approvals ?? 0)), 0) : null,
      perPart: approvalsKnown ? approvalsPerPart : null,
      trailing: approvalsKnown ? approvals : null,
      other: approvalsKnown ? turns.reduce((n, t) => n + (t.otherApprovals ?? 0), 0) : null,
    },
    pacePrompts: { count: pace, pass: pace <= THRESHOLDS.pacePrompts },
    dialogWait: turns.length > 0 && turns.every((t) => t.dialogMs !== null) ? 'removed' : 'not_removed',
  }
}

/** One measure of a run beside the baseline run's, with the limit it is held to (null: tracked, not gated). */
export interface BaselineRow {
  run: number | number[] | null
  baseline: number | number[] | null
  limit: number | null
}

/**
 * A run's measures beside a baseline run's (the same report, from before the change), with the limits the phase-1
 * gate holds them to: calls per answer turn and per boundary, the longest boundary, and the share of active time
 * spent at boundaries. The answer turns' waits and the person's turns per part are tracked beside it, not gated.
 */
export function compareToBaseline(run: TimingReport, baseline: TimingReport): Record<string, BaselineRow> {
  const b = baseline as Partial<TimingReport>
  return {
    turnP50Ms: { run: run.turns.p50Ms, baseline: b.turns?.p50Ms ?? null, limit: null },
    turnP90Ms: { run: run.turns.p90Ms, baseline: b.turns?.p90Ms ?? null, limit: null },
    turnMaxMs: { run: run.turns.maxMs, baseline: b.turns?.maxMs ?? null, limit: null },
    boundaryMaxMs: { run: run.boundary.maxMs, baseline: b.boundary?.maxMs ?? null, limit: THRESHOLDS.boundaryMaxMs },
    boundaryShare: { run: run.waiting.boundaryShare, baseline: b.waiting?.boundaryShare ?? null, limit: THRESHOLDS.boundaryShare },
    callsPerAnswerTurnMax: { run: run.calls.answerMax, baseline: b.calls?.answerMax ?? null, limit: THRESHOLDS.callsPerAnswerTurn },
    callsPerBoundaryMax: { run: run.calls.boundaryMax, baseline: b.calls?.boundaryMax ?? null, limit: THRESHOLDS.callsPerBoundaryTurn },
    personTurnsPerPart: { run: run.personTurns.perPart, baseline: b.personTurns?.perPart ?? null, limit: null },
    setupTurns: { run: run.calls.setupTurns, baseline: b.calls?.setupTurns ?? null, limit: null },
  }
}
