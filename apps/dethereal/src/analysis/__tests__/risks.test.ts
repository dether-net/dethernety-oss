import { describe, expect, it, vi } from 'vitest'
import { RiskRegisterRequestError, type RiskRow } from '@dethernety/dt-core'
import { LOGIN_SENTENCE } from '../../triage/kg.js'
import { evidenceLiveWords, quotedRiskList, RISK_ANCHORS_MAX, RISK_ELEMENTS_LISTED, RISK_REASON_MAX, RISK_ROWS_MAX, RISKS_NAMED, openRisksData, readRisks, riskData, riskFailureReason, riskReader, risksNaming, readWholeRegister, shortRisk, type RiskRead, type WholeRead } from '../risks.js'
import type { DossierElement } from '../dossier/facts.js'

/** A right-to-left override, a zero-width space and an escape, built so this file holds no hidden character. */
const RLO = String.fromCodePoint(0x202e)
const ZWSP = String.fromCodePoint(0x200b)
const ESC = String.fromCodePoint(0x1b)

let n = 0
function row(over: Partial<RiskRow> & { anchors?: string[][] } = {}): RiskRow {
  n++
  const { anchors = [['c1']], ...rest } = over
  return {
    riskId: `r${n}`, modelId: 'm1', modelName: 'Shop', refId: `DT-S-251219-${n}`,
    causeText: 'a cause', eventText: `event ${n}`, impactText: 'an impact', origin: 'element',
    assessedLikelihood: null, assessedImpact: null, owner: null, reviewBy: null, notes: null,
    treatment: 'undecided', treatmentPlan: null, treatmentDue: null, treatmentSetBy: null, treatmentSetAt: null,
    status: 'open', createdBy: 'u', createdAt: `2026-12-19T10:00:0${n % 10}Z`, updatedBy: 'u', updatedAt: '2026-12-19T10:00:00Z', rev: 0,
    evidence: anchors.map((ids, i) => ({ evidenceKey: `element:${ids[0]}#${i}`, kind: 'element', source: 'platform', label: '', evidenceSentence: '', linkedBy: 'u', linkedAt: null, anchorIds: ids })),
    ...rest,
  }
}

const read = (rows: RiskRow[]) => async () => rows
const failing = (error: unknown) => async (): Promise<RiskRow[]> => { throw error }
const held = (r: RiskRead) => {
  if (r.state !== 'read') throw new Error(`expected a read, got ${r.state}`)
  return r
}

describe('the risk register read', () => {
  it('splits open and closed risks, newest first, with the fields the read paths carry', async () => {
    const rows = [
      row({ refId: 'DT-S-1', rev: 2, treatment: 'mitigate', owner: 'Ops' }),
      row({ refId: 'DT-S-2', status: 'closed' }),
      row({ refId: 'DT-S-3', anchors: [['c1'], ['x9', 'c2']] }),
    ]
    const r = held(await readRisks(read(rows), 'm1'))
    expect(r.open.map((x) => x.ref_id)).toEqual(['DT-S-3', 'DT-S-1'])
    expect(r.closed.map((x) => x.ref_id)).toEqual(['DT-S-2'])
    expect(r.open[1]).toEqual({
      risk_id: rows[0]!.riskId, ref_id: 'DT-S-1', rev: 2, status: 'open', treatment: 'mitigate', owner: 'Ops', event: rows[0]!.eventText, anchor_ids: ['c1'],
      evidence_keys: ['element:c1#0'], evidence_live: { dispositioned: 0, gone: 0 },
    })
    expect(r.open[0]!.anchor_ids).toEqual(['c1', 'x9', 'c2'])
    expect(r.left_out).toEqual({ open: 0, closed: 0 })
  })

  it('reads an empty register as a read with no risks', async () => {
    expect(await readRisks(read([]), 'm1')).toEqual({ state: 'read', open: [], closed: [], left_out: { open: 0, closed: 0 }, anchors_dropped: 0 })
  })

  it("shows other people's text on one line, with nothing that can close a fence, and cut", async () => {
    const r = held(await readRisks(read([row({ refId: 'DT-`x`\n1', eventText: `a${RLO}b\nc \`\`\` ${'long '.repeat(40)}`, owner: `O${ZWSP}ps\r\nteam` })]), 'm1'))
    const [risk] = r.open
    expect(risk!.ref_id).toBe("DT-'x' 1")
    expect(risk!.event).not.toMatch(/[\n`]/)
    expect(risk!.event).not.toContain(RLO)
    expect(risk!.event!.length).toBeLessThanOrEqual(80)
    expect(risk!.event!.endsWith('...')).toBe(true)
    expect(risk!.owner).toBe('O?ps team')
  })

  it('reads a missing or blank reference, owner and event as none', async () => {
    const r = held(await readRisks(read([
      row({ refId: null, owner: null, eventText: '' }),
      row({ refId: '   ', owner: ' \n ', eventText: '  ' }),
    ]), 'm1'))
    for (const risk of r.open) {
      expect(risk.ref_id).toBeNull()
      expect(risk.owner).toBeNull()
      expect(risk.event).toBeNull()
    }
  })

  it('reads an unknown treatment as unknown and an unknown status as open, so it is held rather than passed over', async () => {
    const r = held(await readRisks(read([row({ treatment: 'whatever' as RiskRow['treatment'], status: 'archived' as RiskRow['status'] })]), 'm1'))
    expect(r.open[0]!.treatment).toBe('unknown')
    expect(r.open[0]!.status).toBe('open')
  })

  it('keeps a plain risk id exact, and reads a risk id that is not plain as not checked', async () => {
    const plain = `R-${'a'.repeat(126)}`
    expect(held(await readRisks(read([row({ riskId: plain })]), 'm1')).open[0]!.risk_id).toBe(plain)
    const bad = { state: 'not_checked', reason: 'BAD_ANSWER: the register answered a risk id that is not a plain id' }
    for (const riskId of ['ré', 'r 1', 'r`1', '', `R-${'a'.repeat(127)}`]) {
      expect(await readRisks(read([row(), row({ riskId })]), 'm1')).toEqual(bad)
    }
  })

  it('keeps only plain anchor ids, at most RISK_ANCHORS_MAX of them', async () => {
    const r = held(await readRisks(read([row({ anchors: [['c1', 'ré', 'c`2', `c${ESC}3`, 'x'.repeat(129), 'x'.repeat(128)]] })]), 'm1'))
    expect(r.open[0]!.anchor_ids).toEqual(['c1', 'x'.repeat(128)])
    const many = Array.from({ length: RISK_ANCHORS_MAX + 10 }, (_, i) => `a${i}`)
    const capped = held(await readRisks(read([row({ anchors: [many] })]), 'm1')).open[0]!.anchor_ids
    expect(capped).toHaveLength(RISK_ANCHORS_MAX)
    expect(capped).toEqual(many.slice(0, RISK_ANCHORS_MAX))
  })

  it('keeps at most RISK_ROWS_MAX risks, the newest open ones first, and counts what it leaves out', async () => {
    const opens = Array.from({ length: RISK_ROWS_MAX + 1 }, () => row())
    const r = held(await readRisks(read([...opens, row({ status: 'closed' }), row({ status: 'closed' })]), 'm1'))
    expect(r.open).toHaveLength(RISK_ROWS_MAX)
    expect(r.open[0]!.risk_id).toBe(opens[opens.length - 1]!.riskId)
    expect(r.open.map((x) => x.risk_id)).not.toContain(opens[0]!.riskId)
    expect(r.closed).toEqual([])
    expect(r.left_out).toEqual({ open: 1, closed: 2 })

    const closed = Array.from({ length: RISK_ROWS_MAX }, () => row({ status: 'closed' }))
    const s = held(await readRisks(read([row(), row(), ...closed]), 'm1'))
    expect(s.open).toHaveLength(2)
    expect(s.closed).toHaveLength(RISK_ROWS_MAX - 2)
    expect(s.left_out).toEqual({ open: 0, closed: 2 })
  })

  it('finds the recorded risks among every row it answered, open or closed, past what the bounded read keeps', async () => {
    const recorded = row({ riskId: 'rec', status: 'closed', anchors: [['c1']] })
    const r = held(await readRisks(read([recorded, ...Array.from({ length: RISK_ROWS_MAX }, () => row())]), 'm1', new Set(['rec', 'missing'])))
    expect(r.closed).toEqual([])
    expect(r.left_out).toEqual({ open: 0, closed: 1 })
    expect([...r.recorded!.keys()]).toEqual(['rec'])
    expect(r.recorded!.get('rec')).toMatchObject({ risk_id: 'rec', status: 'closed', anchor_ids: ['c1'] })
    expect(held(await readRisks(read([row()]), 'm1')).recorded).toBeUndefined()
    // asked for, it is always there, empty when none is held
    expect(held(await readRisks(read([row()]), 'm1', new Set())).recorded).toEqual(new Map())
  })

  it('reads a register field the platform refuses at validation as not checked, never as no register', async () => {
    expect(await readRisks(failing(new RiskRegisterRequestError('GRAPHQL_VALIDATION_FAILED', 'Cannot query field "riskRegister"')), 'm1')).toEqual({
      state: 'not_checked',
      reason: 'GRAPHQL_VALIDATION_FAILED: the platform did not take the register read',
    })
  })

  it("counts the open risks' anchor ids it does not keep, and a closed risk's not at all", async () => {
    const many = Array.from({ length: RISK_ANCHORS_MAX + 3 }, (_, i) => `a${i}`)
    const r = held(await readRisks(read([
      row({ anchors: [['c1', 'bad`id', 'c1'], ['c 2']] }),
      row({ anchors: [many] }),
      row({ status: 'closed', anchors: [['bad`id']] }),
    ]), 'm1'))
    expect(r.anchors_dropped).toBe(2 + 3)
    expect(r.open[1]!.anchor_ids).toEqual(['c1'])
    expect(r.open[0]!.anchor_ids).toHaveLength(RISK_ANCHORS_MAX)
    expect(held(await readRisks(read([row()]), 'm1')).anchors_dropped).toBe(0)
  })

  it('reads a refused session as the sign-in sentence, from the error code', async () => {
    expect(await readRisks(failing(new RiskRegisterRequestError('UNAUTHENTICATED', 'nope')), 'm1')).toEqual({ state: 'not_checked', reason: LOGIN_SENTENCE })
  })

  it('reads a forbidden read in its own words', async () => {
    expect(await readRisks(failing(new RiskRegisterRequestError('FORBIDDEN', 'x')), 'm1')).toEqual({ state: 'not_checked', reason: "your account may not read this model's risks" })
  })

  it('reads every other failure as not checked, with a fixed reason that never carries the server message', async () => {
    const leak = `server-only text <b>${RLO}\`\`\`</b>`
    const cases: [unknown, string][] = [
      [new RiskRegisterRequestError('NETWORK', leak), 'NETWORK: the platform could not be reached'],
      [new RiskRegisterRequestError('UNKNOWN', leak), 'UNKNOWN: the platform refused the read without a reason the register knows'],
      [new RiskRegisterRequestError('RISK_INPUT_INVALID', leak), 'RISK_INPUT_INVALID: the platform refused the read as invalid'],
      [new RiskRegisterRequestError('BAD_ANSWER', 'the risk register answer is malformed: no JSON'), 'BAD_ANSWER: the risk register answer is malformed: no JSON'],
      [new Error(leak), 'the risk register read failed with an unexpected error'],
      [leak, 'the risk register read failed with an unexpected error'],
    ]
    for (const [error, reason] of cases) {
      expect(await readRisks(failing(error), 'm1')).toEqual({ state: 'not_checked', reason })
    }
  })

  it('keeps a malformed-answer reason on one line, neutral and cut', () => {
    const reason = riskFailureReason(new RiskRegisterRequestError('BAD_ANSWER', `x\n${RLO}\`\`\` ${'more '.repeat(40)}`))
    expect(reason.startsWith('BAD_ANSWER: x ')).toBe(true)
    expect(reason).not.toMatch(/[\n`]/)
    expect(reason).not.toContain(RLO)
    expect(reason.length).toBeLessThanOrEqual(RISK_REASON_MAX)
  })

  it('reads the register once per model in one call', async () => {
    const reader = vi.fn(async () => [row()])
    const risks = riskReader(reader)
    await Promise.all([risks('m1'), risks('m1')])
    await risks('m2')
    expect(reader).toHaveBeenCalledTimes(2)
  })
})

describe('the whole register, as the write checks read it', () => {
  const whole = (r: WholeRead) => {
    if (r.state !== 'read') throw new Error(`expected a read, got ${r.state}: ${r.reason}`)
    return r
  }

  it('keeps every row, open and closed, past the bound the display read keeps', async () => {
    const rows = [row({ status: 'closed', refId: 'DT-OLD' }), ...Array.from({ length: RISK_ROWS_MAX + 100 }, () => row())]
    const r = whole(await readWholeRegister(read(rows), 'm1'))
    expect(r.risks.size).toBe(RISK_ROWS_MAX + 101)
    expect(r.risks.get(rows[0]!.riskId)).toMatchObject({ status: 'closed', ref_id: 'DT-OLD' })
  })

  it('keeps what an edit checks and shows, as stored', async () => {
    const r = whole(await readWholeRegister(read([row({ riskId: 'r-x', refId: `DT${RLO}1`, rev: 4, treatment: 'mitigate', treatmentPlan: 'patch it', treatmentDue: '2027-01-31', owner: 'Ops', eventText: 'data read', modelName: 'Shop', anchors: [['c1', 'x1']] })]), 'm1'))
    expect(r.risks.get('r-x')).toEqual({
      risk_id: 'r-x', model_name: 'Shop', ref_id: `DT${RLO}1`, rev: 4, status: 'open', treatment: 'mitigate',
      treatment_plan: 'patch it', treatment_due: '2027-01-31', owner: 'Ops', event: 'data read', anchor_ids: ['c1', 'x1'], anchors_dropped: 0,
      evidence_keys: ['element:c1#0'], evidence_live: { dispositioned: 0, gone: 0 }, cause: 'a cause', impact: 'an impact',
    })
  })

  it('counts the evidence the platform judges no longer live, each key once', async () => {
    const live = (state: string) => ({ state, disposition: null })
    const r = row({ riskId: 'r-l' })
    r.evidence = [
      { ...r.evidence[0]!, evidenceKey: 'exposure:c1:x1', live: live('dispositioned') },
      { ...r.evidence[0]!, evidenceKey: 'exposure:c1:x1', live: live('dispositioned') },
      { ...r.evidence[0]!, evidenceKey: 'exposure:c1:x2', live: live('gone') },
      { ...r.evidence[0]!, evidenceKey: 'element:c1', live: live('present') },
      { ...r.evidence[0]!, evidenceKey: 'module:m:1' },
    ] as RiskRow['evidence']
    const w = whole(await readWholeRegister(read([r]), 'm1')).risks.get('r-l')!
    expect(w.evidence_live).toEqual({ dispositioned: 1, gone: 1 })
    expect(held(await readRisks(read([r]), 'm1')).open[0]!.evidence_live).toEqual({ dispositioned: 1, gone: 1 })
    expect(evidenceLiveWords({ dispositioned: 2, gone: 1 })).toBe('2 of its evidence dispositioned, 1 gone')
    expect(evidenceLiveWords({ dispositioned: 0, gone: 3 })).toBe('3 of its evidence gone')
    expect(evidenceLiveWords({ dispositioned: 1, gone: 0 })).toBe('1 of its evidence dispositioned')
    expect(evidenceLiveWords({ dispositioned: 0, gone: 0 })).toBe('')
  })

  it('keeps each evidence key once, exactly as stored', async () => {
    const r = whole(await readWholeRegister(read([row({ riskId: 'r-k', anchors: [['c1'], ['c2'], ['c1']] })]), 'm1'))
    expect(r.risks.get('r-k')!.evidence_keys).toEqual(['element:c1#0', 'element:c2#1', 'element:c1#2'])
    const same = row({ riskId: 'r-s', anchors: [['c1'], ['c1']] })
    same.evidence[1]!.evidenceKey = same.evidence[0]!.evidenceKey
    expect(whole(await readWholeRegister(read([same]), 'm1')).risks.get('r-s')!.evidence_keys).toEqual(['element:c1#0'])
  })

  it('counts the anchors an open risk drops, and not a closed one, and keeps each risk its own count', async () => {
    const bad = `bad${ESC}`
    const rows = [row({ anchors: [['c1', bad]] }), row({ status: 'closed', anchors: [[bad]] })]
    const r = whole(await readWholeRegister(read(rows), 'm1'))
    expect(r.anchors_dropped).toBe(1)
    expect(r.risks.get(rows[1]!.riskId)!.anchors_dropped).toBe(1)
  })

  it('is not checked on a failed read, a risk id that is not plain, or a row of another model', async () => {
    const reason = async (rows: Parameters<typeof readWholeRegister>[0]) => {
      const r = await readWholeRegister(rows, 'm1')
      return r.state === 'not_checked' ? r.reason : null
    }
    expect(await reason(failing(new RiskRegisterRequestError('NETWORK', 'server-only text')))).toBe('NETWORK: the platform could not be reached')
    expect(await reason(read([row({ riskId: 'r 1' })]))).toContain('BAD_ANSWER')
    // a write is authorized by the risk id alone: a row the register says is another model's is never taken as this one's
    expect(await reason(read([row(), row({ modelId: 'm2' })]))).toBe('BAD_ANSWER: the register answered a risk of another model')
  })
})

describe('the risks naming an element', () => {
  it('names the open risks whose evidence anchors on the id, an exposure on the element included', async () => {
    const r = held(await readRisks(read([
      row({ refId: 'A', anchors: [['c1']] }),
      row({ refId: 'B', anchors: [['e7', 'c1']] }),
      row({ refId: 'C', anchors: [['c2']] }),
      row({ refId: 'D', anchors: [['c1']], status: 'closed' }),
    ]), 'm1'))
    expect(risksNaming(r, 'c1').map((x) => x.ref_id)).toEqual(['B', 'A'])
    expect(risksNaming(r, 'e7').map((x) => x.ref_id)).toEqual(['B'])
    expect(risksNaming(r, 'zz')).toEqual([])
    // Several ids: each risk once, newest first, as for one id.
    expect(risksNaming(r, ['c2', 'c1', 'e7']).map((x) => x.ref_id)).toEqual(['C', 'B', 'A'])
    expect(risksNaming(r, [])).toEqual([])
  })

  it("names an element the read holds without a name by its id alone, and leaves out one it holds as gone", async () => {
    const [risk] = held(await readRisks(read([row({ anchors: [['c1', 'c2', 'c3']] })]), 'm1')).open
    const elements = new Map<string, { name?: string } | null>([['c1', {}], ['c2', null], ['c3', { name: 'Orders database' }]])
    expect(riskData(risk!, elements).elements).toEqual([{ id: 'c1', name: null }, { id: 'c3', name: 'Orders database' }])
  })

  it("gives a risk's data with at most ten of the model's elements it anchors on, their names neutral and cut", async () => {
    const ids = Array.from({ length: 14 }, (_, i) => `e${i}`)
    const facts = new Map(ids.map((id) => [id, { id, name: `name \`${RLO}\n${'long '.repeat(20)}` } as DossierElement]))
    const [risk] = held(await readRisks(read([row({ anchors: [['gone', ...ids]] })]), 'm1')).open
    const data = riskData(risk!, facts)
    expect(data.elements).toHaveLength(RISK_ELEMENTS_LISTED)
    expect(data.more_elements).toBe(4)
    expect(data.elements![0]!.id).toBe('e0')
    for (const e of data.elements!) {
      expect(e.name).not.toMatch(/[\n`]/)
      expect(e.name).not.toContain(RLO)
      expect(e.name!.length).toBeLessThanOrEqual(60)
    }
    expect(data).not.toHaveProperty('anchor_ids')
    expect(riskData(risk!, null)).toMatchObject({ elements: null, more_elements: 0 })
  })

  it("gives an element's open risks as data only when the register was read: at most three, the rest counted", async () => {
    const r = await readRisks(read(Array.from({ length: 5 }, () => row({ anchors: [['c1']] }))), 'm1')
    expect(openRisksData(r, 'c1', null)).toMatchObject({ more: 2 })
    expect(openRisksData(r, 'c1', null)!.risks).toHaveLength(RISKS_NAMED)
    expect(openRisksData(r, 'zz', null)).toEqual({ risks: [], more: 0 })
    expect(openRisksData({ state: 'not_checked', reason: 'x' }, 'c1', null)).toBeNull()
  })

  it('shows a risk as its reference, or its id when it has none, and its event, each quoted', async () => {
    const [risk] = held(await readRisks(read([row({ riskId: 'R-9', refId: 'DT-S-9', eventText: 'data exfiltration' })]), 'm1')).open
    expect(shortRisk(risk!)).toBe('"DT-S-9" ("data exfiltration")')
    expect(shortRisk({ ...risk!, ref_id: null })).toBe('"R-9" ("data exfiltration")')
    expect(shortRisk({ ...risk!, ref_id: 'no reference', event: null })).toBe('"no reference" (no event text)')
    // an event can't fake another entry of a list
    const fake = { ...risk!, event: 'x), "DT-S-1" (y' }
    expect(quotedRiskList([fake])).toBe('"DT-S-9" ("x), \\"DT-S-1\\" (y")')
    expect(shortRisk(fake)).toBe('"DT-S-9" ("x), \\"DT-S-1\\" (y")')
  })
})
