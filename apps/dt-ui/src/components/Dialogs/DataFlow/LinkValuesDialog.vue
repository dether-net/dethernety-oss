<script setup lang="ts">
  // The expanded view of one holder's link values: its ticked data items beside the detail of one, with each item's
  // edits held until Save sends them in one request. The dialog keeps the holder it opened with, whatever the selection
  // does. It closes only clean, or after the prompt: Save & Close closes only once every link was written.
  import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
  import type { CanvasNode as Node } from '@/utils/canvasModel'
  import { useRouter } from 'vue-router'
  import { useFlowStore } from '@/stores/flowStore'
  import { linkReadText, linkSaveBlockedReason, useLinkValuesStore, type ItemEdits } from '@/stores/linkValuesStore'
  import { droppedWithItem, useLinkEdits } from '@/composables/useLinkEdits'
  import { leaveTo, useLinkLeaveCheck } from '@/composables/useLinkLeaveGuard'
  import type { BackLink } from '@/utils/editorLink'
  import { nodeTypes } from '@/utils/dataFlowUtils'
  import { withdrawLinkEdits } from '@/utils/linkEdits'
  import { FOCUSABLE_CONTROL } from '@/utils/focusable'
  import type { Copy, CopyChange } from '@/utils/holderAnswers'
  import HolderAnswersPane from '@/components/DataFlow/HolderAnswersPane.vue'
  import LinkValueDetail from '@/components/DataFlow/LinkValueDetail.vue'
  import LinkValuesReview from '@/components/Dialogs/Model/LinkValuesReview.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import DataItemEditor, { type DataItemEditorOpen } from '@/components/Dialogs/DataFlow/DataItemEditor.vue'
  import LinkBackButton from '@/components/Dialogs/General/LinkBackButton.vue'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'

  type Filter = 'all' | 'not-recorded'

  interface Props {
    holder: Node
    initialItemId?: string
    initialFilter?: 'not-recorded'
    /** The field to focus when a cell opened the dialog. */
    initialKey?: string
    /** What opened the dialog: a cell, the "not recorded" button, or the maximise. */
    opener?: 'cell' | 'gap' | 'expand'
    /** The way back to the module view a link opened the dialog from. */
    back?: BackLink
  }
  const props = withDefaults(defineProps<Props>(), {
    initialItemId: undefined,
    initialFilter: undefined,
    initialKey: undefined,
    opener: 'expand',
    back: undefined,
  })
  const router = useRouter()
  // `leave` comes just before the `close` of a close that leaves the editor (Back, or a leave the editor's guard
  // stopped), so the editor does not show its own Back for the moment between them. The Data dialog it opens over itself
  // passes on its messages.
  const emit = defineEmits<{
    close: []
    leave: []
    /** A flow's name was followed: the owner closes this dialog and opens the flow. */
    'open-flow': [flowId: string]
    'update:snackBar': [payload: { show: boolean; message: string; color: string }]
  }>()

  const flowStore = useFlowStore()
  const store = useLinkValuesStore()
  const uid = `lv-${useId()}`
  const titleId = `${uid}-title`
  const root = ref<HTMLElement | null>(null)

  // The holder as the store holds it now, by the id it opened with.
  const holderId = props.holder.id
  const holder = computed((): Node => {
    if (holderId === flowStore.defaultBoundaryId && flowStore.defaultBoundary) return flowStore.defaultBoundary as Node
    return (flowStore.nodes.find((n: Node) => n.id === holderId) as Node | undefined) ?? props.holder
  })
  const holderName = computed(() => store.holderName(holderId, 'this element'))

  // The values as read: until they are, nothing is counted, marked or edited, and what is held stays.
  const ready = computed(() => store.status === 'ready')
  const readState = computed((): 'loading' | 'error' | null =>
    store.status === 'error' ? 'error' : store.status === 'ready' ? null : 'loading')
  const readText = computed(() => (readState.value ? linkReadText(readState.value) : ''))
  const saveBlockedReason = computed(() => (readState.value ? linkSaveBlockedReason(readState.value) : undefined))

  const itemsById = computed(() => new Map(flowStore.dataItems.map((item: { id: string }) => [item.id, item as { id: string, name?: string, description?: string }])))
  const ticked = computed((): string[] => {
    const ids = holder.value?.data?.dataItems
    return Array.isArray(ids) ? (ids as string[]).filter(id => itemsById.value.has(id)) : []
  })
  // Each item's unsaved edits, so the list reads what the form shows: its counts, marks and summaries alike.
  const linkEdits = useLinkEdits({ one: 'item', many: 'items' })
  const pending = (itemId: string): Record<string, unknown> | undefined => linkEdits.editsOf(holderId, itemId).values
  const unrecordedNow = computed(() => new Set(store.unrecordedItemIds(holder.value, ticked.value, pending)))
  const gaps = computed(() => new Set(store.gapItemIds(holder.value, ticked.value, pending)))
  const disagreeing = computed(() => new Set(store.conflictedItemIds(holderId, ticked.value)))

  // Filters. The "Not recorded" list is taken when the filter is chosen and when a read makes the values ready, never on
  // an edit or a save, so an item edited or saved under it stays listed until the filter is chosen again.
  /**
   * A line of the view's own in the status line: what a delete took with it. It ends, as the model-wide view's does, on
   * the next edit, Revert, an item's Discard, a filter or a save.
   */
  const notice = ref('')
  const filter = ref<Filter>(props.initialFilter === 'not-recorded' ? 'not-recorded' : 'all')
  const taken = ref<string[]>([])
  const takeList = () => { taken.value = [...unrecordedNow.value] }
  const setFilter = (next: Filter) => {
    endNotice()
    filter.value = next
    takeList()
  }
  takeList()
  watch(() => store.status, (status, previous) => {
    if (status === 'ready' && previous !== 'ready') takeList()
  })

  const listed = computed((): string[] =>
    filter.value === 'all' ? ticked.value : ticked.value.filter(id => taken.value.includes(id)))

  const selected = ref<string | null>(
    props.initialItemId && listed.value.includes(props.initialItemId) ? props.initialItemId : (listed.value[0] ?? null))
  watch(listed, ids => {
    if (selected.value === null || !ids.includes(selected.value)) selected.value = ids[0] ?? null
  })

  // Each item's edits, until they are saved or reverted, and the save that sends them.
  const { dirty, saving, errorLine, statusLine } = linkEdits
  const editsOf = (itemId: string): ItemEdits => linkEdits.editsOf(holderId, itemId)
  const changed = (itemId: string): boolean => linkEdits.changed(holderId, itemId)
  const notSaved = (itemId: string): boolean => linkEdits.notSaved(holderId, itemId)
  const setEdits = (itemId: string, next: ItemEdits) => {
    endNotice()
    linkEdits.setEdits(holderId, itemId, next)
  }

  // All of the items at once: the row above them, for two or more, and its pane in place of one item's.
  const allShown = ref(false)
  const showItem = (itemId: string) => {
    allShown.value = false
    selected.value = itemId
  }
  const columns = computed(() => store.columnsFor(holder.value))
  const offersAll = computed(() => ticked.value.length > 1 && columns.value.length > 0)
  watch(offersAll, offered => { if (!offered) allShown.value = false })
  /** The answers chosen in the pane, kept while a read or an item's detail takes its place. */
  const chosenForAll = ref<Record<string, string>>({})
  const holderWords = computed(() => (nodeTypes[holder.value.type ?? '']?.displayName ?? 'Element').toLowerCase())
  const copies = computed((): Copy[] => ticked.value.map(itemId => ({
    itemId,
    name: itemsById.value.get(itemId)?.name || itemId,
    stored: store.linkValue(holderId, itemId) ?? { values: {} },
    edits: editsOf(itemId),
  })))
  /** The edits from before the last fill or replace, for its Undo: it ends with the line that said it. */
  const undoSnapshot = ref<ReturnType<typeof linkEdits.snapshot> | null>(null)
  const endNotice = () => {
    notice.value = ''
    undoSnapshot.value = null
  }
  const status = ref<HTMLElement | null>(null)
  const applyToAll = async (changes: CopyChange[], done: string) => {
    const taken = linkEdits.snapshot()
    for (const { copy, next } of changes) linkEdits.setEdits(holderId, copy.itemId, next)
    notice.value = done
    undoSnapshot.value = taken
    await nextTick()
    status.value?.focus()
  }
  const undoApply = async () => {
    if (!undoSnapshot.value) return
    linkEdits.restore(undoSnapshot.value)
    endNotice()
    notice.value = 'Undone'
    await nextTick()
    status.value?.focus()
  }

  const masterItem = (itemId: string): HTMLElement | null =>
    [...(root.value?.querySelectorAll<HTMLElement>('.lv-master-item') ?? [])].find(el => el.dataset.itemId === itemId) ?? null

  /** After an action that takes away the control it was on: the selected item of the list. */
  const focusSelected = async () => {
    await nextTick()
    if (allShown.value) root.value?.querySelector<HTMLElement>('.lv-master-all')?.focus()
    else if (selected.value) masterItem(selected.value)?.focus()
  }

  const revert = () => {
    endNotice()
    linkEdits.clear()
    // An answer chosen for all items and not applied would read as pending once nothing is.
    chosenForAll.value = {}
    void focusSelected()
  }

  const discardItem = (itemId: string) => {
    endNotice()
    linkEdits.discard(holderId, itemId)
    void focusSelected()
  }

  // The list: each item's summary and marks, and its name for a screen reader with them.
  // With one field enabled, its value needs no field name.
  const onlyField = computed((): string | undefined => {
    const columns = store.columnsFor(holder.value)
    return columns.length === 1 ? columns[0].key : undefined
  })
  const summary = (itemId: string): string => {
    const lines = store.recorded(holderId, itemId, pending, onlyField.value).lines
    return lines.length > 0 ? lines.join(' · ') : 'Nothing recorded'
  }
  const marksOf = (itemId: string) => ({
    dirty: changed(itemId),
    notSaved: notSaved(itemId),
    disagree: ready.value && disagreeing.value.has(itemId),
    ring: ready.value && gaps.value.has(itemId),
    unrecorded: ready.value && !gaps.value.has(itemId) && unrecordedNow.value.has(itemId),
  })
  const nameOf = (itemId: string): string => {
    const marks = marksOf(itemId)
    return [
      itemsById.value.get(itemId)?.name || itemId,
      marks.dirty ? 'Unsaved changes' : null,
      marks.notSaved ? 'Not saved' : null,
      marks.disagree ? 'Values disagree' : null,
      marks.ring ? 'Not recorded' : null,
      marks.unrecorded ? 'Not recorded, optional' : null,
    ].filter(Boolean).join(', ')
  }
  const describedByOf = (itemId: string): string =>
    [itemsById.value.get(itemId)?.description ? `${uid}-${itemId}-description` : null, `${uid}-${itemId}-summary`]
      .filter(Boolean).join(' ')

  /** Saves every changed item; true when every link was written. The form and every way out wait while it runs. */
  const save = async (): Promise<boolean> => {
    endNotice()
    const ok = await linkEdits.save(ready.value)
    // As after Revert: once everything is written, no answer chosen for all items waits to be applied.
    if (ok) chosenForAll.value = {}
    return ok
  }

  const focusInside = (element: Element | null) => {
    const target = element?.querySelector<HTMLElement>(FOCUSABLE_CONTROL) ?? (element as HTMLElement | null)
    target?.focus()
  }

  /** Lists every item when the filter leaves this one out, so that it can be shown. */
  const reveal = async (itemId: string) => {
    if (!listed.value.includes(itemId)) setFilter('all')
    await nextTick()
  }

  /**
   * After a save that did not write everything: the first refused field, else the first item not sent. False when
   * there is nothing to point at, after a save that timed out or failed as a whole.
   */
  const focusProblem = async (): Promise<boolean> => {
    const refused = ticked.value.find(id => (editsOf(id).refusals?.length ?? 0) > 0)
    if (refused) {
      await reveal(refused)
      showItem(refused)
      await nextTick()
      focusInside(root.value?.querySelector('[data-refused="true"]') ?? root.value?.querySelector('.lv-refusals-top') ?? null)
      return true
    }
    const notSent = ticked.value.find(id => !!editsOf(id).unsent)
    if (!notSent) return false
    await reveal(notSent)
    masterItem(notSent)?.focus()
    return true
  }

  // A save that changes more than one item lists every change first; one item's is written at once.
  const listsFirst = computed(() => linkEdits.changedEntries.value.length > 1)
  /** What the open list's Save goes on with: the plain save, or the one that closes; none while the list is closed. */
  const reviewing = ref<(() => Promise<void>) | null>(null)
  const onSave = async () => {
    if (listsFirst.value) reviewing.value = writeAndStay
    else await writeAndStay()
  }
  const reviewSave = async () => {
    // A read started while the list was open: nothing can be saved until it ends, and the list stays as it is.
    if (!ready.value || !reviewing.value) return
    const write = reviewing.value
    reviewing.value = null
    await nextTick()
    await write()
  }
  const reviewBack = async () => {
    reviewing.value = null
    pendingLeave = null
    await focusSave()
  }
  /** Save, where the person was before the list; the status line while Save waits for a read. */
  const focusSave = async () => {
    await nextTick()
    const button = root.value?.querySelector<HTMLButtonElement>('.lv-save')
    ;(button && !button.disabled ? button : status.value)?.focus()
  }
  /** Keep current, from the list: the item keeps its value for these keys. With nothing left to save, the list goes. */
  const keepCurrent = async (itemId: string, keys: string[]) => {
    const link = store.linkValue(holderId, itemId)
    setEdits(itemId, withdrawLinkEdits({
      contributions: store.contributions.map(({ contribution }) => contribution),
      shown: link?.values ?? {},
      conflicts: link?.conflicts,
      edits: editsOf(itemId),
    }, keys))
    if (dirty.value) return
    reviewing.value = null
    pendingLeave = null
    await focusSelected()
  }

  // Save turns disabled once everything is written, which would drop focus to the page: it goes to the item shown.
  const writeAndStay = async () => {
    if (await save()) {
      await focusSelected()
      return
    }
    if (!(await focusProblem())) await focusSave()
  }

  // Closing.
  const closing = ref(false)
  const promptOpen = ref(false)
  /** A close, a save, the prompt or the list of changes is under way: no other way out starts. */
  const occupied = computed(() => closing.value || saving.value || promptOpen.value || reviewing.value !== null)
  let returnFocus: Element | null = null

  /** The close button, Esc and an outside click. Safe to run twice: Esc on a clean dialog also closes the overlay. */
  const attemptClose = () => {
    if (occupied.value) return
    if (!dirty.value) {
      closing.value = true
      emit('close')
      return
    }
    returnFocus = document.activeElement
    promptOpen.value = true
  }

  // A way out other than a plain close: leaving the editor, or a flow's name. While dirty it stops and the prompt
  // decides; it goes on after Discard or a save that wrote every link.
  let pendingLeave: (() => void) | null = null
  const leavingEditor = (proceed: () => void) => () => {
    emit('leave')
    emit('close')
    proceed()
  }
  useLinkLeaveCheck({
    saving,
    dirty,
    ask: proceed => {
      if (reviewing.value) return
      pendingLeave = leavingEditor(proceed)
      attemptClose()
    },
  })
  const closeAndLeave = () => {
    closing.value = true
    const leave = pendingLeave
    pendingLeave = null
    if (leave) leave()
    else emit('close')
  }
  const openFlow = (flowId: string) => {
    if (occupied.value) return
    pendingLeave = () => emit('open-flow', flowId)
    if (dirty.value) attemptClose()
    else closeAndLeave()
  }

  // Edit on the item: its Data dialog opens over the view, which keeps everything, unsaved edits included; focus comes
  // back to Edit on the item when it closes.
  const editor = ref<{ open: (args: DataItemEditorOpen) => void } | null>(null)
  const editItem = (itemId: string) => {
    if (occupied.value) return
    editor.value?.open({ action: 'edit', itemId })
  }
  const onEditorClosed = async () => {
    await nextTick()
    root.value?.querySelector<HTMLElement>('.lv-edit-item')?.focus()
  }
  // A delete from it: the item leaves the list, with its unsaved edits, said once in the status line, and focus goes to
  // the next item, else the previous, else the filter. Where it stood is read while the list still shows it.
  let afterDelete: { next: string | null, name: string } | null = null
  const onItemDeleting = (itemId: string) => {
    const ids = listed.value
    const at = ids.indexOf(itemId)
    afterDelete = {
      next: at === -1 ? null : (ids[at + 1] ?? ids[at - 1] ?? null),
      name: itemsById.value.get(itemId)?.name || 'the item',
    }
  }
  const onItemDeleted = async (itemId: string) => {
    const was = afterDelete
    afterDelete = null
    endNotice()
    notice.value = linkEdits.forgetItem(itemId) ? droppedWithItem(was?.name ?? 'the item') : ''
    if (was?.next && listed.value.includes(was.next)) selected.value = was.next
    await nextTick()
    const target = (was?.next ? masterItem(was.next) : null) ?? root.value?.querySelector<HTMLElement>('.lv-filters button[aria-pressed="true"]')
    target?.focus()
  }

  // Back to the module view a link came from: as a close, and the leave goes on only once the close does. Nothing is
  // kept for later while a close, a save or the prompt is under way.
  // True when it started the leave at once; false while it asks first, or does nothing.
  const goBack = (): boolean => {
    const back = props.back
    if (!back || occupied.value) return false
    pendingLeave = leavingEditor(() => leaveTo(router, back))
    if (dirty.value) {
      attemptClose()
      return false
    }
    closeAndLeave()
    return true
  }

  const keepEditing = async () => {
    pendingLeave = null
    promptOpen.value = false
    await nextTick()
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus()
  }

  const discard = () => {
    promptOpen.value = false
    linkEdits.clear()
    closeAndLeave()
  }

  const saveAndClose = async () => {
    // Nothing can be saved until the values are read: the prompt stays, and says why.
    if (!ready.value) return
    if (listsFirst.value) {
      promptOpen.value = false
      reviewing.value = writeAndClose
      return
    }
    await writeAndClose()
  }
  const writeAndClose = async () => {
    const ok = await save()
    promptOpen.value = false
    if (ok) {
      closeAndLeave()
      return
    }
    pendingLeave = null
    // The prompt has gone with the button that was focused: back to where the person was, unless a mark is shown.
    if (!(await focusProblem())) await keepEditing()
  }

  // Focus on open: the field asked for (by a cell, or a finding), or the first one when that is not asked here; the first
  // field not recorded; or the selected item of the list.
  let focusedOnOpen = false
  const focusOnOpen = async () => {
    if (focusedOnOpen) return
    await nextTick()
    const fields = [...(root.value?.querySelectorAll<HTMLElement>('[data-field-key]') ?? [])]
    let target: Element | null = null
    if (props.initialKey) target = fields.find(el => el.dataset.fieldKey === props.initialKey) ?? fields[0] ?? null
    else if (props.opener === 'gap') target = root.value?.querySelector('[data-unrecorded="true"]') ?? null
    if (target) {
      focusInside(target)
    } else if (selected.value) {
      masterItem(selected.value)?.focus()
    }
    // Only focus in the view counts: at mount its content may not be there yet while the button that opened it still
    // has focus, and the dialog's own focus, after it shows, must not be the last word then.
    focusedOnOpen = root.value?.contains(document.activeElement) === true
  }

  // The panes and the list go when the values stop being read; focus in them would fall to the page. It goes to Try again,
  // else to the title, and from the title on to Try again once a read that was loading fails.
  watch(readState, async state => {
    if (!state) return
    const title = root.value?.querySelector('.lv-dialog-title')
    const pane = root.value?.querySelector('.lv-detail-pane')
    const active = document.activeElement
    if (!pane?.contains(active) && !active?.closest('.lv-master-row') && active !== title) return
    await nextTick()
    ;(root.value?.querySelector<HTMLElement>('.lv-retry') ?? root.value?.querySelector<HTMLElement>('.lv-dialog-title'))?.focus()
  })

  onMounted(() => { void focusOnOpen() })
  // A link can open the view before the values are read; its list and fields come with them, so it focuses then, once:
  // not while its prompt is open, not when focus is already in it, and not away from an overlay (a menu) that has it.
  let readyFocusDone = false
  watch(ready, isReady => {
    if (!isReady || readyFocusDone) return
    readyFocusDone = true
    const active = document.activeElement
    if (promptOpen.value || root.value?.contains(active)) return
    // Another overlay (a menu) keeps its focus; this view's own dialog, which focuses its container, does not count.
    const own = root.value?.closest('.v-overlay__content')
    if (active instanceof Element && active.closest('.v-overlay-container') && !own?.contains(active)) return
    focusedOnOpen = false
    void focusOnOpen()
  })
  onBeforeUnmount(() => { linkEdits.dispose() })
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    :close-on-back="false"
    height="85vh"
    :model-value="true"
    :persistent="dirty || saving"
    width="90vw"
    @after-enter="focusOnOpen"
    @click:outside="attemptClose"
    @keydown.esc="attemptClose"
    @update:model-value="(open: boolean) => { if (!open) attemptClose() }"
  >
    <v-card class="lv-dialog pa-0 ma-0 rounded-lg">
      <div ref="root" class="lv-root">
        <v-sheet class="lv-head pa-2 ma-0 d-flex flex-row justify-space-between align-center" color="primary">
          <div class="d-flex align-center">
            <v-icon class="mr-2" color="tertiary" icon="mdi-database-outline" size="small" />
            <span :id="titleId" class="lv-dialog-title text-body-large" tabindex="-1">Holdings of {{ holderName }}</span>
            <span v-if="dirty" aria-label="Unsaved changes" class="lv-title-dirty ml-1" role="img">●</span>
          </div>
          <span class="lv-grow" />
          <LinkBackButton
            v-if="back"
            :back="back"
            class="lv-back mr-2"
            color="foreground"
            :go="goBack"
            size="small"
          />
          <v-btn
            aria-label="Close"
            class="lv-close"
            color="foreground"
            :disabled="saving"
            icon="mdi-close"
            size="medium"
            variant="text"
            @click="attemptClose"
          />
        </v-sheet>

        <!-- A bordered shell under the title: the list of held items beside the detail of one. -->
        <div class="lv-body">
          <div class="lv-master">
            <div class="lv-master-head">
              <span class="lv-master-head-title">Data items {{ holderName }} holds{{ ready ? ` · ${ticked.length}` : '' }}</span>
              <div class="d-flex align-center flex-wrap ga-2">
                <SegmentedControl
                  class="lv-filters lv-seg"
                  label="Filter the items"
                  :model-value="filter"
                  :options="[
                    { value: 'all', title: ready ? `All · ${ticked.length}` : 'All', class: 'lv-filter-all' },
                    { value: 'not-recorded', title: ready ? `Not recorded · ${unrecordedNow.size}` : 'Not recorded', class: 'lv-filter-nr' },
                  ]"
                  @update:model-value="setFilter($event as Filter)"
                />
                <span v-if="ready && disagreeing.size > 0" class="lv-disagree-count text-body-small">Values disagree · {{ disagreeing.size }}</span>
              </div>
            </div>

            <button
              v-if="ready && offersAll"
              :aria-current="allShown ? 'true' : undefined"
              :class="['lv-master-row', 'lv-master-all', { 'lv-master-item--active': allShown }]"
              type="button"
              @click="allShown = true"
            >
              <span class="lv-master-name">All {{ ticked.length }} items</span>
              <span class="lv-master-summary text-body-small text-medium-emphasis">Answer for all of them at once</span>
            </button>
            <p v-if="readState" class="lv-read-state pa-3 text-body-medium">{{ readText }}</p>
            <p v-else-if="ticked.length === 0" class="lv-empty pa-3 text-body-medium">{{ holderName }} holds no data items yet. Tick them in the Data tab.</p>
            <p v-else-if="listed.length === 0" class="lv-empty pa-3 text-body-medium">Nothing left to record</p>
            <ul v-else class="lv-master-list">
              <li v-for="itemId in listed" :key="itemId">
                <button
                  :aria-current="itemId === selected && !allShown ? 'true' : undefined"
                  :aria-describedby="describedByOf(itemId)"
                  :aria-label="nameOf(itemId)"
                  :class="['lv-master-row', 'lv-master-item', { 'lv-master-item--active': itemId === selected && !allShown }]"
                  :data-item-id="itemId"
                  type="button"
                  @click="showItem(itemId)"
                >
                  <span class="lv-master-line">
                    <span class="lv-master-name">{{ itemsById.get(itemId)?.name || itemId }}</span>
                    <span v-if="marksOf(itemId).dirty" aria-hidden="true" class="lv-mark-dirty">●</span>
                  </span>
                  <!-- Not shown, to keep the list short, but still read with the item. -->
                  <span
                    v-if="itemsById.get(itemId)?.description"
                    :id="`${uid}-${itemId}-description`"
                    class="lv-master-description d-sr-only"
                  >{{ itemsById.get(itemId)?.description }}</span>
                  <span :id="`${uid}-${itemId}-summary`" class="lv-master-summary text-body-small text-medium-emphasis">{{ summary(itemId) }}</span>
                  <span class="lv-marks">
                    <span v-if="marksOf(itemId).notSaved" class="lv-mark lv-mark-notsaved text-error">Not saved</span>
                    <span v-if="marksOf(itemId).disagree" class="lv-mark lv-mark-disagree">Values disagree</span>
                    <span v-if="marksOf(itemId).ring" class="lv-mark lv-mark-ring">Not recorded</span>
                    <span v-else-if="marksOf(itemId).unrecorded" class="lv-mark lv-mark-unrecorded text-medium-emphasis">Not recorded, optional</span>
                  </span>
                </button>
              </li>
            </ul>
          </div>

          <div class="lv-detail-pane pa-3">
            <div v-if="readState" class="lv-read-state d-flex align-center flex-wrap ga-2 text-body-medium">
              <span>{{ readText }}</span>
              <v-btn
                v-if="readState === 'error'"
                class="lv-retry text-none"
                size="small"
                variant="outlined"
                @click="store.reload()"
              >Try again</v-btn>
            </div>
            <HolderAnswersPane
              v-else-if="allShown"
              v-model:chosen="chosenForAll"
              :columns="columns"
              :copies="copies"
              :holder-words="holderWords"
              :saving="saving"
              @apply="applyToAll"
            />
            <LinkValueDetail
              v-else-if="selected"
              :key="selected"
              :edits="editsOf(selected)"
              :holder="holder"
              :item-id="selected"
              :saving="saving"
              @discard-item="discardItem(selected!)"
              @edit-item="editItem"
              @open-flow="openFlow"
              @update:edits="setEdits(selected!, $event)"
            />
          </div>
        </div>

        <div class="lv-foot d-flex align-center flex-wrap ga-2 px-4 py-2 border-t-thin">
          <span ref="status" aria-live="polite" class="lv-status text-body-medium" tabindex="-1">{{ notice || statusLine }}</span>
          <v-btn
            v-if="undoSnapshot"
            class="lv-undo text-none"
            color="secondary"
            :disabled="saving"
            size="small"
            variant="text"
            @click="undoApply"
          >Undo</v-btn>
          <span aria-live="assertive" class="lv-error text-body-medium text-error">{{ errorLine }}</span>
          <v-spacer />
          <!-- Only while something is unsaved; after it, focus goes to the item shown. -->
          <v-btn
            v-if="dirty"
            class="lv-revert"
            color="secondary"
            :disabled="saving || !ready"
            prepend-icon="mdi-undo"
            variant="text"
            @click="revert"
          >Revert</v-btn>
          <span v-else-if="ready" class="lv-clean">No changes to save</span>
          <v-btn class="lv-cancel" color="secondary" :disabled="saving" variant="text" @click="attemptClose">Cancel</v-btn>
          <v-btn
            class="lv-save"
            color="secondary"
            :disabled="!dirty || saving || !ready"
            :loading="saving"
            prepend-icon="mdi-content-save-outline"
            variant="flat"
            @click="onSave"
          >Save</v-btn>
        </div>
      </div>
    </v-card>
  </v-dialog>
  <!-- Opened by Edit on the item, over the view: mounted after it, so it is the top overlay. -->
  <DataItemEditor
    ref="editor"
    @closed="onEditorClosed"
    @deleted="onItemDeleted"
    @deleting="onItemDeleting"
    @update:snack-bar="emit('update:snackBar', $event)"
  />
  <UnsavedChangesPrompt
    :save-blocked-reason="saveBlockedReason"
    :save-label="listsFirst ? 'Review and save…' : undefined"
    :saving="saving"
    :show="promptOpen"
    changes="changes to holding details"
    @discard="discard"
    @keep-editing="keepEditing"
    @save-and-close="saveAndClose"
  />
  <LinkValuesReview
    :can-save="ready"
    :entries="linkEdits.changedEntries.value"
    :saving="saving"
    :show="reviewing !== null"
    @back="reviewBack"
    @keep="(_holderId: string, itemId: string, keys: string[]) => keepCurrent(itemId, keys)"
    @save="reviewSave"
  />
</template>

<style scoped>
  .lv-root {
    display: flex;
    flex-direction: column;
    height: 85vh;
  }
  .lv-head,
  .lv-foot {
    flex: 0 0 auto;
  }
  /* Why Save is off, as every dialog's foot says it. */
  .lv-clean {
    font-size: 0.8125rem;
    opacity: 0.7;
  }
  .lv-grow {
    flex: 1 1 auto;
  }
  /* The shell: a bordered inner card under the title, the 300px list beside the detail. */
  .lv-body {
    flex: 1 1 auto;
    display: flex;
    min-height: 0;
    margin: 12px 16px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: hidden;
  }
  .lv-master {
    flex: 0 0 300px;
    min-width: 0;
    overflow-y: auto;
    border-right: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .lv-master-head {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    background: rgb(var(--v-theme-surface));
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .lv-master-head-title {
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
  .lv-detail-pane {
    flex: 1 1 auto;
    min-width: 0;
    overflow-y: auto;
  }
  .lv-master-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .lv-master-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: 8px 12px 8px 15px;
    text-align: left;
    background: none;
    border: none;
    border-left: 3px solid transparent;
    border-bottom: thin solid rgba(var(--v-border-color), 0.12);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .lv-master-row:hover,
  .lv-master-row:focus-visible {
    background: rgba(var(--v-theme-on-surface), 0.06);
  }
  /* The item shown: a bar in the secondary colour at its start, on a tint of it, kept on hover and focus. */
  .lv-master-row.lv-master-item--active,
  .lv-master-row.lv-master-item--active:hover,
  .lv-master-row.lv-master-item--active:focus-visible {
    border-left-color: rgb(var(--v-theme-secondary));
    background: rgba(var(--v-theme-secondary), 0.12);
  }
  .lv-master-row:focus-visible {
    outline: 2px solid rgb(var(--v-theme-secondary));
    outline-offset: -2px;
  }
  .lv-master-name {
    font-size: 0.84375rem;
    overflow-wrap: anywhere;
  }
  .lv-master-summary {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }
  .lv-title-dirty,
  .lv-mark-dirty {
    color: rgb(var(--v-theme-warning));
  }
  .lv-marks {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    font-size: 0.75rem;
  }
  .lv-mark-ring {
    padding: 0 4px;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-warning));
  }
</style>
