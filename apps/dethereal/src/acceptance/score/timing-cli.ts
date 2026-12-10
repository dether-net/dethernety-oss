/**
 * The interview's load measures for one run, as JSON (see timing.ts):
 *
 *   tsx src/acceptance/score/timing-cli.ts --run-dir <run> --harness <claude|codex|opencode>
 *   tsx src/acceptance/score/timing-cli.ts --pane <transcript.md> [--pane <second session> …]
 *   tsx src/acceptance/score/timing-cli.ts --opencode-export <session.json> [--opencode-export … ]
 *   tsx src/acceptance/score/timing-cli.ts --codex-rollout <rollout.jsonl> [--codex-rollout … ]
 *
 * Options: `--gap-cap <seconds>` (a person gap counted up to this; default 600), `--pace-tag <tag>` (repeatable;
 * default `interview-stop`), `--whole-pane` (read a pane capture past the interview's own commands), `--gate-from <turn>`
 * (the first turn the call gate reads, 0-based, when Part 1's opening is not in English), `--baseline <file>` (a
 * baseline run's output of this command: each gated measure is printed beside it, with its limit). With `--run-dir`,
 * its `approvals.jsonl` and `operator-waits.jsonl` are taken out of each turn, its approvals are counted per part, and
 * its `after-compact` replies are not the person's. Several files of one form are one run's sessions, in the
 * order given; no person gap is counted across two. Reads only the paths given.
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseRun, type Harness } from '../transcripts/index.js'
import type { ApprovalLine, OperatorWaitLine, ReplyLine } from './run-dir.js'
import { compareToBaseline, DEFAULT_GAP_CAP_MS, DEFAULT_PACE_TAGS, timingReport, type BaselineRow, type TimingReport, type TimingTurn } from './timing.js'
import { approvalTimes, dialogWindows, joinSessions, turnsFromClaudePane, turnsFromCodexRollout, turnsFromEvents, turnsFromOpenCodeExport } from './timing-sources.js'

function jsonLines<T>(file: string): T[] {
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T)
}

/** Every value a flag is given, in order. */
const flagValues = (argv: readonly string[], flag: string): string[] => argv.flatMap((a, i) => (a === flag && argv[i + 1] !== undefined ? [argv[i + 1]!] : []))

export interface TimingCliResult {
  source: string
  sessions: number
  dialogUndated: number | null
  report: TimingReport
  /** With `--baseline`: each gated measure beside the baseline's. */
  baseline?: Record<string, BaselineRow>
}

export function runTimingCli(argv: string[]): TimingCliResult {
  const result = measure(argv)
  const baselineFile = flagValues(argv, '--baseline')[0]
  if (baselineFile === undefined) return result
  const read = JSON.parse(fs.readFileSync(baselineFile, 'utf8')) as { report?: TimingReport }
  if (!read || typeof read !== 'object' || !read.report) throw new Error('--baseline takes a file this command wrote')
  return { ...result, baseline: compareToBaseline(result.report, read.report) }
}

function measure(argv: string[]): TimingCliResult {
  const all = (flag: string) => flagValues(argv, flag)
  const one = (flag: string) => all(flag)[0]
  const gapCap = one('--gap-cap')
  const gateFrom = one('--gate-from')
  const paceTags = all('--pace-tag')
  const options = {
    gapCapMs: gapCap !== undefined ? Number(gapCap) * 1000 : DEFAULT_GAP_CAP_MS,
    paceTags: paceTags.length ? paceTags : DEFAULT_PACE_TAGS,
    ...(gateFrom !== undefined ? { gateFrom: Number(gateFrom) } : {}),
  }
  if (options.gateFrom !== undefined && (!Number.isInteger(options.gateFrom) || options.gateFrom < 0)) throw new Error('--gate-from takes a turn index')
  if (!Number.isFinite(options.gapCapMs) || options.gapCapMs < 0) throw new Error('--gap-cap takes a number of seconds')

  const runDir = one('--run-dir')
  if (runDir) {
    const harness = one('--harness') as Harness | undefined
    if (!harness || !['claude', 'codex', 'opencode'].includes(harness)) throw new Error('--run-dir needs --harness claude|codex|opencode')
    const run = parseRun(harness, path.join(runDir, 'transcripts'))
    const approvalsFile = path.join(runDir, 'approvals.jsonl')
    const approvals = jsonLines<ApprovalLine>(approvalsFile)
    const { windows, undated } = dialogWindows(approvals, jsonLines<OperatorWaitLine>(path.join(runDir, 'operator-waits.jsonl')))
    const kitReplies = jsonLines<ReplyLine>(path.join(runDir, 'replies.jsonl')).filter((r) => r.prompt === 'after-compact').map((r) => r.text)
    // With no dialog record (a run set up by hand), the dialogs' time can't be placed: it stays in the turns, and the
    // report says so, never that it was removed.
    const recorded = fs.existsSync(approvalsFile)
    const turns = turnsFromEvents(run.events, { windows: recorded ? windows : null, kitReplies, approvalTimes: recorded ? approvalTimes(approvals) : null })
    return { source: `run-dir:${harness}`, sessions: 1, dialogUndated: undated, report: timingReport(turns, options) }
  }
  const forms: Array<[string, (file: string) => TimingTurn[]]> = [
    ['--pane', (f) => turnsFromClaudePane(fs.readFileSync(f, 'utf8'), { wholePane: argv.includes('--whole-pane') })],
    ['--opencode-export', (f) => turnsFromOpenCodeExport(JSON.parse(fs.readFileSync(f, 'utf8')))],
    ['--codex-rollout', (f) => turnsFromCodexRollout(fs.readFileSync(f, 'utf8'))],
  ]
  const given = forms.filter(([flag]) => all(flag).length)
  if (given.length !== 1) throw new Error('give one source: --run-dir with --harness, or --pane, --opencode-export or --codex-rollout files')
  const [flag, read] = given[0]!
  const files = all(flag)
  const turns = joinSessions(files.map(read))
  return { source: flag.slice(2), sessions: files.length, dialogUndated: null, report: timingReport(turns, options) }
}

if (process.argv[1] && /timing-cli\.[cm]?[jt]s$/.test(process.argv[1])) {
  try {
    process.stdout.write(`${JSON.stringify(runTimingCli(process.argv.slice(2)), null, 2)}\n`)
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(2)
  }
}
