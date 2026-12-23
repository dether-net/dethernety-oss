/** Plain stand-ins for the Vuetify parts the issue components use, which keep their labels, focus and disabling. */
import { defineComponent, h, ref } from 'vue'

const textarea = defineComponent({
  props: { modelValue: { type: String, default: '' }, label: { type: String, default: '' }, hint: { type: String, default: '' }, errorMessages: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit, expose }) {
    const el = ref<HTMLTextAreaElement | null>(null)
    expose({ focus: () => el.value?.focus() })
    return () =>
      h('div', [
        h('textarea', {
          'ref': el,
          'aria-label': props.label,
          'value': props.modelValue,
          'onInput': (e: Event) => emit('update:modelValue', (e.target as HTMLTextAreaElement).value),
        }),
        h('span', { class: 'hint' }, props.errorMessages || props.hint),
      ])
  },
})

export const vuetifyStubs = {
  'v-container': { template: '<div><slot /></div>' },
  'v-sheet': { template: '<div><slot /></div>' },
  'v-card': { template: '<div><slot /></div>' },
  'v-card-text': { template: '<div><slot /></div>' },
  'v-dialog': { props: ['modelValue'], template: '<div v-if="modelValue" class="v-overlay"><slot /></div>' },
  'v-icon': true,
  'v-chip': { template: '<span><slot /></span>' },
  'v-spacer': { template: '<span />' },
  'v-skeleton-loader': { template: '<div class="skeleton" />' },
  'v-tooltip': { props: ['text'], template: '<slot name="activator" :props="{}" />' },
  'v-btn': {
    props: ['disabled', 'loading', 'type'],
    emits: ['click'],
    template: '<button :disabled="disabled || loading" :type="type || \'button\'" @click="$emit(\'click\')"><slot /></button>',
  },
  'v-textarea': textarea,
  'v-autocomplete': { name: 'VAutocomplete', props: ['modelValue', 'items'], emits: ['update:modelValue'], methods: { focus() {} }, template: '<div class="autocomplete" />' },
  'FilterSearch': {
    props: ['modelValue', 'label'],
    emits: ['update:modelValue'],
    template: '<input class="filter-search" :aria-label="label" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">',
  },
  'DescriptionCell': { props: ['text'], template: '<span class="desc">{{ text }}</span>' },
}
