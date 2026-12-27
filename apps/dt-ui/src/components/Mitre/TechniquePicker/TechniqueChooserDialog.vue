<script setup lang="ts">
  // Chooses MITRE entries of one kind out of all of them, one after the other: it stays open until the person is done. The
  // techniques can be filtered by tactic; mitigations have none.
  import { computed, ref } from 'vue'
  import type { MitreKind } from '@dethernety/dt-core'
  import ChooserDetail from '@/components/Dialogs/General/ChooserDetail.vue'
  import ChooserDialog from '@/components/Dialogs/General/ChooserDialog.vue'
  import FilterMultiSelect from '@/components/ListPage/FilterMultiSelect.vue'
  import MitreDescription from '@/components/Mitre/MitreDescription.vue'
  import { MOST_SIMILAR, useSimilar } from '@/composables/useSimilar'
  import { useTechniqueSuggestionsStore, type CatalogEntry } from '@/stores/techniqueSuggestionsStore'
  import { bestFirst, countText, filterOptions, type ChooserRow } from '@/utils/chooser'
  import { defendUrl, mitreUrl } from '@/utils/mitreUrl'
  import { tacticFacetsOf } from './tacticFacets'

  const props = withDefaults(defineProps<{
    kind: MitreKind
    selectedMitreIds: readonly string[]
    initialSearch?: string
    returnFocus?: boolean
  }>(), { initialSearch: '', returnFocus: true })
  const emit = defineEmits<{ close: [], 'commit-request': [{ mitreId: string, name?: string, tactic?: string | null }], 'remove-request': [mitreId: string] }>()

  const KINDS: Record<MitreKind, { icon: string, framework: string, noun: string }> = {
    ATTACK_TECHNIQUE: { icon: 'mdi-fencing', framework: 'ATT&CK', noun: 'techniques' },
    ATTACK_MITIGATION: { icon: 'mdi-shield-star-outline', framework: 'ATT&CK', noun: 'mitigations' },
    DEFEND_TECHNIQUE: { icon: 'mdi-shield-sun-outline', framework: 'D3FEND', noun: 'techniques' },
    ATLAS_TECHNIQUE: { icon: 'mdi-robot-outline', framework: 'ATLAS', noun: 'techniques' },
    ATLAS_MITIGATION: { icon: 'mdi-shield-star-outline', framework: 'ATLAS', noun: 'mitigations' },
  }
  const about = computed(() => KINDS[props.kind])

  const store = useTechniqueSuggestionsStore()
  const load = () => { void store.hydrateCatalog(props.kind) }
  load()
  const all = computed<CatalogEntry[]>(() =>
    [...(store.catalog.get(props.kind) ?? [])].toSorted((a, b) => a.mitreId.localeCompare(b.mitreId, 'en', { numeric: true })))
  const byId = computed(() => new Map(all.value.map(entry => [entry.mitreId, entry])))
  const loading = computed(() => Boolean(store.isLoading[`catalog:${props.kind}`]))
  const error = computed(() => (!store.isCatalogReady[props.kind] && store.catalogError ? `Could not read the ${about.value.noun}.` : ''))

  // THE SEARCH AND THE FILTER
  const search = ref(props.initialSearch)
  const tactics = ref<string[]>([])
  const found = computed(() => bestFirst(search.value, all.value, entry => ({
    names: [`${entry.mitreId} ${entry.name}`, entry.name], line: entry.tactic ?? '', description: entry.description,
  })))
  const inTactics = (entry: CatalogEntry) => tactics.value.length === 0 || (entry.tactic != null && tactics.value.includes(entry.tactic))
  const matches = computed(() => found.value.filter(inTactics))
  // In the order of the matrix, not of the alphabet.
  const tacticOrder = computed(() => tacticFacetsOf(all.value, props.kind).map(facet => facet.value))
  const tacticOptions = computed(() =>
    filterOptions(found.value, ({ tactic }) => (tactic ? { value: tactic, title: tactic } : null), all.value, tactics.value)
      .toSorted((a, b) => tacticOrder.value.indexOf(a.value) - tacticOrder.value.indexOf(b.value)))
  const clear = () => {
    search.value = ''
    tactics.value = []
  }

  // SIMILAR ONES, by meaning where the platform is set up for it. It looks for them only when no text matches.
  const { similarIds, looking } = useSimilar(search, 4, async text => {
    const query = text.slice(0, 500)
    await store.matchTechniques({ kind: props.kind, query, topN: 25 })
    if (store.matchError) return []
    return (store.matchResults.get(`${props.kind}:${query}`) ?? [])
      .filter(item => item.matchType === 'VECTOR_SIMILARITY').map(item => item.mitreId)
  })
  const similar = computed<CatalogEntry[]>(() => {
    const direct = new Set(found.value.map(entry => entry.mitreId))
    return similarIds.value.flatMap(id => (direct.has(id) ? [] : byId.value.get(id) ?? [])).filter(inTactics).slice(0, MOST_SIMILAR)
  })

  // THE LIST AND THE CHOSEN ONE
  const badgeOf = (entry: CatalogEntry) => (props.selectedMitreIds.includes(entry.mitreId) ? 'Added' : undefined)
  const rows = computed<ChooserRow[]>(() => {
    // Searched, the list is in the order of the matches: a sub-technique does not follow its technique.
    const listed = new Set(search.value.trim() === '' ? matches.value.map(entry => entry.mitreId) : [])
    const rowOf = (entry: CatalogEntry): ChooserRow => ({
      id: entry.mitreId,
      name: `${entry.mitreId} ${entry.name}`,
      line: entry.tactic ?? undefined,
      badge: badgeOf(entry),
      depth: listed.has(entry.mitreId.replace(/\.\d{3}$/, '')) && /\.\d{3}$/.test(entry.mitreId) ? 1 : 0,
    })
    return [...matches.value.map(rowOf), ...similar.value.map(entry => ({ ...rowOf(entry), group: 'Similar' }))]
  })
  const selected = ref<string | null>(null)
  const chosen = computed(() => (selected.value ? byId.value.get(selected.value) ?? null : null))
  const page = computed(() => mitreUrl(chosen.value?.mitreId) ?? defendUrl(chosen.value?.uri))
  const site = computed(() => (page.value ? new URL(page.value).hostname : ''))
  const hint = computed(() => {
    if (!chosen.value) return loading.value ? '' : 'Select one to add it'
    if (badgeOf(chosen.value)) return 'Already added'
    return props.selectedMitreIds.length > 0 ? `${props.selectedMitreIds.length} added` : ''
  })
  const confirm = () => {
    if (!chosen.value) return
    const { mitreId, name, tactic } = chosen.value
    emit('commit-request', { mitreId, name, tactic })
  }

  const chooser = ref<InstanceType<typeof ChooserDialog> | null>(null)
  const focusSearch = () => chooser.value?.focusSearch()
  const remove = () => {
    if (!chosen.value) return
    // The button goes with the mark: focus leaves it first.
    focusSearch()
    emit('remove-request', chosen.value.mitreId)
  }
  defineExpose({ focusSearch })
</script>

<template>
  <ChooserDialog
    ref="chooser"
    v-model:search="search"
    v-model:selected="selected"
    cancel-label="Done"
    :count="countText(matches.length, all.length, about.noun)"
    :empty-text="looking ? 'Looking for similar ones…' : undefined"
    :error="error"
    :filtered="search !== '' || tactics.length > 0"
    :hint="hint"
    :icon="about.icon"
    :loading="loading"
    :main-disabled="!chosen || badgeOf(chosen) !== undefined"
    main-label="Add"
    :return-focus="returnFocus"
    :rows="rows"
    search-label="Search ID, name or description"
    :title="`Choose ${about.framework} ${about.noun}`"
    @clear="clear"
    @close="emit('close')"
    @confirm="confirm"
    @retry="load"
  >
    <template v-if="tacticOrder.length > 0" #filters>
      <div>
        <span aria-hidden="true" class="tactic-label md-faint">Tactic</span>
        <FilterMultiSelect v-model="tactics" block :items="tacticOptions" label="Tactic" searchable />
      </div>
    </template>
    <template #detail>
      <ChooserDetail
        v-if="chosen"
        :badge="badgeOf(chosen)"
        :line="chosen.tactic ?? ''"
        :name="`${chosen.mitreId} ${chosen.name}`"
        :removable="badgeOf(chosen) !== undefined"
        @remove="remove"
      >
        <template v-if="page" #line>
          <template v-if="chosen.tactic"> · </template>
          <a
            :aria-label="`Open ${chosen.mitreId} on ${site}, in a new tab`"
            class="name-link"
            :href="page"
            rel="noopener noreferrer"
            target="_blank"
          >Open on {{ site }}</a>
        </template>
        <h3 class="md-heading">Description</h3>
        <MitreDescription v-if="chosen.description" class="text-body-medium" :text="chosen.description" />
        <p v-else class="md-faint">No description</p>
      </ChooserDetail>
      <p v-else-if="!loading" class="md-faint">Select one to see what it is.</p>
    </template>
  </ChooserDialog>
</template>

<style scoped src="../../DataFlow/masterDetail.css"></style>
<style scoped src="../../DataFlow/SettingsTabs/nameLink.css"></style>

<style scoped>
  .tactic-label {
    display: block;
    margin-bottom: 3px;
    font-size: 0.75rem;
  }
</style>
