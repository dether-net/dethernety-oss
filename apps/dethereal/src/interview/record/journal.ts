/**
 * The interview's journal: this machine's, outside the project, one file per model in this machine's state folder
 * (beside its key), named by a hash of the model folder's real path. Never in git, and never opened by an agent. It
 * holds
 * - `record`: the hashes of the server's last record and sidecar writes, so a record changed outside the server, or
 *   one this machine never wrote (a clone), is seen;
 * - `push`: the save's steps (their shape is the save's own), with the platform origin and the identity's `sub` the
 *   save was made for: replayed only for the same pair;
 * - `turns`: the last turn ids, so a retried turn writes once.
 *
 * It is written whole, through a new file renamed over the old one, under the model's lock. A file that can't be read
 * as a journal reads as an empty one.
 */
import { randomBytes } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { canonicalJson } from '../../utils/canonical-json.js'
import { machineStateDir, waiverKeyRefusal } from '../../utils/gates.js'
import { sha256Hex } from '../../utils/hash.js'
import { StateFileError } from '../../utils/state-store.js'
import { HEX64, ID64, isObj, tooDeep, type Obj } from '../util.js'

/**
 * The journal holds a save made for one sign-in, and this call has none, or another: a new save entry would replace
 * that save's state, so none is written until the same sign-in returns (or the entry is discarded).
 */
export class InterviewJournalError extends Error {
  readonly code = 'INTERVIEW_JOURNAL_NO_IDENTITY'
  constructor() {
    super('the interview journal holds a save for another sign-in: sign in as it before the interview saves')
    this.name = 'InterviewJournalError'
  }
}

/**
 * This machine's state folder can't hold the journal: inside the project or the model (an agent there could write
 * it), `journal_in_project`; or there is no project root or no absolute home to tell, `journal_unavailable`.
 */
export class JournalLocationError extends Error {
  constructor(readonly code: 'journal_in_project' | 'journal_unavailable') {
    super(code === 'journal_in_project' ? "this machine's state folder is inside the project" : "this machine's state folder can't be placed")
    this.name = 'JournalLocationError'
  }
}

export const JOURNAL_VERSION = 2
/** The whole journal; a save's push entry can carry a large model's id mapping between its push and its end. */
export const JOURNAL_MAX_BYTES = 4 * 1024 * 1024
export const PUSH_BODY_MAX_BYTES = 3.25 * 1024 * 1024
export const PUSH_BODY_MAX_DEPTH = 16
export const TURN_IDS_MAX = 64
export const TURN_ID = ID64
const JOURNAL_DIR = 'interview'

/** Who a push is bound to: the platform's origin and the identity's `sub`. */
export interface InterviewBinding {
  origin: string
  sub: string
}

export interface RecordSection {
  /** The record's bytes' hash; null for no record file. */
  sha256: string | null
  prev_sha256?: string | null
  /** The sidecar's bytes as the server last wrote them; null when it never did. */
  sidecar_sha256: string | null
  prev_sidecar_sha256?: string | null
  /**
   * Whether the server-owned keys in that sidecar are the server's own: true only once a write set all of them, or
   * kept from a write that found them trusted. A sidecar the server rewrote around keys the agent planted is vouched
   * for as written, never for those keys.
   */
  server_keys_trusted: boolean
}

export interface PushSection {
  origin: string
  sub: string
  body: Record<string, unknown>
}

export interface Journal {
  record: RecordSection | null
  push: PushSection | null
  turns: string[]
}

export const EMPTY_JOURNAL: Journal = { record: null, push: null, turns: [] }

const exactKeys = (o: Obj, required: string[], optional: string[] = []) =>
  required.every((k) => k in o) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k))
const hexOrNull = (v: unknown) => v === null || (typeof v === 'string' && HEX64.test(v))

/**
 * A push body the journal accepts: a JSON object, at most `PUSH_BODY_MAX_BYTES` serialized and 16 levels deep. It is returned as it
 * will be stored (through JSON), so what is written is what is read back.
 */
export function checkPushBody(body: unknown): Record<string, unknown> | null {
  if (!isObj(body) || tooDeep(body, PUSH_BODY_MAX_DEPTH)) return null
  const text = JSON.stringify(body)
  if (Buffer.byteLength(text, 'utf8') > PUSH_BODY_MAX_BYTES) return null
  const stored: unknown = JSON.parse(text)
  return isObj(stored) ? stored : null
}

function recordSectionOf(v: unknown): RecordSection | null {
  if (!isObj(v) || !exactKeys(v, ['sha256', 'sidecar_sha256', 'server_keys_trusted'], ['prev_sha256', 'prev_sidecar_sha256'])) return null
  if (![v.sha256, v.sidecar_sha256].every(hexOrNull) || typeof v.server_keys_trusted !== 'boolean') return null
  if ('prev_sha256' in v && !hexOrNull(v.prev_sha256)) return null
  if ('prev_sidecar_sha256' in v && !hexOrNull(v.prev_sidecar_sha256)) return null
  return {
    sha256: v.sha256 as string | null,
    ...('prev_sha256' in v ? { prev_sha256: v.prev_sha256 as string | null } : {}),
    sidecar_sha256: v.sidecar_sha256 as string | null,
    ...('prev_sidecar_sha256' in v ? { prev_sidecar_sha256: v.prev_sidecar_sha256 as string | null } : {}),
    server_keys_trusted: v.server_keys_trusted as boolean,
  }
}

function pushSectionOf(v: unknown): PushSection | null {
  if (!isObj(v) || !exactKeys(v, ['origin', 'sub', 'body']) || typeof v.origin !== 'string' || typeof v.sub !== 'string') return null
  // Read from JSON already: checked for its bounds, and kept as it was parsed.
  const body = v.body
  if (!isObj(body) || tooDeep(body, PUSH_BODY_MAX_DEPTH) || Buffer.byteLength(JSON.stringify(body), 'utf8') > PUSH_BODY_MAX_BYTES) return null
  return { origin: v.origin, sub: v.sub, body }
}

/** The journal in its bytes: null (no file), or bytes that are not a journal, read as an empty one. */
export function parseJournal(bytes: Buffer | null): Journal {
  if (bytes === null || bytes.length > JOURNAL_MAX_BYTES) return EMPTY_JOURNAL
  let doc: unknown
  try {
    doc = JSON.parse(bytes.toString('utf8'))
  } catch {
    return EMPTY_JOURNAL
  }
  if (!isObj(doc) || !exactKeys(doc, ['version', 'record', 'push', 'turns']) || doc.version !== JOURNAL_VERSION) return EMPTY_JOURNAL
  const record = doc.record === null ? null : recordSectionOf(doc.record)
  const push = doc.push === null ? null : pushSectionOf(doc.push)
  const turns = Array.isArray(doc.turns) && doc.turns.length <= TURN_IDS_MAX && doc.turns.every((t) => typeof t === 'string' && TURN_ID.test(t)) ? [...(doc.turns as string[])] : []
  return { record, push, turns }
}

/** The journal's bytes: compact, since a save's push entry can run to megabytes. */
export function serializeJournal(j: Journal): string {
  return `${JSON.stringify({ version: JOURNAL_VERSION, record: j.record, push: j.push, turns: j.turns })}\n`
}

/** Whether a push was made for this sign-in. */
export const boundTo = (push: PushSection, binding: InterviewBinding | null): boolean => !!binding && push.origin === binding.origin && push.sub === binding.sub

/**
 * The journal's file for a model folder, by its real path, in this machine's state folder. Throws JournalLocationError
 * when that folder can't hold it.
 */
export function journalFile(dir: string, realPath: string): string {
  const refusal = waiverKeyRefusal(dir)
  if (refusal === 'key_in_project' || refusal === 'key_in_model') throw new JournalLocationError('journal_in_project')
  if (refusal) throw new JournalLocationError('journal_unavailable')
  return path.join(machineStateDir(), JOURNAL_DIR, `${sha256Hex(canonicalJson(['interview-journal', realPath]))}.json`)
}

const missing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

/** The folder must be a real folder, never a link: one swapped in would put the journal where an agent writes. */
async function realFolder(at: string, create: boolean): Promise<boolean> {
  const st = await fs.lstat(at).catch((err) => {
    if (missing(err)) return null
    throw new StateFileError('io', 'interview journal')
  })
  if (st) {
    if (st.isSymbolicLink() || !st.isDirectory()) throw new JournalLocationError('journal_unavailable')
    return true
  }
  if (!create) return false
  await fs.mkdir(at, { recursive: true, mode: 0o700 })
  const made = await fs.lstat(at)
  if (made.isSymbolicLink() || !made.isDirectory()) throw new JournalLocationError('journal_unavailable')
  return true
}

/**
 * The journal's bytes, or null when there is none. A link or a file past the cap reads as none; any other failure to
 * read it stops the transaction before it writes, so a passing error never reads as an empty journal.
 */
export async function readJournalFile(file: string): Promise<Buffer | null> {
  if (!(await realFolder(path.dirname(file), false))) return null
  let fh: fs.FileHandle
  try {
    fh = await fs.open(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT' || code === 'ELOOP') return null
    throw new StateFileError('io', 'interview journal')
  }
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.size > JOURNAL_MAX_BYTES) return null
    return await fh.readFile()
  } finally {
    await fh.close()
  }
}

/** Write the journal whole: a new owner-only file, flushed, renamed over the old one, and the rename flushed. */
export async function writeJournalFile(file: string, text: string): Promise<void> {
  if (Buffer.byteLength(text, 'utf8') > JOURNAL_MAX_BYTES) throw new StateFileError('too_large', 'interview journal')
  await realFolder(machineStateDir(), true)
  const folder = path.dirname(file)
  await realFolder(folder, true)
  const tmp = `${file}.tmp.${randomBytes(8).toString('hex')}`
  try {
    const fh = await fs.open(tmp, 'wx', 0o600)
    try {
      await fh.writeFile(text, 'utf8')
      await fh.sync()
    } finally {
      await fh.close()
    }
    await fs.rename(tmp, file)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
  // The rename itself, durable before anything the journal stands ahead of is written.
  const dfh = await fs.open(folder, fsConstants.O_RDONLY).catch(() => undefined)
  if (dfh) {
    await dfh.sync().catch(() => undefined)
    await dfh.close().catch(() => undefined)
  }
}

/** The hash a record section names a file by: of its bytes, or null for no file. */
export const bytesHash = (bytes: Buffer | string | null): string | null => (bytes === null ? null : sha256Hex(bytes))
