/**
 * The prepared outputs over a model's findings (a prioritised list, an action plan, a summary), written as the person
 * approved them, beside `findings.yaml`.
 *
 * An output never overwrites a file: its name carries the date, and when that name is taken (an earlier output the
 * same day, edited or not) the next free `-2`, `-3`, ... is used, and the result says which. The person's files stay
 * as they left them; they delete old ones themselves.
 *
 * The text is markdown, many lines, checked as a whole for invisible and control characters (tabs and line ends
 * pass), and block by block (paragraphs, split at blank lines) for knowledge-graph terms shown in this session.
 */

import { readAnalysisFile, writeAnalysisFile } from './writer.js'
import { FINDINGS_DIR } from './paths.js'
import { termIn, type ShownTerms } from './terms.js'

export const OUTPUTS = ['priorities', 'action_plan', 'summary'] as const
export type Output = (typeof OUTPUTS)[number]

/** How an output's file name starts. */
const STEM: Record<Output, string> = { priorities: 'priorities', action_plan: 'action-plan', summary: 'summary' }

export const OUTPUT_LIMITS = { chars: 100_000, sameDay: 99 } as const

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u
const LONE_SURROGATE = /\p{Cs}/u

export interface OutputRefusal {
  code: 'text_invalid' | 'kg_term'
  message: string
  /** For a term: the block it is in, counted from 1. */
  block?: number
}

/** The content with its line ends made `\n`, or why it can't be written. */
export function checkedOutput(content: string, shown: ShownTerms): { text: string } | { refusal: OutputRefusal } {
  const text = content.replace(/\r\n/g, '\n')
  if (text.trim() === '') return { refusal: { code: 'text_invalid', message: 'content is empty' } }
  if (text.length > OUTPUT_LIMITS.chars) return { refusal: { code: 'text_invalid', message: `content is ${text.length} characters; at most ${OUTPUT_LIMITS.chars}` } }
  if (LONE_SURROGATE.test(text) || INVISIBLE.test(text.replace(/[\n\t]/g, ' '))) {
    return { refusal: { code: 'text_invalid', message: 'content holds an invisible or control character' } }
  }
  const blocks = text.split(/\n[ \t]*\n/)
  for (const [i, block] of blocks.entries()) {
    const term = termIn(block, shown)
    if (term) return { refusal: { code: 'kg_term', message: `block ${i + 1} names "${term}", a knowledge-graph term: say it in the person's own words`, block: i + 1 } }
  }
  return { text: text.endsWith('\n') ? text : `${text}\n` }
}

/** The day as the person's clock reads it, `YYYY-MM-DD`. */
export function dayOf(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/** The names an output may take on `day`, in order. */
export function outputNames(output: Output, day: string): string[] {
  const stem = `${STEM[output]}-${day}`
  return Array.from({ length: OUTPUT_LIMITS.sameDay }, (_, i) => (i === 0 ? `${stem}.md` : `${stem}-${i + 1}.md`))
}

export interface OutputWrite {
  workingFolder: string
  baseDir?: string
  slug: string
  output: Output
  text: string
  at: Date
}

/** Writes the output under the first free name; null when every name for the day is taken. */
export async function writeOutput(w: OutputWrite): Promise<{ rel: string } | null> {
  for (const name of outputNames(w.output, dayOf(w.at))) {
    const rel = `${w.slug}/${name}`
    const { bytes } = await readAnalysisFile(w.workingFolder, rel, w.baseDir)
    if (bytes !== null) continue
    // Expected absent: a file that appears meanwhile refuses the write (`changed`) rather than being replaced.
    await writeAnalysisFile({ workingFolder: w.workingFolder, rel, content: w.text, expected: '', baseDir: w.baseDir })
    return { rel: `${FINDINGS_DIR}/${rel}` }
  }
  return null
}
