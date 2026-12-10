/**
 * A push that has just read its model directory passes that read to the push gate, so the gate does not read every
 * attribute file a second time; the refusal is the same, and a file the read refused still refuses the push.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'fs'
import path from 'path'
import { gateModel, writeGateModel } from './fixtures/gate-model.js'
import { loadGateInput, pushRefusalDetail } from '../gates.js'
import { readPushPayload } from '../push-payload.js'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(process.cwd(), '.test-gate-reuse-'))
  await writeGateModel(dir, gateModel())
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

async function payload() {
  const p = await readPushPayload(dir)
  if (p.error !== undefined) throw new Error(p.error)
  return p
}

describe('the push gate on a read it is given', () => {
  it('uses the given attribute files, not the directory\'s', async () => {
    const attributes = { boundaries: {}, components: {}, dataFlows: {}, dataItems: {} }
    const input = await loadGateInput(dir, { attributes: { attributes, issues: [] } })
    expect(input.attributes).toBe(attributes)
    expect(input.attributeIssues).toEqual([])
    expect(Object.keys((await loadGateInput(dir)).attributes.components ?? {}).length).toBeGreaterThan(0)
  })

  it('refuses as a gate reading the directory itself does', async () => {
    const p = await payload()
    expect(await pushRefusalDetail(dir, p.splitModel, { readIssues: p.readIssues })).toEqual(await pushRefusalDetail(dir, p.splitModel))
  })

  it('still refuses a push over an attribute file the read could not use', async () => {
    const files = await fs.readdir(path.join(dir, 'attributes', 'components'))
    await fs.writeFile(path.join(dir, 'attributes', 'components', files[0]!), '{ not json')
    const p = await payload()
    expect(p.readIssues.length).toBe(1)
    const given = await pushRefusalDetail(dir, p.splitModel, { readIssues: p.readIssues })
    expect(given).not.toBeNull()
    expect(given).toEqual(await pushRefusalDetail(dir, p.splitModel))
  })
})
