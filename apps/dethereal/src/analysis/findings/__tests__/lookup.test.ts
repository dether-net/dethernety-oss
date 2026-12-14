/**
 * Finding a model's findings file by the platform model id it claims: after a folder rename, past a folder that is a
 * link, and with two claimants or an unreadable file refusing writes.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FindingsDocument } from '../document.js'
import { lookupFindings, slugFor, writeBlock } from '../lookup.js'
import { FindingsFileError, MAX_FILE_BYTES } from '../paths.js'
import { writeAnalysisFile } from '../writer.js'

/** A right-to-left override, built so no raw one sits in the source. */
const BIDI = String.fromCodePoint(0x202e)

let tmp: string
let proj: string

const ta = (...parts: string[]) => path.join(proj, 'threat-analysis', ...parts)
const plant = (slug: string, text: string) => {
  fs.mkdirSync(ta(slug), { recursive: true })
  fs.writeFileSync(ta(slug, 'findings.yaml'), text)
}
const fileFor = (id: string) => {
  const doc = FindingsDocument.create(id)
  doc.add({ title: 'x' })
  return doc.toString()
}
const lookup = (id: string) => lookupFindings(proj, id, { baseDir: proj })

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-lookup-')))
  proj = path.join(tmp, 'proj')
  fs.mkdirSync(proj)
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('lookupFindings', () => {
  it('finds nothing, and blocks nothing, when threat-analysis/ is absent', async () => {
    const found = await lookup('m-1')
    expect(found.match).toBeNull()
    expect(writeBlock(found)).toBeNull()
    expect(slugFor(found, 'Payments Shop', 'm-1')).toBe('payments-shop')
  })

  it('finds a file by the id it claims, and still after its folder is renamed', async () => {
    const text = fileFor('m-1')
    const { hash } = await writeAnalysisFile({ workingFolder: proj, rel: 'shop/findings.yaml', content: text, expected: '', baseDir: proj })
    plant('other', fileFor('m-2'))
    let found = await lookup('m-1')
    expect(found.match?.slug).toBe('shop')
    expect(found.match?.hash).toBe(hash)
    expect(found.match?.doc.ids()).toEqual(['F-001'])
    fs.renameSync(ta('shop'), ta('renamed'))
    found = await lookup('m-1')
    expect(found.match?.slug).toBe('renamed')
    expect(found.match?.rel).toBe('threat-analysis/renamed/findings.yaml')
    expect(slugFor(found, 'Shop', 'm-1')).toBe('renamed')
    expect(writeBlock(found)).toBeNull()
  })

  it('skips and names a slug folder that is a link, without following it', async () => {
    const outside = path.join(tmp, 'outside')
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'findings.yaml'), fileFor('m-1'))
    fs.mkdirSync(ta(), { recursive: true })
    fs.symlinkSync(outside, ta('shop'))
    const found = await lookup('m-1')
    expect(found.match).toBeNull()
    expect(found.skipped).toEqual([{ slug: 'shop', code: 'symlink', lines: [] }])
    expect(found.taken.has('shop')).toBe(true)
  })

  it('refuses the call when threat-analysis/ itself is a link', async () => {
    const outside = path.join(tmp, 'outside')
    fs.mkdirSync(outside)
    fs.symlinkSync(outside, ta())
    await expect(lookup('m-1')).rejects.toMatchObject({ code: 'symlink' })
  })

  it('names two claimants of one id and refuses writes', async () => {
    plant('shop', fileFor('m-1'))
    plant('shop-copy', fileFor('m-1'))
    const found = await lookup('m-1')
    expect(found.match).toBeNull()
    expect(found.claimants).toEqual(['shop', 'shop-copy'])
    const block = writeBlock(found)
    expect(block?.code).toBe('claimants')
    expect(block?.message).toContain('threat-analysis/shop, threat-analysis/shop-copy')
  })

  it('refuses writes while the matched file has a problem, naming the line', async () => {
    const text = fileFor('m-1').replace('next_id: 2', 'next_id: two')
    plant('shop', text)
    const block = writeBlock(await lookup('m-1'))
    expect(block).toBeInstanceOf(FindingsFileError)
    expect(block?.code).toBe('unparsable')
    expect(block?.lines).toEqual([text.split('\n').indexOf('next_id: two') + 1])
  })

  it('refuses writes while any file\'s model id cannot be read, since it may be the one asked for', async () => {
    plant('broken', 'version: 1\nplatform_model_id: [\n')
    plant('other', fileFor('m-2').replace('next_id: 2', 'next_id: two'))
    const found = await lookup('m-1')
    expect(found.unreadable.map((u) => u.slug)).toEqual(['broken'])
    expect(found.unreadable[0]?.lines.length).toBeGreaterThan(0)
    expect(writeBlock(found)?.code).toBe('unreadable')
    // A broken file that plainly claims another model blocks nothing.
    fs.rmSync(ta('broken'), { recursive: true })
    expect(writeBlock(await lookup('m-1'))).toBeNull()
  })

  it('reads no FIFO, hard link or oversized file, and names each', async () => {
    fs.mkdirSync(ta('fifo'), { recursive: true })
    execFileSync('mkfifo', [ta('fifo', 'findings.yaml')])
    fs.mkdirSync(ta('linked'), { recursive: true })
    const other = path.join(tmp, 'other.yaml')
    fs.writeFileSync(other, fileFor('m-1'))
    fs.linkSync(other, ta('linked', 'findings.yaml'))
    plant('big', `#${'x'.repeat(MAX_FILE_BYTES)}\n`)
    const found = await lookup('m-1')
    expect(found.match).toBeNull()
    expect(found.unreadable).toEqual([
      { slug: 'big', code: 'too_large', lines: [] },
      { slug: 'fifo', code: 'not_regular', lines: [] },
      { slug: 'linked', code: 'hardlinked', lines: [] },
    ])
  })

  it('adds the platform id tail when another model has the slug, and refuses when both are taken', async () => {
    plant('payments-shop', fileFor('m-2'))
    let found = await lookup('f81d4fae-7dec-11d0-a765-00a0c91e6bf6')
    expect(slugFor(found, 'Payments Shop', 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6')).toBe('payments-shop-c91e6bf6')
    plant('payments-shop-c91e6bf6', fileFor('m-3'))
    found = await lookup('f81d4fae-7dec-11d0-a765-00a0c91e6bf6')
    expect(() => slugFor(found, 'Payments Shop', 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6')).toThrow(/slug taken/)
  })

  it('counts a folder as taken in any case, as a case-insensitive filesystem would', async () => {
    plant('Shop', fileFor('m-2'))
    const found = await lookup('f81d4fae-7dec-11d0-a765-00a0c91e6bf6')
    expect(slugFor(found, 'Shop', 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6')).toBe('shop-c91e6bf6')
  })

  it('shows a cloned folder name neutralised, and refuses writes to a match outside a slug name', async () => {
    plant('Shop' + BIDI + 'evil', fileFor('m-1'))
    const found = await lookup('m-1')
    expect(found.claimants).toEqual(['Shop?evil'])
    expect(found.match?.rel).toBe('threat-analysis/Shop?evil/findings.yaml')
    expect(writeBlock(found)?.code).toBe('bad_path')
  })

  it('ignores dot entries, plain files and leftover tmp files', async () => {
    plant('shop', fileFor('m-1'))
    fs.writeFileSync(ta('.gitignore'), '*\n')
    fs.writeFileSync(ta('notes.txt'), 'x')
    fs.writeFileSync(ta('shop', '.findings.yaml.1.abc.tmp'), fileFor('m-1'))
    const found = await lookup('m-1')
    expect(found.claimants).toEqual(['shop'])
    expect(writeBlock(found)).toBeNull()
  })
})
