import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../project-root.js'
import { deleteDetherealFile, INTERVIEW_TARGET, StateFileError, updateDetherealJson, updateState, withSettlementLock } from '../state-store.js'

const base = process.cwd()
let dir = ''

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(base, '.test-store-interview-'))
  await fs.writeFile(path.join(dir, 'manifest.json'), '{"name":"m"}')
  await fs.mkdir(path.join(dir, '.dethereal'))
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: dir } })
})
afterEach(async () => {
  resetProjectRoot()
  await fs.rm(dir, { recursive: true, force: true })
})

async function codeOf(p: Promise<unknown>): Promise<string> {
  const err = await p.then(() => undefined, (e) => e)
  expect(err).toBeInstanceOf(StateFileError)
  return (err as StateFileError).code
}

/** Each way the store takes a model's lock, running `inner` while holding it. */
const entryPoints: Array<[string, (inner: () => Promise<unknown>) => Promise<unknown>]> = [
  ['withSettlementLock', (inner) => withSettlementLock(dir, async () => inner())],
  ['updateDetherealJson', (inner) => updateDetherealJson(dir, 'quality.json', (d) => {
    // A store update's mutate is synchronous: start the inner call, and wait for it through the outer result.
    pending = inner()
    return d
  }, { createIfMissing: true })],
  ['updateState', (inner) => updateState(dir, (s) => {
    pending = inner()
    return s
  }, { createIfMissing: true })],
]
let pending: Promise<unknown> | undefined

const nestedCalls: Array<[string, () => Promise<unknown>]> = [
  ['withSettlementLock', () => withSettlementLock(dir, async () => 1)],
  ['updateDetherealJson', () => updateDetherealJson(dir, 'quality.json', (d) => d, { createIfMissing: true })],
  ['deleteDetherealFile', () => deleteDetherealFile(dir, 'quality.json')],
]

describe('the store lock is not reentrant', () => {
  for (const [outer, hold] of entryPoints) {
    for (const [inner, call] of nestedCalls) {
      it(`refuses ${inner} inside ${outer} at once`, async () => {
        const started = Date.now()
        let code = ''
        pending = undefined
        await hold(async () => {
          code = await codeOf(call())
        })
        if (pending) await pending
        expect(code).toBe('nested')
        expect(Date.now() - started).toBeLessThan(2000)
      })
    }
  }

  it('lets the same calls run one after another, and side by side from separate chains', async () => {
    await withSettlementLock(dir, async () => 1)
    await updateDetherealJson(dir, 'quality.json', () => ({ a: 1 }), { createIfMissing: true })
    expect(await deleteDetherealFile(dir, 'quality.json')).toBe(true)
    await Promise.all([1, 2, 3].map((n) => updateDetherealJson(dir, 'quality.json', (d) => ({ ...d, [`k${n}`]: n }), { createIfMissing: true })))
    expect(Object.keys(JSON.parse(readFileSync(path.join(dir, '.dethereal', 'quality.json'), 'utf8'))).sort()).toEqual(['k1', 'k2', 'k3'])
  })

  it('lets a chain started inside the lock take it once the holder returns', async () => {
    let later: Promise<unknown> | undefined
    await withSettlementLock(dir, async () => {
      later = new Promise((r) => setTimeout(r, 20)).then(() => updateDetherealJson(dir, 'quality.json', () => ({ ok: true }), { createIfMissing: true }))
    })
    await later
    expect(existsSync(path.join(dir, '.dethereal', 'quality.json'))).toBe(true)
  })
})

describe('interview targets', () => {
  it.each([
    'structure.json', 'dataflows.json', 'data-items.json', 'manifest.json',
    'attributes/components/c-1.json', 'attributes/dataFlows/f_1.json', 'attributes/dataItems/d.json', 'attributes/boundaries/b.json',
    '.dethereal/template-fields/c-1.json',
    '.dethereal/interview.json', '.dethereal/interview-record.json', '.dethereal/scope.json', '.dethereal/.gitignore',
  ])('admits %s', (rel) => expect(INTERVIEW_TARGET.test(rel)).toBe(true))

  it.each([
    '../structure.json', 'attributes/x/../../structure.json', 'attributes/components/../c.json', 'attributes/components/c.JSON', 'Structure.json',
    'structure.json\n', 'attributes\\components\\c.json', 'attributes/components/a b.json', 'attributes/other/c.json', 'controls/tls-1.json',
    '.dethereal/state.json', '.dethereal/settlements.json', '.dethereal/interview-journal.json', '.dethereal/interview-journal.json.tmp', `attributes/components/${'a'.repeat(257)}.json`,
  ])('refuses %j', (rel) => expect(INTERVIEW_TARGET.test(rel)).toBe(false))
})

describe('a settlement with parent folders', () => {
  const opts = { targets: INTERVIEW_TARGET, createParents: true }

  it('creates a missing folder for a write, one level at a time, and reads a missing one as absent without creating it', async () => {
    await withSettlementLock(dir, async (io) => {
      expect(await io.read('attributes/components/c.json')).toBeNull()
      expect(existsSync(path.join(dir, 'attributes'))).toBe(false)
      await io.replace('attributes/components/c.json', '{}', null)
    }, opts)
    expect(readFileSync(path.join(dir, 'attributes/components/c.json'), 'utf8')).toBe('{}')
  })

  it('keeps refusing a missing folder without the option', async () => {
    expect(await codeOf(withSettlementLock(dir, (io) => io.replace('attributes/components/c.json', '{}', null)))).toBe('io')
  })

  it('refuses a link on the way', async () => {
    const outside = await fs.mkdtemp(path.join(base, '.test-store-outside-'))
    try {
      await fs.mkdir(path.join(dir, 'attributes'))
      await fs.symlink(outside, path.join(dir, 'attributes', 'components'))
      expect(await codeOf(withSettlementLock(dir, (io) => io.replace('attributes/components/c.json', '{}', null), opts))).toBe('symlink')
      expect(await fs.readdir(outside)).toEqual([])
    } finally {
      await fs.rm(outside, { recursive: true, force: true })
    }
  })

  it('removes a template-field list as well as an attribute file, and nothing else', async () => {
    await fs.mkdir(path.join(dir, '.dethereal', 'template-fields'), { recursive: true })
    await fs.writeFile(path.join(dir, '.dethereal', 'template-fields', 'c.json'), 'L')
    await withSettlementLock(dir, (io) => io.remove('.dethereal/template-fields/c.json', Buffer.from('L')), opts)
    expect(existsSync(path.join(dir, '.dethereal', 'template-fields', 'c.json'))).toBe(false)
    await fs.writeFile(path.join(dir, 'structure.json'), 'S')
    expect(await codeOf(withSettlementLock(dir, (io) => io.remove('structure.json', Buffer.from('S')), opts))).toBe('outside_root')
  })

  it('caps a read at the size asked for', async () => {
    await fs.writeFile(path.join(dir, 'structure.json'), 'x'.repeat(100))
    expect(await codeOf(withSettlementLock(dir, (io) => io.read('structure.json', 10), opts))).toBe('too_large')
    await withSettlementLock(dir, async (io) => {
      expect((await io.read('structure.json', 100))!.length).toBe(100)
    }, opts)
  })
})
