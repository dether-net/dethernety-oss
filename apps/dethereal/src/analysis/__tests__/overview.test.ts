/**
 * The overview's reads over one export: the counts, the crown jewels and entry points, the accepted hidden edges, the
 * suggested questions, and where the linked local copy stands against the platform.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localStateOf, questionsOf, structureOf } from '../overview.js'
import { modelFacts } from '../dossier/facts.js'
import { MODEL_ID, splitModel, splitWithOutside } from '../dossier/__tests__/fixtures.js'
import { syncedModel } from '../../hidden-edges/__tests__/fixture.js'
import { baselineForSync, fingerprintSplitModel, recordSyncBaseline } from '../../utils/platform-baseline.js'
import type { SplitModel } from '@dethernety/dt-core'

describe('the structure an overview shows', () => {
  it('counts every element but the model itself, and names the jewels, the entry points and the accepted hidden edges', () => {
    const s = structureOf(modelFacts(splitWithOutside()))
    expect(s.counts).toEqual({ components: 5, boundaries: 2, flows: 5, dataItems: 2 })
    expect(s.jewels).toEqual([{ id: 'db', name: 'Orders database' }])
    // A declared flow from outside enters at the gateway; the flow to the partner stays outside, and a hidden edge
    // makes no entry point.
    expect(s.entryPoints).toEqual([{ id: 'gw', name: 'API gateway' }])
    expect(s.acceptedHiddenEdges).toBe(2)
  })

  it('has no entry points without an external entity', () => {
    expect(structureOf(modelFacts(splitModel())).entryPoints).toEqual([])
  })
})

describe('the suggested questions', () => {
  const jewel = { id: 'db', name: 'Orders database' }
  const entry = { id: 'gw', name: 'API gateway' }

  it('with graph queries and a jewel: reach from outside, the choke points, where its data goes', () => {
    const q = questionsOf({ jewels: [jewel], entryPoints: [entry], graph: 'loaded', topTechnique: 'T1190' })
    expect(q).toHaveLength(3)
    expect(q[0]).toMatch(/crown jewels can be reached from outside/)
    expect(q[1]).toContain('Orders database')
    expect(q[2]).toContain('Orders database')
  })

  it('with graph queries and no jewel: an assumed breach of an entry point first', () => {
    const q = questionsOf({ jewels: [], entryPoints: [entry], graph: 'loaded', topTechnique: 'T1190' })
    expect(q[0]).toMatch(/If API gateway were breached/)
    expect(q.length).toBeGreaterThanOrEqual(2)
  })

  it('without graph queries: only the questions an element or a technique answers', () => {
    for (const graph of ['module_not_loaded', 'incompatible', 'not_checked'] as const) {
      const q = questionsOf({ jewels: [jewel], entryPoints: [entry], graph, topTechnique: 'T1190' })
      expect(q).toEqual(['Which exposures sit on Orders database?', 'Where does T1190 apply in the model?'])
    }
    expect(questionsOf({ jewels: [], entryPoints: [], graph: 'module_not_loaded', topTechnique: null })).toEqual([])
  })
})

describe('the local copy against the platform', () => {
  let tmp: string
  let home: string | undefined
  let split: SplitModel

  beforeEach(() => {
    tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'overview-local-')))
    home = process.env.HOME
    process.env.HOME = path.join(tmp, 'home')
    fs.mkdirSync(process.env.HOME)
    split = splitModel()
  })
  afterEach(() => {
    process.env.HOME = home
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  /** A synced copy whose record of the platform model is `recorded`. */
  async function recordedCopy(recorded: SplitModel): Promise<string> {
    const dir = await syncedModel(path.join(tmp, 'repo'), 'shop')
    const baseline = await baselineForSync(dir, MODEL_ID, fingerprintSplitModel(recorded))
    expect(baseline.status).toBe('recorded')
    await recordSyncBaseline(dir, {}, baseline, 'pull')
    return dir
  }

  it('none without a linked copy', async () => {
    expect(await localStateOf(null, MODEL_ID, split)).toEqual({ copy: { state: 'none' }, state: 'none' })
  })

  it('in step when neither side changed', async () => {
    const dir = await recordedCopy(split)
    expect(await localStateOf(dir, MODEL_ID, split)).toEqual({ copy: { state: 'in_step', dir }, state: 'in_step' })
  })

  it('platform ahead when the platform changed since the last pull or push', async () => {
    const dir = await recordedCopy(split)
    const changed = splitModel()
    changed.dataFlows.push({ id: 'f9', name: 'Added in the editor', source: { id: 'app' }, target: { id: 'db' } } as never)
    expect(await localStateOf(dir, MODEL_ID, changed)).toEqual({ copy: { state: 'platform_ahead', dir }, state: 'platform_ahead' })
  })

  it('unpushed when the files changed since the last push, whatever the platform did', async () => {
    const dir = await recordedCopy(split)
    fs.writeFileSync(path.join(dir, 'data-items.json'), JSON.stringify({ dataItems: [{ id: 'd9', name: 'New' }] }))
    expect(await localStateOf(dir, MODEL_ID, split)).toEqual({ copy: { state: 'local_ahead', dir }, state: 'unpushed' })
  })

  it("can't tell without a verified record of the platform model", async () => {
    const dir = await syncedModel(path.join(tmp, 'repo'), 'shop')
    expect(await localStateOf(dir, MODEL_ID, split)).toEqual({ copy: { state: 'baseline_unverified', dir }, state: 'cant_tell' })
  })

  it("can't tell from a content hash of an earlier scheme, never in step", async () => {
    const dir = await recordedCopy(split)
    const file = path.join(dir, '.dethereal', 'sync.json')
    const sync = JSON.parse(fs.readFileSync(file, 'utf8'))
    fs.writeFileSync(file, JSON.stringify({ ...sync, push_content_hash: sync.push_content_hash.replace(/^sha256:[^:]+:/, '') }))
    expect(await localStateOf(dir, MODEL_ID, split)).toEqual({ copy: { state: 'cant_tell', dir }, state: 'cant_tell' })
  })
})
