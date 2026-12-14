/**
 * What the two findings tools share in reading their input: the platform model a call is about, the working folder
 * `threat-analysis/` is in, and the checks on the person's text.
 */

import { ModelExposureReadError } from '@dethernety/dt-core'
import { textProblem } from '../../triage/review.js'
import { platformModelOf, TriageModelError } from '../../triage/model.js'
import { getProjectRoot } from '../../utils/project-root.js'
import { validatePathConfinement } from '../../utils/path-confinement.js'
import { FindingsFileError } from './paths.js'
import { TEXT_FIELDS, type TextField } from './schema.js'
import { termIn, type ShownTerms } from './terms.js'

/** Why a call names no model it can use, coded as the other analysis tools code it. */
export interface ModelRefusal {
  code: 'not_synced' | 'other_platform' | 'model_mismatch' | 'model_unknown'
  message: string
}

/**
 * The platform model: the one a linked local copy names, which `model_id`, when given too, must be; else `model_id`.
 * A copy never pushed is `not_synced`, one pushed to another platform `other_platform`.
 */
export async function modelIdOf(input: { model_id?: string; directory_path?: string }, baseDir?: string): Promise<{ modelId: string } | ModelRefusal> {
  try {
    if (input.directory_path === undefined) {
      if (input.model_id) return { modelId: input.model_id }
      return { code: 'model_unknown', message: 'name the model: model_id, or directory_path for a linked local copy' }
    }
    const linked = await platformModelOf(await validatePathConfinement(input.directory_path, baseDir))
    if (input.model_id && input.model_id !== linked) {
      return { code: 'model_mismatch', message: `${input.directory_path} is a copy of platform model ${linked}, not ${input.model_id}` }
    }
    return { modelId: linked }
  } catch (err) {
    if (err instanceof TriageModelError) return { code: err.code, message: err.message }
    return { code: 'model_unknown', message: err instanceof Error ? err.message : 'the model could not be named' }
  }
}

/**
 * A failed platform read, coded as the other analysis tools code it: the exposure read's own code (`model_too_large`,
 * `read_timed_out`, `bad_answer`, `model_not_found`), else `model_read_failed` (the model export).
 */
export function readFailure(err: unknown): { code: string; message: string } {
  if (err instanceof ModelExposureReadError) return { code: err.code, message: err.message }
  return { code: 'model_read_failed', message: `the model could not be read from the platform: ${err instanceof Error ? err.message : String(err)}` }
}

/** The folder `threat-analysis/` is in: the given one, else the server's project root; refused without either. */
export function workingFolderOf(given?: () => string): string {
  const folder = given?.() ?? getProjectRoot()?.root
  if (!folder) throw new FindingsFileError('outside_root', 'no project folder: start the server in the project')
  return folder
}

/** Why a text can't be written: `text_invalid` (not one bounded plain line) or `kg_term` (a term shown this session). */
export interface TextRefusal {
  code: 'text_invalid' | 'kg_term'
  message: string
  field: string
}

/** The check on one line of the person's text, `max` characters at most. */
export function lineRefusal(field: string, text: string, max: number, shown: ShownTerms): TextRefusal | null {
  const problem = textProblem(text, field) ?? (text.length > max ? `${field} is ${text.length} characters; at most ${max}` : null)
  if (problem) return { code: 'text_invalid', message: problem, field }
  const term = termIn(text, shown)
  if (term) return { code: 'kg_term', message: `${field} names "${term}", a knowledge-graph term: say it in the person's own words`, field }
  return null
}

/** The text fields given, checked and trimmed; or the first refusal. */
export function checkedTexts(input: Partial<Record<TextField, string>>, shown: ShownTerms): { texts: Partial<Record<TextField, string>> } | { refusal: TextRefusal } {
  const texts: Partial<Record<TextField, string>> = {}
  for (const field of Object.keys(TEXT_FIELDS) as TextField[]) {
    const text = input[field]
    if (text === undefined) continue
    const refusal = lineRefusal(field, text, TEXT_FIELDS[field], shown)
    if (refusal) return { refusal }
    texts[field] = text.trim()
  }
  return { texts }
}
