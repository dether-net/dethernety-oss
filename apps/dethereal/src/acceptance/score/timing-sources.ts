/**
 * Turns (timing.ts) from each form a run's record comes in:
 * - **a run directory's transcripts,** through the unified event stream (`parseRun`), with the approval dialogs and the
 *   operator's waits from `approvals.jsonl` and `operator-waits.jsonl` taken out of each turn;
 * - **a Claude Code pane capture** (`transcript.md`): Claude Code's own turn timing lines (`✻ <verb> for 2m 21s ·
 *   done 8:44 PM`) give each turn's length to the second and the clock to the minute, so a person gap is known to the
 *   minute; calls are counted (`Called plugin:dethereal:dethereal 3 times`) but not named, and a save is the sidecar
 *   edit that empties `unpushed`;
 * - **an OpenCode session export** (`opencode export`): messages and tool parts with their times;
 * - **a Codex rollout** (`rollout-*.jsonl`): each completed item with its start and end.
 *
 * Only the main conversation is read: a subagent's work is inside the turn that started it.
 */
import type { TranscriptEvent } from '../transcripts/types.js'
import type { ApprovalLine, OperatorWaitLine } from './run-dir.js'
import { dethereal, type TimingCall, type TimingTurn } from './timing.js'

type Rec = Record<string, any>

const ms = (iso: string | undefined): number | null => {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : t
}

/** The overlap of [a, b] with each window, summed. */
function overlap(a: number, b: number, windows: ReadonlyArray<readonly [number, number]>): number {
  let sum = 0
  for (const [s, e] of windows) sum += Math.max(0, Math.min(b, e) - Math.max(a, s))
  return sum
}

/** A Dethereal call as the timing reads it: its tool, its `action`, whether it sends a piece of a part, its result. */
export function timingCall(tool: string, input: unknown, result?: string): TimingCall {
  const i = (input && typeof input === 'object' ? input : {}) as Rec
  return {
    tool,
    ...(typeof i.action === 'string' ? { action: i.action } : {}),
    ...(i.part !== undefined && i.parts !== undefined ? { split: true as const } : {}),
    ...(i.after_refused_save === true ? { refusalMode: true as const } : {}),
    ...(result !== undefined && result !== '' ? { result } : {}),
  }
}

/** One turn under construction: from a reply (or the run's start) to the next question. */
interface Open {
  start: number
  person: boolean
  calls: TimingCall[]
  question: string
  questionAt: number | null
}

const openAt = (start: number, person: boolean): Open => ({ start, person, calls: [], question: '', questionAt: null })

/**
 * The turn `open` makes once its question is asked (null before), with the dialog windows taken out of its wait and the
 * approvals shown in it counted, when there are any.
 */
function closeTurn(
  open: Open | null,
  lastQuestionAt: number | null,
  windows: ReadonlyArray<readonly [number, number]> | null = null,
  approvalTimes: { dethereal: readonly number[]; other: readonly number[] } | null = null,
): TimingTurn | null {
  if (!open || open.questionAt === null) return null
  const { start, questionAt } = open
  const dialog = windows ? overlap(start, questionAt, windows) : null
  const within = (ts: readonly number[]) => ts.filter((a) => a >= start && a <= questionAt).length
  return {
    person: open.person,
    waitMs: Math.max(0, questionAt - start - (dialog ?? 0)),
    waitResolution: 'ms',
    gapBeforeMs: open.person && lastQuestionAt !== null ? start - lastQuestionAt : null,
    gapResolution: 'ms',
    calls: open.calls,
    callCount: open.calls.length,
    question: open.question,
    dialogMs: dialog,
    ...(approvalTimes ? { approvals: within(approvalTimes.dethereal), otherApprovals: within(approvalTimes.other) } : {}),
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// A run directory's transcripts
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Each approval decided by hand, and each operator wait, as a window to take out of a turn, as `score/cost.ts` reads
 * them: an approval the kit's autopilot answered is no wait (but one after the operator's stop is). A hand approval with
 * no `decidedAt` cannot be placed: it is counted in `undated`, and its time stays in the turn.
 */
export function dialogWindows(approvals: ApprovalLine[], waits: OperatorWaitLine[] = []): { windows: Array<[number, number]>; undated: number } {
  const out: Array<[number, number]> = []
  let undated = 0
  for (const a of approvals) {
    if (a.autopilotRule && a.autopilotRule !== 'operator-after-stop') continue
    const s = ms(a.ts)
    const e = ms(a.decidedAt)
    if (s === null || e === null) {
      undated += 1
      continue
    }
    if (e > s) out.push([s, e])
  }
  for (const w of waits) {
    const s = ms(w.start)
    const e = ms(w.end)
    if (s !== null && e !== null && e > s) out.push([s, e])
  }
  return { windows: out, undated }
}

/**
 * When each approval dialog was shown, autopilot's and the operator's alike: a Dethereal tool's apart from other
 * tools'. A line with no time is left out.
 */
export function approvalTimes(approvals: readonly ApprovalLine[]): { dethereal: number[]; other: number[] } {
  const out = { dethereal: [] as number[], other: [] as number[] }
  for (const a of approvals) {
    const t = ms(a.ts)
    if (t !== null) (dethereal(a.tool) !== null ? out.dethereal : out.other).push(t)
  }
  return out
}

/** What a dialog put before the person: its questions and their options' labels. */
function dialogText(input: unknown): string {
  const qs = (input as Rec | undefined)?.questions
  if (!Array.isArray(qs)) return typeof input === 'string' ? input : ''
  return qs.map((q: Rec) => [q.question ?? '', ...(Array.isArray(q.options) ? q.options.map((o: Rec) => o?.label ?? '') : [])].join(' ')).join(' ')
}

export interface EventTurnOptions {
  /** Approval-dialog and operator-wait windows to take out of each turn (a run directory's); null when there are none. */
  windows?: ReadonlyArray<readonly [number, number]> | null
  /** Replies the run kit sent that are not the person's (its after-compact continuation), by their text. */
  kitReplies?: readonly string[]
  /** When each approval dialog was shown (a run directory's `approvals.jsonl`), counted into the turn it falls in. */
  approvalTimes?: { dethereal: readonly number[]; other: readonly number[] } | null
}

/**
 * Turns from the unified event stream. A person turn is a main-session `user` event (not `/compact`, not a kit reply),
 * or an `answer` the operator gave: not dismissed, not rejected on its input, not failed. A question is an `ask` that
 * was shown, or else the last main-session `assistant` event before the next person turn. A dismissed dialog ends its
 * turn there; what the agent does next is a turn of its own, not opened by the person.
 */
export function turnsFromEvents(events: readonly TranscriptEvent[], options: EventTurnOptions = {}): TimingTurn[] {
  const windows = options.windows ?? null
  const kit = new Set((options.kitReplies ?? []).map((t) => t.trim()))
  const approvalTimes = options.approvalTimes ?? null
  const ordered = [...events].sort((a, b) => a.seq - b.seq)
  const results = new Map<string, string>()
  const unshown = new Set<string>()
  for (const e of ordered) {
    if (e.kind === 'tool_result' && e.callId) results.set(e.callId, e.text ?? '')
    if (e.kind === 'answer' && e.callId && (e.inputRejected || e.isError)) unshown.add(e.callId)
  }
  let lastAssistant = ''
  const turns: TimingTurn[] = []
  let open: Open | null = null
  let lastQuestionAt: number | null = null
  const close = () => {
    const turn = closeTurn(open, lastQuestionAt, windows, approvalTimes)
    if (!turn) return
    turns.push(turn)
    lastQuestionAt = open!.questionAt
  }
  for (const e of ordered) {
    const t = ms(e.ts)
    if (t === null) continue
    const main = e.actor === 'main'
    const compact = e.kind === 'user' && e.source === 'command' && (e.text ?? '').includes('<command-name>/compact</command-name>')
    const kitReply = e.kind === 'user' && kit.has((e.text ?? '').trim())
    const personTurn =
      main && ((e.kind === 'user' && !compact && !kitReply) || (e.kind === 'answer' && !e.dismissed && !e.inputRejected && !e.isError))
    if (personTurn) {
      close()
      lastAssistant = ''
      open = openAt(t, true)
      continue
    }
    if (main && e.kind === 'answer' && e.dismissed) {
      close()
      open = openAt(t, false)
      continue
    }
    if (!open) open = openAt(t, false)
    if (e.kind === 'tool_call' && e.tool) {
      const name = dethereal(e.tool)
      if (name) open.calls.push(timingCall(name, e.input, e.callId ? results.get(e.callId) : undefined))
    }
    if (main && e.kind === 'ask' && !(e.callId && unshown.has(e.callId))) {
      open.question = [lastAssistant, dialogText(e.input ?? e.text)].filter(Boolean).join(' ')
      open.questionAt = t
    }
    if (main && e.kind === 'assistant' && e.text) {
      lastAssistant = e.text
      open.question = e.text
      open.questionAt = t
    }
  }
  close()
  return turns
}

// ---------------------------------------------------------------------------------------------------------------------
// A Claude Code pane capture
// ---------------------------------------------------------------------------------------------------------------------

const TIMING_LINE = /^✻ \S+ for ((?:\d+h ?)?(?:\d+m ?)?(?:\d+s)?) · done (\d{1,2}):(\d{2}) ?([AP]M)\s*$/
const CALLED = /[Cc]alled plugin:dethereal:dethereal(?: (\d+) times)?/
const UNPUSHED_EMPTIED = /^\s*\d*\s*\+\s*"unpushed": \[\],?\s*$/

function duration(text: string): number {
  let s = 0
  for (const [, n, unit] of text.matchAll(/(\d+)([hms])/g)) s += Number(n) * (unit === 'h' ? 3600 : unit === 'm' ? 60 : 1)
  return s * 1000
}

/** Minutes since midnight of a `done 8:44 PM` clock. */
function clock(h: string, m: string, ampm: string): number {
  const hour = (Number(h) % 12) + (ampm === 'PM' ? 12 : 0)
  return hour * 60 + Number(m)
}

export interface PaneOptions {
  /** Read the whole capture; by default it ends at the first command other than the interview's own (`/dethereal:interview`, `/dethereal:login`, `/compact`), such as a `--full` run that follows the sign-off. */
  wholePane?: boolean
}

/** The commands an interview's pane may hold; any other `❯ /…` ends the interview's part of the capture. */
const INTERVIEW_COMMANDS = /^❯ \/(dethereal:interview|dethereal:login|compact)\b/

/**
 * Turns from a Claude Code pane capture. A person turn starts at a `❯` line; each `✻ … for <time> · done <clock>`
 * line closes a turn. The question is the last `⏺` text block before it. A turn whose `✻` line comes with no `❯` before
 * it (a background task's notice) is not a person turn.
 */
export function turnsFromClaudePane(text: string, options: PaneOptions = {}): TimingTurn[] {
  const turns: TimingTurn[] = []
  let person = false
  let calls = 0
  let saved = false
  let block: string[] = []
  let question = ''
  let inPerson = false
  let lastDoneMin: number | null = null
  let lastDay = 0
  const flushBlock = () => {
    // Lines stay lines: a title such as Part 1's opening is found at the start of one.
    if (block.length) question = block.map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').trim()
    block = []
  }
  /** A turn with the capture's counts so far, which start again after it. */
  const pushTurn = (over: Pick<TimingTurn, 'person' | 'waitMs' | 'gapBeforeMs'> & { waitUnknown?: true }) => {
    turns.push({
      ...over,
      waitResolution: 'second',
      gapResolution: 'minute',
      calls: null,
      callCount: calls,
      // A save: the sidecar edit that empties `unpushed`, in a turn that called the server.
      ...(saved && calls > 0 ? { boundaryMarker: true } : {}),
      question,
      dialogMs: null,
    })
    calls = 0
    saved = false
    question = ''
  }
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    const timing = TIMING_LINE.exec(line)
    if (timing) {
      flushBlock()
      const waitMs = duration(timing[1]!)
      let doneMin = clock(timing[2]!, timing[3]!, timing[4]!)
      // The clock wraps at midnight: a done time before the last one is the next day.
      if (lastDoneMin !== null && doneMin + lastDay * 1440 < lastDoneMin) lastDay += 1
      doneMin += lastDay * 1440
      const startMin = doneMin - waitMs / 60_000
      pushTurn({ person, waitMs, gapBeforeMs: person && lastDoneMin !== null ? Math.max(0, Math.round((startMin - lastDoneMin) * 60_000)) : null })
      lastDoneMin = doneMin
      person = false
      inPerson = false
      continue
    }
    if (line.startsWith('❯ ')) {
      if (!options.wholePane && line.startsWith('❯ /') && !INTERVIEW_COMMANDS.test(line)) break
      flushBlock()
      // A person turn still open has no timing line: a declined dialog cut it short. It stays a turn, its wait unknown.
      if (person) pushTurn({ person: true, waitMs: 0, waitUnknown: true, gapBeforeMs: null })
      person = true
      inPerson = true
      continue
    }
    // The reply runs to its first blank line; its continuation lines are indented.
    if (inPerson) {
      if (line === '') inPerson = false
      continue
    }
    const called = CALLED.exec(line)
    if (called) calls += called[1] ? Number(called[1]) : 1
    if (UNPUSHED_EMPTIED.test(line)) saved = true
    if (line.startsWith('⏺ ')) {
      flushBlock()
      // A tool or agent line (`⏺ Name(…)`, `⏺ server - tool (MCP)`) is no text block.
      if (!/^⏺ [\w:.-]+\(/.test(line)) block.push(line.slice(2))
      continue
    }
    // A tool's summary or output line (`Read 4 files (ctrl+o to expand)`, `⎿ …`) ends a text block and is no text.
    const toolLine = /\(ctrl\+o to expand\)/.test(line) || /^\s+⎿/.test(line) || CALLED.test(line)
    if (block.length && line.startsWith('  ') && !toolLine) block.push(line.trim())
    else if (block.length && line !== '') flushBlock()
  }
  return turns
}

// ---------------------------------------------------------------------------------------------------------------------
// An OpenCode session export
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Turns from an OpenCode `opencode export` of one session: `{ info, messages: [{ info, parts }] }`. A user message is a
 * person turn, and so is the answer to a `question` tool (its end). The question is a `question` tool's start, or else
 * the last text an assistant message wrote before the next person turn (at that message's completion).
 */
export function turnsFromOpenCodeExport(exported: Rec): TimingTurn[] {
  const evs: TimelineEvent[] = []
  for (const m of (exported.messages ?? []) as Rec[]) {
    const info = m.info ?? {}
    // A compaction's summary is no message to the person.
    if (info.summary === true || info.mode === 'compaction') continue
    const created = Number(info.time?.created)
    const completed = Number(info.time?.completed ?? info.time?.created)
    if (info.role === 'user') {
      const synthetic = ((m.parts ?? []) as Rec[]).every((p) => p.synthetic === true || p.type !== 'text')
      if (!synthetic && Number.isFinite(created)) evs.push({ t: created, kind: 'person' })
      continue
    }
    let lastText = ''
    for (const p of (m.parts ?? []) as Rec[]) {
      if (p.type === 'text' && typeof p.text === 'string' && p.text.trim()) lastText = p.text
      if (p.type !== 'tool') continue
      const st = p.state ?? {}
      const start = Number(st.time?.start ?? created)
      const end = Number(st.time?.end ?? start)
      if (p.tool === 'question') {
        evs.push({ t: start, kind: 'question', text: JSON.stringify(st.input ?? '') })
        if (st.status === 'completed') evs.push({ t: end, kind: 'person' })
        continue
      }
      const name = typeof p.tool === 'string' ? dethereal(p.tool) : null
      // A tool that failed carries its text in `error`, not `output`.
      const result = typeof st.output === 'string' ? st.output : typeof st.error === 'string' ? st.error : undefined
      if (name) evs.push({ t: start, kind: 'call', call: timingCall(name, st.input, result) })
    }
    if (lastText && Number.isFinite(completed)) evs.push({ t: completed, kind: 'question', text: lastText })
  }
  evs.sort((a, b) => a.t - b.t || (a.kind === 'person' ? -1 : b.kind === 'person' ? 1 : 0))
  return fromTimeline(evs)
}

// ---------------------------------------------------------------------------------------------------------------------
// A Codex rollout
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Turns from a Codex rollout (`rollout-*.jsonl`): each `item_completed` record's item, with `started_at_ms` and
 * `completed_at_ms`. A `UserMessage` is a person turn; a Dethereal `McpToolCall` is a call; the question is the last
 * `AgentMessage` before the next person turn, at its completion.
 */
export function turnsFromCodexRollout(jsonl: string): TimingTurn[] {
  const evs: TimelineEvent[] = []
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let r: Rec
    try {
      r = JSON.parse(line)
    } catch {
      continue
    }
    const p = r.payload ?? {}
    if (p.type !== 'item_completed' || !p.item) continue
    const it = p.item
    const start = Number(p.started_at_ms ?? p.completed_at_ms)
    const end = Number(p.completed_at_ms ?? p.started_at_ms)
    if (it.type === 'UserMessage' && Number.isFinite(start)) evs.push({ t: start, kind: 'person' })
    else if (it.type === 'AgentMessage' && Number.isFinite(end)) {
      const text = typeof it.text === 'string' ? it.text : Array.isArray(it.content) ? it.content.map((c: Rec) => c.text ?? '').join(' ') : ''
      evs.push({ t: end, kind: 'question', text })
    } else if (it.type === 'McpToolCall' && it.server === 'dethereal' && Number.isFinite(start)) {
      // An MCP result is `{ content: [{ type: 'text', text }] }`: its text, as the transcripts read it.
      const content = it.result && typeof it.result === 'object' && Array.isArray((it.result as Rec).content) ? ((it.result as Rec).content as Rec[]) : null
      const result = typeof it.result === 'string' ? it.result : content ? content.map((c) => (typeof c.text === 'string' ? c.text : '')).join('\n') : it.result ? JSON.stringify(it.result) : undefined
      let args: Rec | undefined
      try {
        args = typeof it.arguments === 'string' ? JSON.parse(it.arguments) : it.arguments
      } catch {
        args = undefined
      }
      evs.push({ t: start, kind: 'call', call: timingCall(String(it.tool), args, result) })
    }
  }
  evs.sort((a, b) => a.t - b.t)
  return fromTimeline(evs)
}

/** One moment of a harness's timeline: a person turn, a call or a question, at its millisecond time. */
interface TimelineEvent {
  t: number
  kind: 'person' | 'question' | 'call'
  text?: string
  call?: TimingCall
}

/** Turns from a timeline of person turns, calls and questions (millisecond times; no dialog record). */
function fromTimeline(evs: readonly TimelineEvent[]): TimingTurn[] {
  const turns: TimingTurn[] = []
  let open: Open | null = null
  let lastQuestionAt: number | null = null
  const close = () => {
    const turn = closeTurn(open, lastQuestionAt)
    if (!turn) return
    turns.push(turn)
    lastQuestionAt = open!.questionAt
  }
  for (const e of evs) {
    if (e.kind === 'person') {
      close()
      open = openAt(e.t, true)
      continue
    }
    if (!open) open = openAt(e.t, false)
    if (e.kind === 'call' && e.call) open.calls.push(e.call)
    if (e.kind === 'question') {
      open.question = e.text ?? ''
      open.questionAt = e.t
    }
  }
  close()
  return turns
}

/** Several sessions of one run, in order: no person gap is counted across two sessions. */
export function joinSessions(sessions: TimingTurn[][]): TimingTurn[] {
  return sessions.flatMap((turns) => turns.map((t, i) => (i === 0 ? { ...t, gapBeforeMs: null } : t)))
}
