// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

/** The techniques a countermeasure acts on: a line each, with what it does to it. */

vi.mock('@/stores/techniqueSuggestionsStore', () => ({
  useTechniqueSuggestionsStore: () => ({
    catalog: new Map([['ATTACK_TECHNIQUE', [{ mitreId: 'T1195', name: 'Supply Chain Compromise' }, { mitreId: 'T1203', name: 'Exploitation' }]]]),
  }),
}))
vi.mock('../TechniqueTab.vue', () => ({
  default: {
    name: 'TechniqueTab',
    props: ['modelValue', 'kind', 'modelId', 'description', 'chips'],
    emits: ['update:modelValue'],
    template: '<div><input><slot /></div>',
  },
}))
vi.mock('@/components/Dialogs/Mitre/MitreDialog.vue', () => ({
  default: { name: 'MitreDialog', props: ['kind', 'mitreId'], emits: ['close'], render: () => null },
}))

import TechniqueActsTab from '../TechniqueActsTab.vue'

const T1195 = { mitreId: 'T1195', actions: ['protectsAgainst'] }
const T1203 = { mitreId: 'T1203', actions: ['protectsAgainst', 'detects'] }
let wrapper: VueWrapper<any>
const show = (modelValue: unknown[], kind = 'ATTACK_TECHNIQUE') => {
  wrapper = mount(TechniqueActsTab, {
    props: { kind, modelId: 'm1', modelValue, 'onUpdate:modelValue': (v: unknown) => wrapper.setProps({ modelValue: v }) } as any,
    global: {
      stubs: {
        'v-select': { name: 'VSelect', props: ['items', 'modelValue'], emits: ['update:modelValue'], template: '<div />' },
        'v-btn': { template: '<button><slot /></button>' },
      },
    },
    attachTo: document.body,
  })
}
const selects = () => wrapper.findAllComponents({ name: 'VSelect' })
const value = () => wrapper.props('modelValue')
const items = (at = 0) => selects()[at].props('items') as any[]
afterEach(() => wrapper.unmount())

describe('the techniques acted on', () => {
  it('have a line each, not chips, by name and with what is done to them', () => {
    show([T1195, T1203])
    expect(wrapper.findComponent({ name: 'TechniqueTab' }).props()).toMatchObject({ chips: false, modelValue: ['T1195', 'T1203'] })
    expect(wrapper.findAll('.act-name').map(x => x.text())).toEqual(['T1195 Supply Chain Compromise', 'T1203 Exploitation'])
    expect(selects().map(x => x.props('modelValue'))).toEqual([['protectsAgainst'], ['protectsAgainst', 'detects']])
  })

  it('start as mitigated when picked, and leave the others as they were', async () => {
    show([T1195])
    wrapper.findComponent({ name: 'TechniqueTab' }).vm.$emit('update:modelValue', ['T1195', 'T1203'])
    await flushPromises()
    expect(value()).toEqual([T1195, { mitreId: 'T1203', actions: ['mitigates'] }])
  })

  it('keep what is done in one order, whichever was ticked first', async () => {
    show([T1195])
    selects()[0].vm.$emit('update:modelValue', ['detects', 'mitigates'])
    await flushPromises()
    expect(value()).toEqual([{ mitreId: 'T1195', actions: ['mitigates', 'detects'] }])
  })

  it('always have one thing done to them: the only one ticked cannot be unticked', () => {
    show([T1195, T1203])
    const locked = (at: number) => items(at).filter(x => x.props?.disabled).map(x => x.value)
    expect(locked(0)).toEqual(['protectsAgainst'])
    expect(locked(1)).toEqual([])
  })

  it('say what counts in coverage for ATT&CK only: ATLAS is not in it', () => {
    show([T1195])
    expect(items().filter(x => x.type === 'subheader').map(x => x.title))
      .toEqual(['Counts as prevention', 'Counts as detection', 'Not counted in coverage'])
    wrapper.unmount()
    show([{ mitreId: 'AML.T0051', actions: ['detects'] }], 'ATLAS_TECHNIQUE')
    expect(items().some(x => x.type === 'subheader')).toBe(false)
    expect(items()).toHaveLength(8)
  })

  it('are removed with focus to the line that takes their place, then to the search', async () => {
    show([T1195, T1203])
    await wrapper.findAll('.act-remove')[0].trigger('click')
    await flushPromises()
    expect(value()).toEqual([T1203])
    expect(document.activeElement).toBe(wrapper.find('.act-remove').element)
    await wrapper.find('.act-remove').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.find('input').element)
  })

  it('open in the MITRE dialog, with focus back after', async () => {
    show([T1195, T1203])
    await wrapper.findAll('.act-name')[1].trigger('click')
    const dialog = wrapper.findComponent({ name: 'MitreDialog' })
    expect(dialog.props()).toEqual({ kind: 'technique', mitreId: 'T1203' })
    dialog.vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.findAll('.act-name')[1].element)
  })
})
