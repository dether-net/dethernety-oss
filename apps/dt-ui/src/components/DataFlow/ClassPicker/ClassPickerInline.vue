<script setup lang="ts">
  // The search for an element's class, inside the class box: a search field with the list always under it. Before
  // anything is typed it lists what suits the element, from its name and description, and what was used in the model
  // lately. A click on a row, or Enter in the search, picks.
  import { computed, nextTick, onBeforeUnmount, ref, toRef, watch } from 'vue'
  import FilterSearch from '@/components/ListPage/FilterSearch.vue'
  import { useRecentClasses } from '@/composables/useRecentClasses'
  import { useClassSuggestionsStore, type ClassCandidate } from '@/stores/classSuggestionsStore'

  interface Props {
    classLabel: 'COMPONENT' | 'DATA_FLOW' | 'DATA' | 'SECURITY_BOUNDARY' | 'CONTROL'
    componentType?: 'PROCESS' | 'STORE' | 'EXTERNAL_ENTITY' | null
    /** The class the element has now, marked in the list. */
    currentClassId?: string | null
    elementName: string
    elementDescription: string
    modelId: string | undefined
    disabled?: boolean
  }
  const props = withDefaults(defineProps<Props>(), { componentType: null, currentClassId: null, disabled: false })
  const emit = defineEmits<{
    'commit-request': [{ classId: string }]
    'picker:focus': []
    'picker:blur': []
    /** Esc in an empty search. */
    'leave': [event: KeyboardEvent]
  }>()
  const search = defineModel<string>('search', { default: '' })

  const store = useClassSuggestionsStore()
  const { recent } = useRecentClasses(
    toRef(props, 'modelId'),
    toRef(props, 'classLabel'),
    toRef(props, 'componentType'),
  )
  const stateKey = computed(() => `${props.classLabel}:${props.componentType ?? '_'}`)

  // READING. Without a search, only an element that says something about itself has suggestions. The answer to an
  // earlier question is dropped, and what was listed stays until the new one is there.
  const results = ref<ClassCandidate[]>([])
  const loading = ref(false)
  const failed = ref(false)
  const activeIndex = ref<number | null>(null)
  const query = computed(() => search.value.trim())
  const byName = (item: ClassCandidate) => item.matchType === 'exact_name' || item.matchType === 'fuzzy_name'
  let asked = 0
  const read = async () => {
    const request = ++asked
    const typed = query.value
    failed.value = false
    activeIndex.value = null
    if (!typed && props.elementName.length < 3 && !props.elementDescription) {
      results.value = []
      loading.value = false
      return
    }
    loading.value = true
    await store.matchClasses({
      // What is typed is searched for by itself: next to the element's description it would hardly count.
      elements: [{ name: typed || props.elementName, description: typed || props.elementDescription }],
      classLabel: props.classLabel,
      ...(props.componentType ? { componentType: props.componentType } : {}),
      topN: typed ? 8 : 6,
      fields: ['description', 'category', 'type'],
    })
    if (request !== asked) return
    loading.value = false
    failed.value = Boolean(store.matchError)
    results.value = failed.value ? [] : [...(store.matchResults.get(stateKey.value) ?? [])] as ClassCandidate[]
    // Enter picks the first one only when it was found by its name: one alike in meaning is the person's to choose.
    const first = results.value[0]
    if (first && (first.matchType === 'exact_name' || results.value.every(item => byName(item)))) activeIndex.value = 0
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const readIn = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(() => { void read() }, ms)
  }
  void read()
  watch(query, () => readIn(300))
  watch(() => [props.elementName, props.elementDescription], () => { if (!query.value) readIn(800) })

  // THE LIST
  interface Row { classId: string, name: string, line: string }
  const rowOf = (item: { classId: string, className: string, classCategory?: string | null, moduleName?: string }): Row => ({
    classId: item.classId, name: item.className, line: [item.classCategory, item.moduleName].filter(Boolean).join(' · '),
  })
  const groups = computed<{ heading: string, rows: Row[] }[]>(() => {
    // `type_match` is not a match: it is any class of the type, when there is no other.
    const anyOfType = results.value.filter(item => item.matchType === 'type_match')
      .toSorted((a, b) => a.className.localeCompare(b.className))
    const matched = results.value.filter(item => item.matchType !== 'type_match')
    const listed = new Set(results.value.map(item => item.classId))
    const found = query.value
      ? [
        { heading: '', items: matched.filter(item => item.matchType !== 'vector_similarity') },
        { heading: 'Similar', items: matched.filter(item => item.matchType === 'vector_similarity') },
        { heading: 'Classes of this type', items: anyOfType },
      ]
      : [
        { heading: 'Suggested for this element', items: matched },
        { heading: 'Recently used in this model', items: recent.value.filter(item => !listed.has(item.classId)) },
        { heading: 'Classes of this type', items: anyOfType },
      ]
    return found.filter(group => group.items.length > 0).map(({ heading, items }) => ({ heading, rows: items.map(item => rowOf(item)) }))
  })
  const rows = computed(() => groups.value.flatMap(group => group.rows))
  const note = computed(() => {
    if (loading.value || failed.value) return ''
    if (store.vectorAvailable === false && (query.value || props.elementDescription)) {
      return 'Semantic search is unavailable on this deployment — showing name-based matches.'
    }
    if (store.vectorAvailable === true && !query.value && !props.elementDescription) {
      return 'Add a description to get better suggestions.'
    }
    return ''
  })

  // THE SEARCH FIELD: the arrows and Enter work on the list from it, so the row they are on shows only while it has focus.
  const root = ref<HTMLElement | null>(null)
  const focused = ref(false)
  const focus = () => root.value?.querySelector<HTMLElement>('input')?.focus()
  const onFocus = () => {
    focused.value = true
    emit('picker:focus')
  }
  const onBlur = () => {
    if (!focused.value) return
    focused.value = false
    emit('picker:blur')
  }
  const activeId = computed(() => (focused.value && activeIndex.value !== null ? rows.value[activeIndex.value]?.classId : undefined))
  const move = async (by: 1 | -1) => {
    const { length } = rows.value
    if (length === 0) return
    activeIndex.value = activeIndex.value === null ? (by === 1 ? 0 : length - 1) : (activeIndex.value + by + length) % length
    await nextTick()
    root.value?.querySelector('.md-row--active')?.scrollIntoView({ block: 'nearest' })
  }
  const pick = (classId: string) => {
    if (!props.disabled) emit('commit-request', { classId })
  }
  const onEnter = () => {
    if (activeId.value) pick(activeId.value)
  }

  defineExpose({ focus })

  onBeforeUnmount(() => {
    clearTimeout(timer)
    asked++
    // A field that goes while it has focus does not always say so.
    onBlur()
  })
</script>

<template>
  <div ref="root" class="class-search">
    <!-- Esc is seen before the field, which clears itself on it. -->
    <div class="class-search-box" @keydown.esc.capture="search === '' && emit('leave', $event)">
      <v-icon class="class-search-icon" icon="mdi-magnify" size="18" />
      <FilterSearch
        v-model="search"
        class="class-search-field"
        :disabled="disabled"
        label="Search classes"
        @blur="onBlur"
        @focus="onFocus"
        @keydown.down.prevent="move(1)"
        @keydown.enter.prevent="onEnter"
        @keydown.up.prevent="move(-1)"
      />
    </div>
    <!-- A press on a row leaves focus where it is: a field left by it would save on its own, beside the pick. -->
    <div :aria-busy="loading" class="class-search-list" @mousedown.prevent>
      <p v-if="failed" class="class-search-note" role="alert">
        <span class="text-error">Could not read the suggestions.</span>
        <v-btn class="class-search-retry ml-2" color="secondary" size="small" variant="text" @click="read">Try again</v-btn>
      </p>
      <p v-else-if="rows.length === 0" class="class-search-note md-faint" role="status">
        {{ loading ? 'Loading…' : query ? 'Nothing matches.' : 'Type to search, or browse all classes.' }}
      </p>
      <template v-for="group in groups" :key="group.heading">
        <h4 v-if="group.heading" class="class-search-heading md-heading">{{ group.heading }}</h4>
        <button
          v-for="row in group.rows"
          :key="row.classId"
          :aria-current="row.classId === activeId ? 'true' : undefined"
          :class="['class-search-row', 'md-row', { 'md-row--active': row.classId === activeId }]"
          :disabled="disabled"
          type="button"
          @click="pick(row.classId)"
        >
          <span class="class-search-top">
            <span class="md-row-name">{{ row.name }}</span>
            <span v-if="row.classId === currentClassId" class="class-search-badge">Current</span>
          </span>
          <span v-if="row.line" class="class-search-line md-faint">{{ row.line }}</span>
        </button>
      </template>
      <p v-if="note" class="class-search-note class-search-hint md-faint">{{ note }}</p>
    </div>
  </div>
</template>

<style scoped src="../masterDetail.css"></style>

<style scoped>
  .class-search {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .class-search-box {
    flex: none;
    position: relative;
    display: flex;
    padding: 8px;
  }
  .class-search-icon {
    position: absolute;
    top: 15px;
    left: 16px;
    opacity: 0.7;
    pointer-events: none;
  }
  .class-search-box .class-search-field {
    min-width: 0;
    max-width: none;
    height: 32px;
    padding-left: 32px;
  }
  .class-search-list {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .class-search-heading {
    margin: 0;
    padding: 8px 12px 4px;
  }
  .class-search-row {
    gap: 0;
    padding: 5px 12px 5px 9px;
    line-height: 17px;
  }
  .class-search-row:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .class-search-top {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .class-search-line {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .class-search-badge {
    flex: none;
    padding: 0 8px;
    border-radius: 9px;
    font-size: 0.6875rem;
    line-height: 16px;
    background: rgba(var(--v-theme-on-surface), 0.16);
  }
  .class-search-note {
    margin: 0;
    padding: 10px 12px;
  }
</style>
