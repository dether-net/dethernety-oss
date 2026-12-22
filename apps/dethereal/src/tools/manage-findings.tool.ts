/**
 * manage_findings: the person's changes to a model's findings, each one asked for by the person (`prompt`,
 * `requiresUser`), so text injected into the conversation can't edit, withdraw or publish a finding unseen.
 *
 * - `edit` changes a finding's text fields, the person's `severity` and its `status`, in place: comments and order
 *   are kept.
 * - `drop` sets `withdrawn`; nothing is deleted (the person may delete an entry by hand).
 * - A finding's recorded risk (`risk`) is never an input and is kept as it is; when the finding is withdrawn or
 *   addressed, the answer says the risk is not changed.
 * - `write_output` writes a prepared output (a prioritised list, an action plan, a summary) as the person approved
 *   it, under a dated name beside the findings. It never overwrites a file: a name already taken gets the next
 *   `-2`, `-3`, ... and the result says which file was written.
 * - `git` switches `threat-analysis/.gitignore` between keeping the findings out of git and committing them. Only
 *   this action changes it, and only when the person chose it; an ignore file written by hand is left alone.
 *
 * Every text is checked as `findings add` checks it: one bounded line, and no knowledge-graph term shown in this
 * session (an output: block by block).
 */

import { z } from 'zod'
import { ClientFreeTool, type ToolContext, type ToolResult } from './base-tool.js'
import { coded, need, only, PLATFORM_ID } from './input-rules.js'
import { lookupFindings, writeBlock, type FindingsFile } from '../analysis/findings/lookup.js'
import { readAnalysisFile, writeAnalysisFile } from '../analysis/findings/writer.js'
import { FINDINGS_DIR, FINDINGS_FILE, FindingsFileError, IGNORE_FILE } from '../analysis/findings/paths.js'
import { ignoreRuleText, ignoreStateOf, type IgnoreRule } from '../analysis/findings/gitignore.js'
import { findingEntryCheck, RISK_REF_MAX, STATUSES } from '../analysis/findings/schema.js'
import { cutEnd } from '../analysis/render/names.js'
import { neutral } from '../analysis/render/neutral.js'
import { quoted } from '../triage/text.js'
import { NO_TERMS_SHOWN, type ShownTerms } from '../analysis/findings/terms.js'
import { checkedOutput, OUTPUTS, OUTPUT_LIMITS, writeOutput } from '../analysis/findings/outputs.js'
import { checkedTexts, lineRefusal, modelIdOf, workingFolderOf } from '../analysis/findings/tool-input.js'
import { shownTerms } from '../analysis/dossier/kg-shown.js'

/** The person's severity: their own word, one short line. */
export const SEVERITY_CHARS = 40

/** The statuses that decide a finding; a risk raised from it is not changed by them. */
const DECIDED = new Set(['addressed', 'withdrawn'])

/**
 * What a decided finding's answer says of the risk it raised: that the risk stays as it is. No register read: the
 * reference is the one the finding stored, neutral and quoted, since the file may come from a clone.
 */
function riskNote(risk: unknown): string | null {
  const ref = (risk as { ref_id?: unknown } | undefined)?.ref_id
  if (typeof ref !== 'string') return null
  return `The risk it raised, ${quoted(cutEnd(neutral(ref), RISK_REF_MAX))}, is not changed: it stays as it is until someone decides, on the platform's Risks page or with a risk change here.`
}

const TEXT_INPUT = z.string().max(4000)

const InputSchema = z.object({
  action: z.enum(['edit', 'drop', 'write_output', 'git']).describe("'edit' changes a finding; 'drop' withdraws it; 'write_output' writes a prepared output the person approved; 'git' sets whether the findings are kept in git, as the person chose"),
  model_id: PLATFORM_ID.optional().describe('The platform model; without it, the linked local copy in directory_path names it'),
  directory_path: z.string().max(4096).optional().describe('A linked local copy of the model; with model_id, a copy of that model'),
  finding_id: z.string().regex(/^F-\d{3,9}$/).optional().describe("For 'edit' and 'drop': the finding"),
  title: TEXT_INPUT.optional().describe("For 'edit': one line"),
  claim: TEXT_INPUT.optional().describe("For 'edit': one line"),
  recommendation: TEXT_INPUT.optional().describe("For 'edit': one line"),
  note: TEXT_INPUT.optional().describe("For 'edit': one line"),
  owner: TEXT_INPUT.optional().describe("For 'edit': who owns it"),
  severity: TEXT_INPUT.optional().describe("For 'edit': the person's own severity, in their word; never proposed"),
  status: z.enum(STATUSES).optional().describe("For 'edit': open, agreed, addressed or withdrawn"),
  output: z.enum(OUTPUTS).optional().describe("For 'write_output': which prepared output"),
  content: z.string().max(OUTPUT_LIMITS.chars * 2).optional().describe("For 'write_output': the text, markdown, exactly as the person approved it"),
  git: z.enum(['not_committed', 'committed']).optional().describe("For 'git': the person's choice"),
}).strict().superRefine((d, ctx) => {
  if (d.action !== 'git' && !d.model_id && !d.directory_path) need(ctx, false, 'model_id', d.action)
  const editing = d.action === 'edit'
  const changes = [d.title, d.claim, d.recommendation, d.note, d.owner, d.severity, d.status]
  if (editing || d.action === 'drop') need(ctx, !!d.finding_id, 'finding_id', d.action)
  if (editing) need(ctx, changes.some((v) => v !== undefined), 'a field to change', 'edit')
  if (d.action === 'write_output') {
    need(ctx, !!d.output, 'output', 'write_output')
    need(ctx, d.content !== undefined, 'content', 'write_output')
  }
  if (d.action === 'git') need(ctx, !!d.git, 'git', 'git')
  only(ctx, !editing && d.action !== 'drop' && d.finding_id !== undefined, 'finding_id', "'edit' and 'drop'")
  only(ctx, !editing && changes.some((v) => v !== undefined), 'the text fields, severity and status', "'edit'")
  only(ctx, d.action !== 'write_output' && (d.output !== undefined || d.content !== undefined), 'output and content', "'write_output'")
  only(ctx, d.action !== 'git' && d.git !== undefined, 'git', "'git'")
})
type Input = z.infer<typeof InputSchema>

export interface ManageFindingsToolOptions {
  /** The knowledge-graph terms the dossier showed for a model in this process. */
  shownTerms?: (modelId: string) => ShownTerms
  /** The folder `threat-analysis/` is in: the project root. Set by the server, never from tool input. */
  workingFolder?: () => string
  /** The confinement base; the server's project root when absent. */
  baseDir?: string
  /** The time written as updated, and an output's date. */
  now?: () => Date
}

export class ManageFindingsTool extends ClientFreeTool<Input> {
  readonly name = 'manage_findings'
  readonly description = [
    "Changes to a model's findings that the person asked for: 'edit' (text fields, their severity, status), 'drop' (sets withdrawn; nothing is deleted),",
    "'write_output' (a prioritised list, action plan or summary, as the person approved it; a new dated file, never an overwrite)",
    "and 'git' (whether threat-analysis/ is kept out of git: only ever as the person chose, never on your own).",
    "Text naming a knowledge-graph term shown in this session is refused: say it in the person's own words.",
  ].join(' ')
  readonly inputSchema = InputSchema

  constructor(private readonly options: ManageFindingsToolOptions = {}) {
    super()
  }

  async execute(input: Input, _context: ToolContext): Promise<ToolResult> {
    try {
      const workingFolder = workingFolderOf(this.options.workingFolder)
      if (input.action === 'git') return await this.git(workingFolder, input.git!)
      const named = await modelIdOf(input, this.options.baseDir)
      if (!('modelId' in named)) return coded(named.code, named.message)
      const { modelId } = named
      const shown = this.options.shownTerms?.(modelId) ?? NO_TERMS_SHOWN
      if (input.action === 'write_output') return await this.writeOutput(workingFolder, modelId, input, shown)
      return await this.change(workingFolder, modelId, input, shown)
    } catch (err) {
      if (err instanceof FindingsFileError) return coded(err.code, err.message)
      throw err
    }
  }

  private now(): Date {
    return this.options.now?.() ?? new Date()
  }

  /** The model's findings file, writable; or the refusal. */
  private async match(workingFolder: string, modelId: string): Promise<{ refusal: ToolResult } | { match: FindingsFile }> {
    const lookup = await lookupFindings(workingFolder, modelId, { baseDir: this.options.baseDir, entryCheck: findingEntryCheck })
    const block = writeBlock(lookup)
    if (block) return { refusal: coded(block.code, block.message) }
    if (!lookup.match) return { refusal: coded('no_findings', 'this model has no findings yet') }
    return { match: lookup.match }
  }

  /** `edit` and `drop`. */
  private async change(workingFolder: string, modelId: string, input: Input, shown: ShownTerms): Promise<ToolResult> {
    const changes: Record<string, unknown> = {}
    if (input.action === 'drop') {
      changes.status = 'withdrawn'
    } else {
      const checked = checkedTexts(input, shown)
      if ('refusal' in checked) return coded(checked.refusal.code, checked.refusal.message, { field: checked.refusal.field })
      Object.assign(changes, checked.texts)
      if (input.severity !== undefined) {
        const refusal = lineRefusal('severity', input.severity, SEVERITY_CHARS, shown)
        if (refusal) return coded(refusal.code, refusal.message, { field: refusal.field })
        changes.severity = input.severity.trim()
      }
      if (input.status !== undefined) changes.status = input.status
    }

    const found = await this.match(workingFolder, modelId)
    if ('refusal' in found) return found.refusal
    const { match } = found
    const id = input.finding_id!
    const entry = match.doc.entry(id)
    if (!entry) return coded('finding_unknown', `${match.rel} has no ${id}`)
    const changed = Object.keys(changes).filter((k) => entry.get(k) !== changes[k])
    if (!changed.length) return { success: true, data: { finding_id: id, file: match.rel, changed: [], note: 'Nothing to change: it already says that.' } }

    match.doc.update(id, { ...Object.fromEntries(changed.map((k) => [k, changes[k]])), updated: this.now().toISOString() })
    await writeAnalysisFile({ workingFolder, rel: `${match.slug}/${FINDINGS_FILE}`, content: match.doc.toString(), expected: match.hash, baseDir: this.options.baseDir })
    const note = changed.includes('status') && DECIDED.has(String(changes.status)) ? riskNote(entry.toJSON().risk) : null
    return { success: true, data: { finding_id: id, file: match.rel, changed, ...(input.action === 'drop' ? { status: 'withdrawn' } : {}), ...(note ? { risk_note: note } : {}) } }
  }

  private async writeOutput(workingFolder: string, modelId: string, input: Input, shown: ShownTerms): Promise<ToolResult> {
    const checked = checkedOutput(input.content!, shown)
    if ('refusal' in checked) return coded(checked.refusal.code, checked.refusal.message, checked.refusal.block ? { block: checked.refusal.block } : {})
    const found = await this.match(workingFolder, modelId)
    if ('refusal' in found) return found.refusal
    const written = await writeOutput({ workingFolder, baseDir: this.options.baseDir, slug: found.match.slug, output: input.output!, text: checked.text, at: this.now() })
    if (!written) return coded('names_taken', `every ${input.output} name for today is taken in ${FINDINGS_DIR}/${found.match.slug}: delete old ones first`)
    return { success: true, data: { file: written.rel, output: input.output } }
  }

  private async git(workingFolder: string, wanted: IgnoreRule): Promise<ToolResult> {
    const rel = `${FINDINGS_DIR}/${IGNORE_FILE}`
    const read = await readAnalysisFile(workingFolder, IGNORE_FILE, this.options.baseDir)
    const state = ignoreStateOf(read.bytes)
    if (state === 'hand_written') {
      return coded('hand_written', `${rel} was written by hand: change it by hand, since writing it here would lose what it says`)
    }
    if (state === wanted) return { success: true, data: { git: wanted, file: rel, changed: false } }
    await writeAnalysisFile({ workingFolder, rel: IGNORE_FILE, content: ignoreRuleText(wanted), expected: read.hash, baseDir: this.options.baseDir })
    const notice = wanted === 'committed'
      ? 'The findings will now be committed to git: in a public repository they list the weak points.'
      : 'The findings are now kept out of git. Any already committed stay in its history.'
    return { success: true, data: { git: wanted, file: rel, changed: true, notice } }
  }
}

export const manageFindingsTool = new ManageFindingsTool({ shownTerms })
