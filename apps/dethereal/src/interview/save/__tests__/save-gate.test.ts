/**
 * The save runs the push gate every push runs, on the model as the interview leaves it: a model after its first
 * part (the journeys' parts and flows, the outside parties in a boundary of their own, classes confirmed, their
 * answers not yet given) passes it; one the gate refuses is never pushed, and the outcome names the failing checks.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.setConfig({ testTimeout: 30_000 })
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SplitModel } from '@dethernety/dt-core'
import { initProjectRoot, resetProjectRoot } from '../../../utils/project-root.js'
import { readModelDirectory } from '../../../utils/directory-utils.js'
import { writeSyncJson } from '../../../utils/sync-utils.js'
import { fingerprintSplitModel, signPlatformBaseline } from '../../../utils/platform-baseline.js'
import { FIXTURE_MODULE } from '../../../utils/__tests__/fixtures/gate-model.js'
import { resetSavesForTest } from '../../changes/push-state.js'
import { runSave, resetRunningForTest } from '../steps.js'
import { gateCodes } from '../update.js'
import type { SavePlatform } from '../platform.js'
import { withInterviewLock, emptyRecord } from '../../record/index.js'
import { runTurn } from '../../turn/turn.js'
import { noControlCalls } from './fake-controls.js'

const BINDING = { origin: 'https://platform-gate.example', sub: 'sub-gate' }
const J = (v: unknown) => JSON.stringify(v, null, 2)
const FLOOR = { authentication_type: null, encryption_in_transit: null, encryption_at_rest: null, implicit_deny_enabled: null, monitoring_tools: null }
const cache = (classId: string, className: string, classType: string) => ({
  classId, className, classType, module: FIXTURE_MODULE,
  template: { schema: { type: 'object', properties: Object.fromEntries(Object.keys(FLOOR).map((k) => [k, { type: 'string' }])) } },
})

/** A model after the interview's first part, as its writes leave it. */
function writePartOne(dir: string, flows = true, classes = true): void {
  const pos = (x: number, y: number) => ({ positionX: x, positionY: y })
  fs.mkdirSync(path.join(dir, 'attributes', 'components'), { recursive: true })
  fs.mkdirSync(path.join(dir, '.dethereal', 'class-cache'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'manifest.json'), J({
    schemaVersion: '2.0.0', format: 'split',
    model: { id: 'm-1', name: 'Webshop', description: 'The webshop, as described in an interview (in progress).', defaultBoundaryId: 'b-root' },
    modules: [],
  }))
  fs.writeFileSync(path.join(dir, 'structure.json'), J({
    defaultBoundary: {
      id: 'b-root', name: 'Webshop',
      components: [
        { id: 'c-shop', name: 'Webshop', type: 'PROCESS', ...pos(40, 40), ...(classes ? { classData: { id: 'cls-svc', name: 'Application Service' } } : {}) },
        { id: 'c-db', name: 'Orders database', type: 'STORE', ...pos(240, 40), ...(classes ? { classData: { id: 'cls-db', name: 'Database' } } : {}) },
      ],
      boundaries: [{ id: 'b-outside', name: 'Outside parties', ...pos(40, 300), components: [{ id: 'x-browser', name: 'Customer browser', type: 'EXTERNAL_ENTITY', ...pos(20, 20) }] }],
    },
  }))
  fs.writeFileSync(path.join(dir, 'dataflows.json'), J({
    dataFlows: flows
      ? [
          { id: 'f-order', name: 'Order', source: { id: 'x-browser' }, target: { id: 'c-shop' } },
          { id: 'f-save', name: 'Save order', source: { id: 'c-shop' }, target: { id: 'c-db' } },
        ]
      : [],
  }))
  fs.writeFileSync(path.join(dir, 'data-items.json'), J({ dataItems: [] }))
  if (!classes) return
  for (const [id, name, cls] of [['c-shop', 'Webshop', { id: 'cls-svc', name: 'Application Service' }], ['c-db', 'Orders database', { id: 'cls-db', name: 'Database' }]] as const) {
    fs.writeFileSync(path.join(dir, 'attributes', 'components', `${id}.json`), J({ elementId: id, elementType: 'component', elementName: name, classData: cls, attributes: { ...FLOOR } }))
  }
  fs.writeFileSync(path.join(dir, '.dethereal', 'class-cache', 'cls-svc.json'), J(cache('cls-svc', 'Application Service', 'component')))
  fs.writeFileSync(path.join(dir, '.dethereal', 'class-cache', 'cls-db.json'), J(cache('cls-db', 'Database', 'component')))
}

describe('the save and the push gate', () => {
  let tmp: string
  let dir: string
  let updates: SplitModel[]
  const savedHome = process.env.HOME

  /** The platform as the import left it: the same model, so nothing changed there. */
  const platform = (): SavePlatform => ({
    ...noControlCalls,
    exportModel: async () => readModelDirectory(dir),
    liveModel: async () => {
      const split = await readModelDirectory(dir)
      return { prints: fingerprintSplitModel(split), defaultBoundaryId: 'b-root' }
    },
    liveAttributes: async () => ({}),
    folder: async () => ({ id: 'f-unused' }),
    importModel: async () => ({ success: false }),
    update: async (_id, split) => {
      updates.push(JSON.parse(JSON.stringify(split)))
      return { success: true }
    },
  })
  const baseline = async () => {
    const signed = await signPlatformBaseline(dir, 'm-1', fingerprintSplitModel(await readModelDirectory(dir)))
    await writeSyncJson(dir, { platform_model_id: 'm-1', platform_url: 'x', platform_baseline: signed.record })
  }

  beforeEach(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-save-gate-')))
    const project = path.join(tmp, 'project')
    dir = path.join(project, 'model')
    fs.mkdirSync(dir, { recursive: true })
    fs.mkdirSync(path.join(tmp, 'home'))
    process.env.HOME = path.join(tmp, 'home')
    initProjectRoot({ cwd: project, env: {} })
    updates = []
    resetSavesForTest()
    resetRunningForTest()
  })
  afterEach(() => {
    resetProjectRoot()
    process.env.HOME = savedHome
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  // With the settlement off, as it ships: with it on, the gate also asks that each value be registered.
  it('saves a model after its first part, with the module list its classes give', async () => {
    writePartOne(dir)
    await baseline()
    const r = await runSave({ dir, saveId: 'save-p1', deletions: 0 }, { platform: platform(), binding: BINDING, settlement: 'off' })
    expect(r, JSON.stringify(r)).toMatchObject({ kind: 'outcome', outcome: { status: 'saved' } })
    expect(updates).toHaveLength(1)
    expect(updates[0]!.manifest.modules).toEqual([FIXTURE_MODULE])
  })

  it('saves a part with no class yet, naming the general module by name for the platform to find', async () => {
    writePartOne(dir, true, false)
    await baseline()
    const r = await runSave({ dir, saveId: 'save-p1', deletions: 0 }, { platform: platform(), binding: BINDING, settlement: 'off' })
    expect(r, JSON.stringify(r)).toMatchObject({ kind: 'outcome', outcome: { status: 'saved' } })
    expect(updates).toHaveLength(1)
    expect(updates[0]!.manifest.modules).toEqual([{ id: '', name: 'dethernety-general' }])
    // The files keep their own list: the platform's re-export, not the save, writes the module into manifest.json.
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).modules).toEqual([])
  })

  it('refuses a model with no flow yet, naming the check, and sends nothing', async () => {
    writePartOne(dir, false)
    await baseline()
    const r = await runSave({ dir, saveId: 'save-p0', deletions: 0 }, { platform: platform(), binding: BINDING, settlement: 'off' })
    expect(r).toMatchObject({ kind: 'outcome', outcome: { status: 'refused', code: 'push_refused', gate_failed: ['minimum_structure'] } })
    expect((r as { gate?: string }).gate).toMatch(/Gate 2 fails/)
    expect(updates).toHaveLength(0)
  })

  it('a kind change: removed, saved, re-added as another kind under the same id, saved as a new element', async () => {
    writePartOne(dir)
    // The platform as the files are; the database known there by another id.
    let platformSplit = await readModelDirectory(dir)
    const live: SavePlatform = {
      ...noControlCalls,
      exportModel: async () => JSON.parse(JSON.stringify(platformSplit)),
      liveModel: async () => ({ prints: fingerprintSplitModel(platformSplit), defaultBoundaryId: 'b-root' }),
      liveAttributes: async () => ({}),
      folder: async () => ({ id: 'f-unused' }),
      importModel: async () => ({ success: false }),
      update: async (_id, split) => {
        updates.push(JSON.parse(JSON.stringify(split)))
        platformSplit = JSON.parse(JSON.stringify(split))
        return { success: true }
      },
    }
    await baseline()
    await withInterviewLock(dir, BINDING, (tx) => tx.commit({
      record: { ...emptyRecord(), ids: [{ local: 'c-db', platform: 'plat-77' }], unpushed_gen: 1 },
      server: { unpushed: [], platform_ids: { 'c-db': 'plat-77' }, asked: [] },
    }))
    const env = { client: null, identityToken: `x.${Buffer.from(JSON.stringify({ sub: BINDING.sub })).toString('base64url')}.y`, platformUrl: BINDING.origin }
    expect(await runTurn({ directory_path: dir, turn_id: 't-rm', changes: [{ op: 'element.remove', id: 'c-db' }] } as never, env)).toMatchObject({ ok: true })
    // The database and its flow go.
    const first = await runSave({ dir, saveId: 'save-rm', deletions: 2 }, { platform: live, binding: BINDING, settlement: 'off' })
    expect(first, JSON.stringify(first)).toMatchObject({ outcome: { status: 'saved' } })
    // The platform as the push left it, recorded as the re-export will.
    const signed = await signPlatformBaseline(dir, 'm-1', fingerprintSplitModel(platformSplit))
    await writeSyncJson(dir, { platform_model_id: 'm-1', platform_url: 'x', platform_baseline: signed.record })
    const readd = await runTurn({ directory_path: dir, turn_id: 't-add', changes: [{ op: 'element.upsert', id: 'c-db', kind: 'boundary', name: 'Orders zone', parent: 'b-root', position: { x: 600, y: 40 } }] } as never, env)
    expect(readd, JSON.stringify(readd)).toMatchObject({ ok: true })
    const second = await runSave({ dir, saveId: 'save-add', deletions: 0 }, { platform: live, binding: BINDING, settlement: 'off' })
    expect(second, JSON.stringify(second)).toMatchObject({ outcome: { status: 'saved' } })
    const pushed = updates[1]!
    expect((pushed.structure.defaultBoundary.boundaries ?? []).map((b) => b.id)).toContain('c-db')
    expect((pushed.structure.defaultBoundary.components ?? []).map((c) => c.id)).not.toContain('c-db')
    expect(JSON.stringify(pushed)).not.toContain('plat-77')
    const record = JSON.parse(fs.readFileSync(path.join(dir, '.dethereal', 'interview-record.json'), 'utf8'))
    expect(record.ids.filter((e: { local: string }) => e.local === 'c-db')).toEqual([{ local: 'c-db' }])
  })

  it('records the gate\'s own codes: code-shaped, once each, at most 20', () => {
    expect(gateCodes(['manifest_complete', 'minimum_structure', 'manifest_complete'])).toEqual(['manifest_complete', 'minimum_structure'])
    expect(gateCodes(['model_unreadable'])).toEqual(['model_unreadable'])
    expect(gateCodes(['baseline_key_unavailable'])).toEqual(['baseline_key_unavailable'])
    expect(gateCodes(['Gate 2 fails', 'x'.repeat(65)])).toEqual(['push_gate'])
    expect(gateCodes(Array.from({ length: 30 }, (_, i) => `c${i}`))).toHaveLength(20)
  })
})
