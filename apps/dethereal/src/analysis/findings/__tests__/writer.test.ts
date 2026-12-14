/**
 * The findings writer: confinement, a link refused at every level, the lock and the hash re-check, the walk again
 * between the tmp and the rename, and atomicity.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { acquireFileLock } from '../../../utils/file-lock.js'
import { validatePathConfinement } from '../../../utils/path-confinement.js'
import { FindingsFileError, MAX_FILE_BYTES, checkedRel, isSlug, shownName, slugOf, suffixedSlug } from '../paths.js'
import { LOCK_NAME, hashOf, readAnalysisFile, writeAnalysisFile } from '../writer.js'
import { ignoreRuleText, ignoreStateOf } from '../gitignore.js'

/** A right-to-left override, built so no raw one sits in the source. */
const BIDI = String.fromCodePoint(0x202e)

let tmp: string
let proj: string
let elsewhere: string

const ta = (...parts: string[]) => path.join(proj, 'threat-analysis', ...parts)
const write = (rel: string, content: string, expected = '') => writeAnalysisFile({ workingFolder: proj, rel, content, expected, baseDir: proj })
const code = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(FindingsFileError)
    return (err as FindingsFileError).code
  }
  return 'resolved'
}
const tmpsIn = (dir: string) => fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-findings-')))
  proj = path.join(tmp, 'proj')
  elsewhere = path.join(tmp, 'elsewhere')
  fs.mkdirSync(proj)
  fs.mkdirSync(elsewhere)
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('slugs and paths', () => {
  it('derives a strict slug from a model name', () => {
    expect(slugOf('Payments Shop!')).toBe('payments-shop')
    expect(slugOf('Café Ünïcode')).toBe('cafe-unicode')
    expect(slugOf('!!!')).toBe('model')
    expect(slugOf('../../etc')).toBe('etc')
    const long = slugOf(`${'a'.repeat(47)} b`)
    expect(long.length).toBeLessThanOrEqual(48)
    expect(long.endsWith('-')).toBe(false)
    for (const s of ['payments-shop', 'cafe-unicode', 'model', long]) expect(isSlug(s)).toBe(true)
  })

  it('refuses anything but [a-z0-9-] up to 48', () => {
    for (const s of ['', '..', '.', 'A', 'a/b', 'a_b', 'a.b', 'a'.repeat(49), 'ü']) expect(isSlug(s)).toBe(false)
  })

  it('adds the platform id tail on a collision, within 48', () => {
    const s = suffixedSlug('a'.repeat(48), 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6')
    expect(s).toMatch(/-c91e6bf6$/)
    expect(s.length).toBeLessThanOrEqual(48)
    expect(isSlug(s)).toBe(true)
  })

  it('accepts only .gitignore or <slug>/<file name> below threat-analysis', () => {
    expect(checkedRel('.gitignore')).toEqual({ sub: [], name: '.gitignore' })
    expect(checkedRel('shop/findings.yaml')).toEqual({ sub: ['shop'], name: 'findings.yaml' })
    expect(checkedRel('shop/2026-12-12-action-plan.md')).toEqual({ sub: ['shop'], name: '2026-12-12-action-plan.md' })
    for (const rel of ['../x', 'shop/../x', 'Shop/findings.yaml', 'shop/.hidden', 'shop/a/b', '.lock', 'shop/a..b', '/shop/x', 'shop']) {
      expect(() => checkedRel(rel)).toThrow(FindingsFileError)
    }
  })

  it('shows a cloned folder name without control or bidi characters', () => {
    expect(shownName('ok-name_1.x')).toBe('ok-name_1.x')
    expect(shownName('a' + BIDI + 'b\nc')).toBe('a?b?c')
    expect(shownName('x'.repeat(100))).toHaveLength(64)
  })
})

describe('writeAnalysisFile', () => {
  it('creates the folders 0700 and a new file 0600, and reads it back with its hash', async () => {
    const { hash } = await write('shop/findings.yaml', 'a: 1\n')
    expect(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8')).toBe('a: 1\n')
    expect(fs.statSync(ta('shop', 'findings.yaml')).mode & 0o777).toBe(0o600)
    expect(fs.statSync(ta()).mode & 0o777).toBe(0o700)
    expect(fs.statSync(ta('shop')).mode & 0o777).toBe(0o700)
    expect(await readAnalysisFile(proj, 'shop/findings.yaml', proj)).toEqual({ bytes: Buffer.from('a: 1\n'), hash })
    expect(hash).toBe(hashOf('a: 1\n'))
    expect(tmpsIn(ta('shop'))).toEqual([])
  })

  it('reads an absent file, or one in an absent folder, as null with the empty hash', async () => {
    expect(await readAnalysisFile(proj, 'shop/findings.yaml', proj)).toEqual({ bytes: null, hash: '' })
    expect(fs.existsSync(ta())).toBe(false)
  })

  it('keeps the mode of a file it replaces, less write for group and others', async () => {
    const first = await write('shop/findings.yaml', 'a: 1\n')
    fs.chmodSync(ta('shop', 'findings.yaml'), 0o640)
    const second = await write('shop/findings.yaml', 'a: 2\n', first.hash)
    expect(fs.statSync(ta('shop', 'findings.yaml')).mode & 0o777).toBe(0o640)
    fs.chmodSync(ta('shop', 'findings.yaml'), 0o666)
    await write('shop/findings.yaml', 'a: 3\n', second.hash)
    expect(fs.statSync(ta('shop', 'findings.yaml')).mode & 0o777).toBe(0o644)
  })

  it('refuses changed unless the file still holds what the caller read', async () => {
    const first = await write('shop/findings.yaml', 'a: 1\n')
    expect(await code(write('shop/findings.yaml', 'b: 1\n'))).toBe('changed')
    expect(await code(write('shop/findings.yaml', 'b: 1\n', hashOf('a: 0\n')))).toBe('changed')
    expect(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8')).toBe('a: 1\n')
    await write('shop/findings.yaml', 'a: 2\n', first.hash)
    expect(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8')).toBe('a: 2\n')
  })

  it('serialises writers on the lock: of two writes from the same read, one lands and one is changed', async () => {
    const results = await Promise.allSettled([write('shop/findings.yaml', 'one\n'), write('shop/findings.yaml', 'two\n')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect((failed.reason as FindingsFileError).code).toBe('changed')
    expect(['one\n', 'two\n']).toContain(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8'))
  })

  it('waits for a held lock, then re-checks the hash under it', async () => {
    const { hash } = await write('shop/findings.yaml', 'a: 1\n')
    const lock = await acquireFileLock(ta(LOCK_NAME))
    const pending = write('shop/findings.yaml', 'a: 2\n', hash)
    await new Promise((r) => setTimeout(r, 100))
    // The holder changes the file meanwhile.
    fs.writeFileSync(ta('shop', 'findings.yaml'), 'a: 9\n')
    expect(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8')).toBe('a: 9\n')
    await lock.release()
    expect(await code(pending)).toBe('changed')
    expect(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8')).toBe('a: 9\n')
  })

  describe('a link refused at each level, nothing written through it', () => {
    it('threat-analysis/ itself', async () => {
      fs.symlinkSync(elsewhere, ta())
      for (const rel of ['shop/findings.yaml', 'shop/report.md', '.gitignore']) expect(await code(write(rel, 'x'))).toBe('symlink')
      expect(fs.readdirSync(elsewhere)).toEqual([])
    })

    it('the slug folder', async () => {
      fs.mkdirSync(ta())
      fs.symlinkSync(elsewhere, ta('shop'))
      for (const rel of ['shop/findings.yaml', 'shop/report.md']) expect(await code(write(rel, 'x'))).toBe('symlink')
      expect(fs.readdirSync(elsewhere)).toEqual([])
    })

    it('the findings file, an output file and .gitignore', async () => {
      fs.mkdirSync(ta('shop'), { recursive: true })
      const target = path.join(elsewhere, 'target')
      fs.writeFileSync(target, 'keep')
      for (const rel of ['shop/findings.yaml', 'shop/report.md', '.gitignore']) {
        fs.symlinkSync(target, ta(...rel.split('/')))
        expect(await code(write(rel, 'x'))).toBe('symlink')
        expect(await code(write(rel, 'x', hashOf('keep')))).toBe('symlink')
        expect(await code(readAnalysisFile(proj, rel, proj))).toBe('symlink')
      }
      expect(fs.readFileSync(target, 'utf8')).toBe('keep')
    })

    it('a level that is a file, not a folder', async () => {
      fs.writeFileSync(ta(), 'x')
      expect(await code(write('shop/findings.yaml', 'x'))).toBe('not_directory')
    })
  })

  it('aborts with nothing written when a folder is swapped for a link between the tmp and the rename', async () => {
    const { hash } = await write('shop/findings.yaml', 'a: 1\n')
    const moved = path.join(tmp, 'moved')
    const outcome = await code(writeAnalysisFile(
      { workingFolder: proj, rel: 'shop/findings.yaml', content: 'a: 2\n', expected: hash, baseDir: proj },
      {
        afterTmp: async () => {
          fs.renameSync(ta('shop'), moved)
          fs.symlinkSync(elsewhere, ta('shop'))
        },
      },
    ))
    expect(['symlink', 'changed']).toContain(outcome)
    expect(fs.readdirSync(elsewhere)).toEqual([])
    expect(fs.readFileSync(path.join(moved, 'findings.yaml'), 'utf8')).toBe('a: 1\n')
  })

  it('leaves the old file when the write dies between the tmp and the rename', async () => {
    const { hash } = await write('shop/findings.yaml', 'a: 1\n')
    let tmpSeen = ''
    await expect(writeAnalysisFile(
      { workingFolder: proj, rel: 'shop/findings.yaml', content: 'a: 2\n', expected: hash, baseDir: proj },
      {
        afterTmp: async (t) => {
          tmpSeen = t
          expect(fs.readFileSync(t, 'utf8')).toBe('a: 2\n')
          throw new Error('killed')
        },
      },
    )).rejects.toThrow(FindingsFileError)
    expect(tmpSeen).not.toBe('')
    expect(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8')).toBe('a: 1\n')
    expect(tmpsIn(ta('shop'))).toEqual([])
    // A tmp a killed process left behind changes nothing for the next write.
    fs.writeFileSync(ta('shop', '.findings.yaml.1.abcdef.tmp'), 'half')
    await write('shop/findings.yaml', 'a: 3\n', hash)
    expect(fs.readFileSync(ta('shop', 'findings.yaml'), 'utf8')).toBe('a: 3\n')
  })

  it('never opens a FIFO, and never writes through a hard link', async () => {
    fs.mkdirSync(ta('shop'), { recursive: true })
    execFileSync('mkfifo', [ta('shop', 'findings.yaml')])
    expect(await code(write('shop/findings.yaml', 'x'))).toBe('not_regular')
    expect(await code(readAnalysisFile(proj, 'shop/findings.yaml', proj))).toBe('not_regular')

    const other = path.join(elsewhere, 'other')
    fs.writeFileSync(other, 'keep')
    fs.linkSync(other, ta('shop', 'report.md'))
    expect(await code(write('shop/report.md', 'x', hashOf('keep')))).toBe('hardlinked')
    expect(fs.readFileSync(other, 'utf8')).toBe('keep')
  })

  it('refuses an oversized file, read or written', async () => {
    expect(await code(write('shop/findings.yaml', 'x'.repeat(MAX_FILE_BYTES + 1)))).toBe('too_large')
    fs.mkdirSync(ta('shop'), { recursive: true })
    fs.writeFileSync(ta('shop', 'report.md'), 'x'.repeat(MAX_FILE_BYTES + 1))
    expect(await code(readAnalysisFile(proj, 'shop/report.md', proj))).toBe('too_large')
    expect(await code(write('shop/report.md', 'small', hashOf('x'.repeat(MAX_FILE_BYTES + 1))))).toBe('too_large')
  })

  it('refuses a path outside threat-analysis/<slug>/', async () => {
    for (const rel of ['../escape', 'shop/../../escape', 'Shop/findings.yaml']) expect(await code(write(rel, 'x'))).toBe('bad_path')
    expect(fs.readdirSync(proj)).toEqual([])
  })

  it('refuses a working folder outside the base, even one the model registry admits', async () => {
    const savedHome = process.env.HOME
    const home = path.join(tmp, 'home')
    const model = path.join(tmp, 'registered')
    fs.mkdirSync(path.join(home, '.dethernety'), { recursive: true })
    fs.mkdirSync(model)
    fs.writeFileSync(path.join(model, 'manifest.json'), '{"name":"m"}')
    fs.writeFileSync(path.join(home, '.dethernety', 'models.json'), JSON.stringify({ paths: [model] }))
    process.env.HOME = home
    try {
      // The registry does admit it for model files; findings still refuse it.
      expect(await validatePathConfinement(model, proj)).toBe(model)
      expect(await code(writeAnalysisFile({ workingFolder: model, rel: 'shop/findings.yaml', content: 'x', expected: '', baseDir: proj }))).toBe('outside_root')
      expect(await code(writeAnalysisFile({ workingFolder: elsewhere, rel: 'shop/findings.yaml', content: 'x', expected: '', baseDir: proj }))).toBe('outside_root')
    } finally {
      process.env.HOME = savedHome
    }
    expect(fs.existsSync(path.join(model, 'threat-analysis'))).toBe(false)
  })

  it('names relative paths only in its errors', async () => {
    fs.mkdirSync(ta())
    fs.symlinkSync(elsewhere, ta('shop'))
    const err = await writeAnalysisFile({ workingFolder: proj, rel: 'shop/findings.yaml', content: 'x', expected: '', baseDir: proj }).catch((e: Error) => e)
    expect((err as Error).message).toBe('threat-analysis/shop: symlink')
    expect((err as Error).message).not.toContain(tmp)
  })
})

describe('the ignore rule', () => {
  it('has two states of its own; anything else is hand-written', async () => {
    expect(ignoreStateOf(null)).toBe('absent')
    expect(ignoreStateOf(ignoreRuleText('not_committed'))).toBe('not_committed')
    expect(ignoreStateOf(Buffer.from(ignoreRuleText('committed')))).toBe('committed')
    expect(ignoreStateOf('*.md\n')).toBe('hand_written')
    expect(ignoreStateOf(`${ignoreRuleText('committed')}# mine\n`)).toBe('hand_written')
  })

  it('keeps everything out of git by default, and never the lock or a tmp when committed', () => {
    expect(ignoreRuleText('not_committed').split('\n')).toEqual(expect.arrayContaining(['*', '!.gitignore']))
    expect(ignoreRuleText('committed').split('\n')).toEqual(expect.arrayContaining(['/.lock', '/.lock.*', '.*.tmp']))
  })

  it('is written by the same writer', async () => {
    await write('.gitignore', ignoreRuleText('not_committed'))
    const read = await readAnalysisFile(proj, '.gitignore', proj)
    expect(ignoreStateOf(read.bytes)).toBe('not_committed')
    await write('.gitignore', ignoreRuleText('committed'), read.hash)
    expect(ignoreStateOf((await readAnalysisFile(proj, '.gitignore', proj)).bytes)).toBe('committed')
  })
})
