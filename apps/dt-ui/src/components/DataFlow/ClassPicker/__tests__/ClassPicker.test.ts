// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const storeState = { matchResults: new Map<string, object[]>(), listResults: new Map<string, { items: object[] }>() }
vi.mock('@/stores/classSuggestionsStore', () => ({ useClassSuggestionsStore: () => storeState }))
const push = vi.fn()
vi.mock('@/composables/useRecentClasses', () => ({ useRecentClasses: () => ({ recent: { value: [] }, push, clear: vi.fn() }) }))

import ClassPicker from '../ClassPicker.vue'

const stubs = {
  ClassPickerInline: {
    name: 'ClassPickerInline',
    template: '<input class="inline" :disabled="disabled" :value="search">',
    props: ['search', 'currentClassId', 'classLabel', 'componentType', 'elementName', 'elementDescription', 'modelId', 'disabled'],
    emits: ['update:search', 'commit-request', 'leave', 'picker:focus', 'picker:blur'],
    methods: { focus() { (this as unknown as { $el: HTMLElement }).$el.focus() } },
  },
  ClassChooserDialog: {
    name: 'ClassChooserDialog',
    template: '<div />',
    props: ['title', 'classLabel', 'componentType', 'currentClassId', 'initialSearch', 'returnFocus'],
    emits: ['commit-request', 'close'],
  },
  'v-btn': { template: '<button @click="$emit(\'click\')"><slot /></button>', emits: ['click'] },
  'v-tooltip': { template: '<div><span>{{ text }}</span><slot name="activator" :props="{}" /></div>', props: ['location', 'text'] },
  'v-chip': { template: '<span><slot /></span>' },
}
const baseProps = {
  modelValue: null as string | null,
  classLabel: 'COMPONENT' as const,
  componentType: 'PROCESS' as const,
  elementName: 'auth service',
  elementDescription: 'Authenticates incoming requests.',
  modelId: 'model-1',
}
const IDP = {
  modelValue: 'idp',
  currentClassName: 'Identity Provider',
  currentClassCategory: 'Security',
  currentClassModuleName: 'general',
  currentClassDescription: 'Signs people in.',
}
const open = (props: Record<string, unknown> = {}) => {
  const wrapper = mount(ClassPicker, { props: { ...baseProps, ...props } as never, global: { stubs }, attachTo: document.body })
  const button = (text: string) => wrapper.findAll('button').find(item => item.text() === text)
  return {
    wrapper,
    button,
    press: async (text: string) => {
      button(text)!.element.focus()
      await button(text)!.trigger('click')
      await flushPromises()
    },
    inline: () => wrapper.findComponent({ name: 'ClassPickerInline' }),
    chooser: () => wrapper.findComponent({ name: 'ClassChooserDialog' }),
    set: async (values: Record<string, unknown>) => {
      await wrapper.setProps(values as never)
      await flushPromises()
    },
  }
}

beforeEach(() => {
  storeState.matchResults = new Map()
  storeState.listResults = new Map()
  push.mockReset()
})
enableAutoUnmount(afterEach)

describe('an element with a class', () => {
  it('shows it: its name, where it comes from, and what it is; and no search', () => {
    const { wrapper, inline, button } = open(IDP)
    expect(wrapper.find('.definition-name').text()).toBe('Identity Provider')
    expect(wrapper.find('.definition-line').text()).toBe('Security · general')
    expect(wrapper.find('.definition-text').text()).toBe('Signs people in.')
    expect(inline().exists()).toBe(false)
    expect(button('Change')).toBeDefined()
    expect(button('Remove')).toBeUndefined()
  })

  it('says so when the class has no description', () => {
    expect(open({ ...IDP, currentClassDescription: null }).wrapper.find('.definition-text').text()).toBe('No description')
  })

  it('offers Remove where the host takes it', async () => {
    const { wrapper, press } = open({ ...IDP, removable: true })
    await press('Remove')
    expect(wrapper.emitted('remove-request')).toHaveLength(1)
  })

  it('searches for another on Change, and goes back on Keep the class, with focus along', async () => {
    const { press, inline, button } = open(IDP)
    await press('Change')
    expect(document.activeElement).toBe(inline().element)
    expect(inline().props('currentClassId')).toBe('idp')
    await press('Keep the class')
    expect(inline().exists()).toBe(false)
    expect(document.activeElement).toBe(button('Change')!.element)
  })

  it('goes back on Esc too, which then does not reach the dialog around it', async () => {
    const { press, inline } = open(IDP)
    await press('Change')
    const event = { stopPropagation: vi.fn() }
    inline().vm.$emit('leave', event)
    await flushPromises()
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(inline().exists()).toBe(false)
  })

  it('keeps it, and asks nobody, when the same one is picked again', async () => {
    const { press, inline, wrapper } = open(IDP)
    await press('Change')
    inline().vm.$emit('commit-request', { classId: 'idp' })
    await flushPromises()
    expect(wrapper.emitted('commit-request')).toBeUndefined()
    expect(inline().exists()).toBe(false)
  })

  it('stays with the search until the host has the new class, then shows that, with focus on Change', async () => {
    const { press, inline, wrapper, set, button } = open(IDP)
    await press('Change')
    inline().vm.$emit('commit-request', { classId: 'gateway' })
    await flushPromises()
    expect(wrapper.emitted('commit-request')).toEqual([[{ classId: 'gateway' }]])
    expect(inline().exists()).toBe(true)
    await set({ modelValue: 'gateway', currentClassName: 'API Gateway' })
    expect(wrapper.find('.definition-name').text()).toBe('API Gateway')
    expect(document.activeElement).toBe(button('Change')!.element)
  })
})

describe('an element without a class', () => {
  it('shows the search, and nothing to keep; Esc is left to what is around it', async () => {
    const { inline, button } = open()
    expect(inline().exists()).toBe(true)
    expect(button('Keep the class')).toBeUndefined()
    const event = { stopPropagation: vi.fn() }
    inline().vm.$emit('leave', event)
    expect(event.stopPropagation).not.toHaveBeenCalled()
  })

  it('does not take focus when its class changes without having been asked for here', async () => {
    const { set } = open()
    await set(IDP)
    expect(document.activeElement).toBe(document.body)
  })

  it('is empty while it is not known which class it has', () => {
    const { wrapper, inline } = open({ ...IDP, loading: true })
    expect(inline().exists()).toBe(false)
    expect(wrapper.find('.definition-name').exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(wrapper.find('.definition-box').attributes('aria-busy')).toBe('true')
  })

  it('has a heading only where the host gives one', () => {
    expect(open().wrapper.find('.class-picker-heading').exists()).toBe(false)
    expect(open({ heading: 'Class' }).wrapper.find('.class-picker-heading').text()).toBe('Class')
  })

  it('passes on when the search has focus: the host holds back its saves meanwhile', () => {
    const { inline, wrapper } = open()
    inline().vm.$emit('picker:focus')
    inline().vm.$emit('picker:blur')
    expect(wrapper.emitted('picker:focus')).toHaveLength(1)
    expect(wrapper.emitted('picker:blur')).toHaveLength(1)
  })
})

describe('the dialog with all classes', () => {
  it('opens with what is typed, tells so, and gives focus back to the search', async () => {
    const { inline, press, chooser, wrapper } = open()
    inline().vm.$emit('update:search', 'auth')
    await press('Browse all classes')
    expect(chooser().props()).toMatchObject({ initialSearch: 'auth', title: 'Choose a class: auth service' })
    expect(wrapper.emitted('picker:browse-open')).toEqual([[{ search: 'auth' }]])
    chooser().vm.$emit('close')
    await flushPromises()
    expect(chooser().exists()).toBe(false)
    expect(wrapper.emitted('picker:browse-close')).toHaveLength(1)
    expect(document.activeElement).toBe(inline().element)
  })

  it('closes once a class is chosen in it, and passes the choice on', async () => {
    const { press, chooser, wrapper } = open()
    await press('Browse all classes')
    chooser().vm.$emit('commit-request', { classId: 'gateway' })
    await flushPromises()
    expect(chooser().exists()).toBe(false)
    expect(wrapper.emitted('commit-request')).toEqual([[{ classId: 'gateway' }]])
  })
})

describe('the classes used lately', () => {
  const item = { classId: 'idp', className: 'Identity Provider', classCategory: 'Security', moduleName: 'general' }

  it('get the new class as it was listed', async () => {
    storeState.matchResults.set('COMPONENT:PROCESS', [item])
    const { set } = open()
    expect(push).not.toHaveBeenCalled()
    await set({ modelValue: 'idp' })
    expect(push.mock.calls).toEqual([[item]])
  })

  it('get it by its name alone when it was not listed, and not at all without a name', async () => {
    const { set } = open()
    await set({ modelValue: 'unnamed' })
    expect(push).not.toHaveBeenCalled()
    await set({ modelValue: 'idp', currentClassName: 'Identity Provider' })
    expect(push.mock.calls).toEqual([[{ classId: 'idp', className: 'Identity Provider' }]])
  })

  it('get nothing when the class is taken away', async () => {
    const { set } = open(IDP)
    await set({ modelValue: null, currentClassName: null })
    expect(push).not.toHaveBeenCalled()
  })
})

describe('a class no installed module provides any more', () => {
  it('is said to be retired, over the search for a replacement', () => {
    const { wrapper, inline } = open({ modelValue: 'gone', currentClassName: null })
    expect(wrapper.text()).toContain('Unknown class')
    expect(wrapper.find('.retired-chip').text()).toBe('retired')
    expect(wrapper.text()).toContain('This class is no longer provided by any installed module')
    expect(inline().exists()).toBe(true)
  })
})
