<script setup lang="ts">
  // Chooses a class out of the whole catalogue: for an element, one, which the host takes and closes the dialog; for a
  // control (`multiple`), one after the other. The search and the filters work on all the classes; classes the platform
  // finds alike in name or meaning come after the matches, under a heading of their own.
  import { computed, ref } from 'vue'
  import ChooserDetail from '@/components/Dialogs/General/ChooserDetail.vue'
  import ChooserDialog from '@/components/Dialogs/General/ChooserDialog.vue'
  import FilterMultiSelect from '@/components/ListPage/FilterMultiSelect.vue'
  import { MOST_SIMILAR, useSimilar } from '@/composables/useSimilar'
  import { useClassSuggestionsStore, type ListClassesResult } from '@/stores/classSuggestionsStore'
  import { bestFirst, countText, filterOptions, type ChooserRow } from '@/utils/chooser'

  type CatalogueClass = ListClassesResult['items'][number]

  const props = withDefaults(defineProps<{
    title: string
    classLabel: 'COMPONENT' | 'DATA_FLOW' | 'DATA' | 'SECURITY_BOUNDARY' | 'CONTROL'
    componentType?: 'PROCESS' | 'STORE' | 'EXTERNAL_ENTITY' | null
    currentClassId?: string | null
    initialSearch?: string
    /** Takes several: it stays open, and `addedIds` are marked. */
    multiple?: boolean
    addedIds?: readonly string[]
    returnFocus?: boolean
  }>(), {
    componentType: null,
    currentClassId: null,
    initialSearch: '',
    multiple: false,
    addedIds: () => [],
    returnFocus: true,
  })
  const emit = defineEmits<{ close: [], 'commit-request': [{ classId: string }], 'remove-request': [classId: string] }>()

  const store = useClassSuggestionsStore()
  const kind = { classLabel: props.classLabel, ...(props.componentType ? { componentType: props.componentType } : {}) }
  const stateKey = `${props.classLabel}:${props.componentType ?? '_'}`
  const load = () => { void store.loadClasses(kind) }
  load()

  const all = computed<CatalogueClass[]>(() =>
    [...(store.listResults.get(stateKey)?.items ?? []) as CatalogueClass[]].toSorted((a, b) => a.className.localeCompare(b.className)))
  const byId = computed(() => new Map(all.value.map(item => [item.classId, item])))
  const loading = computed(() => Boolean(store.isLoading[`list:${stateKey}`]))
  const error = computed(() => (all.value.length === 0 && store.listError ? 'Could not read the classes.' : ''))

  // THE SEARCH AND THE FILTERS
  const search = ref(props.initialSearch)
  const categories = ref<string[]>([])
  const modules = ref<string[]>([])
  const inCategories = (item: CatalogueClass) =>
    categories.value.length === 0 || (item.classCategory != null && categories.value.includes(item.classCategory))
  const inModules = (item: CatalogueClass) => modules.value.length === 0 || modules.value.includes(item.moduleId)
  const lineOf = (item: CatalogueClass) => [item.classCategory, item.moduleName].filter(Boolean).join(' · ')
  const found = computed(() => bestFirst(search.value, all.value, item => ({
    names: [item.className], line: lineOf(item), description: item.classDescription,
  })))
  const matches = computed(() => found.value.filter(item => inCategories(item) && inModules(item)))

  const categoryOf = ({ classCategory }: CatalogueClass) => (classCategory ? { value: classCategory, title: classCategory } : null)
  const moduleOf = ({ moduleId, moduleName }: CatalogueClass) => ({ value: moduleId, title: moduleName })
  const categoryOptions = computed(() => filterOptions(found.value.filter(inModules), categoryOf, all.value, categories.value))
  const moduleOptions = computed(() => filterOptions(found.value.filter(inCategories), moduleOf, all.value, modules.value))
  const filtered = computed(() => search.value !== '' || categories.value.length > 0 || modules.value.length > 0)
  const clear = () => {
    search.value = ''
    categories.value = []
    modules.value = []
  }

  // SIMILAR ONES, by meaning where the platform is set up for it, which forgives typing errors too. It takes the meaning
  // from a description, so the search is given as one.
  const { similarIds, looking } = useSimilar(search, 2, async query => {
    await store.matchClasses({
      ...kind, elements: [{ name: query, description: query }], topN: 25, fields: ['description', 'category', 'type'],
    })
    if (store.matchError) return []
    // `type_match` is not a match: it is any class of the type, when there is no other.
    return (store.matchResults.get(stateKey) ?? []).filter(item => item.matchType !== 'type_match').map(item => item.classId)
  })
  const similar = computed<CatalogueClass[]>(() => {
    const direct = new Set(found.value.map(item => item.classId))
    return similarIds.value
      .flatMap(id => (direct.has(id) ? [] : byId.value.get(id) ?? []))
      .filter(item => inCategories(item) && inModules(item))
      .slice(0, MOST_SIMILAR)
  })

  // THE LIST AND THE CHOSEN ONE
  const badgeOf = ({ classId }: CatalogueClass) => {
    if (classId === props.currentClassId) return 'Current'
    return props.addedIds.includes(classId) ? 'Added' : undefined
  }
  const rowOf = (item: CatalogueClass): ChooserRow => ({ id: item.classId, name: item.className, line: lineOf(item), badge: badgeOf(item) })
  const rows = computed<ChooserRow[]>(() => [
    ...matches.value.map(rowOf),
    ...similar.value.map(item => ({ ...rowOf(item), group: 'Similar' })),
  ])
  const selected = ref<string | null>(props.currentClassId)
  const chosen = computed(() => (selected.value ? byId.value.get(selected.value) ?? null : null))
  const hint = computed(() => {
    if (!chosen.value) return loading.value ? '' : 'Select a class'
    const badge = badgeOf(chosen.value)
    if (badge) return badge === 'Current' ? 'This is the current class' : 'Already added'
    return props.addedIds.length > 0 ? `${props.addedIds.length} added` : ''
  })
  const confirm = () => {
    if (chosen.value) emit('commit-request', { classId: chosen.value.classId })
  }

  const chooser = ref<InstanceType<typeof ChooserDialog> | null>(null)
  const focusSearch = () => chooser.value?.focusSearch()
  const remove = () => {
    if (!chosen.value) return
    // The button goes with the mark: focus leaves it first.
    focusSearch()
    emit('remove-request', chosen.value.classId)
  }
  defineExpose({ focusSearch })
</script>

<template>
  <ChooserDialog
    ref="chooser"
    v-model:search="search"
    v-model:selected="selected"
    :cancel-label="multiple ? 'Done' : 'Cancel'"
    :count="countText(matches.length, all.length, 'classes')"
    :empty-text="looking ? 'Looking for similar ones…' : undefined"
    :error="error"
    :filtered="filtered"
    :hint="hint"
    icon="mdi-shape-outline"
    :loading="loading"
    :main-disabled="!chosen || badgeOf(chosen) !== undefined"
    :main-label="multiple ? 'Add' : 'Select'"
    :return-focus="returnFocus"
    :rows="rows"
    search-label="Search name, category or description"
    :title="title"
    @clear="clear"
    @close="emit('close')"
    @confirm="confirm"
    @retry="load"
  >
    <template #filters>
      <div class="class-filters">
        <div>
          <span aria-hidden="true" class="class-filter-label md-faint">Category</span>
          <FilterMultiSelect v-model="categories" block :items="categoryOptions" label="Category" searchable />
        </div>
        <div>
          <span aria-hidden="true" class="class-filter-label md-faint">Module</span>
          <FilterMultiSelect v-model="modules" block :items="moduleOptions" label="Module" searchable />
        </div>
      </div>
    </template>
    <template #detail>
      <ChooserDetail
        v-if="chosen"
        :badge="badgeOf(chosen)"
        :line="lineOf(chosen)"
        :name="chosen.className"
        :removable="badgeOf(chosen) === 'Added'"
        @remove="remove"
      >
        <h3 class="md-heading">Description</h3>
        <p v-if="chosen.classDescription" class="class-description text-body-medium">{{ chosen.classDescription }}</p>
        <p v-else class="md-faint">No description</p>
      </ChooserDetail>
      <p v-else-if="!loading" class="md-faint">Select a class to see what it is.</p>
    </template>
  </ChooserDialog>
</template>

<style scoped src="../masterDetail.css"></style>

<style scoped>
  .class-filters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 12px;
  }
  .class-filter-label {
    display: block;
    margin-bottom: 3px;
    font-size: 0.75rem;
  }
  .class-description {
    margin: 0;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
</style>
