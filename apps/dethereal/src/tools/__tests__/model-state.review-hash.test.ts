/**
 * model_state with a review hash it cannot take: the content hash is null with
 * the reason, a REVIEWED claim reads stale, and REVIEWED is refused, with
 * nothing written.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { modelStateTool } from '../model-state.tool.js'
import { FIXTURE_MODULE, gateModel, writeGateModel } from '../../utils/__tests__/fixtures/gate-model.js'
import { computeGates, loadGateInput, reviewContentHash, uncachedClasses } from '../../utils/gates.js'
import { registerAll } from './helpers/settle.js'

vi.setConfig({ testTimeout: 30_000 })

const context = { debug: false }
const realHome = process.env.HOME
let root: string
let homes: string
let seq = 0
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(process.cwd(), '.test-state-review-hash-'))
  homes = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-state-review-hash-homes-')))
})
afterAll(async () => {
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(homes, { recursive: true, force: true })
})
beforeEach(async () => {
  const h = path.join(homes, `h${seq++}`)
  await fs.mkdir(h)
  process.env.HOME = h
})

const REVIEWED = ['INITIALIZED', 'SCOPE_DEFINED', 'DISCOVERED', 'STRUCTURE_COMPLETE', 'ENRICHING', 'REVIEWED']
/** A model whose scope file is a link: its review hash cannot be taken. */
async function linkedScope(state: Record<string, unknown>): Promise<string> {
  const dir = path.join(root, `m${seq++}`)
  await writeGateModel(dir, gateModel())
  await fs.writeFile(path.join(dir, '.dethereal', 'state.json'), JSON.stringify(state))
  const outside = path.join(root, `scope-${seq++}.json`)
  await fs.rename(path.join(dir, '.dethereal', 'scope.json'), outside)
  await fs.symlink(outside, path.join(dir, '.dethereal', 'scope.json'))
  return dir
}
const get = async (dir: string) => ((await modelStateTool.run({ action: 'get', directory_path: dir } as never, context)) as any).data
const review = (dir: string) => modelStateTool.run({ action: 'transition', directory_path: dir, to: 'REVIEWED' } as never, context) as Promise<any>

describe('a review hash that cannot be taken', () => {
  it('reports the content hash as null with why, never a hash over less', async () => {
    const dir = await linkedScope({ currentState: 'ENRICHING', completedStates: REVIEWED.slice(0, 5) })
    const g = await get(dir)
    expect(g.content_hash).toBeNull()
    expect(g.content_hash_unavailable).toEqual({ code: 'state_files_refused', files: ['.dethereal/scope.json'], files_total: 1 })
  })

  it('never reads a REVIEWED claim as current', async () => {
    const dir = await linkedScope({ currentState: 'REVIEWED', completedStates: REVIEWED, reviewHash: 'a'.repeat(64), reviewedAt: '2026-01-01T00:00:00.000Z' })
    const g = await get(dir)
    expect(g.claimed_state).toBe('REVIEWED')
    expect(g.state).not.toBe('REVIEWED')
  })

  it('reads a model the gates and the settlement support as stale, and refuses REVIEWED for the hash alone', async () => {
    // Every data item names its module, so the gates still derive the modules with a data class's cache entry refused.
    const m = gateModel()
    for (const i of m.dataItems) i.classData = { ...i.classData, module: FIXTURE_MODULE }
    const dir = path.join(root, `m${seq++}`)
    await writeGateModel(dir, m)
    await fs.writeFile(path.join(dir, '.dethereal', 'state.json'), JSON.stringify({ currentState: 'ENRICHING', completedStates: REVIEWED.slice(0, 5) }))
    await registerAll(dir)
    const hash = reviewContentHash(await loadGateInput(dir))
    const state = path.join(dir, '.dethereal', 'state.json')
    await fs.writeFile(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), currentState: 'REVIEWED', completedStates: REVIEWED, reviewHash: hash, reviewedAt: '2026-01-01T00:00:00.000Z' }))
    expect((await get(dir)).reviewed_stale).toBe(false)
    // The cache entry of a data class the model uses, behind a link: the gates pass, the hash cannot be taken.
    const entry = path.join(dir, '.dethereal', 'class-cache', `${m.dataItems[0]!.classData.id}.json`)
    const outside = path.join(root, `entry-${seq++}.json`)
    await fs.rename(entry, outside)
    await fs.symlink(outside, entry)
    const g = await get(dir)
    expect(g.gates).toMatchObject({ gate2: 'PASS', gate3: 'PASS' })
    expect(g.state).toBe('REVIEWED')
    expect(g.reviewed_stale).toBe(true)
    expect(g.reviewed_stale_reason).toBe('review hash unavailable (state_files_refused)')
    const before = readFileSync(state, 'utf8')
    const r = await review(dir)
    expect(r.data.codes).toEqual(['review_hash_unavailable'])
    expect(readFileSync(state, 'utf8')).toBe(before)
  })

  it('refuses REVIEWED, recorded before or not, and writes nothing', async () => {
    for (const stored of [{}, { reviewHash: 'a'.repeat(64), reviewedAt: '2026-01-01T00:00:00.000Z' }]) {
      const dir = await linkedScope({ currentState: 'REVIEWED', completedStates: REVIEWED, revision: 4, ...stored })
      const before = readFileSync(path.join(dir, '.dethereal', 'state.json'), 'utf8')
      const r = await review(dir)
      expect(r.success).toBe(false)
      expect(r.data.codes).toContain('review_hash_unavailable')
      expect(readFileSync(path.join(dir, '.dethereal', 'state.json'), 'utf8')).toBe(before)
    }
  })
})

describe('a fresh clone, whose class cache and template-field lists git does not keep', () => {
  /** Every element's class names its module, as a push or a pull writes it. */
  function withModules(m: ReturnType<typeof gateModel>) {
    const tag = (e: { classData?: Record<string, unknown> | null }) => { if (e.classData?.id) e.classData = { ...e.classData, module: FIXTURE_MODULE } }
    const walk = (b: any) => { tag(b); for (const c of b.components ?? []) tag(c); for (const n of b.boundaries ?? []) walk(n) }
    walk(m.structure.defaultBoundary)
    for (const f of m.dataFlows) tag(f)
    for (const i of m.dataItems) tag(i)
    return m
  }
  async function reviewed(m: ReturnType<typeof gateModel>): Promise<{ dir: string; hash: string }> {
    const dir = path.join(root, `m${seq++}`)
    await writeGateModel(dir, m)
    await fs.writeFile(path.join(dir, '.dethereal', 'state.json'), JSON.stringify({ currentState: 'ENRICHING', completedStates: REVIEWED.slice(0, 5) }))
    await registerAll(dir)
    const hash = reviewContentHash(await loadGateInput(dir))
    const state = path.join(dir, '.dethereal', 'state.json')
    await fs.writeFile(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), currentState: 'REVIEWED', completedStates: REVIEWED, reviewHash: hash, reviewedAt: '2026-01-01T00:00:00.000Z' }))
    return { dir, hash }
  }
  /** The two folders moved away, as a clone lacks them; the returned function puts them back. */
  async function cloned(dir: string): Promise<() => Promise<void>> {
    const away = path.join(root, `away-${seq++}`)
    await fs.mkdir(away)
    for (const f of ['class-cache', 'template-fields']) {
      await fs.rename(path.join(dir, '.dethereal', f), path.join(away, f)).catch((e) => { if (e.code !== 'ENOENT') throw e })
    }
    return async () => {
      for (const f of ['class-cache', 'template-fields']) {
        await fs.rename(path.join(away, f), path.join(dir, '.dethereal', f)).catch((e) => { if (e.code !== 'ENOENT') throw e })
      }
    }
  }

  it('names what it lacks, never silently: C2 without templates, the REVIEWED claim unsupported with the cache named; the cache back, all as before', async () => {
    const { dir, hash } = await reviewed(withModules(gateModel()))
    const before = await get(dir)
    expect(before.gates).toMatchObject({ gate2: 'PASS', gate3: 'PASS' })
    expect(before.reviewed_stale).toBe(false)

    const restore = await cloned(dir)
    const input = await loadGateInput(dir)
    expect(input.classTemplates.listing).toBeUndefined()
    const g = await get(dir)
    // Every element names its module, so Gate 2 still derives them.
    expect(g.gates.gate2).toBe('PASS')
    expect(g.gates.gate3).toBe('FAIL')
    const c2 = computeGates(input).gate3.criteria.C2 as { verdict: string; failing: Array<{ detail?: string }> }
    expect(c2.verdict).not.toBe('PASS')
    expect(c2.failing.some((f) => f.detail === 'no usable cached class template')).toBe(true)
    // Gate 3 fails without the templates, so the REVIEWED claim reads as ENRICHING, and the note names the cache.
    expect(g.claimed_state).toBe('REVIEWED')
    expect(g.state).toBe('ENRICHING')
    expect(g.note).toMatch(/The class cache has no entry for \d+ class\(es\) the model uses, so the gates cannot count their templates: run generate_attribute_stubs with platform access, then check again\.$/)

    await restore()
    const after = await get(dir)
    expect(after.gates).toMatchObject(before.gates)
    expect(after.state).toBe('REVIEWED')
    expect(after.reviewed_stale).toBe(false)
    expect(after.reviewed_stale_reason).toBeUndefined()
    expect(after.note).toBeUndefined()
    expect(reviewContentHash(await loadGateInput(dir))).toBe(hash)
  })

  it('names a Gate 2 gap for a class whose elements carry no module, as a model committed before its first push has', async () => {
    const dir = path.join(root, `m${seq++}`)
    await writeGateModel(dir, gateModel())
    expect(computeGates(await loadGateInput(dir)).gate2.verdict).toBe('PASS')
    await cloned(dir)
    const input = await loadGateInput(dir)
    expect(input.moduleGaps!.length).toBeGreaterThan(0)
    expect(input.moduleGaps!.every((gap) => gap.reason === 'module_unknown')).toBe(true)
    expect(computeGates(input).gate2.verdict).toBe('FAIL')
  })
})

describe('a review whose class cache lacks one class the model uses', () => {
  it('reads stale with the cache as its reason, while the gates still pass', async () => {
    const m = gateModel()
    // A flow class with template fields: without its entry Gate 3 still passes, and its template is null in the hash.
    const flowClass = m.dataFlows.map((f) => f.classData?.id).find((id) => id && Object.keys((m.classCache[id] as any)?.template?.schema?.properties ?? {}).length)!
    // Its flows and every data item name their module, so the gates still derive the modules.
    for (const f of m.dataFlows) if (f.classData?.id === flowClass) f.classData = { ...f.classData, module: FIXTURE_MODULE }
    for (const i of m.dataItems) i.classData = { ...i.classData, module: FIXTURE_MODULE }
    const dir = path.join(root, `m${seq++}`)
    await writeGateModel(dir, m)
    await fs.writeFile(path.join(dir, '.dethereal', 'state.json'), JSON.stringify({ currentState: 'ENRICHING', completedStates: REVIEWED.slice(0, 5) }))
    await registerAll(dir)
    const hash = reviewContentHash(await loadGateInput(dir))
    const state = path.join(dir, '.dethereal', 'state.json')
    await fs.writeFile(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), currentState: 'REVIEWED', completedStates: REVIEWED, reviewHash: hash, reviewedAt: '2026-01-01T00:00:00.000Z' }))
    expect((await get(dir)).reviewed_stale).toBe(false)
    await fs.rm(path.join(dir, '.dethereal', 'class-cache', `${flowClass}.json`))
    const g = await get(dir)
    expect(g.gates).toMatchObject({ gate2: 'PASS', gate3: 'PASS' })
    expect(g.state).toBe('REVIEWED')
    expect(g.reviewed_stale).toBe(true)
    expect(g.reviewed_stale_reason).toBe('the class cache has no entry for 1 class(es) the model uses, which changes the review hash if they had one at the review (a fresh clone has none): run generate_attribute_stubs with platform access, then check again; if the review is still stale, the model changed')
    // A cache folder that is refused is named as refused, never as missing entries.
    const input = await loadGateInput(dir)
    expect(uncachedClasses(input)).toEqual([flowClass])
    expect(uncachedClasses({ ...input, classTemplates: { ...input.classTemplates, listing: 'symlink' } })).toEqual([])
  })
})
