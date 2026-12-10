/**
 * The per-platform settings file: the remembered folder per origin, written only by the server, whole, in a 0700
 * directory of this user; never read through a link, never with a token, never a source of confinement.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import {
  rememberFolder,
  rememberedFolder,
  settingsKey,
  SETTINGS_MAX_BYTES,
  SETTINGS_MAX_ORIGINS,
} from '../platform-settings.js'
import { validatePathConfinement } from '../path-confinement.js'

const A = 'https://a.example.com'
const B = 'https://b.example.com'

describe('platform settings', () => {
  let home: string
  let savedHome: string | undefined
  const dir = () => path.join(home, '.dethernety')
  const file = () => path.join(dir(), 'platform-settings.json')
  const onDisk = async () => JSON.parse(await fs.readFile(file(), 'utf8')) as Record<string, any>

  beforeEach(async () => {
    savedHome = process.env.HOME
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-settings-'))
    process.env.HOME = home
  })
  afterEach(async () => {
    process.env.HOME = savedHome
    await fs.rm(home, { recursive: true, force: true })
  })

  describe('the key', () => {
    it('is the origin: path, trailing slash and default port ignored', () => {
      expect(settingsKey('https://x.example.com')).toBe('https://x.example.com')
      expect(settingsKey('https://x.example.com/')).toBe('https://x.example.com')
      expect(settingsKey('https://x.example.com:443/app')).toBe('https://x.example.com')
    })
    it('keeps http and https apart', () => {
      expect(settingsKey('http://x.example.com')).not.toBe(settingsKey('https://x.example.com'))
    })
    it('refuses anything but an http(s) origin', () => {
      expect(settingsKey('not a url')).toBeNull()
      expect(settingsKey('file:///etc/passwd')).toBeNull()
      expect(settingsKey('ftp://x.example.com')).toBeNull()
    })
  })

  it('remembers per origin and recalls it', async () => {
    expect(await rememberFolder(A, 'f-1')).toEqual({ written: true })
    expect(await rememberFolder(B, 'f-2')).toEqual({ written: true })
    expect(await rememberedFolder(A)).toEqual({ id: 'f-1' })
    expect(await rememberedFolder(`${A}/`)).toEqual({ id: 'f-1' })
    expect(await rememberedFolder(B)).toEqual({ id: 'f-2' })
    expect(await rememberedFolder('https://c.example.com')).toEqual({ id: null })
  })

  it('an invalid origin is neither read nor written', async () => {
    expect(await rememberFolder('file:///x', 'f-1')).toEqual({ written: false, problem: 'settings_origin_invalid' })
    expect(await rememberedFolder('nope')).toEqual({ id: null, problem: 'settings_origin_invalid' })
    await expect(fs.lstat(dir())).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('stores only the origin and the folder id, and keeps the other origins', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    await fs.writeFile(file(), JSON.stringify({ version: 1, later: { x: 1 }, platforms: { [B]: { folder: { id: 'f-2' }, other: true } } }), { mode: 0o600 })
    await rememberFolder(A, 'f-1')
    expect(await onDisk()).toEqual({ version: 1, platforms: { [B]: { folder: { id: 'f-2' } }, [A]: { folder: { id: 'f-1' } } } })
  })

  it('creates the directory 0700, tightens a looser one, and writes the file 0600, leaving no temp file', async () => {
    await rememberFolder(A, 'f-1')
    expect((await fs.stat(dir())).mode & 0o777).toBe(0o700)
    expect((await fs.stat(file())).mode & 0o777).toBe(0o600)
    await fs.chmod(dir(), 0o755)
    await rememberFolder(A, 'f-3')
    expect((await fs.stat(dir())).mode & 0o777).toBe(0o700)
    expect(await fs.readdir(dir())).toEqual(['platform-settings.json'])
  })

  it('reading creates nothing on disk', async () => {
    expect(await rememberedFolder(A)).toEqual({ id: null })
    await expect(fs.lstat(dir())).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('never reads through a link, and a write replaces the link, leaving its target untouched', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    const target = path.join(home, 'elsewhere.json')
    const planted = JSON.stringify({ version: 1, platforms: { [A]: { folder: { id: 'planted' } } } })
    await fs.writeFile(target, planted)
    await fs.symlink(target, file())
    expect(await rememberedFolder(A)).toEqual({ id: null, problem: 'settings_unreadable' })
    expect(await rememberFolder(A, 'f-1')).toEqual({ written: true, replaced: 'unreadable' })
    expect(await fs.readFile(target, 'utf8')).toBe(planted)
    expect((await fs.lstat(file())).isSymbolicLink()).toBe(false)
    expect(await rememberedFolder(A)).toEqual({ id: 'f-1' })
  })

  it('never reads a hard-linked file, and a write leaves the other link as it was', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    const other = path.join(home, 'other.json')
    const planted = JSON.stringify({ version: 1, platforms: { [A]: { folder: { id: 'planted' } } } })
    await fs.writeFile(other, planted)
    await fs.link(other, file())
    expect(await rememberedFolder(A)).toEqual({ id: null, problem: 'settings_unreadable' })
    expect(await rememberFolder(A, 'f-1')).toEqual({ written: true, replaced: 'unreadable' })
    expect(await fs.readFile(other, 'utf8')).toBe(planted)
  })

  it('refuses to write into a symlinked ~/.dethernety or a directory at the file path', async () => {
    const real = path.join(home, 'real')
    await fs.mkdir(real, { mode: 0o700 })
    await fs.symlink(real, dir())
    expect(await rememberFolder(A, 'f-1')).toEqual({ written: false, problem: 'settings_io' })
    expect(await fs.readdir(real)).toEqual([])
    await fs.unlink(dir())
    await fs.mkdir(file(), { recursive: true })
    expect(await rememberedFolder(A)).toEqual({ id: null, problem: 'settings_unreadable' })
    expect(await rememberFolder(A, 'f-1')).toEqual({ written: false, problem: 'settings_io' })
  })

  it('reads an unparsable, oversized or unknown-version file as unreadable, and a write starts afresh', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    for (const text of ['{ not json', JSON.stringify({ version: 1, platforms: {}, pad: 'x'.repeat(SETTINGS_MAX_BYTES) }), JSON.stringify({ version: 2, platforms: {} })]) {
      await fs.writeFile(file(), text, { mode: 0o600 })
      expect(await rememberedFolder(A)).toEqual({ id: null, problem: 'settings_unreadable' })
      expect(await rememberFolder(A, 'f-1')).toEqual({ written: true, replaced: 'unreadable' })
      expect(await onDisk()).toEqual({ version: 1, platforms: { [A]: { folder: { id: 'f-1' } } } })
    }
  })

  it('a planted __proto__ key is only a key', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    await fs.writeFile(file(), `{"version":1,"platforms":{"__proto__":{"folder":{"id":"p"}},"${A}":{"__proto__":{"folder":{"id":"q"}}}}}`, { mode: 0o600 })
    expect(await rememberedFolder(A)).toEqual({ id: null })
    expect(await rememberedFolder('https://__proto__')).toEqual({ id: null })
    expect(({} as Record<string, unknown>).folder).toBeUndefined()
    expect(await rememberFolder(A, 'f-1')).toEqual({ written: true })
    expect(await rememberedFolder(A)).toEqual({ id: 'f-1' })
    expect(({} as Record<string, unknown>).folder).toBeUndefined()
  })

  it('a stored id that is not a platform id counts as absent', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    await fs.writeFile(file(), JSON.stringify({ version: 1, platforms: { [A]: { folder: { id: '../../etc' } } } }), { mode: 0o600 })
    expect(await rememberedFolder(A)).toEqual({ id: null })
    expect(await rememberFolder(A, '../../etc')).toEqual({ written: false, problem: 'settings_id_invalid' })
  })

  it('caps the origins it keeps: the ones used longest ago go first, and the file stays under its cap', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    const platforms: Record<string, unknown> = {}
    for (let i = 0; i < SETTINGS_MAX_ORIGINS + 5; i++) platforms[`https://h${i}.example.com`] = { folder: { id: `f${i}` } }
    await fs.writeFile(file(), JSON.stringify({ version: 1, platforms }), { mode: 0o600 })
    await rememberFolder(A, 'f-1')
    let kept = Object.keys((await onDisk()).platforms)
    expect(kept).toHaveLength(SETTINGS_MAX_ORIGINS)
    expect(kept.at(-1)).toBe(A)
    expect(kept).not.toContain('https://h0.example.com')
    expect(kept).toContain(`https://h${SETTINGS_MAX_ORIGINS + 4}.example.com`)
    // Using an old origin again moves it to the newest end; nothing else is lost.
    await rememberFolder('https://h10.example.com', 'f-x')
    kept = Object.keys((await onDisk()).platforms)
    expect(kept.at(-1)).toBe('https://h10.example.com')
    expect(kept).toContain(A)
    // Long origins and ids: the oldest go until the file fits what a read takes, and the newest stay readable.
    const host = (i: number) => `https://${'h'.repeat(60)}.${'a'.repeat(60)}.${String(i).padStart(40, '0')}.example:65535`
    const id = (i: number) => `${String(i).padStart(4, '0')}${'x'.repeat(252)}`
    // A file just under what a read takes, then a few more origins written.
    const long: Record<string, unknown> = {}
    let n = 0
    while (JSON.stringify({ version: 1, platforms: long }).length < SETTINGS_MAX_BYTES - 1_000) long[host(n)] = { folder: { id: id(n++) } }
    await fs.writeFile(file(), JSON.stringify({ version: 1, platforms: long }), { mode: 0o600 })
    expect(await rememberedFolder(host(n - 1))).toEqual({ id: id(n - 1) })
    for (let i = n; i < n + 5; i++) expect(await rememberFolder(host(i), id(i))).toEqual({ written: true })
    expect((await fs.stat(file())).size).toBeLessThanOrEqual(SETTINGS_MAX_BYTES)
    expect(await rememberedFolder(host(n + 4))).toEqual({ id: id(n + 4) })
    expect(await rememberedFolder(host(n - 1))).toEqual({ id: id(n - 1) })
    expect(await rememberedFolder(host(0))).toEqual({ id: null })
  })

  it('a planted __proto__ origin stays a plain key past the cap', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    const entries = Array.from({ length: SETTINGS_MAX_ORIGINS + 2 }, (_, i) => `"https://h${i}.example.com":{"folder":{"id":"f${i}"}}`)
    await fs.writeFile(file(), `{"version":1,"platforms":{"__proto__":{"folder":{"id":"p"}},${entries.join(',')}}}`, { mode: 0o600 })
    expect(await rememberFolder(A, 'f-1')).toEqual({ written: true })
    expect(await rememberedFolder(A)).toEqual({ id: 'f-1' })
  })

  it('concurrent writers each leave a whole file: the last one wins', async () => {
    const origins = Array.from({ length: 8 }, (_, i) => `https://c${i}.example.com`)
    const results = await Promise.all(origins.map((o, i) => rememberFolder(o, `f-${i}`)))
    expect(results.every((r) => r.written)).toBe(true)
    const found = await Promise.all(origins.map((o) => rememberedFolder(o)))
    expect(found.some((f) => f.id !== null)).toBe(true)
    expect(found.every((f) => f.problem === undefined)).toBe(true)
    expect((await fs.readdir(dir())).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })

  it('holds no token, even with a session store beside it', async () => {
    await fs.mkdir(dir(), { mode: 0o700 })
    const token = 'eyJ-secret-access-token-value'
    await fs.writeFile(path.join(dir(), 'tokens.json'), JSON.stringify({ version: 1, tokens: { [A]: { accessToken: token, refreshToken: 'r-secret' } } }), { mode: 0o600 })
    await rememberFolder(A, 'f-1')
    const text = await fs.readFile(file(), 'utf8')
    expect(text).not.toContain(token)
    expect(text).not.toContain('r-secret')
    expect(text).not.toMatch(/accessToken|refreshToken|idToken|tokens/)
  })

  it('never widens path confinement', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-outside-'))
    try {
      const target = path.join(outside, 'model')
      const without = await validatePathConfinement(target).then(() => 'allowed', () => 'refused')
      await fs.mkdir(dir(), { mode: 0o700 })
      await fs.writeFile(file(), JSON.stringify({ version: 1, platforms: { [A]: { folder: { id: 'f-1' } } }, paths: [outside], models: [{ path: outside }] }), { mode: 0o600 })
      const withFile = await validatePathConfinement(target).then(() => 'allowed', () => 'refused')
      expect(without).toBe('refused')
      expect(withFile).toBe(without)
    } finally {
      await fs.rm(outside, { recursive: true, force: true })
    }
  })
})
