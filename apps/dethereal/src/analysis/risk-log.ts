/**
 * The record of risk changes made from this model directory, `.dethereal/risk-log.json`: every answer to a risk
 * change's question, the risk and revision it was about, and how the write went. It is this machine's own record,
 * kept out of git as the triage record is, and holds the latest entries only.
 *
 * An answer takes effect only once it is recorded: the tool records a yes before it writes, and refuses when the
 * record can't be written. A close lifts triage's hold on the risk's exposures, so what was closed, by which answer,
 * stays readable here.
 */
import { updateDetherealJson } from '../utils/state-store.js'
import { keepMachineFilesOut } from '../utils/settlement-writers.js'
import { RecordError, type RecordedText } from '../triage/log.js'

export const RISK_LOG_FILE = 'risk-log.json'

/** At most `entries` entries, under `bytes` as written (below the store's 1 MiB read cap). */
export const RISK_LOG_LIMITS = { entries: 200, bytes: 896 * 1024 } as const

export type RiskEditOp = 'close' | 'reopen' | 'treatment'

export type LoggedRiskEdit = {
  at: string
  plan_id: string
  model_id: string
  op: RiskEditOp
  risk_id: string
  /** The reference as the lines showed it, neutral */
  ref_id: string
  rev_before: number
  outcome:
    | { answer: 'yes' }
    | { cancelled: true }
    | { refused: string }
    | { applied: true; rev_after: number }
    | { risk_changed: true }
    | { risk_gone: true }
    | { write_error: string }
} & RecordedText

/** An entry that let no write through: dropped first when the record is full. */
const letNothingThrough = (e: LoggedRiskEdit): boolean => 'refused' in e.outcome || 'cancelled' in e.outcome

const sizeOf = (entries: LoggedRiskEdit[]) => Buffer.byteLength(JSON.stringify({ entries }, null, 2), 'utf8')

/** The latest entries within the limits: the oldest answer that let nothing through goes first, then the oldest of any. */
export function trimRiskLog(entries: LoggedRiskEdit[]): LoggedRiskEdit[] {
  const out = [...entries]
  const over = () => out.length > RISK_LOG_LIMITS.entries || sizeOf(out) > RISK_LOG_LIMITS.bytes
  while (over() && out.length > 1) {
    const i = out.findIndex(letNothingThrough)
    out.splice(i >= 0 && i < out.length - 1 ? i : 0, 1)
  }
  return out
}

const isEntry = (e: unknown): e is LoggedRiskEdit =>
  !!e && typeof e === 'object' && typeof (e as LoggedRiskEdit).plan_id === 'string' && !!(e as LoggedRiskEdit).outcome && typeof (e as LoggedRiskEdit).outcome === 'object'

/** The directories whose .gitignore was checked for the record in this process. */
const ignored = new Set<string>()

async function keepRecordOut(dir: string): Promise<string[]> {
  if (ignored.has(dir)) return []
  if ((await keepMachineFilesOut(dir)) === 'refused') {
    return [`.dethereal/.gitignore could not be updated: keep .dethereal/${RISK_LOG_FILE} out of git, as it holds the person's answers`]
  }
  ignored.add(dir)
  return []
}

/**
 * Change the record's entries and write it. `change` may throw a RecordError to refuse, writing nothing. The record is
 * kept out of git before its first write here.
 */
export async function recordRiskEdit(dir: string, change: (entries: LoggedRiskEdit[]) => void): Promise<{ warnings: string[] }> {
  const warnings = await keepRecordOut(dir)
  try {
    await updateDetherealJson(dir, RISK_LOG_FILE, (doc) => {
      const entries = (Array.isArray(doc.entries) ? doc.entries : []).filter(isEntry)
      change(entries)
      return { entries: trimRiskLog(entries) }
    }, { createIfMissing: true })
  } catch (err) {
    if (err instanceof RecordError) throw err
    const code = (err as { code?: string }).code
    if (code === 'not_model_dir') throw new RecordError('not_model_dir', 'the directory is not a model directory (it has no manifest.json): name the model directory')
    throw new RecordError(
      'record_unwritable',
      code === 'invalid_json' || code === 'not_object' || code === 'too_large'
        ? `the risk change record (.dethereal/${RISK_LOG_FILE}) cannot be read: move it aside, then try again; nothing was changed`
        : `the risk change record could not be written (${code ?? 'error'}); nothing was changed: try again`,
    )
  }
  return { warnings }
}
