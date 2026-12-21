<script setup lang="ts">
  import { computed, markRaw, ref, watch, provide } from 'vue'
  import { JsonForms } from '@jsonforms/vue'
  import { autocompleteOneOfEnumControlRendererEntry, extendedVuetifyRenderers } from '@jsonforms/vue-vuetify'
  import { isOneOfEnumControl, rankWith, type UISchemaElement } from '@jsonforms/core'
  import { Class } from '@dethernety/dt-core'
  import CustomCategorizationRenderer, { customCategorizationTester } from '@/components/DataFlow/CustomCategorizationRenderer.vue'
  import TriStateBooleanRenderer, { triStateBooleanTester } from '@/components/DataFlow/TriStateBooleanRenderer.vue'

  // question:opened: the question asked for was opened; the owner ends its ask.
  const emit = defineEmits(['form:updated', 'form:panel-opened', 'form:info-clicked', 'form:panel-closed', 'attributes:changed', 'question:opened'])
  
  // Props
  interface Props {
    itemId: string | null;
    itemClass: Class | null;
    attributesData?: object;
    schema?: object | null;
    uischema?: UISchemaElement | null;
    isLoading?: boolean;
    templateWarning?: boolean;
    /** A question to open and put focus in, by its attribute's key; once the form shows, when it is still loading. */
    question?: { key: string } | null;
  }

  const props = withDefaults(defineProps<Props>(), {
    attributesData: () => ({}),
    schema: null,
    uischema: null,
    isLoading: false,
    templateWarning: false,
    question: null,
  })

  // A template's categories render as expansion panels (JSON Forms' own tabbed rendering is not offered).
  const renderers = markRaw([
    { tester: customCategorizationTester, renderer: CustomCategorizationRenderer },
    // Booleans answer Yes, No or Not answered, so an answer can be taken back.
    { tester: triStateBooleanTester, renderer: TriStateBooleanRenderer },
    // A question that lists its values both plain (`enum`) and with titles (`oneOf`) shows the titles: the library ranks
    // its two renderers the same and takes the plain one.
    { tester: rankWith(11, isOneOfEnumControl), renderer: autocompleteOneOfEnumControlRendererEntry.renderer },
    ...extendedVuetifyRenderers,
  ])

  // Internal reactive data that mirrors props
  const internalAttributesData = ref(props.attributesData)

  // Event handlers
  const handlePanelOpened = (eventData: any) => {
    emit('form:panel-opened', eventData)
  }

  const handleInfoClicked = (eventData: any) => {
    emit('form:info-clicked', eventData)
  }

  const handlePanelClosed = (eventData: any) => {
    emit('form:panel-closed', eventData)
  }

  // Provide event handlers to child components
  provide('panelOpenedHandler', handlePanelOpened)
  provide('infoClickedHandler', handleInfoClicked)
  provide('panelClosedHandler', handlePanelClosed)
  provide('requestedQuestion', computed(() => props.question))
  provide('questionOpenedHandler', () => emit('question:opened'))

  // Methods
  const updateAttributesData = (data: object) => {
    // Deep compare to check if data actually changed
    const hasChanged = JSON.stringify(internalAttributesData.value) !== JSON.stringify(data)
    
    internalAttributesData.value = data
    
    // Only emit attributes:changed if data actually changed
    if (hasChanged) {
      emit('attributes:changed', data)
    }
    
    emit('form:updated')
  }

  // Watch for changes in attributesData prop and update internal state.
  // Mirror unconditionally — gating on key count silently breaks revert when the element has no
  // saved attributes (the form would keep the dirty in-memory edits forever).
  watch(
    () => props.attributesData,
    (newData) => {
      internalAttributesData.value = newData ?? {}
    },
    { deep: true, immediate: true }
  )
</script>

<template>
  <v-card flat>
    <v-container class="pt-0 h-100">
      <v-row class="h-100" no-gutters>
        <v-col class="pa-0" cols="12">
          <v-sheet class="h-100 position-relative" color="transparent">
            <v-progress-linear
              v-if="props.isLoading"
              class="mb-4"
              color="secondary"
              indeterminate
            />
            <json-forms
              v-else-if="props.schema && props.uischema && props.itemId && props.itemClass"
              class="h-100 json-forms"
              :data="internalAttributesData"
              :renderers="renderers"
              :schema="props.schema"
              :uischema="props.uischema"
              @change="(event: any) => updateAttributesData(event.data)"
            />
            <v-alert v-else-if="!props.itemId" dismissible type="info">
              No item selected.
            </v-alert>
            <v-alert v-else-if="!props.itemClass" dismissible type="info">
              No class information available for this item.
            </v-alert>
            <v-alert v-if="!props.isLoading && props.templateWarning" dismissible type="warning">
              Form could not be rendered due to missing or invalid schema.
            </v-alert>
          </v-sheet>
        </v-col>
      </v-row>
    </v-container>
  </v-card>
</template>

<style>
  @import '@jsonforms/vue-vuetify/lib/jsonforms-vue-vuetify.css';
</style>

<style scoped>
  .json-forms :deep(.v-col) {
    padding-top: 0 !important;
    padding-bottom: 0 !important;
  }

  .json-forms :deep(.v-window) {
    padding-top: 0 !important;
    padding-bottom: 0 !important;
    width: 100% !important;
  }

  .json-forms :deep(.v-toolbar__content) {
    height: 55px !important;
  }
</style>
