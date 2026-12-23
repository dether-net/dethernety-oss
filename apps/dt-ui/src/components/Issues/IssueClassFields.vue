<script setup lang="ts">
  /**
   * An issue class's own fields, drawn with JSON Forms from the class's schema: its categories as bands, every help
   * line in view, and an unanswered field the class wants marked as recommended.
   */
  import { computed, markRaw, shallowRef, watch } from 'vue'
  import { isCategorization, rankWith, type Translator } from '@jsonforms/core'
  import { JsonForms, type JsonFormsChangeEvent } from '@jsonforms/vue'
  import { attributeRenderers } from '@/components/DataFlow/attributeRenderers'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import { answeredValues, markRecommended, sameValues, type ClassValues, type IssueClassForm } from '@/utils/issues/issueClassForm'
  import IssueBand from './IssueBand.vue'
  import IssueFieldBands from './IssueFieldBands.vue'

  const props = defineProps<{ form: IssueClassForm; values: ClassValues }>()
  const emit = defineEmits<{ 'update:values': [values: ClassValues] }>()

  const renderers = markRaw([{ tester: rankWith(10, isCategorization), renderer: IssueFieldBands }, ...attributeRenderers()])
  const config = {
    showUnfocusedDescription: true,
    hideRequiredAsterisk: true,
    vuetify: { 'v-textarea': { rows: 2, autoGrow: true } },
  }
  /** JSON Forms lists every choice a value fails to match; one line says it. */
  const translate = (key: string, text: string | undefined, context?: { errors?: { keyword: string }[] }) =>
    key.endsWith('error.custom') && context?.errors?.some((e) => ['oneOf', 'enum', 'const'].includes(e.keyword)) ? ISSUE_COPY.notAChoice : text
  const i18n = { translate: translate as Translator }

  /** What JSON Forms holds. It goes back to it as it came, so typing is never written over; only a value from outside replaces it. */
  const data = shallowRef<ClassValues>({ ...props.values })
  watch(
    () => props.values,
    (values) => {
      if (!sameValues(values, data.value)) data.value = { ...values }
    },
  )
  const onChange = ({ data: next }: Pick<JsonFormsChangeEvent, 'data'>) => {
    // A field typed empty is not answered: without its value, no rule of the schema judges it.
    const values = Object.fromEntries(Object.entries((next ?? {}) as ClassValues).filter(([, value]) => value !== ''))
    data.value = Object.keys(values).length === Object.keys(next ?? {}).length ? next : values
    if (!sameValues(values, props.values)) emit('update:values', values)
  }

  /** As text, so the schema changes only when a field is answered or cleared, not as one is typed. */
  const missing = computed(() => {
    const answered = answeredValues(props.values)
    return props.form.recommended(answered).filter((key) => answered[key] === undefined).join('\n')
  })
  const schema = computed(() => markRecommended(props.form, missing.value ? missing.value.split('\n') : []))
  const banded = computed(() => props.form.uischema?.type === 'Categorization')
</script>

<template>
  <component :is="banded ? 'div' : IssueBand" class="issue-class-fields" v-bind="banded ? {} : { title: ISSUE_COPY.classFields }">
    <div :class="{ 'pa-3': !banded }">
      <JsonForms
        :config="config"
        :data="data"
        :i18n="i18n"
        :renderers="renderers"
        :schema="schema"
        :uischema="form.uischema"
        @change="onChange"
      />
    </div>
  </component>
</template>

<style>
  @import '@jsonforms/vue-vuetify/lib/jsonforms-vue-vuetify.css';
</style>
