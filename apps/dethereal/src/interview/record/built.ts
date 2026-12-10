/**
 * Whether a model was built by the interview: its record exists. The record is the test, not `interview.json`: a 0.8.0
 * interview has a sidecar but no record, and keeps the reading code-built models get. A record that exists but is
 * refused still counts, so its readers report it unavailable instead of falling back to that reading.
 *
 * It and the plan's state read no platform and import nothing that does: the gates load them in a worker bundle.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { RECORD_REL } from './schema.js'

/** True when `.dethereal/interview-record.json` exists in the model folder, whatever it holds. */
export async function isInterviewBuilt(dir: string): Promise<boolean> {
  try {
    await fs.lstat(path.join(dir, RECORD_REL))
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return false
    // Anything else (a permission refused, an I/O error) leaves the record there but unreadable: still interview-built.
    return true
  }
}
