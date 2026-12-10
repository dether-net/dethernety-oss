import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { interviewTurnTool } from '../interview-turn.tool.js'
import { manifestTool } from '../manifest.js'
import { SCOPE_VALUES } from '../../interview/changes/ops.js'
import { checkPatches } from '../../interview/turn/sidecar-ops.js'
import { componentTypeMismatch } from '../../interview/changes/apply.js'

const base = process.cwd()
const realHome = process.env.HOME
let root = ''
let home = ''

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(base, '.test-turn-tool-'))
  home = await fs.mkdtemp(path.join(base, '.test-turn-tool-home-'))
  process.env.HOME = home
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
})
afterEach(async () => {
  resetProjectRoot()
  process.env.HOME = realHome
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(home, { recursive: true, force: true })
})

describe('interview_turn', () => {
  it('is served, client-free, with a flat schema within its manifest entry', async () => {
    const { allTools, clientFreeTools, clientDependentTools } = await import('../index.js')
    expect(allTools).toContain(interviewTurnTool)
    expect(clientFreeTools).toContain(interviewTurnTool)
    expect(clientDependentTools).not.toContain(interviewTurnTool)
    const json = z.toJSONSchema(interviewTurnTool.inputSchema, { target: 'draft-07' }) as Record<string, unknown>
    for (const k of ['anyOf', 'oneOf', '$ref']) expect(json, k).not.toHaveProperty(k)
    const entry = manifestTool('interview_turn')!
    expect(entry.unserved).toBeUndefined()
    for (const key of Object.keys(json.properties as object)) expect(Object.keys(entry.inputs), key).toContain(key)
  })

  it('says in its inputs the rules its commonest refusals enforce, as the checks enforce them', () => {
    const props = (z.toJSONSchema(interviewTurnTool.inputSchema, { target: 'draft-07' }) as { properties: Record<string, { description?: string }> }).properties
    const changes = props.changes!.description!
    const sidecar = props.sidecar!.description!
    // A crown jewel is a short name: 200 characters pass, 201 are refused, and the elements map is keyed by those names.
    expect(changes).toContain('scope.set crown_jewels takes a list of short names, each at most 200 characters, and crown_jewel_elements an object from each of those names to a list of element ids')
    expect(SCOPE_VALUES.crown_jewels.safeParse(['a'.repeat(200)]).success).toBe(true)
    expect(SCOPE_VALUES.crown_jewels.safeParse(['a'.repeat(201)]).success).toBe(false)
    expect(SCOPE_VALUES.crown_jewels.safeParse('a').success).toBe(false)
    expect(SCOPE_VALUES.crown_jewel_elements.safeParse({ ['a'.repeat(200)]: ['c-1'] }).success).toBe(true)
    expect(SCOPE_VALUES.crown_jewel_elements.safeParse({ ['a'.repeat(201)]: ['c-1'] }).success).toBe(false)
    // An add with a remove or a settle on one key is refused; each alone, or on other keys, is not.
    expect(sidecar).toContain('An add and a remove or settle on one key go in separate turns (mixed_ops_on_key)')
    expect(checkPatches([{ key: 'notes', op: 'remove', value: 'x' }, { key: 'notes', op: 'add', value: 'y' }]).map((e) => e.code)).toEqual(['mixed_ops_on_key'])
    expect(checkPatches([{ key: 'notes', op: 'add', value: 'y' }, { key: 'notes', op: 'settle', value: { match: { a: 1 }, set: { b: 2 } } }]).map((e) => e.code)).toEqual(['mixed_ops_on_key'])
    expect(checkPatches([{ key: 'notes', op: 'remove', value: 'x' }, { key: 'planned', op: 'add', value: 'y' }])).toEqual([])
    // A class binds only to an element of its own component type.
    expect(changes).toContain("class.set takes a class of the element's own component type: a PROCESS class for a PROCESS, a STORE class for a STORE (class_type_mismatch)")
    expect(componentTypeMismatch('STORE', 'PROCESS')).toMatchObject({ element: 'STORE', cls: 'PROCESS' })
    expect(componentTypeMismatch('PROCESS', 'STORE')).toMatchObject({ element: 'PROCESS', cls: 'STORE' })
    expect(componentTypeMismatch('STORE', 'STORE')).toBeNull()
  })

  it('answers a refusal with its code, whether to retry, and no input value', async () => {
    const dir = path.join(root, 'm')
    await fs.mkdir(path.join(dir, '.dethereal'), { recursive: true })
    await fs.writeFile(path.join(dir, 'manifest.json'), '{"name":"m"}')
    const r = await interviewTurnTool.run({ directory_path: dir, turn_id: 't1', sidecar: [{ key: 'canary_key_5d', op: 'set', value: 'canary-value-5d' }] }, { debug: false }) as any
    expect(r).toMatchObject({ success: false, error: 'input_invalid', data: { retryable: false, errors: [{ index: 0, code: 'SIDECAR_KEY_UNKNOWN' }] } })
    expect(JSON.stringify(r)).not.toMatch(/canary/)
    const ok = await interviewTurnTool.run({ directory_path: dir, turn_id: 't2', sidecar: [{ key: 'notes', op: 'add', value: 'x' }] }, { debug: false }) as any
    expect(ok.success).toBe(true)
    expect(ok.data.status).toBe('applied')
  })

  it('refuses a folder outside the project', async () => {
    const r = await interviewTurnTool.run({ directory_path: path.join(home, 'elsewhere'), turn_id: 't1', sidecar: [{ key: 'notes', op: 'add', value: 'x' }] }, { debug: false }) as any
    expect(r).toMatchObject({ success: false, error: 'outside_project' })
  })
})
