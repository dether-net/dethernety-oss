/**
 * The code a turn or a read refuses with for an error its transaction threw: by the error's kind, never its message,
 * which may hold values.
 */
import { LockBusyError } from '../utils/file-lock.js'
import { StateFileError } from '../utils/state-store.js'
import { InterviewJournalError, JournalLocationError } from './record/journal.js'
import { RecordError } from './record/schema.js'
import { SidecarError } from './record/sidecar.js'

/** The refusal's code, or null for an error of no known kind (an internal one). */
export function refusalCodeOf(err: unknown): string | null {
  if (err instanceof LockBusyError) return 'busy'
  if (err instanceof InterviewJournalError || err instanceof JournalLocationError || err instanceof RecordError) return err.code
  // The sidecar past its cap (often `unpushed` grown over many unsaved turns): saving pushes and clears it.
  if (err instanceof SidecarError) return err.code === 'SIDECAR_TOO_LARGE' ? 'save_first' : err.code
  if (err instanceof StateFileError) return err.code === 'changed' ? 'changed' : `store_${err.code}`
  return null
}
