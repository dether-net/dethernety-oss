// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The dialog of a MITRE entry: what it says of one, going through its related entries and back, the link to its page,
 * and what it shows while an entry is read or could not be.
 */

const { store } = vi.hoisted(() => ({
  store: {
    getMitreAttackTechnique: vi.fn(), getMitreAttackMitigation: vi.fn(), getMitreDefendTechnique: vi.fn(),
    getMitreAtlasTechnique: vi.fn(), getMitreAtlasMitigation: vi.fn(),
  },
}))
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => store }))

import MitreDialog from '../MitreDialog.vue'
import type { MitreEntryKind } from '@/utils/mitreEntry'

const TECHNIQUE = {
  attack_id: 'T1552.005',
  name: 'Cloud Instance Metadata API',
  description: 'Reads the API.(Citation: Vendor)  Uses:  * One * Two',
  tactics: [{ name: 'Credential Access' }],
  parentTechnique: [{ attack_id: 'T1552', name: 'Unsecured Credentials' }],
  subTechniques: [],
  mitigations: [{ attack_id: 'M1037', name: 'Filter Network Traffic' }, { attack_id: 'M1035', name: 'Limit Access' }],
}
const MITIGATION = {
  attack_id: 'M1035', name: 'Limit Access', description: 'Limit it.', attackTechniqueMitigated: [{ attack_id: 'T1552.005', name: TECHNIQUE.name }],
}
const DEFEND = {
  d3fendId: 'D3-MENCR', name: 'Message Encryption', description: 'Encrypts a message.', uri: 'http://d3fend.mitre.org/ontologies/d3fend.owl#MessageEncryption',
  tactics: [{ name: 'Harden' }], parentTechnique: [], subTechniques: [],
}
const ATLAS = {
  atlas_id: 'AML.T0010.005', name: 'AI Agent Tool', description: 'Poisons a tool.', tactics: [{ name: 'Initial Access' }],
  parentTechnique: [{ atlas_id: 'AML.T0010', name: 'AI Supply Chain Compromise' }], subTechniques: [],
  mitigations: [{ atlas_id: 'AML.M0014', name: 'Verify AI Artifacts' }], attackTechniques: [{ attack_id: 'T1195', name: 'Supply Chain Compromise' }],
}
const ATLAS_MITIGATION = {
  atlas_id: 'AML.M0014', name: 'Verify AI Artifacts', description: 'Check them.',
  techniquesMitigated: [{ atlas_id: 'AML.T0010', name: 'AI Supply Chain Compromise' }, { atlas_id: 'AML.T0010.005', name: 'AI Agent Tool' }],
}

let wrapper: VueWrapper
const show = async (kind: MitreEntryKind = 'technique', mitreId = 'T1552.005') => {
  wrapper = mount(MitreDialog, {
    props: { kind, mitreId },
    global: { components: vuetifyStubs, stubs: { 'v-dialog': { template: '<div><slot /></div>' } } },
    attachTo: document.body,
  })
  await flushPromises()
}
const title = () => wrapper.find('.dialog-banner-title').text()
const link = (text: string) => wrapper.findAll('button.name-link').find(b => b.text().startsWith(text))!
const page = () => wrapper.find('.mitre-page')
const follow = async (text: string) => {
  await link(text).trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.resetAllMocks()
  store.getMitreAttackTechnique.mockResolvedValue(TECHNIQUE)
  store.getMitreAttackMitigation.mockResolvedValue(MITIGATION)
  store.getMitreDefendTechnique.mockResolvedValue(DEFEND)
  store.getMitreAtlasTechnique.mockResolvedValue(ATLAS)
  store.getMitreAtlasMitigation.mockResolvedValue(ATLAS_MITIGATION)
})
afterEach(() => wrapper.unmount())

describe('an entry', () => {
  it('has its id and name as the title, what it is, its description in paragraphs and lists, and what it is related to', async () => {
    await show()
    expect(title()).toBe('T1552.005 Cloud Instance Metadata API')
    expect(wrapper.find('.mitre-facts').text()).toBe('MITRE ATT&CK sub-technique · Tactic: Credential Access')
    expect(wrapper.findAll('.mitre-main .mitre-description > p').map(p => p.text())).toEqual(['Reads the API.', 'Uses:'])
    expect(wrapper.findAll('.mitre-main li').map(li => li.text())).toEqual(['One', 'Two'])
    expect(wrapper.findAll('.mitre-related h3').map(x => x.text())).toEqual(['Part of', 'Mitigations'])
    expect(wrapper.findAll('.name-link').map(x => x.text())).toEqual(['T1552 Unsecured Credentials', 'M1035 Limit Access', 'M1037 Filter Network Traffic'])
  })

  it.each([
    ['technique', 'T1552.005', 'https://attack.mitre.org/techniques/T1552/005', 'Open on attack.mitre.org'],
    ['mitigation', 'M1035', 'https://attack.mitre.org/mitigations/M1035', 'Open on attack.mitre.org'],
    ['defend', 'D3-MENCR', 'https://d3fend.mitre.org/technique/d3f:MessageEncryption/', 'Open on d3fend.mitre.org'],
    ['atlas-technique', 'AML.T0010.005', 'https://atlas.mitre.org/techniques/AML.T0010.005', 'Open on atlas.mitre.org'],
    ['atlas-mitigation', 'AML.M0014', 'https://atlas.mitre.org/mitigations/AML.M0014', 'Open on atlas.mitre.org'],
  ] as const)('of the kind %s links to its page in a new tab', async (kind, id, href, text) => {
    await show(kind, id)
    expect(page().attributes()).toMatchObject({ href, target: '_blank', rel: 'noopener noreferrer' })
    expect(page().text()).toBe(text)
  })

  it('of ATLAS names its mitigations and the ATT&CK techniques it cites, each opening in place', async () => {
    await show('atlas-technique', 'AML.T0010.005')
    expect(wrapper.find('.mitre-facts').text()).toBe('MITRE ATLAS sub-technique · Tactic: Initial Access')
    expect(wrapper.findAll('.mitre-related h3').map(x => x.text())).toEqual(['Part of', 'Mitigations', 'Related ATT&CK techniques'])
    await follow('AML.M0014')
    expect(title()).toBe('AML.M0014 Verify AI Artifacts')
    expect(wrapper.find('.mitre-related h3').text()).toBe('Works against 2 techniques')
    await wrapper.find('.mitre-back').trigger('click')
    await flushPromises()
    await follow('T1195')
    expect(store.getMitreAttackTechnique).toHaveBeenCalledWith({ attackId: 'T1195' })
  })

  it('says when no description or related entry is recorded', async () => {
    store.getMitreDefendTechnique.mockResolvedValue({ ...DEFEND, description: '' })
    await show('defend', 'D3-MENCR')
    expect(wrapper.text()).toContain('No description is recorded.')
    expect(wrapper.text()).toContain('No related entries are recorded.')
  })
})

it('leaves out the root of the D3FEND techniques, which has no id', async () => {
  store.getMitreDefendTechnique.mockResolvedValue({
    ...DEFEND, parentTechnique: [{ d3fendId: null, name: 'Defensive Technique' }], subTechniques: [{ d3fendId: 'D3-FH', name: 'File Hashing' }],
  })
  await show('defend', 'D3-FA')
  expect(wrapper.findAll('.name-link').map(x => x.text())).toEqual(['D3-FH File Hashing'])
})

describe('a related entry', () => {
  it('opens in the same dialog with focus in it, and Back returns to the one before', async () => {
    await show()
    expect(wrapper.find('.mitre-back').exists()).toBe(false)
    await follow('M1035')
    expect(store.getMitreAttackMitigation).toHaveBeenCalledWith({ attackId: 'M1035' })
    expect(title()).toBe('M1035 Limit Access')
    expect(wrapper.find('.mitre-related h3').text()).toBe('Works against 1 technique')
    expect(document.activeElement).toBe(wrapper.find('.mitre-body').element)
    expect(wrapper.find('.mitre-back').text()).toBe('Back to T1552.005')
    await wrapper.find('.mitre-back').trigger('click')
    await flushPromises()
    expect(title()).toBe('T1552.005 Cloud Instance Metadata API')
    expect(wrapper.find('.mitre-back').exists()).toBe(false)
  })

  it('is not replaced by a slower read of the entry left', async () => {
    await show()
    let finish: (value: unknown) => void = () => undefined
    store.getMitreAttackMitigation.mockReturnValue(new Promise(resolve => { finish = resolve }))
    await follow('M1035')
    expect(wrapper.find('.mitre-loading').exists()).toBe(true)
    await wrapper.find('.mitre-back').trigger('click')
    await flushPromises()
    finish(MITIGATION)
    await flushPromises()
    expect(title()).toBe('T1552.005 Cloud Instance Metadata API')
    expect(wrapper.find('.mitre-facts').text()).toContain('sub-technique')
  })
})

it.each([
  ['is not in the data', () => Promise.resolve(null)],
  ['could not be read', () => Promise.reject(new Error('down'))],
])('says so when an entry %s, still links to its page, and tries again', async (_, answer) => {
  store.getMitreAttackTechnique.mockImplementationOnce(answer)
  await show()
  expect(wrapper.find('.mitre-failed').text()).toContain('Could not read T1552.005')
  expect(page().attributes('href')).toBe('https://attack.mitre.org/techniques/T1552/005')
  await wrapper.find('.mitre-failed button, .mitre-failed v-btn').trigger('click')
  await flushPromises()
  expect(wrapper.find('.mitre-failed').exists()).toBe(false)
  expect(title()).toBe('T1552.005 Cloud Instance Metadata API')
  expect(document.activeElement).toBe(wrapper.find('.mitre-body').element)
})
