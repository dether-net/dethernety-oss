<script setup lang="ts">
  // JSON Forms renderer for the categories of an issue class: one titled band after the other, all open.
  import type { Categorization, Category, Layout } from '@jsonforms/core'
  import { DispatchRenderer, rendererProps, useJsonFormsCategorization } from '@jsonforms/vue'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import IssueBand from './IssueBand.vue'

  const props = defineProps(rendererProps<Layout>())
  const { layout, categories } = useJsonFormsCategorization(props as Parameters<typeof useJsonFormsCategorization>[0])

  const titleOf = (index: number): string =>
    ((layout.value.uischema as unknown as Categorization).elements[index] as Category | undefined)?.label || ISSUE_COPY.classFields
</script>

<template>
  <div class="issue-field-bands">
    <template v-for="(category, index) in categories" :key="index">
      <IssueBand v-if="category.value.visible" :title="titleOf(index)">
        <div class="issue-field-band">
          <DispatchRenderer
            v-for="(element, at) in (category.value.uischema as unknown as Category).elements"
            :key="at"
            :cells="layout.cells"
            :enabled="layout.enabled"
            :path="layout.path"
            :renderers="layout.renderers"
            :schema="layout.schema"
            :uischema="element"
          />
        </div>
      </IssueBand>
    </template>
  </div>
</template>

<style scoped>
  .issue-field-bands {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .issue-field-band {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
  }
</style>
