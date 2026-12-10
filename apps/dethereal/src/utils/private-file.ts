/**
 * This user's own files under ~/.dethernety: the directory kept 0700 and theirs, each file replaced whole through an
 * exclusive 0600 temp file renamed over it, so a reader sees the old file or the new one, never a part.
 */
import { randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, open, rename, unlink } from 'node:fs/promises'

/** The directory is not one this user's files may be kept in. */
export class PrivateDirError extends Error {
  constructor(readonly reason: 'is not a directory' | 'is owned by another user') {
    super(reason)
    this.name = 'PrivateDirError'
  }
}

/**
 * Created 0700 when absent; a link, anything but a directory, or another user's is refused; a looser one is tightened
 * to 0700. A file system error is thrown as it is.
 */
export async function preparePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const st = await lstat(dir)
  if (!st.isDirectory()) throw new PrivateDirError('is not a directory')
  const uid = process.getuid?.()
  if (uid !== undefined && st.uid !== uid) throw new PrivateDirError('is owned by another user')
  if ((st.mode & 0o777) !== 0o700) await chmod(dir, 0o700)
}

/**
 * `text` as the whole of `target`: written to `<target>.<pid>.<hex>.tmp` (created exclusively, 0600), flushed, then
 * renamed over `target` once `beforeRename` (a lock still held) passes. The temp file never outlives a failure.
 */
export async function writePrivateFile(target: string, text: string, beforeRename?: () => Promise<void>): Promise<void> {
  const tmp = `${target}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`
  let created = false
  try {
    const handle = await open(tmp, 'wx', 0o600)
    created = true
    try {
      await handle.writeFile(text)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await beforeRename?.()
    await rename(tmp, target)
    created = false
  } finally {
    if (created) await unlink(tmp).catch(() => undefined)
  }
}
