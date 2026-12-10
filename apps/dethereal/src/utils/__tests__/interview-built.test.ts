/**
 * A model the interview built (its record exists) is read from the record: the stop's per-element exit and the counts
 * come from each key part's shared facts and class checks, never from the floor keys; a refused record is reported,
 * never read as the floor. A model without a record keeps today's reading (pinned byte for byte elsewhere).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initProjectRoot, resetProjectRoot } from '../project-root.js'
import { keyParts, loadGateInput } from '../gates.js'
import { interviewCounts } from '../interview-counts.js'
import { planState } from '../../interview/plan/state.js'
import { RECORD_REL, serializeRecord, type Fact, type InterviewRecord } from '../../interview/record/schema.js'
import { gateModel, writeGateModel } from './fixtures/gate-model.js'

let root = ''
let dir = ''
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-built-')))
  initProjectRoot({ env: { DETHEREAL_PROJECT_ROOT: root } })
  dir = path.join(root, 'model')
  await writeGateModel(dir, gateModel())
})
afterEach(async () => {
  resetProjectRoot()
  await fs.rm(root, { recursive: true, force: true })
})

const fact = (id: string, kind: Fact['kind'], confirmed: string[], over: Partial<Fact> = {}): Fact => ({
  id, kind, words: 'w', certainty: 'seen', state: 'confirmed', shown: [], exceptions: [], likely_different: [],
  confirmed: confirmed.map((elementId) => ({ elementId, how: 'named' as const })), ...over,
})
const emptyRecord = (over: Partial<InterviewRecord> = {}): InterviewRecord => ({ version: 1, ids: [], values: {}, sidecar_sha256: null, ...over })
const writeRecord = (r: InterviewRecord | string) => fs.writeFile(path.join(dir, RECORD_REL), typeof r === 'string' ? r : serializeRecord(r))
const counts = async () => interviewCounts(dir, async () => ({ input: await loadGateInput(dir), gate3Computed: true }))

/** The gate model's key parts, with the class each has now. */
async function parts() {
  return keyParts(await loadGateInput(dir))
}

describe('the per-element exit', () => {
  it('done unless a check is open; a handed check, a cut line, no knowledge graph and nothing assessed all let the stop pass', async () => {
    const [a, b, c, d] = await parts()
    const record = emptyRecord({
      facts: [fact('f-1', 'at_rest', [a!.id], { exceptions: [{ elementId: b!.id, words: 'not this one' }] })],
      answers: [
        { classId: a!.classId!, field: 'mfa', elementId: a!.id, verdict: 'holds' },
        { classId: b!.classId!, field: 'mfa', elementId: b!.id, verdict: 'handed:developer' },
        { classId: c!.classId!, field: 'mfa', elementId: c!.id, verdict: 'open' },
      ],
    })
    const state = planState({ keyParts: await parts() }, record)
    // d: its lines cut, or none handed out (no knowledge graph): asked, nothing open, its fields not assessed.
    expect(state.find((p) => p.elementId === d!.id)).toMatchObject({ checks: 'asked', facts: {} })
    // Only c holds a check open; a's answer counts as answered, b's handed one does not.
    expect(state.filter((p) => p.open.length).map((p) => [p.elementId, p.open])).toEqual([[c!.id, ['mfa']]])
    expect(state.find((p) => p.elementId === a!.id)).toMatchObject({ answered: 1, open: [] })
    expect(state.find((p) => p.elementId === b!.id)).toMatchObject({ checks: 'handed', answered: 0, open: [] })
    // Everything not assessed: no fact, no answer. The stop passes; nothing is credited (C8 and quality read the same).
    expect(planState({ keyParts: await parts() }, emptyRecord()).filter((p) => p.open.length)).toEqual([])
  })
})

describe('the counts of an interview-built model', () => {
  it('reads the record, not the floor: facts per element and kind, checks per element, the open fields by element', async () => {
    const [a, b, c] = await parts()
    await writeRecord(emptyRecord({
      groups: [{ id: 'staff', name: 'Staff', elements: [a!.id] }, { id: 'customers', name: 'Customers', elements: [a!.id] }],
      facts: [
        fact('f-1', 'at_rest', [a!.id, c!.id], { exceptions: [{ elementId: b!.id, words: 'not this one' }] }),
        fact('f-2', 'sign_in', [a!.id], { user_groups: ['staff', 'customers'] }),
      ],
      answers: [
        { classId: b!.classId!, field: 'rate_limited', elementId: b!.id, verdict: 'handed:developer' },
        { classId: c!.classId!, field: 'mfa', elementId: c!.id, verdict: 'open' },
        // Given under a class the element no longer has: voided by the class change, not open.
        { classId: 'cls-old', field: 'tls', elementId: c!.id, verdict: 'open' },
      ],
    }))
    // A sidecar with floor entries is there too: it is not what an interview-built model is counted from.
    await fs.writeFile(path.join(dir, '.dethereal', 'interview.json'), JSON.stringify({ version: 1, stage: 5, declined: [{ element: 'component:Orders database', field: 'authentication_type', asked: 'part 5' }] }))
    const r = await counts()
    const all = await parts()
    expect(r).toEqual({
      basis: 'interview',
      population: { components: all.filter((p) => p.kind === 'component').length, flows: all.filter((p) => p.kind === 'flow').length },
      counts: {
        facts: { confirmed: 4, excepted: 1, not_assessed: 0 },
        checks: { asked: all.length - 2, handed: 1, open: 1, handed_to: { developer: 1 } },
      },
      not_reached: [{ element: expect.stringContaining(':'), field: 'mfa' }],
      unzoned: expect.any(Array),
    })
  })

  it('names the roles the checks were handed to, each with the key parts that have a line handed to it', async () => {
    const [a, b, c, d] = await parts()
    const record = emptyRecord({
      answers: [
        // a: two lines to the same role, said with different blanks, and one to another role: one part under each.
        { classId: a!.classId!, field: 'mfa', elementId: a!.id, verdict: 'handed:senior developer' },
        { classId: a!.classId!, field: 'tls', elementId: a!.id, verdict: 'handed:  senior   developer ' },
        { classId: a!.classId!, field: 'rate_limited', elementId: a!.id, verdict: 'handed:DBA' },
        // b: handed to a role whose name is an object key, and still open on another line: counted under the role too.
        { classId: b!.classId!, field: 'mfa', elementId: b!.id, verdict: 'handed:__proto__' },
        { classId: b!.classId!, field: 'tls', elementId: b!.id, verdict: 'open' },
        { classId: c!.classId!, field: 'mfa', elementId: c!.id, verdict: 'handed:senior developer' },
        // d: handed under a class it no longer has, voided by the class change, and answered: no role.
        { classId: 'cls-old', field: 'mfa', elementId: d!.id, verdict: 'handed:auditor' },
        { classId: d!.classId!, field: 'tls', elementId: d!.id, verdict: 'holds' },
      ],
    })
    await writeRecord(record)
    const state = planState({ keyParts: await parts() }, record)
    expect(state.find((p) => p.elementId === a!.id)).toMatchObject({ checks: 'handed', handedTo: ['DBA', 'senior developer'] })
    expect(state.find((p) => p.elementId === b!.id)).toMatchObject({ checks: 'open', handedTo: ['__proto__'] })
    expect(state.find((p) => p.elementId === d!.id)).toMatchObject({ checks: 'asked', handedTo: [] })
    const r = (await counts()) as { counts: { checks: Record<string, unknown> & { handed_to: Record<string, number> } } }
    expect(r.counts.checks).toMatchObject({ handed: 2, open: 1 })
    // The role named `__proto__` is an own key with its count, not the object's prototype; the keys in the roles' order.
    const expected = Object.fromEntries([['DBA', 1], ['__proto__', 1], ['senior developer', 2]])
    expect(Object.entries(r.counts.checks.handed_to)).toEqual(Object.entries(expected))
    expect(Object.getPrototypeOf(r.counts.checks.handed_to)).toBe(Object.prototype)
    expect(JSON.stringify(r.counts.checks.handed_to)).toBe('{"DBA":1,"__proto__":1,"senior developer":2}')
  })

  it('an answer whose element id differs in case is still its element\'s; one on an element outside the key parts holds nothing', async () => {
    const [a] = await parts()
    await writeRecord(emptyRecord({ answers: [
      { classId: a!.classId!, field: 'mfa', elementId: a!.id.toUpperCase(), verdict: 'open' },
      { classId: 'cls-service', field: 'mfa', elementId: 'c-jobs', verdict: 'open' },
    ] }))
    const r = await counts()
    expect(r).toMatchObject({ counts: { checks: { open: 1 } }, not_reached: [{ field: 'mfa' }] })
    expect((r as { not_reached: unknown[] }).not_reached).toHaveLength(1)
  })

  it('a refused record is reported, never read as the floor', async () => {
    await fs.writeFile(path.join(dir, '.dethereal', 'interview.json'), JSON.stringify({ version: 1, stage: 5, declined: [] }))
    for (const bad of ['{"version": 9}', 'not json']) {
      await writeRecord(bad)
      expect(await counts()).toEqual({ unavailable: expect.objectContaining({ code: 'record_unavailable' }) })
      expect((await loadGateInput(dir)).interview).toEqual({ unavailable: 'record_unavailable' })
    }
  })

  it('a 0.8.0 interview (a sidecar, no record) keeps the floor reading', async () => {
    await fs.writeFile(path.join(dir, '.dethereal', 'interview.json'), JSON.stringify({ version: 1, stage: 7, declined: [] }))
    const r = await counts()
    expect(r).not.toHaveProperty('basis')
    expect(r).toHaveProperty('population.fields')
    expect((await loadGateInput(dir)).interview).toBeUndefined()
  })
})
