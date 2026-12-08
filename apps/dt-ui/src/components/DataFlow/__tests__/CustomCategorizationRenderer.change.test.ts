// @vitest-environment happy-dom

import { describe, it, expect } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, markRaw } from 'vue'
import {
  DispatchRenderer,
  JsonForms,
  rendererProps,
  useJsonFormsControl,
  useJsonFormsLayout,
  type JsonFormsChangeEvent,
} from '@jsonforms/vue'
import { rankWith, isControl, uiTypeIs, type ControlElement, type Layout } from '@jsonforms/core'
import CustomCategorizationRenderer, { customCategorizationTester } from '../CustomCategorizationRenderer.vue'

/**
 * An edit inside a category reaches the form that holds the categorization.
 *
 * Each category renders its own nested form, so an edit happens in the nested form's state, not in
 * the outer one. The outer form's change event is what the attribute forms save from. An edit that
 * stays in the nested form looks correct on screen and is never saved.
 *
 * Writing the nested form's data into the outer form's state instead fails the first two from JSON
 * Forms 3.9, whose form state is shallow, so the write reaches nobody. On 3.8, whose state is deeply
 * reactive, the write reaches the outer form, and the third test refuses the extra change it emits on
 * mount.
 *
 * The forms here run on the real JSON Forms engine. Only the field is a minimal input; the Vuetify
 * tags of the categorization render as plain elements with their content.
 */

const InputControl = defineComponent({
  props: { ...rendererProps<ControlElement>() },
  setup(props) {
    const { control, handleChange } = useJsonFormsControl(props)
    return () =>
      h('input', {
        'data-path': control.value.path,
        value: control.value.data ?? '',
        onInput: (e: Event) => handleChange(control.value.path, (e.target as HTMLInputElement).value),
      })
  },
})

// A category's nested form has the Category itself as its root; in the app the Vuetify renderer set
// lays it out. Here it renders its elements in order.
const CategoryLayout = defineComponent({
  props: { ...rendererProps<Layout>() },
  setup(props) {
    const { layout } = useJsonFormsLayout(props)
    return () =>
      h(
        'div',
        layout.value.uischema.elements.map((element, index) =>
          h(DispatchRenderer, {
            key: index,
            schema: layout.value.schema,
            uischema: element,
            path: layout.value.path,
            enabled: layout.value.enabled,
            renderers: layout.value.renderers,
            cells: layout.value.cells,
          }),
        ),
      )
  },
})

const renderers = markRaw([
  { tester: customCategorizationTester, renderer: CustomCategorizationRenderer },
  { tester: rankWith(1, uiTypeIs('Category')), renderer: CategoryLayout },
  { tester: rankWith(1, isControl), renderer: InputControl },
])

const schema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    owner: { type: 'string' },
  },
}

const uischema = {
  type: 'Categorization',
  elements: [
    { type: 'Category', label: 'General', elements: [{ type: 'Control', scope: '#/properties/name' }] },
    { type: 'Category', label: 'Ownership', elements: [{ type: 'Control', scope: '#/properties/owner' }] },
  ],
}

const mountForm = (data: Record<string, unknown>) => {
  const changes: JsonFormsChangeEvent[] = []
  const wrapper = mount(JsonForms, {
    props: { schema, uischema, data, renderers },
    attrs: { onChange: (e: JsonFormsChangeEvent) => changes.push(e) },
  })
  return { wrapper, changes }
}

describe('CustomCategorizationRenderer change flow', () => {
  it('an edit in a category reaches the outer form, with the other fields kept', async () => {
    const { wrapper, changes } = mountForm({ name: 'API', owner: 'team-a' })
    await flushPromises()
    const before = changes.length

    await wrapper.find('input[data-path="owner"]').setValue('team-b')
    await flushPromises()

    expect(changes.length).toBeGreaterThan(before)
    expect(changes.at(-1)?.data).toEqual({ name: 'API', owner: 'team-b' })
  })

  it('edits in two categories both reach the outer form', async () => {
    const { wrapper, changes } = mountForm({ name: 'API', owner: 'team-a' })
    await flushPromises()

    await wrapper.find('input[data-path="name"]').setValue('Gateway')
    await flushPromises()
    await wrapper.find('input[data-path="owner"]').setValue('team-b')
    await flushPromises()

    expect(changes.at(-1)?.data).toEqual({ name: 'Gateway', owner: 'team-b' })
  })

  it('mounting alone sends no update back into the outer form', async () => {
    const { changes } = mountForm({ name: 'API', owner: 'team-a' })
    await flushPromises()

    // The outer form emits its own initial change. The nested forms' initial changes carry the same
    // data; sending them back would make the outer form emit again, and could start an update loop.
    expect(changes.length).toBeLessThanOrEqual(1)
    expect(changes.every((c) => c.data.name === 'API' && c.data.owner === 'team-a')).toBe(true)
  })
})
