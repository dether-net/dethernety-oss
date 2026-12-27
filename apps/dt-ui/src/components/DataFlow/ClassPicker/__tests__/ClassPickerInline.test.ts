// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

interface Candidate {
  classId: string
  className: string
  classCategory?: string
  moduleName: string
  matchType: string
}

const matchClasses = vi.fn<(input: Record<string, unknown>) => Promise<void>>()
const storeState = {
  matchResults: new Map<string, Candidate[]>(),
  vectorAvailable: null as boolean | null,
  matchError: '',
  matchClasses,
}
vi.mock('@/stores/classSuggestionsStore', () => ({ useClassSuggestionsStore: () => storeState }))

const recent = ref<{ classId: string, className: string, classCategory?: string, moduleName?: string }[]>([])
vi.mock('@/composables/useRecentClasses', () => ({ useRecentClasses: () => ({ recent, push: vi.fn(), clear: vi.fn() }) }))

import ClassPickerInline from '../ClassPickerInline.vue'

const candidate = (classId: string, matchType = 'exact_name', className = classId): Candidate =>
  ({ classId, className, matchType, moduleName: 'general', classCategory: 'Security' })
const answer = (...items: Candidate[]) => storeState.matchResults.set('COMPONENT:PROCESS', items)

const baseProps = {
  classLabel: 'COMPONENT' as const,
  componentType: 'PROCESS' as const,
  elementName: 'auth service',
  elementDescription: 'Authenticates incoming requests.',
  modelId: 'model-1',
}
const stubs = {
  'v-icon': true,
  'v-btn': { template: '<button @click="$emit(\'click\')"><slot /></button>', emits: ['click'] },
}
const open = async (props: Record<string, unknown> = {}) => {
  const wrapper = mount(ClassPickerInline, { props: { ...baseProps, ...props } as never, global: { stubs }, attachTo: document.body })
  await flushPromises()
  const rows = () => wrapper.findAll('.class-search-row')
  return {
    wrapper,
    input: wrapper.find('input'),
    rows,
    names: () => rows().map(row => row.find('.md-row-name').text()),
    headings: () => wrapper.findAll('h4').map(heading => heading.text()),
    active: () => wrapper.find('.md-row--active').exists() ? wrapper.find('.md-row--active .md-row-name').text() : null,
    type: async (text: string) => {
      await wrapper.find('input').setValue(text)
      await vi.advanceTimersByTimeAsync(300)
    },
  }
}
const asked = (call = -1) => matchClasses.mock.calls.at(call)![0]

beforeEach(() => {
  vi.useFakeTimers()
  matchClasses.mockReset().mockResolvedValue()
  storeState.matchResults = new Map()
  storeState.vectorAvailable = null
  storeState.matchError = ''
  recent.value = []
})
enableAutoUnmount(afterEach)
afterEach(() => vi.useRealTimers())

describe('before anything is typed', () => {
  it('lists what suits the element, without waiting for a click', async () => {
    answer(candidate('idp'), candidate('gateway', 'vector_similarity'))
    const { names, headings, wrapper } = await open()
    expect(matchClasses).toHaveBeenCalledTimes(1)
    expect(asked()).toEqual({
      elements: [{ name: 'auth service', description: 'Authenticates incoming requests.' }],
      classLabel: 'COMPONENT', componentType: 'PROCESS', topN: 6, fields: ['description', 'category', 'type'],
    })
    expect(headings()).toEqual(['Suggested for this element'])
    expect(names()).toEqual(['idp', 'gateway'])
    expect(wrapper.find('.class-search-line').text()).toBe('Security · general')
  })

  it('lists the ones used lately after them, each class once', async () => {
    answer(candidate('idp'))
    recent.value = [{ classId: 'idp', className: 'idp' }, { classId: 'db', className: 'db' }]
    const { names, headings } = await open()
    expect(headings()).toEqual(['Suggested for this element', 'Recently used in this model'])
    expect(names()).toEqual(['idp', 'db'])
  })

  it('does not call any class of the type a suggestion, and sorts those by name', async () => {
    answer(candidate('b', 'type_match'), candidate('a', 'type_match'))
    const { names, headings } = await open()
    expect(headings()).toEqual(['Classes of this type'])
    expect(names()).toEqual(['a', 'b'])
  })

  it('asks for nothing for an element that says nothing about itself', async () => {
    const { wrapper } = await open({ elementName: 'ab', elementDescription: '' })
    expect(matchClasses).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Type to search, or browse all classes.')
  })

  it('follows the element\'s name and description, a moment after the typing stops', async () => {
    const { wrapper } = await open()
    await wrapper.setProps({ elementName: 'web' } as never)
    await vi.advanceTimersByTimeAsync(500)
    await wrapper.setProps({ elementName: 'web server' } as never)
    await vi.advanceTimersByTimeAsync(799)
    expect(matchClasses).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(matchClasses).toHaveBeenCalledTimes(2)
    expect(asked()).toMatchObject({ elements: [{ name: 'web server' }] })
  })

  it('marks the class the element has', async () => {
    answer(candidate('idp'), candidate('gateway'))
    const { rows } = await open({ currentClassId: 'gateway' })
    expect(rows().map(row => row.find('.class-search-badge').exists())).toEqual([false, true])
  })
})

describe('the search', () => {
  it('asks once, a moment after the typing stops, for what is typed alone', async () => {
    const { input } = await open()
    await input.setValue('a')
    await vi.advanceTimersByTimeAsync(200)
    await input.setValue('auth')
    await vi.advanceTimersByTimeAsync(299)
    expect(matchClasses).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(matchClasses).toHaveBeenCalledTimes(2)
    expect(asked()).toMatchObject({ elements: [{ name: 'auth', description: 'auth' }], topN: 8 })
  })

  it('lists the matches, then the similar ones under their heading', async () => {
    const { type, names, headings } = await open()
    answer(candidate('v', 'vector_similarity'), candidate('auth', 'fuzzy_name'))
    await type('auth')
    expect(headings()).toEqual(['Similar'])
    expect(names()).toEqual(['auth', 'v'])
  })

  it('drops the answer to an earlier question', async () => {
    const { type, names } = await open()
    let answerFirst!: () => void
    matchClasses.mockImplementationOnce(() => new Promise(resolve => { answerFirst = resolve }))
    await type('old')
    answer(candidate('new'))
    await type('new')
    answer(candidate('old'))
    answerFirst()
    await flushPromises()
    expect(names()).toEqual(['new'])
  })

  it('says that nothing matches', async () => {
    const { type, wrapper } = await open()
    await type('zzz')
    expect(wrapper.text()).toContain('Nothing matches.')
  })
})

describe('picking', () => {
  it('is a click, and leaves focus where it was: a field left by it would be saved on its own', async () => {
    answer(candidate('idp'))
    const { rows, wrapper } = await open()
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    rows()[0].element.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    await rows()[0].trigger('click')
    expect(wrapper.emitted('commit-request')).toEqual([[{ classId: 'idp' }]])
  })

  it('is Enter in the search, on the row the arrows moved to, across the headings', async () => {
    answer(candidate('a'), candidate('b'))
    recent.value = [{ classId: 'c', className: 'c' }]
    const { input, active, wrapper } = await open()
    expect(active()).toBeNull()
    input.element.focus()
    await flushPromises()
    expect(active()).toBe('a')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(active()).toBe('c')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('commit-request')).toEqual([[{ classId: 'c' }]])
  })

  it('never picks one alike in meaning on a bare Enter', async () => {
    answer(candidate('v', 'vector_similarity'))
    const { input, wrapper } = await open()
    input.element.focus()
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('commit-request')).toBeUndefined()
  })

  it('is off while disabled', async () => {
    answer(candidate('idp'))
    const { input, rows } = await open({ disabled: true })
    expect(input.attributes('disabled')).toBeDefined()
    expect(rows()[0].attributes('disabled')).toBeDefined()
  })
})

describe('Esc', () => {
  it('clears the search first, and asks to leave only from an empty one', async () => {
    const { input, type, wrapper } = await open()
    await type('auth')
    await input.trigger('keydown', { key: 'Escape' })
    expect(input.element.value).toBe('')
    expect(wrapper.emitted('leave')).toBeUndefined()
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('leave')).toHaveLength(1)
  })
})

describe('focus', () => {
  it('is told when it comes and goes, also when the field goes away with it', async () => {
    const came = vi.fn()
    const went = vi.fn()
    const { input, wrapper } = await open({ 'onPicker:focus': came, 'onPicker:blur': went })
    input.element.focus()
    expect(came).toHaveBeenCalledTimes(1)
    input.element.blur()
    expect(went).toHaveBeenCalledTimes(1)
    input.element.focus()
    wrapper.unmount()
    expect(went).toHaveBeenCalledTimes(2)
  })
})

describe('what it says about the reading', () => {
  it('says that it failed, and tries again', async () => {
    storeState.matchError = 'Connection failed'
    const { wrapper, names } = await open()
    expect(wrapper.find('[role="alert"]').text()).toContain('Could not read the suggestions.')
    storeState.matchError = ''
    answer(candidate('idp'))
    await wrapper.find('.class-search-retry').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(names()).toEqual(['idp'])
  })

  it.each([
    [false, 'has one', 'Semantic search is unavailable'],
    [true, '', 'Add a description'],
    [false, '', null],
    [true, 'has one', null],
    [null, 'has one', null],
  ])('with semantic search %s and the description "%s": %s', async (vectorAvailable, elementDescription, text) => {
    storeState.vectorAvailable = vectorAvailable
    const { wrapper } = await open({ elementDescription })
    const hint = wrapper.find('.class-search-hint')
    if (text) expect(hint.text()).toContain(text)
    else expect(hint.exists()).toBe(false)
  })
})
