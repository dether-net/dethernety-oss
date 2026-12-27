// @vitest-environment happy-dom

/**
 * Coverage focus: the `seedSearch(text)` imperative entry point exposed via
 * `defineExpose`. Used by the host dialogs' "Suggest matches" link to seed
 * the picker's search box from the exposure / countermeasure name +
 * description. The rest of the inline picker (typed-input cascade) is
 * exercised indirectly via the same code paths.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type DOMWrapper } from '@vue/test-utils'
import { ref, nextTick } from 'vue'

interface MockCandidate {
  mitreId: string
  name: string
  description?: string | null
  tactic?: string | null
  kind: string
  matchType: string
  similarityScore: number | null
}

const matchTechniquesMock = vi.fn<(input: Record<string, unknown>) => Promise<void>>(async () => {})
const hydrateCatalogMock = vi.fn<(kind: string) => Promise<void>>(async () => {})

const storeState = {
  matchResults: new Map<string, MockCandidate[]>(),
  catalog: new Map<string, unknown[]>(),
  isCatalogReady: { ATTACK_TECHNIQUE: false, DEFEND_TECHNIQUE: false, ATTACK_MITIGATION: false } as Record<string, boolean>,
  isLoading: {} as Record<string, boolean>,
  vectorAvailable: true as boolean | null,
  vectorDisabledReason: null as string | null,
  matchError: '',
  matchTechniques: matchTechniquesMock,
  hydrateCatalog: hydrateCatalogMock,
}

vi.mock('@/stores/techniqueSuggestionsStore', () => ({
  useTechniqueSuggestionsStore: () => storeState,
}))

const recentRef = ref<unknown[]>([])
vi.mock('@/composables/useRecentTechniques', () => ({
  useRecentTechniques: () => ({ recent: recentRef, push: vi.fn(), clear: vi.fn() }),
}))

import TechniquePickerInline from '../TechniquePickerInline.vue'

const stubs = {
  'v-text-field': {
    template:
      '<div class="v-text-field-wrapper"><input class="v-text-field" :value="modelValue" :disabled="disabled" @focus="$emit(\'focus\')" @blur="$emit(\'blur\')" @keydown="$emit(\'keydown\', $event)" @input="$emit(\'update:modelValue\', $event.target.value)" /></div>',
    props: ['modelValue', 'disabled', 'label', 'density', 'hideDetails', 'placeholder', 'prependInnerIcon', 'clearable'],
    emits: ['focus', 'blur', 'keydown', 'update:modelValue'],
    methods: { focus() { (this as unknown as { $el: HTMLElement }).$el.querySelector('input')?.focus() } },
  },
  'v-menu': {
    template: '<div class="v-menu" v-if="modelValue"><slot /></div>',
    props: ['modelValue'],
  },
  'v-list': {
    template: '<div class="v-list" @mousedown="$emit(\'mousedown\')"><slot /></div>',
    emits: ['mousedown'],
  },
  'v-list-item': {
    template: '<div class="v-list-item"><slot name="prepend" /><slot /><slot name="append" /></div>',
  },
  'v-icon': { template: '<i class="v-icon"><slot /></i>' },
  'v-list-item-title': { template: '<div class="v-list-item-title"><slot /></div>' },
  'v-list-item-subtitle': { template: '<div class="v-list-item-subtitle"><slot /></div>' },
  'v-divider': { template: '<hr class="v-divider" />' },
  'v-skeleton-loader': { template: '<div class="v-skeleton-loader"></div>' },
  'v-btn': { template: '<button class="v-btn" @click="$emit(\'click\')"><slot /></button>', emits: ['click'] },
  'v-chip': { template: '<div class="v-chip"><slot /></div>' },
  TechniquePickerResults: { template: '<div class="picker-results"></div>', props: ['candidates', 'kind', 'boundMitreIds', 'emptyHint'] },
}

const baseProps = {
  kind: 'ATTACK_TECHNIQUE' as const,
  selectedMitreIds: [] as string[],
  modelId: 'model-1',
}

beforeEach(() => {
  matchTechniquesMock.mockReset().mockImplementation(async () => {})
  hydrateCatalogMock.mockReset().mockImplementation(async () => {})
  storeState.matchResults = new Map()
  storeState.catalog = new Map()
  storeState.isCatalogReady = { ATTACK_TECHNIQUE: false, DEFEND_TECHNIQUE: false, ATTACK_MITIGATION: false }
  storeState.isLoading = {}
  storeState.vectorAvailable = true
  storeState.vectorDisabledReason = null
  storeState.matchError = ''
  recentRef.value = []
})

afterEach(() => {
  vi.useRealTimers()
})

const mountPicker = (overrides: Partial<typeof baseProps> = {}) =>
  mount(TechniquePickerInline, { props: { ...baseProps, ...overrides }, global: { stubs } })

describe('TechniquePickerInline — seedSearch', () => {
  it('exposes seedSearch via defineExpose', () => {
    const wrapper = mountPicker()
    const exposed = wrapper.vm as unknown as { seedSearch?: (text: string) => Promise<void> }
    expect(typeof exposed.seedSearch).toBe('function')
  })

  it('sets the search query, opens the menu, hydrates the catalog, and fires the vector tier', async () => {
    const seededQuery = 'MTA-STS or DANE not configured for outbound delivery TLS downgrade'
    storeState.matchResults.set(`ATTACK_TECHNIQUE:${seededQuery}`, [
      {
        mitreId: 'T1557.001',
        name: 'LLMNR/NBT-NS Poisoning and SMB Relay',
        kind: 'ATTACK_TECHNIQUE',
        matchType: 'VECTOR_SIMILARITY',
        similarityScore: 0.76,
      },
    ])

    const wrapper = mountPicker()
    const exposed = wrapper.vm as unknown as { seedSearch: (text: string) => Promise<void> }
    await exposed.seedSearch(seededQuery)
    await nextTick()

    // The text field reflects the seeded query.
    const input = wrapper.find('.v-text-field').element as HTMLInputElement
    expect(input.value).toBe(seededQuery)
    // The dropdown is open.
    expect(wrapper.find('.v-menu').exists()).toBe(true)
    // The catalog was hydrated for the picker's kind.
    expect(hydrateCatalogMock).toHaveBeenCalledWith('ATTACK_TECHNIQUE')
    // The vector tier was invoked exactly once with the seeded query +
    // the wider topN budget (description-seeded queries need breadth
    // since the genuinely-relevant technique can rank below 3).
    expect(matchTechniquesMock).toHaveBeenCalledTimes(1)
    expect(matchTechniquesMock).toHaveBeenCalledWith({ kind: 'ATTACK_TECHNIQUE', query: seededQuery, topN: 10 })
  })

  it('idempotent re-click — re-firing with the same text fetches again', async () => {
    const seededQuery = 'phishing email malicious attachment with link to remote payload'
    const wrapper = mountPicker()
    const exposed = wrapper.vm as unknown as { seedSearch: (text: string) => Promise<void> }
    await exposed.seedSearch(seededQuery)
    await nextTick()
    await exposed.seedSearch(seededQuery)
    await nextTick()
    // Two invocations even though searchQuery didn't change between calls —
    // bypassing the watcher is the whole point of the direct fetch.
    expect(matchTechniquesMock).toHaveBeenCalledTimes(2)
  })

  it('no-op when text is empty or whitespace-only', async () => {
    const wrapper = mountPicker()
    const exposed = wrapper.vm as unknown as { seedSearch: (text: string) => Promise<void> }
    await exposed.seedSearch('')
    await exposed.seedSearch('   \n\t  ')
    await nextTick()
    expect(matchTechniquesMock).not.toHaveBeenCalled()
    expect(hydrateCatalogMock).not.toHaveBeenCalled()
  })

  it('no-op when the picker is disabled', async () => {
    const wrapper = mountPicker({ ...baseProps, ...{ disabled: true } } as typeof baseProps & { disabled: true })
    const exposed = wrapper.vm as unknown as { seedSearch: (text: string) => Promise<void> }
    await exposed.seedSearch('some valid query text exceeding the dialog threshold')
    await nextTick()
    expect(matchTechniquesMock).not.toHaveBeenCalled()
  })
})

interface PickerExposed {
  fetchVectorTier: (query: string, topN?: number) => Promise<void>
  vectorResults: MockCandidate[]
  searchQuery: string | null
}

const candidate = (mitreId: string): MockCandidate => ({
  mitreId, name: mitreId, kind: 'ATTACK_TECHNIQUE', matchType: 'VECTOR_SIMILARITY', similarityScore: 0.7,
})

// Stale-write-back guard (fetchVectorTier): a vector response whose query is no longer the
// live searchQuery must be dropped, so a slow older fetch can't clobber the newer query's rows.
// Fake timers keep the watcher's 300ms debounce from firing a second (dangling) fetch.
describe('TechniquePickerInline — vector write-back staleness guard', () => {
  it('drops a stale response after the query changed mid-flight', async () => {
    vi.useFakeTimers()
    storeState.matchResults.set('ATTACK_TECHNIQUE:aaaa', [candidate('T-old')])

    let resolveMatch: () => void = () => {}
    matchTechniquesMock.mockImplementationOnce(() => new Promise<void>(r => { resolveMatch = r }))

    const wrapper = mountPicker()
    const vm = wrapper.vm as unknown as PickerExposed

    vm.searchQuery = 'aaaa'
    await nextTick()                    // watcher clears vectorResults + schedules (frozen) debounce
    const p = vm.fetchVectorTier('aaaa') // in flight, awaiting matchTechniques
    vm.searchQuery = 'aaaab'            // query moved on before the response arrives
    await nextTick()
    resolveMatch()
    await p
    await nextTick()

    expect(vm.vectorResults).toEqual([]) // the stale 'aaaa' rows were NOT written back
  })

  it('writes the response when the query is still current', async () => {
    vi.useFakeTimers()
    storeState.matchResults.set('ATTACK_TECHNIQUE:aaaa', [candidate('T-cur')])
    matchTechniquesMock.mockResolvedValueOnce(undefined)

    const wrapper = mountPicker()
    const vm = wrapper.vm as unknown as PickerExposed

    vm.searchQuery = 'aaaa'
    await nextTick()                    // watcher clears vectorResults first
    await vm.fetchVectorTier('aaaa')

    expect(vm.vectorResults).toEqual([candidate('T-cur')])
  })
})

describe('TechniquePickerInline — error state', () => {
  it("draws Retry in the surface's text colour, not the default secondary", async () => {
    storeState.matchError = 'Connection failed'
    const wrapper = mountPicker()
    await wrapper.find('.v-text-field').trigger('focus')
    await nextTick()
    expect(wrapper.find('.retry-btn').attributes('color')).toBe('rgb(var(--v-theme-on-surface))')
  })
})

describe('focus back from the dialog that browses them all', () => {
  const back = async () => {
    const wrapper = mount(TechniquePickerInline, { props: baseProps, global: { stubs }, attachTo: document.body })
    ;(wrapper.vm as unknown as { takeFocusBack: () => void }).takeFocusBack()
    await nextTick()
    return wrapper
  }

  it('is on the search, with its list closed', async () => {
    const wrapper = await back()
    expect(document.activeElement).toBe(wrapper.find('input').element)
    expect(wrapper.find('.v-menu').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each([
    ['a click', (input: DOMWrapper<Element>) => input.trigger('click')],
    ['the down arrow', (input: DOMWrapper<Element>) => input.trigger('keydown', { key: 'ArrowDown' })],
    ['typing', (input: DOMWrapper<Element>) => input.setValue('a')],
  ])('opens the list again on %s', async (_how, act) => {
    const wrapper = await back()
    await act(wrapper.find('input'))
    expect(wrapper.find('.v-menu').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('Enter in the search', () => {
  const ENTRIES = [
    { mitreId: 'T1190', name: 'Exploit Public-Facing Application' },
    { mitreId: 'T1566', name: 'Phishing' },
  ]
  /** Types, presses the keys, and says what was picked. Enter must never reach the form around the search. */
  const enter = async (typed: string, ...before: string[]) => {
    storeState.catalog.set('ATTACK_TECHNIQUE', ENTRIES)
    const wrapper = mountPicker()
    const input = wrapper.find('input')
    await input.setValue(typed)
    for (const key of before) await input.trigger('keydown', { key })
    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    input.element.dispatchEvent(event)
    await nextTick()
    expect(event.defaultPrevented).toBe(true)
    return wrapper.emitted('commit-request')?.map(([picked]) => (picked as { mitreId: string }).mitreId)
  }

  it('picks the entry whose whole ID was typed', async () => {
    expect(await enter('t1190')).toEqual(['T1190'])
  })

  it('picks the highlighted entry', async () => {
    expect(await enter('phish', 'ArrowDown')).toEqual(['T1566'])
  })

  it('picks nothing for words with none highlighted, nor with the list closed', async () => {
    expect(await enter('phish')).toBeUndefined()
    expect(await enter('T1190', 'Escape')).toBeUndefined()
  })
})

it('gives the dialog what was typed, but not a description put in for its meaning', async () => {
  const wrapper = mountPicker()
  const asked = () => wrapper.emitted('picker:browse-open')!.map(([payload]) => (payload as { search: string }).search)
  await wrapper.find('input').setValue('phish')
  await wrapper.find('.browse-all-footer').trigger('click')
  await (wrapper.vm as unknown as { seedSearch: (text: string) => Promise<void> }).seedSearch('Mail that lures people to a page')
  await nextTick()
  await wrapper.find('.browse-all-footer').trigger('click')
  expect(asked()).toEqual(['phish', ''])
})
