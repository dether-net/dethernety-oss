<script setup lang="ts">
  // The confirm for removing data items from an element (untick) or deleting a data item (delete). Removing a link
  // deletes the values modules recorded on it, so the dialog lists them first. It opens at once and waits inside while
  // the values are read; its list follows the store as the read answers.
  import { computed, nextTick, ref, watch } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { useFlowStore } from '@/stores/flowStore'
  import { holderTypeOf, useLinkValuesStore } from '@/stores/linkValuesStore'

  interface Props {
    show: boolean
    mode: 'untick' | 'delete'
    /** The element the items are removed from (untick). */
    holder?: Node | Edge | null
    /** The items removed (untick), or the one item deleted (delete). */
    itemIds: string[]
  }
  const props = withDefaults(defineProps<Props>(), { holder: null })
  const emit = defineEmits<{ confirmed: [], canceled: [] }>()

  const flowStore = useFlowStore()
  const store = useLinkValuesStore()

  const showDialog = ref(props.show)
  const cancelButton = ref<unknown>(null)

  const itemName = (id: string): string => flowStore.dataItems.find((item: { id: string }) => item.id === id)?.name ?? id
  const quoted = (ids: string[]): string => ids.map(id => `'${itemName(id)}'`).join(', ')
  const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

  /** The holder whose links an untick removes; none for a data flow, which records no values. */
  const holderId = computed((): string | null =>
    props.mode === 'untick' && props.holder && holderTypeOf(props.holder) !== null ? props.holder.id : null,
  )
  /**
   * The holders a delete reads again: every element of a holder type whose data items hold the item, the default
   * boundary included. Each is read on its own, so the values stay ready for the views open under this dialog.
   */
  const deleteHolderIds = computed((): string[] => {
    const itemId = props.itemIds[0]
    if (props.mode !== 'delete' || !itemId) return []
    const holders = [...flowStore.nodes, ...(flowStore.defaultBoundary ? [flowStore.defaultBoundary as Node] : [])]
    return [...new Set(holders
      .filter(node => holderTypeOf(node) !== null && Array.isArray(node.data?.dataItems) && node.data.dataItems.includes(itemId))
      .map(node => node.id))]
  })
  /** The holders whose read this dialog waits for. */
  const readHolderIds = computed((): string[] => (props.mode === 'delete' ? deleteHolderIds.value : holderId.value !== null ? [holderId.value] : []))
  /** Whether the removal can delete recorded values at all. */
  const checks = computed(() => props.mode === 'delete' || holderId.value !== null)
  const failed = computed(() => checks.value && store.status === 'error')
  const waiting = computed(() =>
    checks.value && !failed.value &&
    (store.status === 'idle' || store.status === 'loading' || readHolderIds.value.some(id => store.holderLoading.has(id))),
  )
  const known = computed(() => checks.value && !waiting.value && !failed.value)

  const untickEntries = computed(() => props.itemIds.map(id => ({
    id,
    name: itemName(id),
    ...(known.value && holderId.value ? store.recorded(holderId.value, id) : { lines: [] as string[], count: 0 }),
  })))
  const withValues = computed(() => untickEntries.value.filter(entry => entry.count > 0))
  const withoutValues = computed(() => untickEntries.value.filter(entry => entry.count === 0))
  const deleteGroups = computed(() => (props.mode === 'delete' && known.value && props.itemIds[0] ? store.recordedForItem(props.itemIds[0]) : []))

  const hasValues = computed(() => (props.mode === 'untick' ? withValues.value.length > 0 : deleteGroups.value.length > 0))
  const valueCount = computed(() =>
    props.mode === 'untick'
      ? withValues.value.reduce((sum, entry) => sum + entry.count, 0)
      : deleteGroups.value.reduce((sum, group) => sum + group.count, 0),
  )

  const title = computed(() => (props.mode === 'untick' ? (props.itemIds.length === 1 ? 'Remove data item' : 'Remove data items') : 'Delete data item'))

  const question = computed((): string => {
    if (props.mode === 'delete') return `Are you sure you want to delete this Data Item: ${itemName(props.itemIds[0] ?? '')}?`
    if (props.itemIds.length === 1) return `Remove data item ${quoted(props.itemIds)} from this element?`
    if (props.itemIds.length <= 3) return `Remove data items ${quoted(props.itemIds)} from this element?`
    return `Remove these ${props.itemIds.length} data items from this element?`
  })

  const summary = computed((): string | null => {
    if (!hasValues.value) return null
    if (props.mode === 'delete') {
      return `${plural(valueCount.value, 'recorded value', 'recorded values')} on ${plural(deleteGroups.value.length, 'element', 'elements')}`
    }
    if (props.itemIds.length < 2) return null
    const withCount = withValues.value.length
    return `${plural(props.itemIds.length, 'item', 'items')}; ${withCount} ${withCount === 1 ? 'has' : 'have'} ${plural(valueCount.value, 'recorded value', 'recorded values')}`
  })

  /** "it" for one item, "them" for several. */
  const removedOne = computed(() => props.mode === 'delete' || props.itemIds.length === 1)
  const failedText = computed((): string => {
    const removal = props.mode === 'delete' ? 'deleting it' : `removing ${removedOne.value ? 'it' : 'them'}`
    return `Holding details could not be checked; ${removal} may delete recorded values`
  })
  const lead = computed((): string => {
    if (props.mode === 'delete') return 'Deleting it deletes its holding details on every holder:'
    return withValues.value.length === 1
      ? 'Removing it deletes its holding details here:'
      : 'Removing them deletes their holding details here:'
  })
  /** A long untick names its items in every state, unless the list of values already names them. */
  const plainList = computed(() => props.mode === 'untick' && props.itemIds.length > 3 && !hasValues.value)

  const confirmLabel = computed((): string => {
    const deletesValues = hasValues.value || failed.value
    if (props.mode === 'delete') return deletesValues ? 'Delete item and values' : 'Delete'
    return deletesValues ? 'Remove and delete values' : 'Remove'
  })

  const focusCancel = (): void => {
    void nextTick(() => {
      const target = cancelButton.value as { $el?: HTMLElement } | HTMLElement | null
      const element = target && '$el' in target ? target.$el : (target as HTMLElement | null)
      element?.focus?.()
    })
  }

  /**
   * On opening: an idle store starts its read. Otherwise the values are read again, for values recorded since: an
   * untick reads its holder, a delete each holder of the item. A holder read keeps the values ready, so the views this
   * dialog opens over keep their state; a model read would reset them. Values that are not ready (a read running or
   * failed) are read again once for the model, which a holder read would do anyway, once per holder.
   */
  const startRead = (): void => {
    if (!checks.value) return
    if (store.status === 'idle') {
      void store.ensure(flowStore.modelId)
      return
    }
    if (store.status !== 'ready') {
      void store.reload()
      return
    }
    for (const id of readHolderIds.value) void store.reloadHolder(id)
  }

  watch(
    () => props.show,
    show => {
      showDialog.value = show
      if (show) {
        startRead()
        focusCancel()
      }
    },
    { immediate: true },
  )

  const cancel = (): void => {
    showDialog.value = false
    emit('canceled')
  }

  const confirm = (): void => {
    if (waiting.value) return
    showDialog.value = false
    emit('confirmed')
  }

  const tryAgain = (): void => {
    void store.reload()
  }
</script>

<template>
  <v-dialog
    v-model="showDialog"
    max-width="560"
    persistent
    @after-enter="focusCancel"
    @keydown.esc="cancel"
  >
    <v-card class="pa-0 ma-0 rounded-lg">
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 text-body-large d-flex flex-row justify-space-between" color="primary" density="compact" variant="plain">
          <div>
            <v-icon color="foreground" size="small">{{ mode === 'delete' ? 'mdi-trash-can-outline' : 'mdi-database-remove-outline' }}</v-icon>
            <span class="ml-2 text-body-large">{{ title }}</span>
          </div>
        </v-sheet>
      </v-card-title>
      <v-card-text class="pa-0 px-5 pt-5 ma-2 unlink-body">
        <p class="text-body-large unlink-question">{{ question }}</p>

        <!-- The one live region: the line that says where the check stands. The lists below are not announced. -->
        <div aria-live="polite" class="unlink-status">
          <p v-if="waiting" class="text-body-medium mt-3 unlink-waiting">Checking recorded holding details…</p>
          <p v-else-if="failed" class="text-body-medium mt-3 unlink-failed">{{ failedText }}</p>
          <p v-else-if="hasValues && summary" class="text-body-medium mt-3 unlink-summary">{{ summary }}</p>
        </div>

        <v-btn v-if="failed" class="mt-2 unlink-retry" color="secondary" size="small" variant="text" @click="tryAgain">Try again</v-btn>

        <template v-if="!waiting && !failed && hasValues">
          <p class="text-body-medium mt-3 unlink-lead">{{ lead }}</p>
          <div class="unlink-list mt-2">
            <ul v-if="mode === 'untick'">
              <li v-for="entry in withValues" :key="entry.id" class="unlink-item">
                <span class="font-weight-medium">{{ entry.name }}</span>
                <ul>
                  <li v-for="(line, index) in entry.lines" :key="index" class="unlink-line">{{ line }}</li>
                </ul>
              </li>
              <li v-if="withoutValues.length" class="unlink-without">
                {{ quoted(withoutValues.map(entry => entry.id)) }} · no recorded values
              </li>
            </ul>
            <ul v-else>
              <li v-for="group in deleteGroups" :key="group.holderId" class="unlink-holder">
                <span class="font-weight-medium">{{ group.holderName }}</span>
                <ul>
                  <li v-for="(line, index) in group.lines" :key="index" class="unlink-line">{{ line }}</li>
                </ul>
              </li>
            </ul>
          </div>
          <p v-if="mode === 'untick'" class="text-body-medium mt-3">Re-ticking does not restore them.</p>
        </template>

        <div v-if="plainList" class="unlink-list mt-2">
          <ul>
            <li v-for="entry in untickEntries" :key="entry.id" class="unlink-plain">{{ entry.name }}</li>
          </ul>
        </div>
      </v-card-text>
      <v-card-actions class="py-4 px-6 justify-end">
        <v-btn ref="cancelButton" class="unlink-cancel" color="secondary" variant="text" @click="cancel">Cancel</v-btn>
        <v-btn
          class="unlink-confirm"
          :color="mode === 'delete' ? 'error' : 'warning'"
          :disabled="waiting"
          :prepend-icon="mode === 'delete' ? 'mdi-trash-can-outline' : 'mdi-link-variant-off'"
          variant="tonal"
          @click="confirm"
        >{{ confirmLabel }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .unlink-list {
    max-height: 50vh;
    overflow-y: auto;
  }
  .unlink-list ul {
    padding-left: 1.25rem;
  }
</style>
