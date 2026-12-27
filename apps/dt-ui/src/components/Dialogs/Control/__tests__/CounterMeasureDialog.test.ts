// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'

/**
 * The dialog of a countermeasure of one's own: the techniques it acts on and the MITRE entries it puts in place, a tab for
 * each kind, and what a save writes of them.
 */

const mocks = vi.hoisted(() => ({
  controls: { getCountermeasure: vi.fn(), createCountermeasure: vi.fn(), updateCountermeasure: vi.fn() },
  tech: { catalog: new Map<string, { mitreId: string, internalId: string }[]>(), hydrateCatalog: vi.fn() },
}))
vi.mock('@/stores/controlsStore', () => ({ useControlsStore: () => mocks.controls }))
vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({ modelId: 'm1' }) }))
vi.mock('@/stores/techniqueSuggestionsStore', () => ({ useTechniqueSuggestionsStore: () => mocks.tech }))

import CounterMeasureDialog from '../CounterMeasureDialog.vue'
import TechniqueActsTab from '@/components/Mitre/TechniquePicker/TechniqueActsTab.vue'
import TechniqueTab from '@/components/Mitre/TechniquePicker/TechniqueTab.vue'

const DETECTED = {
  action: 'detects', framework: 'ATTACK', technique: { id: 'int-t', mitreId: 'T1195', name: 'Supply Chain Compromise' }, justification: 'sees it',
}
const PROTECTED = {
  action: 'protectsAgainst', framework: 'ATLAS', technique: { id: 'int-at', mitreId: 'AML.T0010', name: 'AI Supply Chain' }, justification: null,
}
const EXISTING = {
  id: 'cm1', name: 'Tool allowlist', description: 'Only known tools', type: '', score: 5,
  mitigations: [{ id: 'int-m', attack_id: 'M1038' }],
  defendedTechniques: [],
  mitigationsAtlas: [{ id: 'int-a1', atlas_id: 'AML.M0011' }],
  actsOn: [DETECTED, PROTECTED],
}
const pass = { template: '<div><slot name="side" /><slot /></div>' }

const show = async (action: 'create' | 'update') => {
  const wrapper = shallowMount(CounterMeasureDialog, {
    props: { showDialog: true, controlId: 'c1', action, countermeasureId: action === 'update' ? 'cm1' : null },
    global: {
      stubs: {
        DialogBody: pass,
        'v-form': { template: '<form><slot /></form>', methods: { validate: async () => ({ valid: true }) } },
      },
    },
  })
  await flushPromises()
  return wrapper
}
type Shown = Awaited<ReturnType<typeof show>>
const tab = (w: Shown, kind: string) => w.findAllComponents(TechniqueTab).find(x => x.props('kind') === kind)!
const pick = async (w: Shown, kind: string, ids: string[]) => {
  tab(w, kind).vm.$emit('update:modelValue', ids)
  await flushPromises()
}
const save = async (w: Shown) => {
  await w.find('form').trigger('submit')
  await flushPromises()
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.tech.catalog.clear()
  mocks.tech.hydrateCatalog.mockImplementation(async (kind: string) => {
    if (kind === 'ATLAS_MITIGATION') {
      mocks.tech.catalog.set(kind, [{ mitreId: 'AML.M0011', internalId: 'int-a1' }, { mitreId: 'AML.M0014', internalId: 'int-a2' }])
    }
  })
  mocks.controls.getCountermeasure.mockResolvedValue(EXISTING)
  mocks.controls.createCountermeasure.mockResolvedValue({ id: 'new' })
  mocks.controls.updateCountermeasure.mockResolvedValue({ id: 'cm1' })
})

describe('the MITRE entries', () => {
  it('are picked in a tab for each kind, with the ones it has', async () => {
    const w = await show('update')
    expect(w.findAllComponents(TechniqueTab).map(x => [x.props('kind'), x.props('modelValue')])).toEqual([
      ['ATTACK_MITIGATION', ['M1038']],
      ['DEFEND_TECHNIQUE', []],
      ['ATLAS_MITIGATION', ['AML.M0011']],
    ])
  })

  it('are written as the full list of the kind that changed', async () => {
    const w = await show('update')
    await pick(w, 'ATLAS_MITIGATION', ['AML.M0011', 'AML.M0014'])
    await save(w)
    const { countermeasure } = mocks.controls.updateCountermeasure.mock.calls[0][0]
    expect(countermeasure.mitigationsAtlas).toEqual([{ id: 'int-a1' }, { id: 'int-a2' }])
    expect(countermeasure.mitigations).toEqual(EXISTING.mitigations)
    expect(mocks.tech.hydrateCatalog.mock.calls).toEqual([['ATLAS_MITIGATION']])
  })

  it('go with a new countermeasure', async () => {
    const w = await show('create')
    await pick(w, 'ATLAS_MITIGATION', ['AML.M0014'])
    await save(w)
    expect(mocks.controls.createCountermeasure.mock.calls[0][0].countermeasure.mitigationsAtlas).toEqual([{ id: 'int-a2' }])
  })

  it('stop the save, with a message, when the MITRE data could not be read', async () => {
    mocks.tech.hydrateCatalog.mockResolvedValue(undefined)
    const w = await show('update')
    await pick(w, 'ATLAS_MITIGATION', [])
    await pick(w, 'ATTACK_MITIGATION', ['M1038', 'M1042'])
    await save(w)
    expect(mocks.controls.updateCountermeasure).not.toHaveBeenCalled()
    expect((w.vm as any).snackBar).toMatchObject({ show: true, color: 'warning' })
  })
})

describe('the techniques it acts on', () => {
  const acts = (w: Shown, kind: string) => w.findAllComponents(TechniqueActsTab).find(x => x.props('kind') === kind)!
  const saved = () => mocks.controls.updateCountermeasure.mock.calls[0][0].countermeasure.actsOn

  it('are shown in a tab for each framework', async () => {
    const w = await show('update')
    expect(w.findAllComponents(TechniqueActsTab).map(x => [x.props('kind'), x.props('modelValue')])).toEqual([
      ['ATTACK_TECHNIQUE', [{ mitreId: 'T1195', actions: ['detects'] }]],
      ['ATLAS_TECHNIQUE', [{ mitreId: 'AML.T0010', actions: ['protectsAgainst'] }]],
    ])
  })

  it('are written as one link for each thing done, and those of the other framework stay', async () => {
    const w = await show('update')
    acts(w, 'ATTACK_TECHNIQUE').vm.$emit('update:modelValue', [{ mitreId: 'T1195', actions: ['mitigates', 'detects'] }])
    await flushPromises()
    await save(w)
    expect(saved()).toEqual([
      PROTECTED,
      { action: 'mitigates', framework: 'ATTACK', technique: { id: 'int-t', mitreId: 'T1195', name: '' } },
      { action: 'detects', framework: 'ATTACK', technique: { id: 'int-t', mitreId: 'T1195', name: '' } },
    ])
    // The one it was read with needs no catalog: it may have left it since.
    expect(mocks.tech.hydrateCatalog).not.toHaveBeenCalled()
  })

  it('stop the save when a new one is not in the MITRE data', async () => {
    const w = await show('update')
    acts(w, 'ATLAS_TECHNIQUE').vm.$emit('update:modelValue', [{ mitreId: 'AML.T0051', actions: ['mitigates'] }])
    await flushPromises()
    await save(w)
    expect(mocks.tech.hydrateCatalog.mock.calls).toEqual([['ATLAS_TECHNIQUE']])
    expect(mocks.controls.updateCountermeasure).not.toHaveBeenCalled()
  })
})

it('does not store a link that was taken back after a save that failed', async () => {
  const w = await show('update')
  const acts = w.findAllComponents(TechniqueActsTab)[0]
  mocks.controls.updateCountermeasure.mockResolvedValueOnce(null)
  await pick(w, 'ATLAS_MITIGATION', ['AML.M0011', 'AML.M0014'])
  acts.vm.$emit('update:modelValue', [{ mitreId: 'T1195', actions: ['mitigates'] }])
  await flushPromises()
  await save(w)
  await pick(w, 'ATLAS_MITIGATION', ['AML.M0011'])
  acts.vm.$emit('update:modelValue', [{ mitreId: 'T1195', actions: ['detects'] }])
  ;(w.vm as any).countermeasure.description = 'Only signed tools'
  await flushPromises()
  await save(w)
  expect(mocks.controls.updateCountermeasure.mock.calls[1][0].countermeasure).toMatchObject({
    description: 'Only signed tools', mitigationsAtlas: EXISTING.mitigationsAtlas, actsOn: EXISTING.actsOn,
  })
})

it('saves another change without reading the MITRE data: its tabs need not have been opened', async () => {
  const w = await show('update')
  ;(w.vm as any).countermeasure.name = 'Tool allowlist, signed'
  await save(w)
  expect(mocks.tech.hydrateCatalog).not.toHaveBeenCalled()
  expect(mocks.controls.updateCountermeasure.mock.calls[0][0].countermeasure).toMatchObject({
    name: 'Tool allowlist, signed', mitigations: EXISTING.mitigations, mitigationsAtlas: EXISTING.mitigationsAtlas,
  })
})
