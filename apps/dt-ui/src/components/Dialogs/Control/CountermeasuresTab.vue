<script setup lang="ts">
  // A control's countermeasures: a line each in the control dialog's tab, laid out as the settings window's Exposures tab,
  // and the full view, a dialog over it that a name or the button beside the table opens. Every decision is made in the
  // full view and saved at once, apart from the control's own Save. The host reads the list again on `changed`.
  import { computed, nextTick, ref, useId } from 'vue'
  import type { Countermeasure } from '@dethernety/dt-core'
  import { useControlsStore } from '@/stores/controlsStore'
  import {
    useFindingDisposition,
    emptyDispositionDialogState,
    dispositionStateFor,
    affirmDialogStateFor,
    type SnackBarState,
  } from '@/composables/useFindingDisposition'
  import { entriesOfCountermeasure, findingName, groupsOfCountermeasure, type MitreRow } from '@/utils/findingRows'
  import { snackbarColor } from '@/utils/snackbarColor'
  import FindingNameCell from '@/components/Disposition/FindingNameCell.vue'
  import FindingsView from '@/components/Disposition/FindingsView.vue'
  import TechniquesCell from '@/components/Disposition/TechniquesCell.vue'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'
  import CounterMeasureDialog from '@/components/Dialogs/Control/CounterMeasureDialog.vue'
  import DispositionDialog from '@/components/Dialogs/Exposure/DispositionDialog.vue'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import MitreDialog from '@/components/Dialogs/Mitre/MitreDialog.vue'

  const props = defineProps<{
    controlId: string
    controlName: string
    countermeasures: Countermeasure[]
    /** The last read failed: said over the list, which may be empty or out of date. */
    failed?: boolean
  }>()
  /** `changed`: read the list again, after a decision or on Try again. */
  const emit = defineEmits<{ changed: [] }>()

  const controlsStore = useControlsStore()
  const { lifecycleStatus, affirmReasonFor, partitionAndSort, rowClass, ERROR_MESSAGES } = useFindingDisposition()

  // THE TABLE, at fixed widths: one countermeasure is one line, and Description takes only the room left.
  const headers = [
    { title: 'Name', key: 'name', width: 290 },
    { title: 'Description', key: 'description', minWidth: 0 },
    { title: 'Technique', key: 'mitigations', width: 130 },
  ]
  const sorted = computed(() => partitionAndSort(props.countermeasures))
  const page = ref(1)
  const pageSize = ref(10)

  // THE FULL VIEW, opened on the one whose name was followed, or on the first from its button.
  const root = ref<HTMLElement | null>(null)
  const view = ref<{ focusSelected: () => void, showAll: () => void } | null>(null)
  const titleId = `countermeasures-title-${useId()}`
  const viewOpen = ref(false)
  const openedOn = ref<string | null>(null)
  const openView = (id: string | null) => {
    openedOn.value = id
    viewOpen.value = true
  }
  const onViewEntered = () => {
    if (openedOn.value) view.value?.focusSelected()
  }
  // Focus goes back to the name that opened it, or to the button when that name is no longer shown.
  const closeView = async () => {
    viewOpen.value = false
    await nextTick()
    const name = [...(root.value?.querySelectorAll<HTMLElement>('.name-link') ?? [])].find(el => el.dataset.findingId === openedOn.value)
    ;(name ?? root.value?.querySelector<HTMLElement>('.countermeasures-maximize'))?.focus()
  }

  const snackBar = ref<SnackBarState>({ show: false, message: '', color: 'success', action: null })
  const say = (color: SnackBarState['color'], message: string, action: SnackBarState['action'] = null, timeout?: number) => {
    snackBar.value = { show: true, color, message, action, timeout }
  }
  const reasonOf = (result: { errorCode?: string | null }): string => ERROR_MESSAGES[result.errorCode ?? ''] ?? 'an unexpected error'

  // CREATING AND EDITING ONE. A save that fails says so in the dialog, which stays open with what was typed.
  const editor = ref<{ action: 'create' | 'update', id: string | null } | null>(null)
  const onSaved = (message: string) => {
    editor.value = null
    say('success', message)
    emit('changed')
  }
  const onCreated = () => {
    // One of your own is never pending: the filter goes, or it would not show in the list.
    view.value?.showAll()
    onSaved('Countermeasure created')
  }

  const toDelete = ref<Countermeasure | null>(null)
  const deleteAsked = async () => {
    const item = toDelete.value
    toDelete.value = null
    if (!item) return
    // With the name, the server marks a countermeasure this one replaced for review.
    const deleted = await controlsStore.deleteCountermeasure({ countermeasureId: item.id, countermeasureName: item.name }).catch(() => false)
    if (!deleted) return say('error', 'Failed to delete the countermeasure')
    say('success', 'Countermeasure deleted')
    emit('changed')
  }

  // THE DECISIONS
  const dispositionDialog = ref(emptyDispositionDialogState())
  const dispose = (item: Countermeasure) => {
    dispositionDialog.value = dispositionStateFor(item)
  }
  /** Confirmed again, or with a note: the dialog keeps to that kind. */
  const addNote = (item: Countermeasure) => {
    dispositionDialog.value = affirmDialogStateFor(item)
  }
  const review = (item: Countermeasure) => (lifecycleStatus(item) === 'confirmed' ? addNote(item) : dispose(item))
  const onDecided = () => {
    dispositionDialog.value.show = false
    emit('changed')
  }

  // The list is read again only once the server has taken it, so a refused affirm never shows as in place.
  const affirm = async (item: Countermeasure) => {
    const result = await controlsStore.disposeCountermeasure({
      countermeasureId: item.id,
      kind: 'AFFIRMED',
      reason: affirmReasonFor('COUNTERMEASURE'),
    })
    if (!result.success) return say('error', `Couldn't affirm "${findingName(item)}" (${reasonOf(result)}).`)
    emit('changed')
    say('success', `Affirmed "${findingName(item)}" as in place.`, {
      label: 'Undo',
      handler: async () => {
        snackBar.value.show = false
        const undo = await controlsStore.clearCountermeasureDisposition({ countermeasureId: item.id })
        if (undo.success) emit('changed')
        else say('error', `Couldn't undo — "${findingName(item)}" is still affirmed (${reasonOf(undo)}).`)
      },
    }, 8000)
  }

  /** A copy of your own to edit; the original is disposed as superseded. */
  const customize = async (item: Countermeasure) => {
    try {
      const { userCopy, systemDispositionResult } = await controlsStore.supersedeCountermeasure({
        countermeasureId: item.id,
        controlId: props.controlId,
        countermeasure: item,
      })
      if (systemDispositionResult.success) {
        say('success', `Created your editable copy of "${findingName(item)}". Edit it from this list.`)
      } else {
        say('warning', `Your editable copy was created, but marking the original as superseded failed (${reasonOf(systemDispositionResult)}).`, {
          label: 'Retry',
          handler: async () => {
            const retry = await controlsStore.disposeCountermeasure({
              countermeasureId: item.id,
              kind: 'SUPERSEDED',
              reason: `Superseded by user-authored countermeasure '${userCopy.name}'`,
            })
            if (!retry.success) return say('error', "Couldn't mark the original as superseded. You can dispose of it yourself from its details.")
            say('success', `Marked the original "${findingName(item)}" as superseded.`)
            emit('changed')
          },
        })
      }
      view.value?.showAll()
      emit('changed')
    } catch (err) {
      say('error', `Supersede failed: ${err instanceof Error ? err.message : 'unknown error'}`)
    }
  }

  // The MITRE entry whose dialog is open. It has no activator: focus goes back by hand to what opened it.
  const mitre = ref<MitreRow | null>(null)
  let refocusMitre: (() => void) | null = null
  const openMitre = (entry: MitreRow, refocus: () => void) => {
    mitre.value = entry
    refocusMitre = refocus
  }
  const onMitreClosed = async () => {
    mitre.value = null
    await nextTick()
    refocusMitre?.()
    refocusMitre = null
  }
</script>

<template>
  <div ref="root" class="st-tab countermeasures-tab">
    <div class="st-main">
      <div class="st-toolbar">
        <v-btn
          class="countermeasures-add"
          color="secondary"
          prepend-icon="mdi-plus"
          variant="outlined"
          @click="editor = { action: 'create', id: null }"
        >New countermeasure</v-btn>
      </div>
      <div v-if="failed" class="countermeasures-error d-flex align-center ga-2 px-2 text-body-small" role="alert">
        <span class="text-error">Could not read the countermeasures of this control</span>
        <v-btn color="secondary" size="small" variant="text" @click="emit('changed')">Try again</v-btn>
      </div>
      <v-data-table
        v-model:items-per-page="pageSize"
        v-model:page="page"
        class="st-table"
        density="compact"
        fixed-header
        :headers="headers"
        hide-default-footer
        :items="sorted"
        :no-data-text="failed ? '' : 'No countermeasures yet'"
        :row-props="({ item }) => ({ class: rowClass(item) })"
      >
        <template #item.name="{ item }">
          <FindingNameCell finding-type="COUNTERMEASURE" :item="item" @open="openView" />
        </template>
        <template #item.description="{ item }">
          <DescriptionCell :text="item.description" />
        </template>
        <template #item.mitigations="{ item }">
          <TechniquesCell :techniques="entriesOfCountermeasure(item)" :unresolved="item.unresolvedReferences" @open="openMitre" />
        </template>
        <template #bottom>
          <SettingsTablePager v-model:items-per-page="pageSize" v-model:page="page" :length="sorted.length" />
        </template>
      </v-data-table>
    </div>
    <div class="st-aside">
      <v-tooltip location="top" text="Open expanded view">
        <template #activator="{ props: tProps }">
          <v-btn
            v-bind="tProps"
            aria-label="Open expanded view"
            class="countermeasures-maximize"
            color="secondary"
            icon="mdi-window-maximize"
            size="40"
            variant="text"
            @click="openView(null)"
          />
        </template>
      </v-tooltip>
    </div>

    <v-dialog
      :aria-labelledby="titleId"
      class="rounded-lg"
      height="85vh"
      :model-value="viewOpen"
      width="90vw"
      @after-enter="onViewEntered"
      @update:model-value="open => { if (!open) closeView() }"
    >
      <v-card class="d-flex flex-column overflow-hidden pa-0 ma-0 rounded-lg">
        <DialogBanner
          icon="mdi-shield-check-outline"
          :title="`Countermeasures of ${controlName || 'this control'}`"
          :title-id="titleId"
          @close="closeView"
        />
        <FindingsView
          ref="view"
          :count-text="`${sorted.length} in all`"
          empty-icon="mdi-shield-check-outline"
          :empty-text="failed ? 'Could not read the countermeasures of this control.' : 'No countermeasures yet.'"
          finding-type="COUNTERMEASURE"
          :findings="sorted"
          :initial-id="openedOn"
          mitre-none="No technique or mitigation is recorded for this countermeasure."
          :mitre-of="groupsOfCountermeasure"
          mitre-title="Techniques and mitigations"
          noun="countermeasure"
          @add-note="addNote"
          @affirm="affirm"
          @create="editor = { action: 'create', id: null }"
          @customize="customize"
          @delete="item => { toDelete = item }"
          @dispose="dispose"
          @edit="item => { editor = { action: 'update', id: item.id } }"
          @open-mitre="openMitre"
          @review="review"
        />
      </v-card>
    </v-dialog>

    <CounterMeasureDialog
      v-if="editor"
      :action="editor.action"
      :control-id="controlId"
      :countermeasure-id="editor.id"
      show-dialog
      @close="editor = null"
      @countermeasure:created="onCreated"
      @countermeasure:updated="onSaved('Countermeasure updated')"
    />
    <DispositionDialog
      v-if="dispositionDialog.show"
      :finding-id="dispositionDialog.findingId"
      :finding-name="dispositionDialog.findingName"
      finding-type="COUNTERMEASURE"
      :initial-dispositioned-at="dispositionDialog.initialDispositionedAt"
      :initial-dispositioned-by="dispositionDialog.initialDispositionedBy"
      :initial-kind="dispositionDialog.initialKind"
      :initial-reason="dispositionDialog.initialReason"
      :is-stale="dispositionDialog.isStale"
      :lock-kind="dispositionDialog.lockKind"
      :show-dialog="dispositionDialog.show"
      @cleared="onDecided"
      @close="dispositionDialog.show = false"
      @saved="onDecided"
    />
    <ConfirmDeleteDialog
      v-if="toDelete"
      :message="`Delete ${findingName(toDelete) || 'this countermeasure'}? This cannot be undone.`"
      show
      title="Delete countermeasure"
      @delete:canceled="toDelete = null"
      @delete:confirmed="deleteAsked"
    />
    <MitreDialog v-if="mitre" :kind="mitre.kind" :mitre-id="mitre.id" @close="onMitreClosed" />

    <v-snackbar
      v-model="snackBar.show"
      :color="snackbarColor(snackBar.color)"
      :timeout="snackBar.timeout ?? (snackBar.action ? -1 : 8000)"
      top
    >
      <span>{{ snackBar.message }}</span>
      <template v-if="snackBar.action" #actions>
        <v-btn color="foreground" variant="text" @click="snackBar.action?.handler()">{{ snackBar.action.label }}</v-btn>
      </template>
    </v-snackbar>
  </div>
</template>

<!-- The settings tabs' table layout: the toolbar, the full view's button in a column of its own, one line a row. -->
<style scoped src="../../DataFlow/SettingsTabs/settingsTable.css"></style>

<style scoped>
  /* The height of the control dialog's tabs. */
  .countermeasures-tab {
    --settings-tab-height: 460px;
  }
</style>
