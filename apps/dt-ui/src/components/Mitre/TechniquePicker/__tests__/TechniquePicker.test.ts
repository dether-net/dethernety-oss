// @vitest-environment happy-dom

/**
 * Coverage focus: the TechniquePicker wrapper forwards the imperative
 * `seedSearch(text)` call to its inner TechniquePickerInline ref.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('@/stores/techniqueSuggestionsStore', () => ({
  useTechniqueSuggestionsStore: () => ({
    catalog: new Map(),
    isCatalogReady: { ATTACK_TECHNIQUE: false, DEFEND_TECHNIQUE: false, ATTACK_MITIGATION: false },
    matchResults: new Map(),
    isLoading: {},
    vectorAvailable: null,
    vectorDisabledReason: null,
    matchError: '',
    matchTechniques: vi.fn(),
    hydrateCatalog: vi.fn(),
  }),
}))

vi.mock('@/composables/useRecentTechniques', () => ({
  useRecentTechniques: () => ({ recent: ref([]), push: vi.fn(), clear: vi.fn() }),
}))

const focusSpy = vi.fn()
const inlineSeedSpy = vi.fn<(text: string) => Promise<void>>(async () => {})

vi.mock('../TechniquePickerInline.vue', () => ({
  default: {
    name: 'TechniquePickerInline',
    template: '<div class="picker-inline-stub" />',
    props: ['kind', 'selectedMitreIds', 'modelId', 'disabled', 'label'],
    emits: ['commit-request', 'picker:focus', 'picker:blur', 'picker:browse-open'],
    setup(_: unknown, { expose }: { expose: (api: Record<string, unknown>) => void }) {
      expose({ seedSearch: inlineSeedSpy, takeFocusBack: focusSpy })
      return {}
    },
  },
}))

vi.mock('../TechniquePickerChips.vue', () => ({
  default: { name: 'TechniquePickerChips', template: '<div />', props: ['mitreIds', 'kind', 'nameById', 'disabled'] },
}))

vi.mock('../TechniqueChooserDialog.vue', () => ({
  default: {
    name: 'TechniqueChooserDialog',
    template: '<div />',
    props: ['kind', 'initialSearch', 'selectedMitreIds', 'returnFocus'],
    emits: ['close', 'commit-request', 'remove-request'],
  },
}))

import TechniquePicker from '../TechniquePicker.vue'

const baseProps = {
  modelValue: [] as string[],
  kind: 'ATTACK_TECHNIQUE' as const,
  modelId: 'model-1',
}

beforeEach(() => {
  inlineSeedSpy.mockReset().mockImplementation(async () => {})
})

describe('TechniquePicker — seedSearch wrapper', () => {
  it('exposes seedSearch via defineExpose', () => {
    const wrapper = mount(TechniquePicker, { props: baseProps })
    const exposed = wrapper.vm as unknown as { seedSearch?: (text: string) => Promise<void> }
    expect(typeof exposed.seedSearch).toBe('function')
  })

  it('forwards seedSearch(text) to the inner TechniquePickerInline ref', async () => {
    const wrapper = mount(TechniquePicker, { props: baseProps })
    const exposed = wrapper.vm as unknown as { seedSearch: (text: string) => Promise<void> }
    await exposed.seedSearch('phishing email with malicious attachment')
    expect(inlineSeedSpy).toHaveBeenCalledTimes(1)
    expect(inlineSeedSpy).toHaveBeenCalledWith('phishing email with malicious attachment')
  })
})

describe('TechniquePicker — the dialog with all entries', () => {
  it('opens on the typed text, stays open as entries are added, and gives focus back to the search once closed', async () => {
    const wrapper = mount(TechniquePicker, { props: baseProps })
    const chooser = () => wrapper.findComponent({ name: 'TechniqueChooserDialog' })
    expect(chooser().exists()).toBe(false)
    wrapper.findComponent({ name: 'TechniquePickerInline' }).vm.$emit('picker:browse-open', { search: 'phish' })
    await flushPromises()
    expect(chooser().props()).toMatchObject({ kind: 'ATTACK_TECHNIQUE', initialSearch: 'phish', selectedMitreIds: [] })
    chooser().vm.$emit('commit-request', { mitreId: 'T1566', name: 'Phishing', tactic: 'Initial Access' })
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')).toEqual([[['T1566']]])
    expect(chooser().exists()).toBe(true)
    await wrapper.setProps({ modelValue: ['T1566', 'T1003'] })
    chooser().vm.$emit('remove-request', 'T1566')
    expect(wrapper.emitted('update:modelValue')!.at(-1)).toEqual([['T1003']])
    chooser().vm.$emit('close')
    await flushPromises()
    expect(chooser().exists()).toBe(false)
    expect(focusSpy).toHaveBeenCalledOnce()
  })
})
