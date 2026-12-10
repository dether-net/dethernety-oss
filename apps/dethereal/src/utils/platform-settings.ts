/**
 * Per-platform settings in ~/.dethernety/platform-settings.json: the folder a model was last pushed into on each
 * platform, so the next first push can offer it. Only this module reads or writes it; agents never open the folder.
 * It holds an origin and a folder id per entry: no name, no path, no token, so it can never widen path confinement.
 *
 * A read is size-capped, refuses a link and creates nothing. A write replaces the whole file (private-file.ts); of two
 * writers at once, the last one wins.
 */
import os from 'node:os'
import path from 'node:path'
import { originOf } from '../config.js'
import { preparePrivateDir, writePrivateFile } from './private-file.js'
import { readChecked, retryTransient } from './state-store.js'

const FILE = 'platform-settings.json'
const VERSION = 1
/** The whole file, and the most origins it keeps. */
export const SETTINGS_MAX_BYTES = 64 * 1024
export const SETTINGS_MAX_ORIGINS = 200

/** A platform id: what a folder id must look like before it is stored or used. */
export const PLATFORM_ID = /^[A-Za-z0-9._:-]{1,256}$/

/** Why the settings could not be read or written: a code, never a path. */
export type SettingsProblem = 'settings_origin_invalid' | 'settings_id_invalid' | 'settings_unreadable' | 'settings_io'

/** HOME is read on every call, so a sandbox HOME set later is honoured. */
const settingsFile = (): string => path.join(os.homedir(), '.dethernety', FILE)

/** The origin a platform's settings are kept under, or null when it is not an http(s) origin. */
export function settingsKey(baseUrl: string): string | null {
  let protocol: string
  try {
    protocol = new URL(baseUrl).protocol
  } catch {
    return null
  }
  if (protocol !== 'http:' && protocol !== 'https:') return null
  const origin = originOf(baseUrl)
  return origin === 'invalid URL' || origin === 'null' ? null : origin
}

/** The folder id per origin, in the order last used: empty when absent, `unreadable` when not a store of ours. */
async function readFolders(): Promise<Map<string, string> | 'unreadable'> {
  let bytes: Buffer | null
  try {
    // Retried when another writer's rename lands mid-read, so that read never wipes what is remembered.
    bytes = await retryTransient(() => readChecked(settingsFile(), FILE, SETTINGS_MAX_BYTES))
  } catch {
    return 'unreadable'
  }
  const folders = new Map<string, string>()
  if (bytes === null) return folders
  let parsed: { version?: unknown; platforms?: unknown }
  try {
    parsed = JSON.parse(bytes.toString('utf8')) as typeof parsed
  } catch {
    return 'unreadable'
  }
  const platforms = parsed?.platforms
  if (parsed?.version !== VERSION || typeof platforms !== 'object' || platforms === null || Array.isArray(platforms)) return 'unreadable'
  for (const [origin, entry] of Object.entries(platforms)) {
    const id = (entry as { folder?: { id?: unknown } } | null)?.folder?.id
    if (typeof id === 'string' && PLATFORM_ID.test(id)) folders.set(origin, id)
  }
  return folders
}

/** The folder remembered for this platform, or null and why. Never throws, never writes. */
export async function rememberedFolder(baseUrl: string): Promise<{ id: string | null; problem?: SettingsProblem }> {
  const key = settingsKey(baseUrl)
  if (key === null) return { id: null, problem: 'settings_origin_invalid' }
  const folders = await readFolders()
  if (folders === 'unreadable') return { id: null, problem: 'settings_unreadable' }
  return { id: folders.get(key) ?? null }
}

/** What a write did: written (an unreadable store started afresh says so), or why not. */
export type RememberResult = { written: true; replaced?: 'unreadable' } | { written: false; problem: SettingsProblem }

/** Remember `folderId` as the folder last pushed into on this platform. Never throws. */
export async function rememberFolder(baseUrl: string, folderId: string): Promise<RememberResult> {
  const key = settingsKey(baseUrl)
  if (key === null) return { written: false, problem: 'settings_origin_invalid' }
  if (!PLATFORM_ID.test(folderId)) return { written: false, problem: 'settings_id_invalid' }
  const read = await readFolders()
  const folders = read === 'unreadable' ? new Map<string, string>() : read
  // This origin goes last: past the caps (origins, then the bytes a read takes), the ones used longest ago are dropped.
  folders.delete(key)
  const kept = [...folders].slice(-(SETTINGS_MAX_ORIGINS - 1))
  const text = () => JSON.stringify({ version: VERSION, platforms: Object.fromEntries([...kept, [key, folderId]].map(([origin, id]) => [origin, { folder: { id } }])) })
  let out = text()
  while (Buffer.byteLength(out) > SETTINGS_MAX_BYTES && kept.length > 0) {
    kept.shift()
    out = text()
  }
  try {
    await preparePrivateDir(path.dirname(settingsFile()))
    await writePrivateFile(settingsFile(), out)
  } catch {
    return { written: false, problem: 'settings_io' }
  }
  return read === 'unreadable' ? { written: true, replaced: 'unreadable' } : { written: true }
}
