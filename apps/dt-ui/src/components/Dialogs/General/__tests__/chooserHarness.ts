/** Stubs and handles for the specs of the dialogs built on `ChooserDialog`. The test build loads no Vuetify. */
import { defineComponent, h, nextTick, onMounted } from 'vue'
import { flushPromises, type VueWrapper } from '@vue/test-utils'

const box = (name: string, tag = 'div') => defineComponent({ name, setup: (_, { slots }) => () => h(tag, slots.default?.()) })

export const VDialog = defineComponent({
  name: 'VDialog',
  emits: ['update:modelValue', 'after-enter'],
  setup: (_, { slots, emit }) => {
    onMounted(async () => {
      await nextTick()
      emit('after-enter')
    })
    return () => h('div', { class: 'stub-dialog' }, slots.default?.())
  },
})
const VBtn = defineComponent({
  name: 'VBtn',
  props: { disabled: Boolean },
  setup: (props, { slots }) => () => h('button', { disabled: props.disabled }, slots.default?.()),
})
const VCheckbox = defineComponent({
  name: 'VCheckbox',
  props: { modelValue: Boolean, readonly: Boolean },
  emits: ['update:modelValue'],
  setup: (_, { slots }) => () => h('label', slots.label?.()),
})
const VTextarea = defineComponent({ name: 'VTextarea', props: ['modelValue'], emits: ['update:modelValue'], setup: () => () => h('textarea') })

export const stubs = {
  VDialog, VBtn, VCheckbox, VTextarea, VCard: box('VCard'), VSheet: box('VSheet'), VIcon: box('VIcon', 'i'), VChip: box('VChip', 'span'),
  VToolbar: box('VToolbar'), VToolbarTitle: box('VToolbarTitle'), VSpacer: box('VSpacer'), VTooltip: box('VTooltip'),
  FilterMultiSelect: defineComponent({
    name: 'FilterMultiSelect', props: ['modelValue', 'items', 'label'], emits: ['update:modelValue'], setup: () => () => null,
  }),
}

export const handles = (wrapper: () => VueWrapper) => {
  const rows = () => wrapper().findAll('.chooser-row')
  const row = (id: string) => wrapper().find(`[data-row-id="${id}"]`)
  const button = (text: string) => wrapper().findAll('button').find(item => item.text() === text)!
  return {
    rows,
    row,
    button,
    ids: () => rows().map(item => item.attributes('data-row-id')),
    selected: () => rows().find(item => item.attributes('aria-current') === 'true')?.attributes('data-row-id'),
    badge: (id: string) => row(id).find('.chooser-badge').exists() ? row(id).find('.chooser-badge').text() : '',
    detail: () => wrapper().find('.chooser-detail').text(),
    count: () => wrapper().find('.chooser-count [role="status"]').text(),
    input: () => wrapper().find('input'),
    search: async (text: string) => {
      await wrapper().find('input').setValue(text)
      await flushPromises()
    },
    click: async (id: string) => {
      await row(id).trigger('click')
      await flushPromises()
    },
    press: async (text: string) => {
      await button(text).trigger('click')
      await flushPromises()
    },
    filter: (label: string) => wrapper().findAllComponents({ name: 'FilterMultiSelect' }).find(item => item.props('label') === label)!,
    choose: async (label: string, values: string[]) => {
      wrapper().findAllComponents({ name: 'FilterMultiSelect' }).find(item => item.props('label') === label)!.vm.$emit('update:modelValue', values)
      await flushPromises()
    },
  }
}
