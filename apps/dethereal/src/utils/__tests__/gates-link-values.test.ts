/**
 * The values on holder links stay outside the settlement and the review: the settled record values, the loop-back
 * links hash and the review hash are the same with and without them.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { computeGatesWithView, loadGateInput, recordProjector, reviewHash } from '../gates.js'
import { gateModel, writeGateModel, type GateModel } from './fixtures/gate-model.js'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true })
})

/** The gate model, with link values on the API gateway's link to the session when `withValues`. */
async function inputOf(withValues: boolean) {
  const m = gateModel() as GateModel
  if (withValues) {
    const edge = (m.structure.defaultBoundary.boundaries as any[]).find((b) => b.id === 'b-edge')
    const gateway = edge.components.find((c: any) => c.id === 'c-gateway')
    gateway.dataItemLinkValues = { 'd-session': { dtx_example_level: 'high', dtx_example_note: 'kept for a day' } }
  }
  const dir = await fs.mkdtemp(path.join(process.cwd(), '.test-gates-link-values-'))
  dirs.push(dir)
  await writeGateModel(dir, m)
  return loadGateInput(dir)
}

describe('link values and the settlement', () => {
  it('registers no record value for them, and leaves every other one as it was', async () => {
    const values = async (withValues: boolean) => recordProjector(await inputOf(withValues)).values
    const without = await values(false)
    expect(await values(true)).toEqual(without)
    expect(without.some((v) => String(v.field) === 'dataItemLinkValues')).toBe(false)
  })

  it('keeps the loop-back links hash to the linked ids', async () => {
    const links = async (withValues: boolean) => computeGatesWithView(await inputOf(withValues)).view.links('component', 'c-gateway')
    const without = await links(false)
    expect(without).not.toBeNull()
    expect(await links(true)).toBe(without)
  })

  it('leaves the review hash as it was', async () => {
    const hash = async (withValues: boolean) => reviewHash(await inputOf(withValues))
    const without = await hash(false)
    expect(without).toHaveProperty('hash')
    expect(await hash(true)).toEqual(without)
  })
})
