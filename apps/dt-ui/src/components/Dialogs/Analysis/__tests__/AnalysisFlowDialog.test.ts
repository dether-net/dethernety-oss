// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

const SINGLE = { question: 'How long?', answer_type: 'single', options: ['Quick', 'Normal'] }
const SEVERAL = { question: 'Which ones?', answer_type: 'multiple', options: ['Internet', 'DMZ', 'Office'] }
const WORDS = { question: 'Why?', answer_type: 'text' }

let status: Record<string, unknown>
let stream: { next: (data: unknown) => void, error: (err: unknown) => void }
const unsubscribe = vi.fn()
const asks = (value: unknown) => ({ status: 'interrupted', interrupts: { default: [{ id: 'i-1', value }] } })
const store = {
  error: '',
  analyses: [{ id: 'a-1', name: 'Attack paths' }],
  findAnalysis: vi.fn(async (_args: unknown): Promise<unknown> => ({ id: 'a-1', name: 'Attack paths', status })),
  getAnalysisValues: vi.fn(async (_args: unknown): Promise<unknown> => [{ content: 'first' }, { content: 'second' }]),
  subscribeToStream: vi.fn(() => ({ subscribe: (observer: typeof stream) => { stream = observer; return { unsubscribe } } })),
  resumeAnalysis: vi.fn(async (_args: unknown) => 's-1'),
  runAnalysis: vi.fn(async (_args: unknown) => 's-1'),
}
vi.mock('@/stores/analysisStore', () => ({ useAnalysisStore: () => store }))

import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
import AnalysisFlowDialog from '../AnalysisFlowDialog.vue'

const VTextarea = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('textarea', {
    value: props.modelValue,
    onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLTextAreaElement).value),
  }),
})
const VRadioGroup = defineComponent({
  emits: ['update:modelValue'],
  setup: (_, { slots }) => () => h('div', { class: 'radios' }, slots.default?.()),
})
const VCheckboxBtn = defineComponent({
  props: { modelValue: Array, value: String },
  emits: ['update:modelValue'],
  setup: props => () => h('span', { class: 'check' }, props.value),
})

let wrapper: VueWrapper
const open = async (first: Record<string, unknown>) => {
  status = first
  wrapper = mount(AnalysisFlowDialog, {
    props: { analysisId: 'a-1', show: true },
    global: { components: { VTextarea, VRadioGroup, VCheckboxBtn } },
  })
  await flushPromises()
}
const wait = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  await flushPromises()
}
const foot = () => wrapper.findComponent(DialogFoot)
const state = () => wrapper.find('.run-state').text()
const shown = () => wrapper.findAll('.run-message').map(message => message.text())
const main = async () => {
  foot().vm.$emit('main')
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  store.error = ''
})
afterEach(() => {
  wrapper.unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('while the analysis works', () => {
  it('names it, says so, and lists its messages with the newest first', async () => {
    await open({ status: 'busy' })
    expect(wrapper.findComponent(DialogBanner).props('title')).toBe('Analysis: Attack paths')
    expect(state()).toBe('Working')
    expect(shown()).toEqual(['second', 'first'])
    expect(foot().props()).toMatchObject({ cancelLabel: 'Close', mainLabel: '', hint: 'You can close this: the analysis goes on' })

    await wait(1000)
    stream.next({ data: { streamResponse: { content: 'third' } } })
    stream.next({ data: { streamResponse: { content: 'third' } } })
    await flushPromises()
    expect(shown()).toEqual(['third', 'second', 'first'])
  })

  it('puts the stored messages before those that came while they were read', async () => {
    let read!: (value: unknown) => void
    store.getAnalysisValues.mockResolvedValueOnce([]).mockReturnValueOnce(new Promise(resolve => { read = resolve }))
    await open({ status: 'busy' })
    await wait(1000)
    stream.next({ data: { streamResponse: { content: 'second' } } })
    stream.next({ data: { streamResponse: { content: 'third' } } })
    read([{ content: 'first' }, { content: 'second' }])
    await flushPromises()
    expect(shown()).toEqual(['third', 'second', 'first'])
  })

  it('opens the results when the run is over', async () => {
    await open({ status: 'busy' })
    status = { status: 'idle' }
    await wait(1000)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(push).toHaveBeenCalledWith({ path: '/analysisresults', query: { id: 'a-1' } })
  })

  it('does not take a run that was only just started for one that is over', async () => {
    await open({ status: 'idle' })
    expect(push).not.toHaveBeenCalled()
    expect(state()).toBe('Working')
    status = { status: 'busy' }
    await wait(1000)
    expect(push).not.toHaveBeenCalled()
  })

  it('goes on after a read that failed', async () => {
    await open({ status: 'busy' })
    store.findAnalysis.mockRejectedValueOnce(new Error('offline'))
    await wait(1000)
    expect(state()).toBe('Working')
    status = asks(WORDS)
    await wait(5000)
    expect(state()).toContain('Paused')
  })

  it('says when new messages cannot come', async () => {
    await open({ status: 'busy' })
    await wait(1000)
    stream.error(new Error('gone'))
    await flushPromises()
    expect(foot().props('error')).toBe('New messages cannot be shown now.')
  })

  it('reads nothing more, and opens nothing, once it is closed', async () => {
    await open({ status: 'busy' })
    await wait(1000)
    let answer!: (value: unknown) => void
    store.findAnalysis.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    await wait(5000)
    foot().vm.$emit('cancel')
    await wrapper.setProps({ show: false, analysisId: undefined })
    const reads = store.findAnalysis.mock.calls.length
    answer({ id: 'a-1', status: { status: 'idle' } })
    await wait(20_000)
    expect(store.findAnalysis).toHaveBeenCalledTimes(reads)
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
  })
})

describe('when the analysis asks', () => {
  it('shows the question above the messages, and sends no empty answer', async () => {
    await open(asks(SINGLE))
    expect(state()).toBe('Paused: the analysis has a question for you')
    expect(wrapper.find('.run-question-text').text()).toBe('How long?')
    expect(shown()).toEqual(['second', 'first'])
    expect(foot().props()).toMatchObject({
      cancelLabel: 'Answer later', mainLabel: 'Send answer', mainDisabled: true, hint: 'Answer the question to go on',
    })
    await main()
    expect(store.resumeAnalysis).not.toHaveBeenCalled()
  })

  it('sends one choice, and follows the run again', async () => {
    await open(asks(SINGLE))
    wrapper.findComponent(VRadioGroup).vm.$emit('update:modelValue', 'Normal')
    await flushPromises()
    expect(foot().props()).toMatchObject({ mainDisabled: false, hint: '' })
    await main()
    expect(store.resumeAnalysis).toHaveBeenCalledWith({ analysisId: 'a-1', userInput: 'Normal' })
    expect(state()).toBe('Working')

    status = asks(WORDS)
    await wait(1000)
    expect(wrapper.find('.run-question-text').text()).toBe('Why?')
    expect(wrapper.find('textarea').element.value).toBe('')
  })

  it('misses no message that comes while the answer is being sent, or right after', async () => {
    await open(asks(WORDS))
    await wait(1000)
    let resumed!: (value: string) => void
    store.resumeAnalysis.mockReturnValueOnce(new Promise(resolve => { resumed = resolve }))
    await wrapper.find('textarea').setValue('Because')
    await main()
    stream.next({ data: { streamResponse: { content: 'third' } } })
    resumed('s-1')
    await flushPromises()
    expect(shown()).toEqual(['third', 'second', 'first'])
    expect(unsubscribe).not.toHaveBeenCalled()
    expect(store.subscribeToStream).toHaveBeenCalledTimes(1)
  })

  it('sends several choices in the order of the list', async () => {
    await open(asks(SEVERAL))
    wrapper.findComponent(VCheckboxBtn).vm.$emit('update:modelValue', ['Office', 'Internet'])
    await main()
    expect(store.resumeAnalysis).toHaveBeenCalledWith({ analysisId: 'a-1', userInput: 'Internet, Office' })
  })

  it('selects all and clears', async () => {
    await open(asks(SEVERAL))
    const [all, clear] = wrapper.findAll('.run-link')
    await all.trigger('click')
    expect(wrapper.findComponent(VCheckboxBtn).props('modelValue')).toEqual(SEVERAL.options)
    await clear.trigger('click')
    expect(foot().props('mainDisabled')).toBe(true)
  })

  it('keeps a begun answer through a refresh, and when it is closed and opened again', async () => {
    await open(asks(WORDS))
    await wrapper.find('textarea').setValue('Because')
    await wait(6000)
    expect(wrapper.find('textarea').element.value).toBe('Because')

    await wrapper.setProps({ show: false, analysisId: undefined })
    await wrapper.setProps({ show: true, analysisId: 'a-1' })
    await flushPromises()
    expect(wrapper.find('textarea').element.value).toBe('Because')
  })

  it('starts empty when the same question comes again after an answer', async () => {
    await open(asks(WORDS))
    await wrapper.find('textarea').setValue('Because')
    await main()
    await wait(1000)
    expect(wrapper.find('textarea').element.value).toBe('')
  })

  it('says why when the answer could not be sent, keeps it, and reads on', async () => {
    await open(asks(WORDS))
    await wrapper.find('textarea').setValue('Because')
    store.resumeAnalysis.mockImplementationOnce(async () => {
      store.error = 'Failed to resume analysis. Please try again.'
      throw new Error('offline')
    })
    await main()
    expect(foot().props()).toMatchObject({ error: 'Failed to resume analysis. Please try again.', saving: false, mainDisabled: false })
    expect(wrapper.find('textarea').element.value).toBe('Because')
    const reads = store.findAnalysis.mock.calls.length
    await wait(1000)
    expect(store.findAnalysis.mock.calls.length).toBeGreaterThan(reads)
  })

  it('leaves for the results page when the module asks in its own workspace', async () => {
    await open(asks({ type: 'scope_review' }))
    expect(push).toHaveBeenCalledWith({ path: '/analysisresults', query: { id: 'a-1' } })
  })
})

describe('when the analysis failed', () => {
  it('says why, and runs it again', async () => {
    await open({ status: 'error', metadata: { error: 'no answer in time' } })
    expect(state()).toBe('Failed: no answer in time')
    expect(foot().props()).toMatchObject({ cancelLabel: 'Close', mainLabel: 'Retry' })
    await main()
    expect(store.runAnalysis).toHaveBeenCalledWith({ analysisId: 'a-1' })
    expect(state()).toBe('Working')
    expect(shown()).toEqual([])
  })

  // The server deletes the old session and makes an empty one before it starts the run, and the empty one reads "idle".
  it('stays as it was when it could not be started again', async () => {
    await open({ status: 'error', metadata: { error: 'no answer in time' } })
    await wait(1000)
    store.runAnalysis.mockImplementationOnce(async () => {
      store.error = 'Failed to run analysis. Please try again.'
      status = { status: 'idle' }
      throw new Error('Internal server error')
    })
    await main()
    await wait(10_000)
    expect(push).not.toHaveBeenCalled()
    expect(state()).toBe('Failed: no answer in time')
    expect(shown()).toEqual(['second', 'first'])
    expect(foot().props()).toMatchObject({ error: 'Failed to run analysis. Please try again.', mainLabel: 'Retry', saving: false })
  })

  it('leaves the messages of the next analysis alone when it ends late', async () => {
    await open({ status: 'error' })
    let started!: (value: string) => void
    store.runAnalysis.mockReturnValueOnce(new Promise(resolve => { started = resolve }))
    await main()
    await wrapper.setProps({ show: false, analysisId: undefined })
    await wrapper.setProps({ show: true, analysisId: 'a-2' })
    await flushPromises()
    started('s-1')
    await flushPromises()
    expect(shown()).toEqual(['second', 'first'])
  })

  it('does not say it twice without a reason', async () => {
    await open({ status: 'failed' })
    expect(state()).toBe('Analysis failed. Retry, or check the logs for details.')
  })
})
