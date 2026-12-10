/**
 * A model the interview did not build reads exactly as before: its gates, quality score, coverage and interview counts
 * byte for byte against the outputs captured before the interview-built reading existed
 * (`fixtures/code-built-readings.json`). `DETHEREAL_CAPTURE_READINGS=1` writes that file instead of comparing.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { validateModelTool } from '../validate-model.tool.js'
import { gateModel, writeGateModel, type GateModel } from '../../utils/__tests__/fixtures/gate-model.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'

vi.setConfig({ testTimeout: 60_000 })

const GOLDEN = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'code-built-readings.json')
const SYNTHETIC = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../acceptance/fixtures/synthetic/key/model')
const capture = process.env.DETHEREAL_CAPTURE_READINGS === '1'
const context = { debug: false, settlement: 'off' as const }

/** The gate model with floor keys missing, null and stood in, as a code-built model leaves them. */
function floorGaps(): GateModel {
  const m = gateModel()
  const c = (id: string) => m.attributes.components[id]!.attributes
  c('c-db').authentication_type = null
  delete c('c-db').monitoring_tools
  c('c-web').encryption_at_rest = 'TBD'
  c('c-web').implicit_deny_enabled = null
  c('c-gateway').monitoring_tools = ['unknown']
  m.attributes.dataFlows['f-write']!.attributes.encryption_in_transit = null
  return m
}

/** A 0.8.0 interview's sidecar: floor keys declined, assumed and asked, and no interview record. */
const SIDECAR_080 = {
  version: 1,
  stage: 7,
  assumptions: [{ element: 'component:API gateway', field: 'encryption_in_transit', basis: 'provider default, not checked', written: true }],
  declined: [{ element: 'component:Orders database', field: 'authentication_type', asked: 'part 5' }],
  does_not_apply: [],
  open_decisions: [{ element: 'component:Web frontend', field: 'implicit_deny_enabled', question: 'Is anything denied by default?' }],
  open_questions: [],
  conflicts: [],
  planned: [],
  asked: [{ element: 'component:Orders database', field: 'authentication_type', part: 5 }],
}

let root: string
const dirs: Record<string, string> = {}

beforeAll(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-code-built-')))
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  dirs.gate_model = path.join(root, 'gate-model')
  await writeGateModel(dirs.gate_model, gateModel())
  dirs.floor_gaps = path.join(root, 'floor-gaps')
  await writeGateModel(dirs.floor_gaps, floorGaps())
  dirs.interview_080 = path.join(root, 'interview-080')
  await writeGateModel(dirs.interview_080, floorGaps())
  await fs.writeFile(path.join(dirs.interview_080, '.dethereal', 'interview.json'), JSON.stringify(SIDECAR_080, null, 2))
  dirs.synthetic = path.join(root, 'synthetic')
  await fs.cp(SYNTHETIC, dirs.synthetic, { recursive: true })
})
afterAll(async () => {
  resetProjectRoot()
  await fs.rm(root, { recursive: true, force: true })
})

const call = async (input: Record<string, unknown>) => {
  const r = await validateModelTool.run(input, context) as { success: boolean; data?: unknown; error?: string }
  return r.success ? r.data : { error: r.error }
}

/** Every reading of one model, with the temporary root taken out. */
async function readings(dir: string): Promise<unknown> {
  const counted = await call({ action: 'validate', directory_path: dir, include: ['interview'] }) as { interview?: unknown; interview_unavailable?: unknown }
  const out = {
    gates: await call({ action: 'gates', directory_path: dir }),
    quality: await call({ action: 'quality', directory_path: dir }),
    coverage: await call({ action: 'coverage', directory_path: dir }),
    interview: counted.interview ?? { unavailable: counted.interview_unavailable },
  }
  return JSON.parse(JSON.stringify(out).split(root).join('<root>'))
}

describe('a model the interview did not build', () => {
  it('reads byte for byte as before: gates, quality, coverage and the interview counts', async () => {
    const now: Record<string, unknown> = {}
    for (const [name, dir] of Object.entries(dirs)) now[name] = await readings(dir)
    const text = `${JSON.stringify(now, null, 2)}\n`
    if (capture) {
      await fs.mkdir(path.dirname(GOLDEN), { recursive: true })
      await fs.writeFile(GOLDEN, text)
      return
    }
    expect(text).toBe(await fs.readFile(GOLDEN, 'utf8'))
  })
})
