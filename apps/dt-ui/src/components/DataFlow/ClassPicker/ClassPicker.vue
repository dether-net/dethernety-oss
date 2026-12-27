<script setup lang="ts">
  // An element's class, in a box: the class it has, with Change and, where the host takes it, Remove; or, without one
  // and while it is being changed, the search for one. "Browse all classes" opens the dialog with the whole catalogue.
  // The host decides on each pick; the box shows a new class once the host has it.
  import { computed, nextTick, ref, toRef, watch } from 'vue'
  import { useRecentClasses } from '@/composables/useRecentClasses'
  import { useClassSuggestionsStore, type ClassCandidate } from '@/stores/classSuggestionsStore'
  import ClassChooserDialog from './ClassChooserDialog.vue'
  import ClassPickerInline from './ClassPickerInline.vue'
  import DefinitionBox from './DefinitionBox.vue'

  interface Props {
    modelValue: string | null
    classLabel: 'COMPONENT' | 'DATA_FLOW' | 'DATA' | 'SECURITY_BOUNDARY' | 'CONTROL'
    componentType?: 'PROCESS' | 'STORE' | 'EXTERNAL_ENTITY' | null
    elementName: string
    elementDescription: string
    modelId: string | undefined
    disabled?: boolean
    /** Which class it has is not known yet: the box is empty. */
    loading?: boolean
    /** Offers to take the class away. */
    removable?: boolean
    /** Over the box, where nothing else says what it holds. */
    heading?: string
    currentClassName?: string | null
    currentClassCategory?: string | null
    currentClassDescription?: string | null
    currentClassModuleName?: string | null
  }
  const props = withDefaults(defineProps<Props>(), {
    componentType: null,
    disabled: false,
    loading: false,
    removable: false,
    heading: '',
    currentClassName: null,
    currentClassCategory: null,
    currentClassDescription: null,
    currentClassModuleName: null,
  })

  const emit = defineEmits<{
    'commit-request': [{ classId: string }]
    'remove-request': []
    'picker:focus': []
    'picker:blur': []
    'picker:browse-open': [{ search: string }]
    'picker:browse-close': []
  }>()

  const store = useClassSuggestionsStore()
  const { push } = useRecentClasses(
    toRef(props, 'modelId'),
    toRef(props, 'classLabel'),
    toRef(props, 'componentType'),
  )

  const root = ref<HTMLElement | null>(null)
  const inline = ref<InstanceType<typeof ClassPickerInline> | null>(null)
  const search = ref('')
  const browsing = ref(false)
  const changing = ref(false)

  const hasClass = computed(() => Boolean(props.modelValue && props.currentClassName))
  // A class no installed module provides any more: it has an id, but no name.
  const isOrphan = computed(() => Boolean(props.modelValue) && !props.currentClassName)
  const showsClass = computed(() => hasClass.value && !changing.value)
  const line = computed(() => [props.currentClassCategory, props.currentClassModuleName].filter(Boolean).join(' · '))

  // The button pressed goes with what the box showed: focus goes to what comes instead, unless it is elsewhere by then.
  const focusBox = async () => {
    await nextTick()
    const active = document.activeElement
    if (active && active !== document.body && !root.value?.contains(active)) return
    if (showsClass.value) root.value?.querySelector<HTMLElement>('.class-picker-change')?.focus()
    else inline.value?.focus()
  }
  const change = () => {
    search.value = ''
    changing.value = true
    void focusBox()
  }
  const keep = () => {
    changing.value = false
    void focusBox()
  }
  const onLeave = (event: KeyboardEvent) => {
    if (!changing.value) return
    // Not also the dialog around it.
    event.stopPropagation()
    keep()
  }

  const onBrowse = () => {
    browsing.value = true
    emit('picker:browse-open', { search: search.value })
  }
  const onBrowseClose = async () => {
    if (!browsing.value) return
    browsing.value = false
    emit('picker:browse-close')
    await nextTick()
    inline.value?.focus()
  }

  // Asked for here, so its outcome may take focus with it.
  let awaited = false
  const onCommitRequest = (payload: { classId: string }) => {
    void onBrowseClose()
    if (hasClass.value && payload.classId === props.modelValue) {
      keep()
      return
    }
    awaited = true
    emit('commit-request', payload)
  }
  const onRemove = () => {
    awaited = true
    emit('remove-request')
  }

  const lookupCandidate = (classId: string): ClassCandidate | undefined => {
    const stateKey = `${props.classLabel}:${props.componentType ?? '_'}`
    const isIt = (item: { classId: string }) => item.classId === classId
    return (store.matchResults.get(stateKey)?.find(item => isIt(item))
      ?? store.listResults.get(stateKey)?.items.find(item => isIt(item))) as ClassCandidate | undefined
  }
  watch(() => props.modelValue, next => {
    changing.value = false
    search.value = ''
    if (awaited) void focusBox()
    awaited = false
    if (!next) return
    // The classes used lately. One without a name anywhere is left out: "Unknown class" would help nobody.
    const candidate = lookupCandidate(next)
    if (candidate) {
      push({
        classId: candidate.classId,
        className: candidate.className,
        classCategory: candidate.classCategory ?? null,
        moduleName: candidate.moduleName,
      })
    } else if (props.currentClassName) {
      push({ classId: next, className: props.currentClassName })
    }
  })
</script>

<template>
  <div ref="root" class="class-picker">
    <h3 v-if="heading" class="class-picker-heading md-heading">{{ heading }}</h3>
    <div v-if="isOrphan && !loading" class="class-picker-orphan text-body-small">
      <span class="text-medium-emphasis">Current:</span>
      <span class="font-italic text-warning">Unknown class</span>
      <v-tooltip
        location="top"
        text="This class is no longer provided by any installed module. Pick a replacement to update this element."
      >
        <template #activator="{ props: tProps }">
          <v-chip
            v-bind="tProps"
            aria-label="Class is retired; replacement needed"
            class="retired-chip"
            color="warning"
            size="x-small"
            variant="tonal"
          >retired</v-chip>
        </template>
      </v-tooltip>
      <span class="text-warning">Pick a replacement.</span>
    </div>

    <DefinitionBox
      :aria-busy="loading"
      aria-label="Class"
      :description="currentClassDescription"
      :line="line"
      :name="showsClass && !loading ? currentClassName : null"
    >
      <ClassPickerInline
        v-if="!loading"
        ref="inline"
        v-model:search="search"
        :class-label="classLabel"
        :component-type="componentType"
        :current-class-id="modelValue"
        :disabled="disabled"
        :element-description="elementDescription"
        :element-name="elementName"
        :model-id="modelId"
        @commit-request="onCommitRequest"
        @leave="onLeave"
        @picker:blur="emit('picker:blur')"
        @picker:focus="emit('picker:focus')"
      />
      <template v-if="!loading" #foot>
        <template v-if="showsClass">
          <v-btn
            aria-label="Change the class"
            class="class-picker-change"
            color="secondary"
            :disabled="disabled"
            size="small"
            variant="text"
            @click="change"
          >Change</v-btn>
          <v-btn
            v-if="removable"
            aria-label="Remove the class"
            class="class-picker-remove"
            color="secondary"
            :disabled="disabled"
            size="small"
            variant="text"
            @click="onRemove"
          >Remove</v-btn>
        </template>
        <template v-else>
          <v-btn class="class-picker-browse" color="secondary" :disabled="disabled" size="small" variant="text" @click="onBrowse">Browse all classes</v-btn>
          <v-btn v-if="changing" class="class-picker-keep" color="secondary" size="small" variant="text" @click="keep">Keep the class</v-btn>
        </template>
      </template>
    </DefinitionBox>

    <ClassChooserDialog
      v-if="browsing"
      :class-label="classLabel"
      :component-type="componentType"
      :current-class-id="modelValue"
      :initial-search="search"
      :return-focus="false"
      :title="elementName ? `Choose a class: ${elementName}` : 'Choose a class'"
      @close="onBrowseClose"
      @commit-request="onCommitRequest"
    />
  </div>
</template>

<style scoped src="../masterDetail.css"></style>

<style scoped>
  /* It fills a column host: the box takes what height there is. */
  .class-picker {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .class-picker-heading {
    flex: none;
    margin-bottom: 6px;
  }
  .class-picker-orphan {
    flex: none;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0 8px;
    margin-bottom: 6px;
  }
</style>
