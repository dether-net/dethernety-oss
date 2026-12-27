// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'

/** The list of a model's analyses while it loads, and while it refreshes. */

const store = vi.hoisted(() => ({ current: null as any }))
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => store.current }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('vuetify', () => ({ useDate: () => ({}) }))

import AnalysisDialog from '../AnalysisDialog.vue'

const answers: Array<(value: unknown[]) => void> = []
const open = () => mount(AnalysisDialog, {
  props: { modelId: 'model-1' },
  global: { renderStubDefaultSlot: true, stubs: { StateBlock: { props: ['title'], template: '<p class="none">{{ title }}</p>' } } },
  shallow: true,
})

beforeEach(() => {
  vi.useFakeTimers()
  answers.length = 0
  store.current = reactive({
    analyses: [],
    analysisClasses: [],
    error: '',
    loadingStates: { fetchingAnalyses: false },
    fetchAnalyses: vi.fn(() => {
      store.current.loadingStates.fetchingAnalyses = true
      return new Promise(resolve => answers.push(value => {
        store.current.loadingStates.fetchingAnalyses = false
        resolve(value)
      }))
    }),
  })
})
enableAutoUnmount(afterEach)
afterEach(() => vi.useRealTimers())

describe('a model with no analyses', () => {
  it('shows the placeholder on the first load only, not each time the list refreshes', async () => {
    const wrapper = open()
    const loading = () => wrapper.find('v-skeleton-loader, v-skeleton-loader-stub').exists()
    await flushPromises()
    expect(loading()).toBe(true)

    answers[0]([])
    await flushPromises()
    expect(loading()).toBe(false)
    expect(wrapper.find('.none').text()).toBe('No analyses on this model yet')

    await vi.advanceTimersByTimeAsync(5000)
    expect(store.current.fetchAnalyses).toHaveBeenCalledTimes(2)
    expect(store.current.loadingStates.fetchingAnalyses).toBe(true)
    expect(loading()).toBe(false)
    expect(wrapper.find('.none').exists()).toBe(true)
  })
})
