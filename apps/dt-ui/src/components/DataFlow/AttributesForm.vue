<script setup lang="ts">
  // The questions of one category as fields, from its layout in the class's form template. The attributes dialog lists
  // the categories and holds the answers.
  import { markRaw, ref, watch } from 'vue'
  import { JsonForms } from '@jsonforms/vue'
  import type { UISchemaElement } from '@jsonforms/core'
  import { attributeRenderers } from '@/components/DataFlow/attributeRenderers'

  const props = defineProps<{
    attributesData: object
    schema: object | null
    uischema: UISchemaElement | null
  }>()
  const emit = defineEmits<{ 'attributes:changed': [data: object] }>()

  const renderers = markRaw(attributeRenderers())

  // The answers as the form has them. JSON Forms also says "changed" when it only mounts, or takes new answers: that is
  // no edit.
  const answers = ref(props.attributesData)
  watch(() => props.attributesData, data => { answers.value = data }, { deep: true })
  const onChange = (data: object) => {
    const edited = JSON.stringify(answers.value) !== JSON.stringify(data)
    answers.value = data
    if (edited) emit('attributes:changed', data)
  }
</script>

<template>
  <json-forms
    v-if="schema && uischema"
    class="json-forms"
    :data="answers"
    :renderers="renderers"
    :schema="schema"
    :uischema="uischema"
    @change="(event: any) => onChange(event.data)"
  />
</template>

<style>
  @import '@jsonforms/vue-vuetify/lib/jsonforms-vue-vuetify.css';
</style>
