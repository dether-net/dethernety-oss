<script setup lang="ts">
  // Chooses a model, or controls, out of all there are, whatever folder they are in. A model is one, which the host takes
  // and closes the dialog. Controls are added one after the other and handed over together on the way out: the hosts save
  // at once, and one save at a time.
  import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
  import type { Control, ContentIndexEntry, Model } from '@dethernety/dt-core'
  import FactsLine from '@/components/Browser/FactsLine.vue'
  import ControlDialog from '@/components/Dialogs/Control/ControlDialog.vue'
  import ChooserDetail from '@/components/Dialogs/General/ChooserDetail.vue'
  import ChooserDialog from '@/components/Dialogs/General/ChooserDialog.vue'
  import FolderFilter from '@/components/ListPage/FolderFilter.vue'
  import { useModelFacts } from '@/composables/useModelFacts'
  import { useSnackbar } from '@/composables/useSnackbar'
  import { useControlsStore } from '@/stores/controlsStore'
  import { useFolderStore } from '@/stores/folderStore'
  import { useModelsStore } from '@/stores/modelsStore'
  import { pathText } from '@/utils/browserSearch'
  import { bestFirst, countText, type ChooserRow } from '@/utils/chooser'
  import { getNewName } from '@/utils/dataFlowUtils'
  import { folderTreeRows, HOME_ONLY } from '@/utils/folderTree'

  const props = withDefaults(defineProps<{
    kind: 'model' | 'control'
    title: string
    mainLabel?: string
    /** The model chosen now. */
    currentId?: string | null
    /** The model the choice is made in, which cannot stand for itself. */
    ownModelId?: string | null
    /** The controls there already. */
    addedIds?: readonly string[]
    /** A model's issues and risks open their page. Not from the editor: that would leave it, unsaved edits and all. */
    linkFacts?: boolean
  }>(), { mainLabel: 'Select', currentId: null, ownModelId: null, addedIds: () => [] })
  const emit = defineEmits<{
    close: []
    select: [model: { id: string, name: string }]
    add: [controls: Control[]]
    /** To take away a control that was there already. */
    'remove-request': [controlId: string]
  }>()

  const folderStore = useFolderStore()
  const modelsStore = useModelsStore()
  const controlsStore = useControlsStore()
  const { snackBar, fail } = useSnackbar()
  const noun = props.kind === 'model' ? 'models' : 'controls'
  const several = props.kind === 'control'

  // ALL OF THEM, with the folder each is in
  const entries = ref<ContentIndexEntry[]>([])
  const loading = ref(true)
  const error = ref('')
  const load = async () => {
    loading.value = true
    error.value = ''
    const [index] = await Promise.all([folderStore.fetchContentIndex(), folderStore.fetchFolders({ quiet: true })])
    if (index) entries.value = props.kind === 'model' ? index.models : index.controls
    else if (entries.value.length === 0) error.value = `Could not read the ${noun}.`
    loading.value = false
  }
  onMounted(load)

  const folders = computed(() => folderTreeRows(folderStore.folders))
  const folderById = computed(() => new Map(folders.value.map(folder => [folder.id, folder])))
  const all = computed(() => entries.value
    .map(({ id, name, folderId }) => ({
      id,
      name: name || `Untitled ${props.kind}`,
      folderId,
      path: folderId ? folderById.value.get(folderId)?.path ?? 'Unknown folder' : 'Home',
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path)))
  type Entry = (typeof all.value)[number]
  const byId = computed(() => new Map(all.value.map(item => [item.id, item])))

  // THE SEARCH AND THE FILTER
  const search = ref('')
  const inFolder = ref('')
  const found = computed(() => bestFirst(search.value, all.value, item => ({ names: [item.name], line: item.path })))
  const matches = computed(() => {
    if (!inFolder.value) return found.value
    if (inFolder.value === HOME_ONLY) return found.value.filter(item => !item.folderId)
    return found.value.filter(({ folderId }) =>
      folderId === inFolder.value || Boolean(folderId && folderById.value.get(folderId)?.within.includes(inFolder.value)))
  })
  const clear = () => {
    search.value = ''
    inFolder.value = ''
  }

  // THE LIST AND THE CHOSEN ONE
  const picked = ref<string[]>([])
  const badgeOf = ({ id }: Entry) => {
    if (id === props.ownModelId) return 'This model'
    if (id === props.currentId) return 'Current'
    return props.addedIds.includes(id) || picked.value.includes(id) ? 'Added' : undefined
  }
  // A model's issues, risks and when it was opened, as on its tile in the Browser.
  const { load: loadModelFacts, factsOf } = useModelFacts()
  if (props.kind === 'model') loadModelFacts()
  const factsOfItem = (id: string) => (props.kind === 'model' ? factsOf(id) : [])
  const factLinksOf = (model: string) =>
    (props.linkFacts ? { issues: { path: '/issues', query: { model } }, risks: { path: '/risks', query: { model } } } : undefined)
  const iconOf = (item: Entry) => (item.folderId ? 'mdi-folder-outline' : 'mdi-home-outline')
  const rows = computed<ChooserRow[]>(() => matches.value.map(item => ({
    id: item.id,
    name: item.name,
    line: pathText(item.path.split(' / ')),
    lineIcon: iconOf(item),
    lineTitle: item.path,
    lineEnd: factsOfItem(item.id).find(fact => fact.key === 'opened')?.text,
    badge: badgeOf(item),
    disabled: item.id === props.ownModelId,
  })))
  const selected = ref<string | null>(props.currentId)
  const chosen = computed(() => (selected.value ? byId.value.get(selected.value) ?? null : null))

  // What it is: read when it is selected, a moment after, as the arrow keys pass over many.
  type Details = Model | Control
  const details = ref(new Map<string, Details | null>())
  const read = async (id: string) => {
    if (details.value.get(id)) return
    const answer = await (props.kind === 'model'
      ? modelsStore.getModel({ modelId: id })
      : controlsStore.getControl({ controlId: id })
    ).catch(() => null)
    details.value.set(id, answer)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(selected, id => {
    clearTimeout(timer)
    if (id) timer = setTimeout(() => { void read(id) }, 150)
  }, { immediate: true })
  onScopeDispose(() => clearTimeout(timer))
  const chosenDetails = computed(() => (chosen.value ? details.value.get(chosen.value.id) : undefined))
  const classNames = computed(() =>
    ((chosenDetails.value as Control | undefined)?.controlClasses ?? []).map(controlClass => controlClass.name).filter(Boolean).join(', '))

  const hint = computed(() => {
    if (!chosen.value) return loading.value ? '' : `Select a ${props.kind}`
    const badge = badgeOf(chosen.value)
    if (badge === 'Current') return 'This is the current model'
    if (badge === 'Added' && !picked.value.includes(chosen.value.id)) return 'Already added'
    return picked.value.length > 0 ? `${picked.value.length} added` : ''
  })

  const confirm = () => {
    if (!chosen.value) return
    const { id, name } = chosen.value
    if (!several) return emit('select', { id, name })
    picked.value = [...picked.value, id]
    void read(id)
  }
  let closing = false
  const close = async () => {
    // A second press must not take the dialog away before what was added is handed over.
    if (closing) return
    closing = true
    const ids = picked.value.filter(id => !props.addedIds.includes(id))
    if (ids.length > 0) {
      // The hosts show a control as it is handed over, with its classes.
      await Promise.all(ids.map(read))
      emit('add', ids.map(id => (details.value.get(id) as Control | null) ?? { id, name: byId.value.get(id)?.name ?? '' } as Control))
    }
    emit('close')
  }

  const chooser = ref<InstanceType<typeof ChooserDialog> | null>(null)
  const remove = () => {
    if (!chosen.value) return
    const { id } = chosen.value
    // The button goes with the mark: focus leaves it first.
    chooser.value?.focusSearch()
    if (props.addedIds.includes(id)) emit('remove-request', id)
    else picked.value = picked.value.filter(other => other !== id)
  }

  // A NEW CONTROL, in the folder on show, opened to be filled in; back here it is the selected one.
  const newControlId = ref<string | null>(null)
  const creating = ref(false)
  const createControl = async () => {
    if (creating.value) return
    creating.value = true
    const created = await controlsStore.createControl({
      newControl: {
        id: Math.random().toString(36).slice(2, 15),
        name: getNewName({ baseName: 'New Control', existingNames: entries.value.map(entry => entry.name) }),
        description: 'A new control',
      },
      classIds: [],
      folderId: inFolder.value && inFolder.value !== HOME_ONLY ? inFolder.value : undefined,
    }).catch(() => null)
    creating.value = false
    if (created?.id) newControlId.value = created.id
    else fail('Failed to create control')
  }
  const onNewControlClosed = async () => {
    const id = newControlId.value
    newControlId.value = null
    search.value = ''
    await load()
    if (id && byId.value.has(id)) {
      details.value.delete(id)
      selected.value = id
      void read(id)
    }
    chooser.value?.focusSearch()
  }
</script>

<template>
  <ChooserDialog
    ref="chooser"
    v-model:search="search"
    v-model:selected="selected"
    :cancel-label="several ? 'Done' : 'Cancel'"
    :count="countText(matches.length, all.length, all.length === 1 ? kind : noun)"
    :empty-text="all.length === 0 ? `There are no ${noun} yet.` : undefined"
    :error="error"
    :filtered="search !== '' || inFolder !== ''"
    :hint="hint"
    :icon="kind === 'model' ? 'mdi-vector-polyline' : 'mdi-shield-sword-outline'"
    :loading="loading"
    :main-disabled="!chosen || badgeOf(chosen) !== undefined"
    :main-label="several ? 'Add' : mainLabel"
    :rows="rows"
    search-label="Search name or folder"
    :title="title"
    @clear="clear"
    @close="close"
    @confirm="confirm"
    @retry="load"
  >
    <template #filters>
      <div>
        <span aria-hidden="true" class="content-filter-label md-faint">Folder</span>
        <FolderFilter v-model="inFolder" :folders="folders" :items="found" />
      </div>
    </template>
    <template #detail>
      <ChooserDetail
        v-if="chosen"
        :badge="badgeOf(chosen)"
        :name="chosen.name"
        :removable="badgeOf(chosen) === 'Added'"
        @remove="remove"
      >
        <template #line>
          <v-icon class="mr-1" :icon="iconOf(chosen)" size="16" />{{ chosen.path }}
          <FactsLine v-if="factsOfItem(chosen.id).length > 0" class="d-block" :facts="factsOfItem(chosen.id)" :links="factLinksOf(chosen.id)" />
        </template>
        <p v-if="chosenDetails === null" class="md-faint">Could not read this {{ kind }}.</p>
        <template v-else-if="chosenDetails">
          <template v-if="kind === 'control'">
            <h3 class="md-heading">Classes</h3>
            <p class="content-text content-classes text-body-medium">{{ classNames || 'No class' }}</p>
          </template>
          <h3 class="md-heading">Description</h3>
          <p v-if="chosenDetails.description" class="content-text text-body-medium">{{ chosenDetails.description }}</p>
          <p v-else class="md-faint">No description</p>
        </template>
      </ChooserDetail>
      <p v-else-if="!loading" class="md-faint">Select a {{ kind }} to see what it is.</p>
    </template>
    <template v-if="kind === 'control'" #foot-start>
      <v-btn color="secondary" :loading="creating" prepend-icon="mdi-plus" variant="text" @click="createControl">New control</v-btn>
    </template>
  </ChooserDialog>
  <ControlDialog
    v-if="newControlId !== null"
    :id="newControlId"
    :show="true"
    :show-file-actions="false"
    @control:closed="onNewControlClosed"
  />
  <v-snackbar :key="snackBar.seq" v-model="snackBar.show" :color="snackBar.color" timeout="8000">{{ snackBar.message }}</v-snackbar>
</template>

<style scoped src="../../DataFlow/masterDetail.css"></style>

<style scoped>
  .content-filter-label {
    display: block;
    margin-bottom: 3px;
    font-size: 0.75rem;
  }
  .content-text.content-classes {
    margin-bottom: 14px;
  }
  .content-text {
    margin: 0;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
</style>
