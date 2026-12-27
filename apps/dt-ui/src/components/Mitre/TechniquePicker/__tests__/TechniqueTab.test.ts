// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { seedSearch } = vi.hoisted(() => ({ seedSearch: vi.fn(async () => undefined) }))
vi.mock('../TechniquePicker.vue', () => ({
  default: {
    name: 'TechniquePicker',
    props: ['modelValue', 'kind', 'modelId'],
    emits: ['update:modelValue'],
    setup: (_: unknown, { expose }: { expose: (api: object) => void }) => {
      expose({ seedSearch })
      return () => null
    },
  },
}))

import TechniqueTab from '../TechniqueTab.vue'

const show = (description?: string) => mount(TechniqueTab, {
  props: { kind: 'ATLAS_TECHNIQUE', modelId: 'm1', modelValue: ['AML.T0051'], description },
  global: {
    stubs: {
      'v-container': { template: '<div><slot /></div>' },
      'v-tooltip': { template: '<div><slot name="activator" :props="{}" /></div>' },
      'v-btn': { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
    },
  },
})

describe('a tab that picks techniques', () => {
  it('hands its kind and selection to the picker, and passes a change on', () => {
    const w = show()
    const picker = w.findComponent({ name: 'TechniquePicker' })
    expect(picker.props()).toEqual({ modelValue: ['AML.T0051'], kind: 'ATLAS_TECHNIQUE', modelId: 'm1' })
    picker.vm.$emit('update:modelValue', [])
    expect(w.emitted('update:modelValue')).toEqual([[[]]])
  })

  it('looks for matches of the description, once it is long enough', async () => {
    expect(show('Too short').find('button').attributes('disabled')).toBeDefined()
    const w = show('  An agent  loads a\npoisoned tool. ')
    await w.find('button').trigger('click')
    await flushPromises()
    expect(seedSearch).toHaveBeenCalledWith('An agent loads a poisoned tool.')
  })
})
