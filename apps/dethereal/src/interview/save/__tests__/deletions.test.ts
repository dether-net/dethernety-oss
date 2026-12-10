/**
 * The deletions a save makes, named: from a print set (the platform's read, or the verified baseline) against the files;
 * names plain and capped; none offered without a verified baseline.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { richExport } from '../../../tools/__tests__/fixtures/platform-export.js'
import { writeModelDirectory } from '../../../utils/directory-utils.js'
import { fingerprintSplitModel, signPlatformBaseline } from '../../../utils/platform-baseline.js'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { writeSyncJson } from '../../../utils/sync-utils.js'
import { deletionsDigest, deletionsOf, MAX_DELETING, pendingDeletions, shownName } from '../update.js'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

describe('the deletions a save makes', () => {
  it('names the elements the prints hold and the files do not, but the model and the default boundary', () => {
    const platform = clone(richExport()) as any
    const files = clone(platform)
    files.dataFlows = []
    files.structure.defaultBoundary.components = []
    const r = deletionsOf(fingerprintSplitModel(platform), 'b-root', files)
    expect(r.count).toBe(2)
    expect(r.items).toEqual(expect.arrayContaining([{ id: 'f-1', kind: 'flow', name: 'Query' }, { id: 'c-db', kind: 'component', name: 'DB' }]))
  })

  it('keeps names plain and short, and names at most a hundred while counting all', () => {
    const platform = clone(richExport()) as any
    platform.structure.defaultBoundary.components[0].name = `DB\u0007‮renamed${'x'.repeat(300)}`
    for (let i = 0; i < 150; i++) platform.dataItems.push({ id: `d-x${i}`, name: `Item ${i}` })
    const files = clone(richExport()) as any
    files.structure.defaultBoundary.components = []
    const r = deletionsOf(fingerprintSplitModel(platform), 'b-root', files)
    expect(r.count).toBe(151)
    expect(r.items).toHaveLength(MAX_DELETING)
    const db = deletionsOf(fingerprintSplitModel(platform), 'b-root', { ...clone(platform), structure: { defaultBoundary: { ...platform.structure.defaultBoundary, components: [] } } } as any).items.find((d) => d.id === 'c-db')!
    expect(db.name.startsWith('DBrenamed')).toBe(true)
    expect(db.name).toHaveLength(200)
  })

  it('never names the root as a deletion, when the files call it by another id', () => {
    const platform = clone(richExport()) as any
    const files = clone(platform)
    files.structure.defaultBoundary.id = 'b-local'
    files.manifest.model.defaultBoundaryId = 'b-local'
    const prints = fingerprintSplitModel(platform)
    expect(deletionsOf(prints, 'b-local', files)).toEqual({ count: 0, items: [] })
    expect(deletionsOf(prints, 'b-root', files)).toEqual({ count: 0, items: [] })
  })

  it('shows a name with nothing invisible, on one line, never cut inside a pair', () => {
    expect(shownName('DB\u2028next\uFE0F\u{E0101}\u3164\uE000 x')).toBe('DB next x')
    expect(shownName('a\u202Eb')).toBe('ab')
    const long = `${'x'.repeat(199)}\u{1F600}tail`
    expect(shownName(long)).toBe(`${'x'.repeat(199)}\u{1F600}`)
  })

  it('offers none without a verified baseline', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-deletions-'))
    try {
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ format: 'split', model: { id: 'm-1' } }))
      expect(await pendingDeletions(dir)).toBeNull()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  describe('pendingDeletions against the save\'s own count, on the same models', () => {
    /** A folder holding `files`, synced with `platform` as its verified baseline; both counts of it. */
    const counts = async (platform: any, files: any) => {
      const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-deletions-')))
      const dir = path.join(tmp, 'project', 'model')
      fs.mkdirSync(dir, { recursive: true })
      initProjectRoot({ cwd: path.join(tmp, 'project'), env: {} })
      try {
        await writeModelDirectory(dir, files)
        const signed = await signPlatformBaseline(dir, 'm-1', fingerprintSplitModel(clone(platform)))
        await writeSyncJson(dir, { platform_model_id: 'm-1', platform_url: 'x', platform_baseline: signed.record })
        const pending = await pendingDeletions(dir)
        const live = { prints: fingerprintSplitModel(clone(platform)), defaultBoundaryId: platform.structure.defaultBoundary.id }
        // The digest the turn gives is the one the save's check computes on the same models.
        expect(pending?.digest).toBe(deletionsOf(live.prints, live.defaultBoundaryId, files).digest)
        return { pending, saved: deletionsOf(live.prints, live.defaultBoundaryId, files).count }
      } finally {
        resetProjectRoot()
        fs.rmSync(tmp, { recursive: true, force: true })
      }
    }
    const platform = () => clone(richExport()) as any

    it('a removal', async () => {
      const files = platform()
      files.dataFlows = []
      delete files.attributes.dataFlows['f-1']
      const { pending, saved } = await counts(platform(), files)
      expect(pending).toEqual({ count: 1, items: [{ id: 'f-1', kind: 'flow', name: 'Query' }], digest: deletionsDigest(['f-1']) })
      expect(pending!.count).toBe(saved)
    })

    it('a kind change under the same id', async () => {
      const files = platform()
      const db = files.structure.defaultBoundary.components.pop()
      files.structure.defaultBoundary.boundaries.push({ id: db.id, name: db.name, components: [], boundaries: [] })
      files.dataFlows = []
      delete files.attributes.dataFlows['f-1']
      const { pending, saved } = await counts(platform(), files)
      expect(pending!.items).toEqual(expect.arrayContaining([{ id: 'c-db', kind: 'component', name: 'DB' }]))
      expect(pending!.count).toBe(saved)
    })

    it('an element never saved', async () => {
      const files = platform()
      files.structure.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', positionX: 0, positionY: 0 })
      const { pending, saved } = await counts(platform(), files)
      expect(pending).toEqual({ count: 0, items: [] })
      expect(saved).toBe(0)
    })

    it('an element redrawn under the same id', async () => {
      const files = platform()
      Object.assign(files.structure.defaultBoundary.components[0], { name: 'DB redrawn', positionX: 400, positionY: 300 })
      const { pending, saved } = await counts(platform(), files)
      expect(pending).toEqual({ count: 0, items: [] })
      expect(saved).toBe(0)
    })

    it('a first save deletes nothing', async () => {
      const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-deletions-')))
      try {
        const dir = path.join(tmp, 'project', 'model')
        fs.mkdirSync(dir, { recursive: true })
        initProjectRoot({ cwd: path.join(tmp, 'project'), env: {} })
        const model = platform()
        model.manifest.model.id = null
        await writeModelDirectory(dir, model)
        expect(await pendingDeletions(dir)).toEqual({ count: 0, items: [] })
      } finally {
        resetProjectRoot()
        fs.rmSync(tmp, { recursive: true, force: true })
      }
    })
  })

})
