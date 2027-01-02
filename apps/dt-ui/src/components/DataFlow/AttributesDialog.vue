<script setup lang="ts">
  // The expanded view of an element's attributes: the class's question categories on the left, each with how many of its
  // questions are still open; on the right the questions of one category beside their guide, which follows the question
  // in focus. Laid out as the holding details dialog (LinkValuesDialog).
  import { computed, nextTick, ref, useId, watch } from 'vue'
  import { Class } from '@dethernety/dt-core'
  import { useFlowStore } from '@/stores/flowStore'
  import type { UISchemaElement } from '@jsonforms/core'
  import { useAttributeCategories, type AttributeCategory } from '@/composables/useAttributeCategories'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { controlOfScope, FOCUSABLE_CONTROL } from '@/utils/focusable'
  import type { IssueSubject } from '@/utils/issues/issueForm'
  import { classGuideEntry, flowEndGuideEntry, guideLayer, type FlowEnd, type GuideEntry } from '@/utils/guide'
  import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
  import FactGuide from '@/components/DataFlow/FactGuide.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import StateBlock from '@/components/ListPage/StateBlock.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'

  interface Props {
    itemId: string | null;
    itemName: string | null;
    itemClass: Class | null;
    show: boolean;
    attributesData?: object;
    attributesSchema?: object | null;
    attributesUiSchema?: UISchemaElement | null;
    attributesLoading?: boolean;
    attributesTemplateWarning?: boolean;
    /** The answers handed in already hold edits the host has not saved: Save is on for them too. */
    unsaved?: boolean;
    saving?: boolean;
    /** Where to open: on a category, or on a question by its attribute's key, which takes focus. */
    start?: { category?: number, key?: string } | null;
    /** For a flow: its ends, whose classes may have help for its questions. */
    flowEnds?: FlowEnd[];
  }

  const props = withDefaults(defineProps<Props>(), {
    attributesData: () => ({}),
    attributesSchema: null,
    attributesUiSchema: null,
    attributesLoading: false,
    attributesTemplateWarning: false,
    unsaved: false,
    saving: false,
    start: null,
    flowEnds: () => [],
    itemId: null,
    itemName: null,
    itemClass: null,
  })

  const emit = defineEmits(['close','attributes:save', 'attributes:save-and-close'])
  const titleId = `attributes-title-${useId()}`
  const showAttributesDialog = ref(props.show)
  const flowStore = useFlowStore()

  // THE DATA: a copy of the host's, which Save hands back.
  const copyOf = (data: object | undefined): object => JSON.parse(JSON.stringify(data ?? {}))
  const lastLoadedAttributesInternal = ref<object>({})
  const pendingAttributes = ref<object>({})
  const attributesDirty = computed(() =>
    JSON.stringify(pendingAttributes.value) !== JSON.stringify(lastLoadedAttributesInternal.value))
  useUnloadWarning(() => showAttributesDialog.value && attributesDirty.value)
  const canSave = computed(() => attributesDirty.value || props.unsaved)
  const data = computed(() => pendingAttributes.value as Record<string, unknown>)

  // THE CATEGORIES, from the class's form template.
  const SCOPE = '#/properties/'
  const { allCategories, categories, keysOf, openIn, total, totalOpen, titleOf } =
    useAttributeCategories(() => props.attributesSchema, () => props.attributesUiSchema, data)
  const progress = (category: AttributeCategory): string => {
    const asked = keysOf(category).length
    const done = asked - openIn(category)
    return done === asked ? `All ${done} answered` : `${done} of ${asked} answered`
  }

  const filter = ref<'all' | 'open'>('all')
  const selected = ref(0)
  const focusedKey = ref<string | null>(null)
  const current = computed(() => categories.value.find(c => c.index === selected.value) ?? categories.value[0] ?? null)
  // The one shown stays listed when its last question is answered, so it does not go from under the person.
  const listed = computed(() =>
    filter.value === 'all' ? categories.value : categories.value.filter(c => openIn(c) > 0 || c.index === current.value?.index))
  const setFilter = (value: string) => {
    filter.value = value === 'open' ? 'open' : 'all'
    if (filter.value === 'open' && current.value && openIn(current.value) === 0) {
      selected.value = categories.value.find(c => openIn(c) > 0)?.index ?? selected.value
    }
  }
  const master = ref<HTMLElement | null>(null)
  const pane = ref<HTMLElement | null>(null)
  const formPane = ref<HTMLElement | null>(null)
  const showCategory = (index: number) => {
    selected.value = index
    focusedKey.value = null
    if (pane.value) pane.value.scrollTop = 0
    if (formPane.value) formPane.value.scrollTop = 0
  }

  // Where it opens, once the questions are there. A question the form does not ask now gives focus to the first of its
  // category; one the class does not have, to the first of all.
  const ready = computed(() => !props.attributesLoading && allCategories.value.length > 0)
  watch(ready, async isReady => {
    if (!isReady || !props.start) return
    const { category, key } = props.start
    selected.value = category ?? allCategories.value.find(c => c.questions.some(question => question.key === key))?.index ?? 0
    // The dialog's content comes a tick after the dialog, and the form's questions a tick after that.
    await nextTick()
    await nextTick()
    master.value?.querySelector('.md-row--active')?.scrollIntoView({ block: 'nearest' })
    if (key === undefined || !formPane.value) return
    const target = controlOfScope(formPane.value, `${SCOPE}${key}`) ?? formPane.value.querySelector<HTMLElement>(FOCUSABLE_CONTROL)
    target?.focus()
  }, { immediate: true })

  // An unanswered question is shown as open, in the list and by its own Not answered; it is not an error in the form.
  const formSchema = computed(() => {
    if (!props.attributesSchema) return null
    const { required: _required, ...rest } = props.attributesSchema as Record<string, unknown>
    return rest
  })

  const OUTLINED = { variant: 'outlined', density: 'compact' }
  const FIELD_LOOK = { VTextField: OUTLINED, VTextarea: OUTLINED, VSelect: OUTLINED, VAutocomplete: OUTLINED, VCombobox: OUTLINED, VNumberInput: OUTLINED }

  // THE GUIDE of the category's questions.
  /** The class's guide for a question; where it says nothing, the question's own description, which the form leaves out. */
  const guideEntryOf = (key: string): GuideEntry | undefined => {
    const entry = classGuideEntry(props.itemClass?.guide, key)
    if (entry?.option_description) return entry
    const properties = (props.attributesSchema as { properties?: Record<string, { description?: unknown }> } | null)?.properties
    const description = properties?.[key]?.description
    if (typeof description !== 'string' || description.trim() === '') return entry
    return { ...entry, option_name: key, option_description: description }
  }
  const guide = computed(() => (current.value ? keysOf(current.value) : []).flatMap(key => {
    const entry = guideEntryOf(key)
    if (!entry) return []
    const layer = guideLayer(key, null, entry)
    return [{ key, title: titleOf(key), entry, text: { ...layer, steps: [] }, steps: { key, heading: null, steps: layer.steps }, ends: endsOf(key) }]
  }))
  /** The ends of the flow whose class has help for a question. */
  const endsOf = (key: string) => props.flowEnds.flatMap(flowEnd => {
    const entry = flowEndGuideEntry(flowEnd.guide, flowEnd.end, key)
    if (!entry) return []
    const spoken = [`Help for the flow's ${flowEnd.end}`, flowEnd.name, flowEnd.className].filter(Boolean).join(', ')
    return [{ ...flowEnd, spoken, layer: guideLayer(`${key}:${flowEnd.end}`, null, entry) }]
  })
  /** The elements whose class could not be read, each once: an element can be both ends. */
  const unreadEnds = computed(() =>
    [...new Map(props.flowEnds.filter(({ failed }) => failed).map(({ elementId, name }) => [elementId, name]))])
  /** The question a control belongs to: its id, and those of its field and label, start with its scope. */
  const keyOfId = (id: string): string | null => {
    if (!id.startsWith(SCOPE)) return null
    const rest = id.slice(SCOPE.length)
    return (current.value ? [...keysOf(current.value)] : []).sort((a, b) => b.length - a.length).find(key => rest.startsWith(key)) ?? null
  }
  /** On focus, and on a click too: Safari does not focus a button that is clicked, and Yes and No are buttons. */
  const followInGuide = (event: Event) => {
    const form = event.currentTarget as HTMLElement
    let at = event.target instanceof Element ? event.target : null
    let keys = new Set<string>()
    while (at && at !== form && keys.size === 0) {
      keys = new Set([at, ...at.querySelectorAll('[id]')].map(el => keyOfId(el.id)).filter(key => key !== null))
      at = at.parentElement
    }
    // A click between the questions is on what holds several of them: on none.
    const [key] = keys
    if (keys.size !== 1 || key === focusedKey.value) return
    focusedKey.value = key
    pane.value?.querySelector(`[data-guide-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  /** An issue raised from a guide entry: on the item, and named for what the entry is about. */
  const issueSubject = (id: string, key: string, entry: GuideEntry): IssueSubject => ({
    finding: null,
    element: { id, name: props.itemName ?? '' },
    modelId: flowStore.modelId ?? null,
    topic: titleOf(key),
    description: entry.option_description ?? '',
  })

  // EDITS AND THE WAYS OUT.
  const showDiscardAttributesDialog = ref(false)
  const onAttributesChanged = (changed: object) => {
    pendingAttributes.value = changed
  }
  const onSaveAttributes = () => emit('attributes:save', pendingAttributes.value)
  const onSaveAndClose = () => {
    showDiscardAttributesDialog.value = false
    emit('attributes:save-and-close', pendingAttributes.value)
  }
  const onRevertAttributes = () => {
    pendingAttributes.value = copyOf(lastLoadedAttributesInternal.value)
  }
  const close = () => {
    showDiscardAttributesDialog.value = false
    showAttributesDialog.value = false
    emit('close')
  }
  const onAttemptClose = () => {
    if (attributesDirty.value) showDiscardAttributesDialog.value = true
    else close()
  }

  watch(() => props.show, value => {
    showAttributesDialog.value = value
  })
  watch(() => props.attributesData, loaded => {
    lastLoadedAttributesInternal.value = copyOf(loaded)
    pendingAttributes.value = copyOf(loaded)
  }, { deep: true, immediate: true })
</script>

<template>
  <v-dialog
    v-model="showAttributesDialog"
    :aria-labelledby="titleId"
    height="85vh"
    :persistent="attributesDirty"
    width="90vw"
    @click:outside="onAttemptClose"
    @keydown.esc="onAttemptClose"
    @update:model-value="(open: boolean) => { if (!open) onAttemptClose() }"
  >
    <v-card class="ad-card pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner
        :dirty="canSave"
        icon="mdi-tune-vertical"
        :title="`Attributes of ${itemName ?? 'this element'}`"
        :title-id="titleId"
        @close="onAttemptClose"
      />

      <div class="md-body">
        <v-skeleton-loader v-if="attributesLoading" class="md-whole" type="article, list-item-two-line@4" />
        <StateBlock
          v-else-if="!itemId || !itemClass"
          class="md-whole"
          hint="Its questions come with its class. Choose one on the General tab."
          icon="mdi-shape-outline"
          title="This element has no class yet"
        />
        <StateBlock
          v-else-if="attributesTemplateWarning || !current"
          class="md-whole"
          failed
          icon="mdi-alert-circle-outline"
          title="The questions of this class could not be shown"
        />
        <template v-else>
          <nav ref="master" aria-label="Question categories" class="md-master">
            <div class="md-master-head">
              <span class="md-faint">{{ itemClass.name }} · {{ total - totalOpen }} of {{ total }} answered</span>
              <SegmentedControl
                label="Filter the categories"
                :model-value="filter"
                :options="[{ value: 'all', title: `All · ${total}` }, { value: 'open', title: `Not answered · ${totalOpen}` }]"
                @update:model-value="setFilter"
              />
            </div>
            <button
              v-for="category in listed"
              :key="category.index"
              :aria-current="category.index === current.index ? 'true' : undefined"
              :class="['md-row', { 'md-row--active': category.index === current.index }]"
              type="button"
              @click="showCategory(category.index)"
            >
              <span class="md-row-name">{{ category.label }}</span>
              <span class="md-row-line">
                <span class="md-faint">{{ progress(category) }}</span>
                <span v-if="openIn(category) > 0" aria-hidden="true" class="md-open"><v-icon icon="mdi-circle-outline" size="x-small" />{{ openIn(category) }}</span>
              </span>
            </button>
          </nav>

          <div class="md-pane pa-3">
            <header class="mb-3">
              <h2 class="md-name text-title-large">{{ current.label }}</h2>
              <div class="text-body-medium text-medium-emphasis">{{ progress(current) }}</div>
            </header>
            <section class="md-section">
              <div ref="formPane" class="ad-form md-main" @click="followInGuide" @focusin="followInGuide">
                <v-defaults-provider :defaults="FIELD_LOOK">
                  <AttributesForm
                    :key="current.index"
                    :attributes-data="data"
                    :schema="formSchema"
                    :uischema="current.uischema"
                    @attributes:changed="onAttributesChanged"
                  />
                </v-defaults-provider>
              </div>
              <aside ref="pane" :aria-label="`${current.label} guide`" class="md-aside">
                <h3 class="md-heading">Guide</h3>
                <p v-if="guide.length === 0" class="md-faint">This class has no guide for these questions.</p>
                <div role="status">
                  <template v-if="guide.length > 0">
                    <p v-for="[elementId, name] in unreadEnds" :key="elementId" class="md-faint mb-2">The help of {{ name }} could not be read.</p>
                  </template>
                </div>
                <div
                  v-for="item in guide"
                  :key="item.key"
                  :class="['ad-guide-entry', { 'ad-guide-entry--current': item.key === focusedKey }]"
                  :data-guide-key="item.key"
                >
                  <div class="ad-guide-title">
                    <span class="font-weight-medium">{{ item.title }}</span>
                    <AddIssueButton size="small" :subject="issueSubject(itemId, item.key, item.entry)" />
                  </div>
                  <FactGuide :layers="[item.text]" />
                  <template v-if="item.ends.length > 0">
                    <h4 class="ad-guide-band">For this flow's ends</h4>
                    <v-expansion-panels class="ad-guide-ends" flat variant="accordion">
                      <v-expansion-panel v-for="flowEnd in item.ends" :key="flowEnd.end" :data-flow-end="flowEnd.end">
                        <v-expansion-panel-title :aria-label="flowEnd.spoken" static>
                          <div class="ad-guide-end">
                            <div data-flow-end-line><span class="md-faint">{{ flowEnd.end === 'target' ? 'To' : 'From' }}</span> {{ flowEnd.name }}</div>
                            <div v-if="flowEnd.className" class="md-faint" data-flow-end-line>{{ flowEnd.className }}</div>
                          </div>
                        </v-expansion-panel-title>
                        <v-expansion-panel-text>
                          <FactGuide :layers="[flowEnd.layer]" />
                        </v-expansion-panel-text>
                      </v-expansion-panel>
                    </v-expansion-panels>
                    <h4 v-if="item.steps.steps.length > 0" class="ad-guide-band">General steps</h4>
                  </template>
                  <FactGuide v-if="item.steps.steps.length > 0" :layers="[item.steps]" />
                </div>
              </aside>
            </section>
          </div>
        </template>
      </div>

      <DialogFoot
        :hint="canSave ? '' : 'No changes to save'"
        :main-disabled="!canSave"
        main-icon="mdi-content-save-outline"
        :saving="saving"
        @cancel="onAttemptClose"
        @main="onSaveAttributes"
      >
        <template #end>
          <v-btn v-if="attributesDirty" color="secondary" prepend-icon="mdi-undo" variant="text" @click="onRevertAttributes">Revert</v-btn>
        </template>
      </DialogFoot>
    </v-card>
  </v-dialog>
  <UnsavedChangesPrompt
    changes="attribute changes"
    :saving="saving"
    :show="showDiscardAttributesDialog"
    @discard="close"
    @keep-editing="showDiscardAttributesDialog = false"
    @save-and-close="onSaveAndClose"
  />
</template>

<!-- The list and the details, laid out as in the exposures dialog. -->
<style scoped src="./masterDetail.css"></style>

<style scoped>
  .ad-card {
    display: flex;
    flex-direction: column;
    height: 85vh;
  }
  .ad-guide-entry {
    margin: 0 -14px;
    padding: 8px 14px 10px 12px;
    border-left: 2px solid transparent;
  }
  .ad-guide-entry + .ad-guide-entry {
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* The question in focus. */
  .ad-guide-entry.ad-guide-entry--current {
    border-left-color: rgb(var(--v-theme-secondary));
    background: rgba(var(--v-theme-secondary), 0.1);
  }
  .ad-guide-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  /* Sets the help of the flow's ends apart from the flow class's own steps, whose kinds have amber headings. */
  .ad-guide-band {
    margin: 12px 0 6px;
    font-size: 0.8125rem;
    font-weight: 500;
    color: rgb(var(--v-theme-on-surface));
  }
  .ad-guide-ends {
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: hidden;
  }
  .ad-guide-ends :deep(.v-expansion-panel) {
    background: transparent;
    color: inherit;
  }
  .ad-guide-ends :deep(.v-expansion-panel + .v-expansion-panel) {
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .ad-guide-ends :deep(.v-expansion-panel-title) {
    min-height: 0;
    padding: 6px 10px;
    font-size: inherit;
    line-height: inherit;
  }
  .ad-guide-ends :deep(.v-expansion-panel-text__wrapper) {
    padding: 4px 10px 8px;
  }
  .ad-guide-end {
    min-width: 0;
    padding-inline-end: 8px;
    overflow-wrap: anywhere;
  }
  /* JSON Forms wraps each layout in containers, rows and columns: flattened, one question under another. */
  .ad-form :deep(.v-card),
  .ad-form :deep(.v-sheet) {
    height: auto !important;
    background: transparent;
    overflow: visible !important;
  }
  .ad-form :deep(.v-container),
  .ad-form :deep(.v-row),
  .ad-form :deep(.v-col) {
    display: block !important;
    width: 100% !important;
    max-width: none !important;
    height: auto !important;
    margin: 0 !important;
    padding: 0 !important;
  }
  .ad-form :deep(.control) {
    margin-bottom: 14px;
  }
  .ad-form :deep(.tri-state-boolean) {
    padding: 0;
  }
  /* The question's description is the guide's first text, beside it. */
  .ad-form :deep(.tri-state-boolean__hint) {
    display: none;
  }
  /* Yes, No and Not answered at the shared segmented control's size. */
  .ad-form :deep(.v-btn-toggle) {
    height: 30px;
  }
  .ad-form :deep(.v-btn-toggle .v-btn) {
    height: 28px;
    font-size: 0.75rem;
    letter-spacing: 0.05em;
  }
</style>
