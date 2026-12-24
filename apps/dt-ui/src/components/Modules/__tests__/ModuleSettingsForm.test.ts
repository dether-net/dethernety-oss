// @vitest-environment happy-dom
/**
 * The settings form over the real JsonForms, with one plain text field for a renderer: what was typed stays when the
 * module list is read again, which gives the form a new module and a newly parsed template with the same content.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { Module } from '@dethernety/dt-core'

vi.mock('@jsonforms/vue-vuetify', async () => {
  const { defineComponent, h } = await import('vue')
  const { rendererProps, useJsonFormsControl } = await import('@jsonforms/vue')
  const { rankWith, uiTypeIs } = await import('@jsonforms/core')
  const field = defineComponent({
    props: rendererProps(),
    setup (props) {
      const { control, handleChange } = useJsonFormsControl(props as never)
      return () => h('input', {
        value: control.value.data,
        onInput: (e: Event) => handleChange(control.value.path, (e.target as HTMLInputElement).value),
      })
    },
  })
  return { extendedVuetifyRenderers: [{ tester: rankWith(1, uiTypeIs('Control')), renderer: field }] }
})

import ModuleSettingsForm from '../ModuleSettingsForm.vue'
import { settingsTemplateOf } from '@/utils/moduleSettings'

enableAutoUnmount(afterEach)

const module = (level: string) => ({
  id: 'r',
  name: 'risk',
  attributes: JSON.stringify({ level }),
  template: JSON.stringify({
    schema: { type: 'object', properties: { level: { type: 'string' } } },
    uischema: { type: 'Control', scope: '#/properties/level' },
  }),
}) as Module
const propsOf = (m: Module) => ({ module: m, template: settingsTemplateOf(m)!, busy: false, disabled: false })

describe('ModuleSettingsForm', () => {
  it.each([
    ['an unchanged module', 'saved'],
    ['the module as just saved', 'typed'],
  ])('keeps what was typed when the list is read again with %s', async (_label, level) => {
    const w = mount(ModuleSettingsForm, { props: propsOf(module('saved')), global: { directives: { tooltip: {} } } })
    await flushPromises()
    expect(w.find('input').element.value).toBe('saved')
    await w.find('input').setValue('typed')
    await flushPromises()

    await w.setProps(propsOf(module(level)))
    await w.setProps({ busy: true })
    await w.setProps({ busy: false })
    await flushPromises()

    expect(w.find('input').element.value).toBe('typed')
    await w.findAll('v-btn').find(b => b.text() === 'Save')!.trigger('click')
    expect(w.emitted('save')).toEqual([['{"level":"typed"}']])
  })
})
