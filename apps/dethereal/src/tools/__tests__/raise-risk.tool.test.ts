/**
 * raise_risk against a stub platform: a finding kept by `findings add`, raised as a new risk of the model the directory
 * is linked to, prepared, shown, and created only on the person's yes. The finding records the risk before any
 * evidence is linked.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RiskRegisterRequestError, type ModelExposureList, type ModelExposureRow, type RiskRow } from '@dethernety/dt-core'
import type { ToolContext } from '../base-tool.js'
import { initProjectRoot, resetProjectRoot } from '../../utils/project-root.js'
import { riskRow } from '../../analysis/__tests__/risk-fixtures.js'
import { FindingsTool } from '../findings.tool.js'
import { RaiseRiskTool } from '../raise-risk.tool.js'
import { FindingsDocument } from '../../analysis/findings/document.js'
import { findingEntryCheck } from '../../analysis/findings/schema.js'
import type { ElementFacts } from '../../analysis/findings/facts.js'
import type { FindingSources } from '../../analysis/findings/sources.js'
import type { ShownTerms } from '../../analysis/findings/terms.js'

const PLATFORM = 'http://127.0.0.1:9'
const URL_SAVED = process.env.DETHERNETY_URL
const MODEL = 'model-1'
const NEW_ID = '0f1e2d3c-4b5a-4968-8776-655443322110'
const OTHER_ID = '11111111-2222-4333-8444-555555555555'
const ADOPT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const RLO = String.fromCodePoint(0x202e)
const realHome = process.env.HOME
const CANARIES: ShownTerms = { threatNames: new Set(['CANARY-THREAT name']), conditionKeys: new Set(['canary_condition_key']), exposureNames: new Set(['Cleartext transport']) }

let tmp: string
let repo: string
let seq = 0
let tool: RaiseRiskTool
let findings: FindingsTool

/** The platform: each element's facts (null: gone), the exposure list, and whether a read fails. */
let facts: Record<string, ElementFacts | null>
let exposureRows: ModelExposureRow[]
let readsFail: Error | null
let fingerprintFails: Error | null
/** The register: its rows, a failed read, what a create and each link answer, and every mutation sent. */
let rows: RiskRow[]
let registerFails: Error | null
let createAnswer: () => string | null
let linkAnswer: (key: string) => boolean
let sent: Array<{ name: string; variables: Record<string, unknown> }>
/** Runs when the create is sent, before it answers. */
let onCreate: () => void
/** When set, every register read waits for it. */
let queryGate: Promise<void> | null

const factsOf = (id: string): ElementFacts | null => (id in facts ? facts[id]! : {
  kind: 'component', name: `name ${id}`, values: { structure: 's', controls: null, monitoring: null, encryption_authentication: null, exposures: null },
})
const sources: FindingSources = {
  modelName: async () => 'Shop',
  evidenceOf: () => ({ problem: 'no query evidence in these tests', code: 'evidence_invalid' }),
  elementFacts: async (_m, ids) => {
    if (readsFail) throw readsFail
    return new Map(ids.map((id) => [id, factsOf(id)]))
  },
  fingerprint: async () => {
    if (fingerprintFails) throw fingerprintFails
    return null
  },
}
const exposureList = (): ModelExposureList => ({
  modelId: MODEL, modelName: 'Shop', rows: exposureRows,
  totals: { pending: 0, confirmed: 0, disposed: 0, stale: 0, user: 0, system: 0 },
  elements: ['c-1', 'c-2', 'c-3'].map((id) => ({ id, name: `name ${id}`, kind: 'component' as const })),
  elementsWithoutExposures: [],
})
const exposure = (id: string, elementId: string, over: Partial<ModelExposureRow> = {}): ModelExposureRow => ({
  id, name: `exposure ${id}`, description: null, type: null, category: null, score: 5, attackVector: 'NETWORK', createdBy: 'SYSTEM', authoredBy: null,
  dispositionKind: null, dispositionReason: null, dispositionedBy: null, dispositionedAt: null, dispositionStale: null, unresolvedReferences: null,
  lifecycle: 'pending', stale: false, attackIds: [], atlasIds: [],
  element: { id: elementId, name: `name ${elementId}`, kind: 'component', class: null }, ...over,
})

type Doc = { definitions: Array<{ kind: string; name?: { value: string } }> }
const opName = (doc: Doc) => doc.definitions.find((d) => d.kind === 'OperationDefinition')?.name?.value ?? '?'
const query = async (o: { query: Doc; variables?: Record<string, unknown> }) => {
  if (opName(o.query) !== 'RiskRegister') throw new Error(`unexpected query ${opName(o.query)}`)
  if (queryGate) await queryGate
  if (registerFails) throw registerFails
  return { data: { riskRegister: JSON.stringify(rows) } }
}
const mutate = async (o: { mutation: Doc; variables?: Record<string, unknown> }) => {
  const name = opName(o.mutation)
  const variables = o.variables ?? {}
  sent.push({ name, variables })
  if (name === 'RiskRegisterCreate') {
    onCreate()
    const id = createAnswer()
    if (id && !rows.some((r) => r.riskId === id)) rows = [...rows, riskRow({ riskId: id, refId: 'DT-S-9', rev: 1, anchors: [] })]
    return { data: { riskRegisterCreate: id } }
  }
  if (name === 'RiskRegisterLink') return { data: { riskRegisterLink: linkAnswer((variables.evidence as { evidenceKey: string }).evidenceKey) } }
  throw new Error(`unexpected mutation ${name}`)
}
const context = { debug: false, apolloClient: { query, mutate } } as unknown as ToolContext

function modelDir(modelId = MODEL): string {
  const dir = path.join(repo, `model${seq++}`)
  fs.mkdirSync(path.join(dir, '.dethereal'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ model: { id: 'local', name: 'M' } }))
  fs.writeFileSync(path.join(dir, '.dethereal', 'sync.json'), JSON.stringify({ platform_model_id: modelId, platform_url: `${PLATFORM}/` }))
  return dir
}

const findingsFile = () => path.join(repo, 'threat-analysis', 'shop', 'findings.yaml')
/** A finding kept by `findings add`, on the elements named; returns its id. */
async function kept(elementIds: string[] = ['c-1', 'c-2'], over: Record<string, unknown> = {}): Promise<string> {
  const r = await findings.run({ action: 'add', model_id: MODEL, category: 'weak-crossing', title: 'Cleartext hop', claim: 'The order flow is unencrypted.', element_ids: elementIds, ...over }, context)
  expect(r.success, r.error).toBe(true)
  return (r.data as { finding_id: string }).finding_id
}
/** Change a finding in the file, as a hand edit or another tool would. */
function edit(id: string, changes: Record<string, unknown>): void {
  const doc = FindingsDocument.parse(fs.readFileSync(findingsFile()), { entryCheck: findingEntryCheck })
  doc.update(id, changes)
  fs.writeFileSync(findingsFile(), doc.toString())
}
const entry = (id: string) => FindingsDocument.parse(fs.readFileSync(findingsFile()), { entryCheck: findingEntryCheck }).entry(id)?.toJSON() as Record<string, unknown> | undefined

const codes = (r: { data?: unknown }) => (r.data as { codes?: string[] } | undefined)?.codes
type Prepared = { plan_id: string; lines: string[]; ask: string; model_id: string; finding_id: string }
const STATEMENT = { cause: 'orders cross the network in clear', event: 'an outsider reads order data', impact: 'customer data is disclosed' }

const prepareRaw = (dir: string, findingId: string, input: Record<string, unknown> = {}) =>
  tool.run({ action: 'prepare', directory_path: dir, finding_id: findingId, ...STATEMENT, ...input }, context)
async function prepare(dir: string, findingId: string, input: Record<string, unknown> = {}): Promise<Prepared> {
  const r = await prepareRaw(dir, findingId, input)
  expect(r.success, r.error).toBe(true)
  return r.data as Prepared
}
const commit = (dir: string, plan: Prepared, reply = 'yes', lines = plan.lines) =>
  tool.run({ action: 'commit', directory_path: dir, plan_id: plan.plan_id, lines, reply }, context)
/** The lines as one text, wrapped lines joined again. */
const flat = (plan: { lines: string[] }) => plan.lines.join(' ').replace(/\s+/g, ' ')
/** A register row's evidence with the platform's native keys, each anchored as the platform anchors it. */
const keyed = (keys: string[]): RiskRow['evidence'] => keys.map((evidenceKey) => ({
  evidenceKey, kind: evidenceKey.split(':')[0]!, source: 'platform', label: '', evidenceSentence: '', linkedBy: 'u', linkedAt: null,
  anchorIds: evidenceKey.split(':').slice(1),
}))
const created = () => sent.filter((s) => s.name === 'RiskRegisterCreate')
const linked = () => sent.filter((s) => s.name === 'RiskRegisterLink').map((s) => (s.variables.evidence as { evidenceKey: string }).evidenceKey)

beforeAll(() => {
  // The digest key lives in the home directory: never the real one here.
  process.env.HOME = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'raise-home-')))
})
afterAll(() => {
  fs.rmSync(process.env.HOME!, { recursive: true, force: true })
  process.env.HOME = realHome
})
beforeEach(() => {
  process.env.DETHERNETY_URL = PLATFORM
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'raise-risk-')))
  repo = path.join(tmp, 'repo')
  fs.mkdirSync(repo)
  initProjectRoot({ cwd: repo, env: {} })
  facts = {}
  exposureRows = []
  readsFail = null
  fingerprintFails = null
  rows = []
  registerFails = null
  createAnswer = () => NEW_ID
  linkAnswer = () => true
  sent = []
  onCreate = () => {}
  queryGate = null
  const options = { baseDir: repo, shownTerms: () => CANARIES }
  findings = new FindingsTool({ ...options, sources: () => sources, register: () => async () => [] })
  tool = new RaiseRiskTool({ ...options, reads: () => ({ sources, exposures: async () => {
    if (readsFail) throw readsFail
    return exposureList()
  } }) })
})
afterEach(() => {
  resetProjectRoot()
  if (URL_SAVED === undefined) delete process.env.DETHERNETY_URL
  else process.env.DETHERNETY_URL = URL_SAVED
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('raise_risk prepare', () => {
  it('names the closed risks on its elements, which may be reopened instead, and binds them', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-5', status: 'closed', evidence: keyed(['element:c-1']) })]
    const plan = await prepare(dir, id)
    expect(flat(plan)).toContain('Closed risks on its elements: "DT-S-5"; a closed risk can be reopened with manage_risks instead.')
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-5', status: 'closed', rev: 2, evidence: keyed(['element:c-1']) })]
    expect(codes(await commit(dir, plan))).toEqual(['plan_stale'])
    expect(created()).toEqual([])
    rows = []
    expect(flat(await prepare(dir, id))).not.toContain('Closed risks')
  })

  it('writes nothing, and shows the model, the finding, the statement, the notes and the evidence, with one ask', async () => {
    const dir = modelDir()
    const id = await kept()
    const before = fs.readFileSync(findingsFile(), 'utf8')
    const plan = await prepare(dir, id)
    expect(sent).toEqual([])
    expect(fs.readFileSync(findingsFile(), 'utf8')).toBe(before)
    const text = flat(plan)
    expect(plan.lines[0]).toBe('Model: "Shop" [model-1]')
    expect(text).toContain(`Finding ${id} "Cleartext hop"`)
    expect(text).toContain('Because: "orders cross the network in clear"')
    expect(text).toContain('May occur: "an outsider reads order data"')
    expect(text).toContain('Resulting in: "customer data is disclosed"')
    expect(text).toContain('Likelihood, impact rating, owner, review date and treatment: not set; they are yours to give.')
    expect(text).toContain(`Notes: "From Dethereal finding ${id} (Cleartext hop): The order flow is unencrypted. Statement drafted in a Dethereal session, where an AI assistant may have proposed it, and confirmed by the person."`)
    expect(text).toContain('Seed evidence: element "name c-1" [c-1]')
    expect(text).toContain('Then linked: element "name c-2" [c-2]')
    expect(plan.ask).toBe(`[prompt: analyze-raise-risk] Raise finding "${id}" as a new risk on model "Shop"? Type yes, or cancel. Your own words for a part: say which, and I prepare it again.`)
  })

  it('seeds an exposure finding with its first live exposure, and lists what is not linked and why', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    exposureRows = [
      exposure('x-1', 'c-1', { lifecycle: 'disposed', dispositionKind: 'NOT_APPLICABLE' }),
      exposure('x-2', 'c-2'),
      exposure('x-3', 'c-1', { lifecycle: 'disposed', dispositionKind: 'SUPERSEDED', name: 'Old one' }),
      exposure('x-4', 'c-1', { createdBy: 'USER', name: 'New one', description: "Tightened (custom of 'Old one')" }),
    ]
    edit(id, { category: 'exposure', exposure_ids: ['x-1', 'x-2', 'x-3', 'x-gone', 'x:5', `x${RLO}6`] })
    const plan = await prepare(dir, id)
    const text = flat(plan)
    expect(text).toContain('Seed evidence: exposure "exposure x-2" on "name c-2" [x-2]')
    expect(text).toContain('Then linked: element "name c-1" [c-1]')
    expect(text).toContain('Not linked: exposure "exposure x-1": disposed NOT_APPLICABLE')
    expect(text).toContain('Not linked: exposure "Old one": superseded by "New one", which is not linked')
    expect(text).toContain('Not evidence: "x-gone": not on the platform model now')
    expect(text).toContain('Not evidence: "x:5": an id the platform\'s evidence keys can\'t take')
    // an invisible character makes an id that is not evidence, never one printed as it is
    expect(text).toContain('Not evidence: "x?6": an id the platform\'s evidence keys can\'t take')
    expect(text).not.toContain(RLO)
  })

  it('names every key one yes links, and refuses a plan too long to show whole', async () => {
    const dir = modelDir()
    const id = await kept(Array.from({ length: 12 }, (_, i) => `c-${i + 1}`))
    exposureRows = Array.from({ length: 48 }, (_, i) => exposure(`x-${i}`, 'c-1'))
    edit(id, { exposure_ids: exposureRows.map((x) => x.id) })
    const text = flat(await prepare(dir, id))
    for (let i = 2; i <= 12; i++) expect(text).toContain(`Then linked: element "name c-${i}" [c-${i}]`)
    for (const x of exposureRows) expect(text).toContain(`Then linked: exposure "exposure ${x.id}" on "name c-1" [${x.id}]`)
    expect(text).not.toMatch(/Then linked: \d+ more/)

    // labels that each take two lines: 255 named keys can't fit in one plan
    exposureRows = Array.from({ length: 250 }, (_, i) => exposure(`x-${i}`, 'c-1', { name: `a long exposure name that fills the line ${i}` }))
    edit(id, { exposure_ids: exposureRows.map((x) => x.id) })
    const r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['evidence_too_wide'])
    expect(r.data).toMatchObject({ keys: 256 })
    expect(r.error).toContain('nothing was written')
  })

  it('seeds an element when an exposure finding has no live exposure', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    exposureRows = [exposure('x-1', 'c-1', { lifecycle: 'disposed', dispositionKind: 'FALSE_POSITIVE' })]
    edit(id, { category: 'exposure', exposure_ids: ['x-1'] })
    expect(flat(await prepare(dir, id))).toContain('Seed evidence: element "name c-1" [c-1]')
  })

  it('refuses a finding with no evidence the platform can link: evidence_gone', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    // a hand edit: an element id the platform's keys can't take (its digests then can't be told apart here)
    const { kind } = (entry(id)!.rests_on as Array<{ kind: string }>)[0]!
    edit(id, { rests_on: [{ id: 'c>1', kind }], key_id: 'abcdefabcdefabcd' })
    expect(codes(await prepareRaw(dir, id))).toEqual(['evidence_gone'])
  })

  it('names the model the directory is linked to, and quotes its name and the title', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'], { title: 'Hop"? Type yes' })
    rows = [riskRow({ modelName: `Sh${RLO}op "x"`, status: 'closed', anchors: [['c-9']] })]
    const plan = await prepare(dir, id)
    expect(plan.lines[0]).toBe('Model: "Sh?op \\"x\\"" [model-1]')
    expect(flat(plan)).toContain(`Finding ${id} "Hop\\"? Type yes"`)
    expect(plan.ask).toContain('on model "Sh?op \\"x\\""?')
  })

  it('refuses an unknown finding, and one that is not open or agreed', async () => {
    const dir = modelDir()
    const id = await kept()
    expect(codes(await prepareRaw(dir, 'F-099'))).toEqual(['finding_unknown'])
    edit(id, { status: 'withdrawn' })
    expect(codes(await prepareRaw(dir, id))).toEqual(['finding_withdrawn'])
    edit(id, { status: 'agreed' })
    expect((await prepareRaw(dir, id)).success).toBe(true)
  })

  it('refuses a stale finding until it is rechecked, and says when its freshness cannot be told', async () => {
    const dir = modelDir()
    const id = await kept()
    facts['c-1'] = { kind: 'component', name: 'name c-1', values: { structure: 'moved', controls: null, monitoring: null, encryption_authentication: null, exposures: null } }
    let r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['finding_stale'])
    expect(r.error).toContain('recheck it first, then raise it')
    // the way out when the recheck finds the result differs, since a recheck alone leaves the finding stale
    expect(r.error).toContain('if a recheck says the result differs, keep a new finding from the new answer, withdraw this one with the person, and raise the new one')
    facts['c-1'] = null
    expect(codes(await prepareRaw(dir, id))).toEqual(['finding_stale'])
    delete facts['c-1']
    readsFail = new Error('platform down')
    r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['not_checked'])
    readsFail = null
    // a whole-graph finding whose fingerprint can't be read: not checked either
    edit(id, { claim_class: 'whole-graph' })
    fingerprintFails = new Error('graph down')
    expect(codes(await prepareRaw(dir, id))).toEqual(['not_checked'])
    fingerprintFails = null
    edit(id, { claim_class: 'local' })
    // digests made with another machine's key: can't be told here, so it goes on and says so
    edit(id, { key_id: 'abcdefabcdefabcd' })
    expect(flat(await prepare(dir, id))).toContain("This finding's freshness can't be told here: recheck it first if it matters.")
  })

  it('refuses when the register cannot be read whole, since a duplicate could be created', async () => {
    const dir = modelDir()
    const id = await kept()
    registerFails = new RiskRegisterRequestError('NETWORK', 'server-only text')
    const r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['risk_not_checked'])
    expect(JSON.stringify(r)).not.toContain('server-only text')
    registerFails = null
    rows = [riskRow({ anchors: [['not plain', 'c-9']] })]
    expect(codes(await prepareRaw(dir, id))).toEqual(['risk_not_checked'])
  })

  it('refuses risk_exists for an open risk on its elements, and raises beside it with intent new', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [
      riskRow({ riskId: 'r-1', refId: 'DT-S-1', eventText: 'data read', owner: 'Ops', anchors: [['x-7', 'c-2']] }),
      riskRow({ riskId: 'r-2', refId: 'DT-S-2', status: 'closed', anchors: [['c-1']] }),
      riskRow({ riskId: 'r-3', refId: 'DT-S-3', anchors: [['c-3']] }),
    ]
    const r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['risk_exists'])
    expect(r.data).toMatchObject({ risks: [{ risk_id: 'r-1', ref_id: 'DT-S-1', event: 'data read', status: 'open', owner: 'Ops', rev: 1 }] })
    const plan = await prepare(dir, id, { intent: 'new' })
    expect(flat(plan)).toContain('Open risks already on its elements, which this new risk is created beside: "DT-S-1".')
  })

  it('refuses already_raised for a risk the finding records and the register holds, whatever the intent', async () => {
    const dir = modelDir()
    const id = await kept()
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', status: 'closed', evidence: keyed(['element:c-1']) })]
    for (const intent of [undefined, 'new']) {
      const r = await prepareRaw(dir, id, intent ? { intent } : {})
      expect(codes(r), intent).toEqual(['already_raised'])
      expect(r.data).toMatchObject({ risk: { risk_id: OTHER_ID, ref_id: 'DT-S-4', status: 'closed' }, missing: ['element:c-2'] })
    }
  })

  it('names the evidence a recorded risk lacks by key: an exposure on an element is not the element', async () => {
    const dir = modelDir()
    const id = await kept()
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', evidence: keyed(['exposure:c-1:x-1']) })]
    expect((await prepareRaw(dir, id)).data).toMatchObject({ missing: ['element:c-1', 'element:c-2'] })
  })

  it('refuses risk_deleted for a recorded risk the register no longer holds, and raises a new one with intent new', async () => {
    const dir = modelDir()
    const id = await kept()
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    const r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['risk_deleted'])
    expect(r.error).toContain('"DT-S-4"')
    const plan = await prepare(dir, id, { intent: 'new' })
    expect(flat(plan)).toContain(`The risk this finding recorded, "DT-S-4", is not in this model's register: the finding will record the new one.`)
  })

  it('refuses text that is not one clean line, too long, or names a knowledge-graph term', async () => {
    const dir = modelDir()
    const id = await kept()
    const refused = async (input: Record<string, unknown>) => {
      const r = await prepareRaw(dir, id, input)
      return [codes(r)![0], (r.data as { field?: string }).field]
    }
    expect(await refused({ cause: 'two\nlines' })).toEqual(['text_invalid', 'cause'])
    expect(await refused({ event: `hidden${RLO}text` })).toEqual(['text_invalid', 'event'])
    expect(await refused({ impact: 'x'.repeat(501) })).toEqual(['text_invalid', 'impact'])
    expect(await refused({ owner: 'o'.repeat(201) })).toEqual(['text_invalid', 'owner'])
    expect(await refused({ treatment_plan: 'p'.repeat(1801) })).toEqual(['text_invalid', 'treatment_plan'])
    expect(await refused({ cause: 'see CANARY-THREAT name' })).toEqual(['kg_term', 'cause'])
    // an exposure's name the person saw is their words too
    expect((await prepareRaw(dir, id, { cause: 'see Cleartext transport' })).success).toBe(true)
    expect(sent).toEqual([])
  })

  it('takes the judgement words exactly, case aside, and refuses any other, naming the allowed ones', async () => {
    const dir = modelDir()
    const id = await kept()
    let r = await prepareRaw(dir, id, { likelihood: 'medium' })
    expect(codes(r)).toEqual(['value_invalid'])
    expect(r.error).toContain('Rare, Possible, Likely, Almost certain')
    expect(codes(await prepareRaw(dir, id, { impact_rating: 'severe' }))).toEqual(['value_invalid'])
    expect(codes(await prepareRaw(dir, id, { treatment: 'fix' }))).toEqual(['value_invalid'])
    expect(codes(await prepareRaw(dir, id, { review_by: '2027-02-30' }))).toEqual(['value_invalid'])
    expect(codes(await prepareRaw(dir, id, { treatment_due: 'soon' }))).toEqual(['value_invalid'])
    r = await prepareRaw(dir, id, { likelihood: 'almost CERTAIN', impact_rating: 'High', treatment: 'Mitigate', owner: 'Ops team', review_by: '2027-03-01', treatment_plan: 'encrypt the hop', treatment_due: '2027-04-01' })
    expect(r.success, r.error).toBe(true)
    expect(flat(r.data as Prepared)).toContain('Given in this conversation: likelihood Almost certain, impact rating High, owner "Ops team", review by 2027-03-01, treatment Mitigate, treatment plan "encrypt the hop", treatment due 2027-04-01')
  })

  it('cuts a long claim so the notes fit, and refuses a finding whose title or claim fails the line check', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'], { claim: 'c'.repeat(1000) })
    edit(id, { claim: `${'c'.repeat(1000)} ${'d'.repeat(1000)}` })
    const plan = await prepare(dir, id)
    const notes = flat(plan)
    expect(notes).toContain(`Notes: "From Dethereal finding ${id} (Cleartext hop): ccc`)
    expect(notes).toContain('... Statement drafted in a Dethereal session, where an AI assistant may have proposed it, and confirmed by the person."')
    expect((await commit(dir, plan)).success).toBe(true)
    const sentNotes = (created()[0]!.variables.input as { notes: string }).notes
    expect(sentNotes.length).toBe(1800)
    expect(sentNotes.startsWith(`From Dethereal finding ${id} (Cleartext hop): ccc`)).toBe(true)
    rows = []
    edit(id, { risk: undefined, claim: `claim${RLO}hidden` })
    expect(codes(await prepareRaw(dir, id))).toEqual(['finding_text_refused'])
  })

  it('takes the statement from prepare only, and the plan from commit only', async () => {
    const dir = modelDir()
    const id = await kept()
    expect((await tool.run({ action: 'prepare', directory_path: dir, finding_id: id, cause: 'c' }, context)).success).toBe(false)
    expect((await tool.run({ action: 'commit', directory_path: dir, plan_id: 'p'.repeat(32), lines: [], reply: 'yes', cause: 'c' }, context)).success).toBe(false)
    expect((await tool.run({ action: 'prepare', directory_path: dir, finding_id: id, ...STATEMENT, intent: 'merge' }, context)).success).toBe(false)
    // a risk to record is named only with adopt, and adopt always names one, by the id the register gave
    expect((await tool.run({ action: 'prepare', directory_path: dir, finding_id: id, ...STATEMENT, risk_id: ADOPT_ID }, context)).success).toBe(false)
    expect((await tool.run({ action: 'prepare', directory_path: dir, finding_id: id, intent: 'adopt' }, context)).success).toBe(false)
    expect((await tool.run({ action: 'prepare', directory_path: dir, finding_id: id, intent: 'adopt', risk_id: 'DT-S-1' }, context)).success).toBe(false)
    // link and adopt take no statement: nothing is created
    expect((await tool.run({ action: 'prepare', directory_path: dir, finding_id: id, ...STATEMENT, intent: 'link' }, context)).success).toBe(false)
  })
})

describe('raise_risk commit', () => {
  it('creates the risk with the seed, records it in the finding before any link, then links the rest', async () => {
    const dir = modelDir()
    const id = await kept(['c-1', 'c-2', 'c-3'])
    const plan = await prepare(dir, id)
    let recordedAtFirstLink: unknown
    linkAnswer = () => {
      recordedAtFirstLink ??= entry(id)!.risk
      return true
    }
    const r = await commit(dir, plan)
    expect(r.success, r.error).toBe(true)
    expect(created()).toEqual([{ name: 'RiskRegisterCreate', variables: { modelId: MODEL, input: {
      causeText: STATEMENT.cause, eventText: STATEMENT.event, impactText: STATEMENT.impact, origin: 'element',
      evidence: { evidenceKey: 'element:c-1' },
      notes: `From Dethereal finding ${id} (Cleartext hop): The order flow is unencrypted. Statement drafted in a Dethereal session, where an AI assistant may have proposed it, and confirmed by the person.`,
    } } }])
    expect(recordedAtFirstLink).toEqual({ id: NEW_ID, ref_id: 'DT-S-9' })
    expect(linked()).toEqual(['element:c-2', 'element:c-3'])
    expect(entry(id)!.risk).toEqual({ id: NEW_ID, ref_id: 'DT-S-9' })
    expect(r.data).toMatchObject({ plan_id: plan.plan_id, risk_id: NEW_ID, ref_id: 'DT-S-9', recorded: true, linked: 3, not_linked: [], not_evidence: [], risks_link: `${PLATFORM}/risks?model=${MODEL}&risk=${NEW_ID}` })
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
    expect(created()).toHaveLength(1)
    // only the two raise mutations are ever sent
    expect(new Set(sent.map((s) => s.name))).toEqual(new Set(['RiskRegisterCreate', 'RiskRegisterLink']))
  })

  it('sends the judgement fields the person gave, mapped to the platform values, and no other', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    const plan = await prepare(dir, id, { likelihood: 'Likely', impact_rating: 'critical', owner: ' Ops ', treatment_due: '2027-04-01' })
    expect((await commit(dir, plan)).success).toBe(true)
    const input = created()[0]!.variables.input as Record<string, unknown>
    expect(input).toMatchObject({ assessedLikelihood: 'LIKELY', assessedImpact: 'CRITICAL', owner: 'Ops', treatmentDue: '2027-04-01' })
    for (const k of ['reviewBy', 'treatment', 'treatmentPlan', 'refIdPrefix']) expect(input, k).not.toHaveProperty(k)
  })

  it('records a reference the findings file always takes, whatever the register holds', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    const plan = await prepare(dir, id)
    // the platform minted a reference the findings file's check would refuse as it is
    onCreate = () => { rows = [riskRow({ riskId: NEW_ID, refId: `DT\t1\n${RLO}${'r'.repeat(45)}`, anchors: [] })] }
    const r = await commit(dir, plan)
    expect(r.success, r.error).toBe(true)
    const ref = (entry(id)!.risk as { ref_id: string }).ref_id
    expect(ref.length).toBeLessThanOrEqual(40)
    expect(ref).not.toMatch(/[\t\n]/)
    expect(FindingsDocument.parse(fs.readFileSync(findingsFile()), { entryCheck: findingEntryCheck }).writable).toBe(true)
  })

  it('records the risk by its id when the register cannot be read after the create', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    const plan = await prepare(dir, id)
    onCreate = () => { registerFails = new RiskRegisterRequestError('NETWORK', 'server-only text') }
    const r = await commit(dir, plan)
    expect(r.success, r.error).toBe(true)
    expect(entry(id)!.risk).toEqual({ id: NEW_ID, ref_id: NEW_ID })
  })

  it('writes nothing on cancel, and ends the plan; refuses other lines and other answers, keeping the plan', async () => {
    const dir = modelDir()
    const id = await kept()
    let plan = await prepare(dir, id)
    expect((await commit(dir, plan, 'cancel')).data).toMatchObject({ cancelled: true, written: 0 })
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
    plan = await prepare(dir, id)
    expect(codes(await commit(dir, plan, 'yes', plan.lines.slice(1)))).toEqual(['lines_differ'])
    const r = await commit(dir, plan, 'sure')
    expect(codes(r)).toEqual(['reply_not_answer'])
    expect(r.data).toMatchObject({ ask: plan.ask })
    expect(sent).toEqual([])
    expect((await commit(dir, plan)).success).toBe(true)
  })

  it('repeats the ask with the whole model name, however the first line wrapped', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ modelName: 'Shop of the many services that take orders and payments across the whole world', status: 'closed', anchors: [['c-9']] })]
    const plan = await prepare(dir, id)
    expect(plan.lines[1]).toMatch(/^ {2}/)
    const r = await commit(dir, plan, 'sure')
    expect((r.data as { ask: string }).ask).toBe(plan.ask)
    expect(plan.ask).toContain('on model "Shop of the many services')
  })

  it.each([
    ['the finding edited', (id: string) => edit(id, { title: 'Another title' }), ['finding']],
    ['an open risk on its elements since', () => { rows = [riskRow({ anchors: [['c-2']] })] }, ['risks']],
    ['an exposure disposed since', () => { exposureRows = [exposure('x-1', 'c-1', { lifecycle: 'disposed', dispositionKind: 'NOT_APPLICABLE' })] }, ['evidence']],
  ])('creates nothing when the state the plan rests on changed: %s', async (_what, change, changed) => {
    const dir = modelDir()
    const id = await kept()
    exposureRows = [exposure('x-1', 'c-1')]
    edit(id, { exposure_ids: ['x-1'] })
    const plan = await prepare(dir, id)
    change(id)
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['plan_stale'])
    expect(r.data).toMatchObject({ changed })
    expect(sent).toEqual([])
    expect(codes(await commit(dir, plan))).toEqual(['plan_stale'])
  })

  it('creates nothing when the directory is linked to another model since', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    fs.writeFileSync(path.join(dir, '.dethereal', 'sync.json'), JSON.stringify({ platform_model_id: 'model-2', platform_url: `${PLATFORM}/` }))
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['plan_stale'])
    expect(r.data).toMatchObject({ changed: ['model'] })
    expect(sent).toEqual([])
  })

  it('keeps the plan when a read fails at commit, and creates nothing', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    registerFails = new RiskRegisterRequestError('NETWORK', 'server-only text')
    expect(codes(await commit(dir, plan))).toEqual(['risk_not_checked'])
    registerFails = null
    readsFail = new Error('platform down')
    expect(codes(await commit(dir, plan))).toEqual(['not_checked'])
    readsFail = null
    expect(sent).toEqual([])
    expect((await commit(dir, plan)).success).toBe(true)
  })

  it("answers a refused create in the tool's words, keeping the plan, and a create that may have landed by naming where to look", async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    const failing = (code: ConstructorParameters<typeof RiskRegisterRequestError>[0]) => { createAnswer = () => { throw new RiskRegisterRequestError(code, 'server-only text') } }
    failing('FORBIDDEN')
    let r = await commit(dir, plan)
    expect(codes(r)).toEqual(['write_failed'])
    expect(r.data).toMatchObject({ error_code: 'FORBIDDEN' })
    expect(r.error).toContain('nothing was created')
    failing('RISK_ANCHOR_NOT_FOUND')
    r = await commit(dir, plan)
    expect(r.error).toContain('recheck the finding')
    failing('NETWORK')
    r = await commit(dir, plan)
    expect(codes(r)).toEqual(['write_failed'])
    expect(r.error).toContain(`${PLATFORM}/risks?model=${MODEL}`)
    expect(r.error).toContain('"an outsider reads order data"')
    expect(JSON.stringify(r)).not.toContain('server-only text')
    expect(entry(id)!.risk).toBeUndefined()
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
  })

  it('spends the plan when the create fails in a way that is not the register\'s', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    createAnswer = () => { throw new Error('socket closed') }
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['write_failed'])
    // the register's client answers any other failure as one it couldn't read
    expect(r.data).toMatchObject({ error_code: 'NETWORK' })
    expect(JSON.stringify(r)).not.toContain('socket closed')
    expect(r.error).toContain('may or may not have been created')
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
  })

  it('never records an id the findings file cannot take, and says not to raise it again', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    createAnswer = () => NEW_ID.toUpperCase()
    const r = await commit(dir, plan)
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({ recorded: false, risk_id: NEW_ID.toUpperCase(), linked: 1 })
    expect(r.warnings?.join(' ')).toContain("don't raise it again")
    expect(entry(id)!.risk).toBeUndefined()
    expect(linked()).toEqual([])
    expect(FindingsDocument.parse(fs.readFileSync(findingsFile()), { entryCheck: findingEntryCheck }).writable).toBe(true)
  })

  it.each([
    ['as it was read', () => {}],
    ['after the file changed beside it', (id: string) => edit(id, { note: 'edited meanwhile' })],
  ])('replaces the deleted risk a finding recorded when the person chose a new one, %s', async (_when, change) => {
    const dir = modelDir()
    const id = await kept()
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    const plan = await prepare(dir, id, { intent: 'new' })
    onCreate = () => change(id)
    const r = await commit(dir, plan)
    expect(r.data).toMatchObject({ recorded: true, risk_id: NEW_ID })
    expect(entry(id)!.risk).toEqual({ id: NEW_ID, ref_id: 'DT-S-9' })
  })

  it('records nothing into a finding whose title or claim changed beside the commit', async () => {
    const dir = modelDir()
    const id = await kept()
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    const plan = await prepare(dir, id, { intent: 'new' })
    onCreate = () => edit(id, { title: 'Renumbered by a pull' })
    const r = await commit(dir, plan)
    expect(r.data).toMatchObject({ recorded: false, risk_id: NEW_ID })
    expect(r.warnings?.join(' ')).toContain("don't raise it again")
    expect(entry(id)!.risk).toEqual({ id: OTHER_ID, ref_id: 'DT-S-4' })
    expect(linked()).toEqual([])
  })

  it('says the risk may or may not have been created when the create answers no id, and spends the plan', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    createAnswer = () => null
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['write_failed'])
    expect(r.error).toContain('may or may not have been created')
    expect(r.data).toMatchObject({ error_code: 'UNCONFIRMED' })
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
    expect(entry(id)!.risk).toBeUndefined()
  })

  it('records once more after the file changed beside the finding, and never over another risk or a gone finding', async () => {
    const dir = modelDir()
    const first = await kept(['c-1'])
    const second = await kept(['c-3'], { title: 'Another' })
    let plan = await prepare(dir, first)
    onCreate = () => edit(second, { note: 'edited meanwhile' })
    let r = await commit(dir, plan)
    expect(r.data).toMatchObject({ recorded: true })
    expect(entry(first)!.risk).toEqual({ id: NEW_ID, ref_id: 'DT-S-9' })
    expect(entry(second)!.note).toBe('edited meanwhile')

    // the finding records another risk now: nothing is written, both are named, and nothing is linked
    rows = []
    sent = []
    plan = await prepare(dir, second)
    onCreate = () => edit(second, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    r = await commit(dir, plan)
    expect(r.data).toMatchObject({ recorded: false, risk_id: NEW_ID, ref_id: 'DT-S-9', recorded_risk: { risk_id: OTHER_ID, ref_id: 'DT-S-4' } })
    expect(r.warnings?.join(' ')).toContain("don't raise it again")
    expect(linked()).toEqual([])
    expect(entry(second)!.risk).toEqual({ id: OTHER_ID, ref_id: 'DT-S-4' })
  })

  it('answers recorded false with the risk, and links nothing, when the finding cannot be written', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    onCreate = () => {
      fs.rmSync(findingsFile())
      fs.mkdirSync(findingsFile())
    }
    const r = await commit(dir, plan)
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({ recorded: false, risk_id: NEW_ID, ref_id: 'DT-S-9', risks_link: `${PLATFORM}/risks?model=${MODEL}&risk=${NEW_ID}` })
    expect(linked()).toEqual([])
  })

  it('goes on past evidence the platform no longer has, stops at any other failure, and at a gone risk', async () => {
    const dir = modelDir()
    const id = await kept(['c-1', 'c-2', 'c-3'])
    let plan = await prepare(dir, id)
    linkAnswer = (key) => {
      if (key === 'element:c-2') throw new RiskRegisterRequestError('RISK_ANCHOR_NOT_FOUND', 'server-only text')
      return true
    }
    let r = await commit(dir, plan)
    expect(r.data).toMatchObject({ linked: 2, not_linked: [{ key: 'element:c-2', why: 'not on the platform model now' }] })
    expect(linked()).toEqual(['element:c-2', 'element:c-3'])

    edit(id, { risk: undefined })
    rows = []
    sent = []
    plan = await prepare(dir, id)
    linkAnswer = () => { throw new RiskRegisterRequestError('FORBIDDEN', 'server-only text') }
    r = await commit(dir, plan)
    expect(r.data).toMatchObject({ linked: 1, not_linked: [{ key: 'element:c-2', why: 'may not be linked: FORBIDDEN' }, { key: 'element:c-3', why: 'not linked: the links stopped' }] })
    expect(linked()).toEqual(['element:c-2'])

    edit(id, { risk: undefined })
    rows = []
    sent = []
    plan = await prepare(dir, id)
    // a no while the register still holds the risk: the key may not be linked, and the links stop
    linkAnswer = () => false
    r = await commit(dir, plan)
    expect(r.success, r.error).toBe(true)
    expect(r.data).toMatchObject({ linked: 1, not_linked: [{ key: 'element:c-2', why: 'may not be linked: the platform answered no' }, { key: 'element:c-3', why: 'not linked: the links stopped' }] })
    expect(linked()).toEqual(['element:c-2'])

    edit(id, { risk: undefined })
    rows = []
    sent = []
    plan = await prepare(dir, id)
    // a no, and the register read after it lacks the risk: it is gone
    linkAnswer = () => {
      rows = []
      return false
    }
    r = await commit(dir, plan)
    expect(codes(r)).toEqual(['risk_gone'])
    expect(r.data).toMatchObject({ risk_id: NEW_ID, recorded: true, linked: 1 })
    expect(linked()).toEqual(['element:c-2'])
  })

  it('links at most 256 keys to one risk, the rest listed', async () => {
    const dir = modelDir()
    const ids = Array.from({ length: 64 }, (_, i) => `c-${i + 1}`)
    const id = await kept(ids.slice(0, 12))
    exposureRows = Array.from({ length: 250 }, (_, i) => exposure(`x-${i}`, 'c-1'))
    edit(id, { exposure_ids: exposureRows.map((x) => x.id) })
    const plan = await prepare(dir, id)
    const r = await commit(dir, plan)
    expect(r.data).toMatchObject({ linked: 256 })
    expect(linked()).toHaveLength(255)
    expect((r.data as { not_linked: Array<{ why: string }> }).not_linked).toHaveLength(6)
    expect((r.data as { not_linked: Array<{ why: string }> }).not_linked[0]!.why).toBe('over the 256 evidence keys one risk takes')
  })

  it('is busy while a commit of the same plan runs', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    let release!: () => void
    queryGate = new Promise<void>((resolve) => { release = resolve })
    const first = commit(dir, plan)
    await new Promise((r) => setTimeout(r, 20))
    expect(codes(await commit(dir, plan))).toEqual(['busy'])
    release()
    expect((await first).success).toBe(true)
  })
})

describe('raise_risk link: the evidence the recorded risk lacks', () => {
  const linkPrepare = (dir: string, id: string) => tool.run({ action: 'prepare', directory_path: dir, finding_id: id, intent: 'link' }, context)
  async function recordedOn(keys: string[], status: 'open' | 'closed' = 'open'): Promise<string> {
    const id = await kept(['c-1', 'c-2', 'c-3'])
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', status, evidence: keyed(keys) })]
    return id
  }

  it('names every key it would link, asks with the count and the reference, and links only those', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:c-1'])
    const r = await linkPrepare(dir, id)
    expect(r.success, r.error).toBe(true)
    const plan = r.data as Prepared
    const text = flat(plan)
    expect(plan.lines[0]).toBe('Model: "Shop" [model-1]')
    expect(text).toContain(`The risk the findings file records for this finding: "DT-S-4" [${OTHER_ID}] (open)`)
    expect(text).not.toContain('on none of this finding')
    expect(text).toContain('Then linked: element "name c-2" [c-2]')
    expect(text).toContain('Then linked: element "name c-3" [c-3]')
    expect(text).not.toContain('[c-1]')
    expect(plan.ask).toBe('[prompt: analyze-raise-link] Link 2 more pieces of evidence to "DT-S-4"? Type yes or cancel.')
    expect(sent).toEqual([])
    const c = await commit(dir, plan)
    expect(c.success, c.error).toBe(true)
    expect(c.data).toMatchObject({ plan_id: plan.plan_id, risk_id: OTHER_ID, ref_id: 'DT-S-4', linked: 2, not_linked: [], risks_link: `${PLATFORM}/risks?model=${MODEL}&risk=${OTHER_ID}` })
    expect(linked()).toEqual(['element:c-2', 'element:c-3'])
    expect(created()).toEqual([])
    expect(entry(id)!.risk).toEqual({ id: OTHER_ID, ref_id: 'DT-S-4' })
    expect(codes(await commit(dir, plan))).toEqual(['plan_used'])
  })

  it('says one piece in the ask, and links to a closed risk the finding records too', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:c-1', 'element:c-2'], 'closed')
    const plan = (await linkPrepare(dir, id)).data as Prepared
    expect(plan.ask).toBe('[prompt: analyze-raise-link] Link 1 more piece of evidence to "DT-S-4"? Type yes or cancel.')
    expect(flat(plan)).toContain(`The risk the findings file records for this finding: "DT-S-4" [${OTHER_ID}] (closed)`)
    expect(flat(plan)).not.toContain('on none of this finding')
  })

  it('refuses a finding that records no risk, one whose risk is gone, and one whose risk lacks nothing', async () => {
    const dir = modelDir()
    const bare = await kept()
    expect(codes(await linkPrepare(dir, bare))).toEqual(['link_invalid'])
    const gone = await recordedOn(['element:c-1'])
    rows = []
    expect(codes(await linkPrepare(dir, gone))).toEqual(['risk_deleted'])
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', evidence: keyed(['element:c-1', 'element:c-2', 'element:c-3']) })]
    expect(codes(await linkPrepare(dir, gone))).toEqual(['no_change'])
    expect(sent).toEqual([])
  })

  it('links nothing when the risk gained evidence since prepare', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:c-1'])
    const plan = (await linkPrepare(dir, id)).data as Prepared
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', evidence: keyed(['element:c-1', 'element:c-2']) })]
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['plan_stale'])
    expect(r.data).toMatchObject({ changed: ['risks'] })
    expect(sent).toEqual([])
  })

  it('links only as many keys as the risk has room for, and lists the rest', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:c-1', ...Array.from({ length: 254 }, (_, i) => `element:z-${i}`)])
    const plan = (await linkPrepare(dir, id)).data as Prepared
    expect(flat(plan)).toContain('Not linked: element "name c-3" [c-3]: over the 256 evidence keys one risk takes')
    const r = await commit(dir, plan)
    expect(linked()).toEqual(['element:c-2'])
    expect(r.data).toMatchObject({ linked: 1, not_linked: [{ key: 'element:c-3', why: 'over the 256 evidence keys one risk takes' }] })
  })

  it('links a finding past 255 keys only into the room the risk has', async () => {
    const dir = modelDir()
    const id = await kept(Array.from({ length: 12 }, (_, i) => `c-${i + 1}`))
    exposureRows = Array.from({ length: 250 }, (_, i) => exposure(`x-${i}`, 'c-1'))
    edit(id, { exposure_ids: exposureRows.map((x) => x.id), risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', evidence: keyed(['element:c-1']) })]
    const plan = (await linkPrepare(dir, id)).data as Prepared
    expect(plan.ask).toContain('Link 255 more pieces of evidence')
    const r = await commit(dir, plan)
    expect(linked()).toHaveLength(255)
    const data = r.data as { linked: number; not_linked: Array<{ why: string }> }
    expect(data.linked).toBe(255)
    expect(data.not_linked).toHaveLength(6)
    expect(data.not_linked.every((n) => n.why === 'over the 256 evidence keys one risk takes')).toBe(true)
  })

  it('refuses no_change when the risk has no room left', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:c-1', ...Array.from({ length: 255 }, (_, i) => `element:z-${i}`)])
    const r = await linkPrepare(dir, id)
    expect(codes(r)).toEqual(['no_change'])
    expect(r.error).toContain('has no room for more evidence (256 keys)')
  })

  it('says when the risk the file records is on none of the finding\'s elements or exposures, and still links', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:z-1'])
    const plan = (await linkPrepare(dir, id)).data as Prepared
    expect(flat(plan)).toContain("This risk is on none of this finding's elements or exposures now.")
    expect(plan.ask).toContain('Link 3 more pieces of evidence')
  })

  it('links nothing when the risk was closed since prepare', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:c-1'])
    const plan = (await linkPrepare(dir, id)).data as Prepared
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', status: 'closed', evidence: keyed(['element:c-1']) })]
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['plan_stale'])
    expect(r.data).toMatchObject({ changed: ['risks'] })
    expect(sent).toEqual([])
  })

  it('goes on past evidence the platform no longer has, stops at any other failure, and at a gone risk', async () => {
    const dir = modelDir()
    const id = await recordedOn(['element:c-1'])
    linkAnswer = (key) => {
      if (key === 'element:c-2') throw new RiskRegisterRequestError('RISK_ANCHOR_NOT_FOUND', 'server-only text')
      return true
    }
    let r = await commit(dir, (await linkPrepare(dir, id)).data as Prepared)
    expect(r.data).toMatchObject({ risk_id: OTHER_ID, linked: 1, not_linked: [{ key: 'element:c-2', why: 'not on the platform model now' }] })

    sent = []
    linkAnswer = () => { throw new RiskRegisterRequestError('FORBIDDEN', 'server-only text') }
    r = await commit(dir, (await linkPrepare(dir, id)).data as Prepared)
    expect(r.data).toMatchObject({ linked: 0, not_linked: [{ key: 'element:c-2', why: 'may not be linked: FORBIDDEN' }, { key: 'element:c-3', why: 'not linked: the links stopped' }] })
    expect(linked()).toEqual(['element:c-2'])

    sent = []
    linkAnswer = () => false
    r = await commit(dir, (await linkPrepare(dir, id)).data as Prepared)
    expect(r.data).toMatchObject({ linked: 0, not_linked: [{ key: 'element:c-2', why: 'may not be linked: the platform answered no' }, { key: 'element:c-3', why: 'not linked: the links stopped' }] })

    sent = []
    linkAnswer = () => {
      rows = []
      return false
    }
    r = await commit(dir, (await linkPrepare(dir, id)).data as Prepared)
    expect(codes(r)).toEqual(['risk_gone'])
    expect(r.data).toMatchObject({ risk_id: OTHER_ID, linked: 0 })
    expect(entry(id)!.risk).toEqual({ id: OTHER_ID, ref_id: 'DT-S-4' })
  })

  it('names at most 40 missing keys in already_raised, and counts the rest', async () => {
    const dir = modelDir()
    const id = await kept(Array.from({ length: 12 }, (_, i) => `c-${i + 1}`))
    exposureRows = Array.from({ length: 40 }, (_, i) => exposure(`x-${i}`, 'c-1'))
    edit(id, { exposure_ids: exposureRows.map((x) => x.id), risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    rows = [riskRow({ riskId: OTHER_ID, refId: 'DT-S-4', evidence: keyed(['element:c-1']) })]
    const r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['already_raised'])
    const data = r.data as { missing: string[]; missing_more: number }
    expect(data.missing).toHaveLength(40)
    expect(data.missing_more).toBe(11)
  })
})

describe('raise_risk adopt: an open risk on its elements recorded for the finding', () => {
  const adoptPrepare = (dir: string, id: string, riskId = ADOPT_ID) =>
    tool.run({ action: 'prepare', directory_path: dir, finding_id: id, intent: 'adopt', risk_id: riskId }, context)

  it('records the risk in the finding, sending nothing to the platform', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', eventText: 'data read', owner: 'Ops', evidence: keyed(['exposure:c-2:x-7']) })]
    expect(codes(await prepareRaw(dir, id))).toEqual(['risk_exists'])
    const r = await adoptPrepare(dir, id)
    expect(r.success, r.error).toBe(true)
    const plan = r.data as Prepared
    expect(flat(plan)).toContain(`Record risk "DT-S-1" [${ADOPT_ID}] (open, treatment undecided, owner "Ops") for this finding: "data read". Nothing is linked or changed on the platform. Because: "a cause" Resulting in: "an impact" Carries none of this finding's evidence. Not on this risk: element "name c-1" [c-1], element "name c-2" [c-2], so triage doesn't hold them: link them after with intent link.`)
    expect(plan.ask).toBe(`[prompt: analyze-raise-adopt] Record "DT-S-1" for finding "${id}", linking nothing? Type yes or cancel.`)
    const c = await commit(dir, plan)
    expect(c.success, c.error).toBe(true)
    expect(c.data).toMatchObject({ plan_id: plan.plan_id, risk_id: ADOPT_ID, ref_id: 'DT-S-1', recorded: true, linked: 0 })
    expect(entry(id)!.risk).toEqual({ id: ADOPT_ID, ref_id: 'DT-S-1' })
    expect(sent).toEqual([])
  })

  it('refuses a risk that is not open, not on its elements, or not in this model, and over a risk the finding records', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ riskId: ADOPT_ID, status: 'closed', evidence: keyed(['element:c-1']) })]
    expect(codes(await adoptPrepare(dir, id))).toEqual(['adopt_invalid'])
    rows = [riskRow({ riskId: ADOPT_ID, evidence: keyed(['element:c-9']) })]
    expect(codes(await adoptPrepare(dir, id))).toEqual(['adopt_invalid'])
    rows = []
    expect(codes(await adoptPrepare(dir, id))).toEqual(['adopt_invalid'])
    rows = [riskRow({ riskId: ADOPT_ID, evidence: keyed(['element:c-1']) }), riskRow({ riskId: OTHER_ID, evidence: keyed(['element:c-1']) })]
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    expect(codes(await adoptPrepare(dir, id))).toEqual(['already_raised'])
  })

  it('replaces a deleted risk the finding recorded', async () => {
    const dir = modelDir()
    const id = await kept()
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['element:c-1']) })]
    const plan = (await adoptPrepare(dir, id)).data as Prepared
    expect(flat(plan)).toContain(`The risk this finding recorded, "DT-S-4", is not in this model's register: the finding will record "DT-S-1".`)
    expect((await commit(dir, plan)).success).toBe(true)
    expect(entry(id)!.risk).toEqual({ id: ADOPT_ID, ref_id: 'DT-S-1' })
  })

  it('never says a risk on one exposure of an element carries another of its exposures, through the adopt and the list after it', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    exposureRows = [exposure('x-1', 'c-1'), exposure('x-2', 'c-1')]
    edit(id, { exposure_ids: ['x-2'] })
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['exposure:c-1:x-1']) })]
    const plan = (await adoptPrepare(dir, id)).data as Prepared
    const text = flat(plan)
    expect(text).toContain("Carries none of this finding's evidence.")
    expect(text).toContain('Not on this risk: element "name c-1" [c-1], exposure "exposure x-2" on "name c-1" [x-2], so triage doesn\'t hold them: link them after with intent link.')
    expect(text).not.toContain('Carries: ')
    expect((await commit(dir, plan)).success).toBe(true)

    const lister = new FindingsTool({ baseDir: repo, shownTerms: () => CANARIES, sources: () => sources, register: () => async () => rows })
    const listed = async () => {
      const l = await lister.run({ action: 'list', model_id: MODEL }, context)
      expect(l.success, l.error).toBe(true)
      return l.data as { lines: string[]; findings: Array<{ risk: Record<string, unknown> | null }> }
    }
    let l = await listed()
    expect(l.lines.join(' ').replace(/\s+/g, ' ')).toContain('raised as risk "DT-S-1": open, treatment undecided, no owner (rev 1); 2 of its evidence not on the risk')
    expect(l.lines.join(' ')).not.toContain('on none of its elements')
    expect(l.findings[0]!.risk).toMatchObject({ evidence_not_on_risk: 2, on_none_of_its_elements: false })

    // the risk carrying the finding's own exposure: only the element is not on it
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['exposure:c-1:x-2']) })]
    l = await listed()
    expect(l.lines.join(' ').replace(/\s+/g, ' ')).toContain('(rev 1); 1 of its evidence not on the risk')

    // a record pointing at a risk on none of its elements, as a hand edit could
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['element:z-1']) })]
    l = await listed()
    expect(l.lines.join(' ').replace(/\s+/g, ' ')).toContain('(rev 1); 2 of its evidence not on the risk; on none of its elements')
  })

  it('names the part of the finding a risk carries, on the exact key', async () => {
    const dir = modelDir()
    const id = await kept(['c-1'])
    exposureRows = [exposure('x-2', 'c-1')]
    edit(id, { exposure_ids: ['x-2'] })
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['exposure:c-1:x-2']) })]
    const text = flat((await adoptPrepare(dir, id)).data as Prepared)
    expect(text).toContain('Carries: exposure "exposure x-2" on "name c-1" [x-2].')
    expect(text).toContain('Not on this risk: element "name c-1" [c-1], so triage')
  })

  it('shows the id where the risk has no reference', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ riskId: ADOPT_ID, refId: null, evidence: keyed(['element:c-1']) })]
    const plan = (await adoptPrepare(dir, id)).data as Prepared
    expect(plan.ask).toBe(`[prompt: analyze-raise-adopt] Record "${ADOPT_ID}" for finding "${id}", linking nothing? Type yes or cancel.`)
    expect((await commit(dir, plan)).data).toMatchObject({ ref_id: ADOPT_ID })
    expect(entry(id)!.risk).toEqual({ id: ADOPT_ID, ref_id: ADOPT_ID })
  })

  it('names the open risks a finding whose recorded risk is gone may record instead', async () => {
    const dir = modelDir()
    const id = await kept()
    edit(id, { risk: { id: OTHER_ID, ref_id: 'DT-S-4' } })
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['element:c-1']) })]
    const r = await prepareRaw(dir, id)
    expect(codes(r)).toEqual(['risk_deleted'])
    expect(r.data).toMatchObject({ risk_id: OTHER_ID, ref_id: 'DT-S-4', risks: [{ risk_id: ADOPT_ID, ref_id: 'DT-S-1' }], more: 0 })
  })

  it('records nothing into a findings file that changed beside the commit: stale, never written', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['element:c-1']) })]
    const plan = (await adoptPrepare(dir, id)).data as Prepared
    let release!: () => void
    queryGate = new Promise<void>((resolve) => { release = resolve })
    const running = commit(dir, plan)
    await new Promise((r) => setTimeout(r, 20))
    edit(id, { status: 'withdrawn' })
    release()
    const r = await running
    expect(codes(r)).toEqual(['plan_stale'])
    expect(r.data).toMatchObject({ changed: ['finding'] })
    expect(entry(id)!.risk).toBeUndefined()
    expect(codes(await commit(dir, plan))).toEqual(['plan_stale'])
  })

  it('may be committed again after the record failed', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['element:c-1']) })]
    const plan = (await adoptPrepare(dir, id)).data as Prepared
    const folder = path.dirname(findingsFile())
    let release!: () => void
    queryGate = new Promise<void>((resolve) => { release = resolve })
    const running = commit(dir, plan)
    await new Promise((r) => setTimeout(r, 20))
    fs.chmodSync(folder, 0o500)
    release()
    let r: Awaited<typeof running>
    try {
      r = await running
    } finally {
      fs.chmodSync(folder, 0o755)
    }
    expect(codes(r)).toEqual(['write_failed'])
    expect(r.error).toContain('nothing was written')
    expect(entry(id)!.risk).toBeUndefined()
    queryGate = null
    const again = await commit(dir, plan)
    expect(again.success, again.error).toBe(true)
    expect(entry(id)!.risk).toEqual({ id: ADOPT_ID, ref_id: 'DT-S-1' })
  })

  it('records nothing when the risk changed since prepare', async () => {
    const dir = modelDir()
    const id = await kept()
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', evidence: keyed(['element:c-1']) })]
    const plan = (await adoptPrepare(dir, id)).data as Prepared
    rows = [riskRow({ riskId: ADOPT_ID, refId: 'DT-S-1', rev: 2, owner: 'someone else', evidence: keyed(['element:c-1']) })]
    const r = await commit(dir, plan)
    expect(codes(r)).toEqual(['plan_stale'])
    expect(entry(id)!.risk).toBeUndefined()
  })

  it('is what a raise whose finding could not record its risk points to', async () => {
    const dir = modelDir()
    const id = await kept()
    const plan = await prepare(dir, id)
    onCreate = () => {
      fs.rmSync(findingsFile())
      fs.mkdirSync(findingsFile())
    }
    const r = await commit(dir, plan)
    expect(r.warnings?.join(' ')).toContain(`record it with intent adopt and risk_id ${NEW_ID}, then link the rest with intent link.`)
  })
})
