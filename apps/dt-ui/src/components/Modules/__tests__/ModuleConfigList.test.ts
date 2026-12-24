// @vitest-environment happy-dom
/**
 * The Configuration tab's list:
 * - the modules with settings come first and only they unfold;
 * - what the user typed stays after a failed save, and while the module is folded; a reset goes back to what is saved;
 * - Save waits for a valid form, and one module is saved at a time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { Module } from '@dethernety/dt-core'

const store = { saveModule: vi.fn(), resetModule: vi.fn() }
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => store }))
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [] }))
/** The form as this list sees it: made once from `data`, then it holds what is typed and reports each change. */
vi.mock('@jsonforms/vue', async () => {
  const { defineComponent, h, onMounted, ref } = await import('vue')
  return {
    JsonForms: defineComponent({
      name: 'JsonForms',
      props: { data: { type: Object, default: () => ({}) }, readonly: Boolean, schema: Object, uischema: Object, renderers: Array },
      emits: ['change'],
      setup (props, { emit }) {
        const level = ref(String((props.data as { level?: string }).level ?? ''))
        const report = () => emit('change', { data: { level: level.value }, errors: level.value === 'bad' ? [{}] : [] })
        onMounted(report)
        return () => h('input', {
          value: level.value,
          onInput: (e: Event) => { level.value = (e.target as HTMLInputElement).value; report() },
        })
      },
    }),
  }
})

import ModuleConfigList from '../ModuleConfigList.vue'

enableAutoUnmount(afterEach)

const template = JSON.stringify({ schema: { type: 'object' }, uischema: { type: 'VerticalLayout' } })
const modules = [
  { id: 'z', name: 'zeta', template: '' },
  { id: 'r', name: 'risk', template, attributes: '{"level":"saved"}' },
  { id: 'a', name: 'alpha', template: '' },
  { id: 'b', name: 'beta', template, attributes: undefined },
] as Module[]

const mountList = () => mount(ModuleConfigList, {
  props: { modules },
  global: { stubs: { DescriptionCell: true }, directives: { tooltip: {} } },
})
type Wrapper = ReturnType<typeof mountList>

const row = (w: Wrapper, name: string) => w.findAll('button.module-row').find(b => b.text().includes(name))!
const button = (w: Wrapper, label: string) => w.findAll('v-btn').find(b => b.text() === label)!
const field = (w: Wrapper) => w.find<HTMLInputElement>('input')

beforeEach(() => {
  vi.clearAllMocks()
  store.saveModule.mockResolvedValue({})
  store.resetModule.mockResolvedValue(true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('ModuleConfigList', () => {
  it('puts the modules with settings first, each group by name, and only those unfold', () => {
    const w = mountList()
    expect(w.findAll('h2').map(h => h.text())).toEqual(['With settings 2', 'No settings 2'])
    expect(w.findAll('.module-name').map(n => n.text())).toEqual(['beta', 'risk', 'alpha', 'zeta'])
    expect(w.findAll('button.module-row')).toHaveLength(2)
  })

  it('takes a template it cannot read for no settings', async () => {
    const w = mountList()
    await w.setProps({ modules: [{ id: 'x', name: 'broken', template: '{' }] as Module[] })
    expect(w.findAll('h2').map(h => h.text())).toEqual(['No settings 1'])
  })

  it('saves what is in the form', async () => {
    const w = mountList()
    await row(w, 'risk').trigger('click')
    await field(w).setValue('typed')
    await button(w, 'Save').trigger('click')
    await flushPromises()
    expect(store.saveModule).toHaveBeenCalledWith({ moduleId: 'r', attributes: '{"level":"typed"}' })
    expect(w.emitted('reloaded')).toHaveLength(1)
  })

  it('keeps what was typed after a failed save, and while folded', async () => {
    store.saveModule.mockRejectedValue(new Error('refused'))
    const w = mountList()
    await row(w, 'risk').trigger('click')
    await field(w).setValue('typed')
    await button(w, 'Save').trigger('click')
    await flushPromises()
    expect(field(w).element.value).toBe('typed')
    expect(button(w, 'Save').attributes('loading')).toBe('false')
    expect(w.emitted('reloaded')).toBeUndefined()
    await row(w, 'risk').trigger('click')
    expect(row(w, 'risk').attributes('aria-expanded')).toBe('false')
    await row(w, 'risk').trigger('click')
    expect(field(w).element.value).toBe('typed')
  })

  it.each([
    ['goes back to the saved settings after a reset', true, 'saved'],
    ['keeps what was typed when the reset fails', false, 'typed'],
  ])('%s', async (_label, answer, expected) => {
    store.resetModule.mockResolvedValue(answer)
    const w = mountList()
    await row(w, 'risk').trigger('click')
    await field(w).setValue('typed')
    await button(w, 'Reset').trigger('click')
    await flushPromises()
    expect(store.resetModule).toHaveBeenCalledWith({ moduleId: 'r' })
    expect(field(w).element.value).toBe(expected)
  })

  it('does not save a form with an error, and says why', async () => {
    const w = mountList()
    await row(w, 'risk').trigger('click')
    expect(button(w, 'Save').attributes('disabled')).toBe('false')
    await field(w).setValue('bad')
    expect(button(w, 'Save').attributes('disabled')).toBe('true')
    expect(w.text()).toContain('Correct the marked fields to save.')
  })

  it('saves one module at a time', async () => {
    store.saveModule.mockReturnValue(new Promise(() => {}))
    const w = mountList()
    await row(w, 'beta').trigger('click')
    await row(w, 'risk').trigger('click')
    const [first, second] = w.findAll('v-btn').filter(b => b.text() === 'Save')
    await first.trigger('click')
    expect(second.attributes('disabled')).toBe('true')
    await second.trigger('click')
    expect(store.saveModule).toHaveBeenCalledTimes(1)
  })
})
