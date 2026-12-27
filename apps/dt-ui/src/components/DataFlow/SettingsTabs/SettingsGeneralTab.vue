<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { useFlowStore } from '@/stores/flowStore'
  import { Class, Model } from '@dethernety/dt-core'

  import ClassPicker from '@/components/DataFlow/ClassPicker/ClassPicker.vue'
  import DefinitionBox from '@/components/DataFlow/ClassPicker/DefinitionBox.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import ConfirmClassOrModelChangeDialog from '@/components/Dialogs/DataFlow/ConfirmClassOrModelChangeDialog.vue'
  import ContentChooserDialog from '@/components/Dialogs/Browser/ContentChooserDialog.vue'

  // Interfaces
  interface FormData {
    name: string;
    class: string;
    model: string;
    modelName: string;
    description: string;
    category: string;
  }

  // Props
  interface Props {
    formData: FormData;
    isFromClass: boolean;
    crownJewel: boolean;
    itemClass: Class | null;
    representedModel: Model | null;
    hasDirtyEdits?: boolean;
    // The element's class is still loading, so whether it has a class or a model is not known yet: the box
    // stays empty and the Class and Model buttons are off until it is.
    classLoading?: boolean;
  }

  // Stores
  const flowStore = useFlowStore()

  const props = defineProps<Props>()

  // Emits
  const emit = defineEmits<{
    'update:formData': [value: FormData];
    'update:isFromClass': [value: boolean];
    'update:crownJewel': [value: boolean];
    'openModel': [modelId: string];
    'class-change-commit': [];
    'class-change-discard': [];
    'class-change-cancel': [];
    'saveItem': [];
  }>()

  // Dialog states
  const choosingModel = ref(false)

  const nameRules = [
    (v: string) => !!v || 'Name is required',
    (v: string) => v.length <= 100 || 'Name must be less than 100 characters',
    (v: string) => v.length >= 3 || 'Name must be at least 3 characters',
  ]

  const descriptionRules = [
    (v: string) => v.length <= 1000 || 'Description must be less than 1000 characters',
  ]

  // Computed
  const selectedItem = ref<Node | Edge | null>(null)

  // Type guards
  const isNode = (item: Node | Edge | null): item is Node => {
    return item !== null && typeof item === 'object' && 'type' in item && 'position' in item
  }

  const classLabel = computed<'COMPONENT' | 'DATA_FLOW' | 'SECURITY_BOUNDARY'>(() => {
    const item = selectedItem.value
    if (item && isNode(item)) {
      // @ts-ignore TS2589 — IDE-only false positive on the canvas Node<T,U>
      // narrowing depth; vue-tsc in the build sees the type fine.
      return item.type === 'BOUNDARY' ? 'SECURITY_BOUNDARY' : 'COMPONENT'
    }
    return 'DATA_FLOW'
  })

  const componentType = computed<'PROCESS' | 'STORE' | 'EXTERNAL_ENTITY' | null>(() => {
    const item = selectedItem.value
    if (item && isNode(item) && classLabel.value === 'COMPONENT'
        && (item.type === 'PROCESS' || item.type === 'STORE' || item.type === 'EXTERNAL_ENTITY')) {
      return item.type
    }
    return null
  })

  // Watchers
  const followSelection = () => {
    selectedItem.value = flowStore.selectedItem
  }
  watch(() => flowStore.selectedItem, followSelection)
  onMounted(followSelection)

  const updateFormData = (field: keyof FormData, value: any) => {
    emit('update:formData', { ...props.formData, [field]: value })
  }

  const updateIsFromClass = (value: boolean) => {
    emit('update:isFromClass', value)
  }

  const updateCrownJewel = (value: boolean) => {
    emit('update:crownJewel', value)
  }

  // What was asked for, held until it is confirmed: only then does it go into formData, so a cancel leaves nothing
  // behind. What takes nothing away from the element needs no confirmation.
  type Pending =
    | { kind: 'class', classId: string }
    | { kind: 'model', model: { id: string, name: string } }
    | { kind: 'remove-class' }
    | { kind: 'remove-model' }
  const pending = ref<Pending | null>(null)
  const CONFIRM_MODE = { class: 'change', model: 'link-model', 'remove-class': 'remove', 'remove-model': 'remove-model' } as const
  // Remember last picked class so toggling isFromClass off-then-on restores it.
  const lastPickedClass = ref<string>(props.formData.class || '')

  const ask = (change: Pending) => {
    pending.value = change
    if (props.itemClass || props.representedModel || props.classLoading) return
    applyPending()
    emit('class-change-commit')
  }
  const onPickerCommitRequest = ({ classId }: { classId: string }) => ask({ kind: 'class', classId })

  // An empty class or model, while the element has one, is the parent's signal to take it away.
  const applyPending = () => {
    const change = pending.value
    if (!change) return
    pending.value = null
    // The parent's class-change-commit / class-change-discard handler owns the resulting save, so what the picker
    // held back is not saved a second time.
    blurredFields.value.clear()
    if (change.kind === 'class' || change.kind === 'remove-class') {
      const classId = change.kind === 'class' ? change.classId : ''
      updateFormData('class', classId)
      lastPickedClass.value = classId
    } else {
      const model = change.kind === 'model' ? change.model : null
      emit('update:formData', { ...props.formData, model: model?.id ?? '', modelName: model?.name ?? '' })
    }
  }

  const onClassChangeCommit = () => {
    applyPending()
    emit('class-change-commit')
  }

  const onClassChangeDiscard = () => {
    applyPending()
    emit('class-change-discard')
  }

  const onClassChangeCancel = () => {
    pending.value = null
    emit('class-change-cancel')
  }

  watch(() => props.isFromClass, (now, was) => {
    if (was && !now) {
      lastPickedClass.value = props.formData.class || lastPickedClass.value
    } else if (!was && now && lastPickedClass.value && !props.formData.class) {
      updateFormData('class', lastPickedClass.value)
    }
  })

  // Keep lastPickedClass current with the active element — without this, switching
  // to a different node (which swaps formData) would leave a stale id behind that
  // the isFromClass-off-then-on flow would then incorrectly restore.
  watch(() => props.formData.class, newClass => {
    if (props.isFromClass && newClass) {
      lastPickedClass.value = newClass
    }
  })

  // Reset lastPickedClass when the selected element changes (a different node was clicked). By id: the store replaces
  // the selected element with a new object whenever it changes (a save, a move on the canvas).
  watch(() => flowStore.selectedItem?.id, () => {
    lastPickedClass.value = props.isFromClass ? (props.formData.class || '') : ''
  })

  // Save-on-blur suppression. While the picker has focus or its dialog
  // is open, we hold back saves and coalesce them into a single fire when
  // focus returns to the form.
  const pickerFocused = ref(false)
  const browsing = ref(false)
  const blurredFields = ref<Set<'name' | 'description'>>(new Set())

  // Treat the confirm dialog as part of the picker session — a dialog open
  // means a commit is being decided; saves must not race that decision.
  const pickerActive = computed(() =>
    pickerFocused.value || browsing.value || pending.value !== null,
  )

  watch(pickerActive, active => {
    if (!active && blurredFields.value.size > 0) {
      blurredFields.value.clear()
      emit('saveItem')
    }
  })

  const openModel = () => {
    if (props.representedModel) emit('openModel', props.representedModel.id)
  }

  const onModelChosen = (model: { id: string, name: string }) => {
    choosingModel.value = false
    ask({ kind: 'model', model })
  }

  const DEFINED_BY = [
    { value: 'class', title: 'Class', icon: 'mdi-shape-outline' },
    { value: 'model', title: 'Model', icon: 'mdi-vector-polyline' },
  ]

  const saveItem = (field?: 'name' | 'description') => {
    if (!selectedItem.value) return
    if (pickerActive.value) {
      if (field) blurredFields.value.add(field)
      return
    }
    emit('saveItem')
  }

</script>

<template>
  <v-card v-if="selectedItem" flat>
    <v-container class="general">
      <v-row class="general-row">
        <v-col class="general-fields" cols="7">
          <v-text-field
            label="Name"
            :model-value="formData.name"
            required
            :rules="nameRules"
            @blur="saveItem('name')"
            @update:model-value="updateFormData('name', $event)"
          />
          <v-textarea
            class="general-description"
            hide-details="auto"
            label="Description"
            :model-value="formData.description"
            :rules="descriptionRules"
            @blur="saveItem('description')"
            @update:model-value="updateFormData('description', $event)"
          />
          <v-tooltip v-if="componentType !== null" location="top" :text="crownJewel ? 'Click to unmark it' : 'Mark as an asset an attacker would most want to reach'">
            <template #activator="{ props: tProps }">
              <v-btn
                v-bind="tProps"
                :aria-pressed="crownJewel === true"
                :class="['general-crown', { 'general-crown--on': crownJewel }]"
                color="crownjewel"
                :prepend-icon="crownJewel ? 'mdi-crown' : 'mdi-crown-outline'"
                size="small"
                variant="outlined"
                @click="updateCrownJewel(!crownJewel)"
              >Crown jewel</v-btn>
            </template>
          </v-tooltip>
        </v-col>
        <v-col class="general-definition" cols="5">
          <SegmentedControl
            v-if="isNode(selectedItem)"
            class="general-kind"
            :disabled="classLoading"
            label="What defines this element"
            :model-value="isFromClass ? 'class' : 'model'"
            :options="DEFINED_BY"
            @update:model-value="value => updateIsFromClass(value === 'class')"
          />
          <!-- Keyed: what was typed for one element does not stay for the next. It shows the class the element has, not
               the one asked for, which is not saved yet. -->
          <ClassPicker
            v-if="isFromClass"
            :key="selectedItem?.id"
            :class-label="classLabel"
            :component-type="componentType"
            :current-class-category="itemClass?.category ?? null"
            :current-class-description="itemClass?.description ?? null"
            :current-class-module-name="itemClass?.module?.name ?? null"
            :current-class-name="itemClass?.name ?? null"
            :element-description="formData.description"
            :element-name="formData.name"
            :heading="isNode(selectedItem) ? '' : 'Class'"
            :loading="classLoading"
            :model-id="flowStore.modelId"
            :model-value="itemClass?.id ?? null"
            removable
            @commit-request="onPickerCommitRequest"
            @picker:blur="pickerFocused = false"
            @picker:browse-close="browsing = false"
            @picker:browse-open="browsing = true"
            @picker:focus="pickerFocused = true"
            @remove-request="ask({ kind: 'remove-class' })"
          />
          <DefinitionBox v-else :aria-busy="classLoading" aria-label="Model" :description="representedModel?.description" :name="representedModel?.name">
            <div v-if="!classLoading" class="general-no-model">
              <p class="mb-3 text-body-medium text-medium-emphasis">Another threat model can describe this element in detail.</p>
              <v-btn class="general-choose" color="secondary" size="small" variant="outlined" @click="choosingModel = true">Choose a model</v-btn>
            </div>
            <template v-if="representedModel" #foot>
              <v-btn aria-label="Open the model" color="secondary" size="small" variant="text" @click="openModel">Open</v-btn>
              <v-btn aria-label="Change the model" color="secondary" size="small" variant="text" @click="choosingModel = true">Change</v-btn>
              <v-btn aria-label="Remove the model" color="secondary" size="small" variant="text" @click="ask({ kind: 'remove-model' })">Remove</v-btn>
            </template>
          </DefinitionBox>
        </v-col>
      </v-row>
    </v-container>
  </v-card>
  <div v-else class="pa-4 text-body-medium text-medium-emphasis">Select an element on the canvas to see its settings.</div>

  <!-- Dialogs (moved from parent) -->
  <ConfirmClassOrModelChangeDialog
    v-if="pending"
    :has-dirty-edits="props.hasDirtyEdits"
    :mode="CONFIRM_MODE[pending.kind]"
    :show="true"
    @cancel="onClassChangeCancel"
    @commit-and-change="onClassChangeCommit"
    @discard-and-change="onClassChangeDiscard"
  />
  <ContentChooserDialog
    v-if="choosingModel"
    :current-id="representedModel?.id"
    kind="model"
    :own-model-id="flowStore.modelId"
    :title="`Choose a model: ${formData.name || 'Untitled'}`"
    @close="choosingModel = false"
    @select="onModelChosen"
  />
</template>

<style scoped>
  /* At least the tab's height, so the box on the right reaches its foot and scrolls inside itself. */
  .general {
    min-height: var(--settings-tab-height, 300px);
    display: flex;
    flex-direction: column;
  }
  .general-row {
    flex: 1 1 auto;
  }
  /* The description takes the height the other fields leave: all of it where there is no crown button. */
  .general-fields {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }
  .general-fields > .v-input {
    flex: none;
    width: 100%;
  }
  .general-fields > .general-description {
    flex: 1 1 auto;
  }
  .general-description :deep(textarea) {
    height: 100%;
  }
  .general-definition {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .general-kind {
    align-self: flex-start;
  }
  .general-crown,
  .general-choose {
    height: 30px;
  }
  .general-crown {
    margin-top: 14px;
  }
  .general-crown--on {
    background: rgba(var(--v-theme-crownjewel), 0.16);
  }
  .general-no-model {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 14px;
    text-align: center;
  }
</style>
