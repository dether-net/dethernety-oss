<script setup lang="ts">
  import { nextTick, ref } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { Exposure } from '@dethernety/dt-core'
  import type { HoldingTarget } from '@/utils/editorLink'
  import type { NotAssessed } from '@/utils/notAssessed'
  import ExposuresPanel from '@/components/DataFlow/ExposuresPanel.vue'
  import ExposuresDialog from '@/components/Dialogs/DataFlow/ExposuresDialog.vue'

  // Thin host around ExposuresPanel. The panel owns the table, all action handlers,
  // the nested dialogs and the snackbar; this component preserves the public
  // props/emits contract its two consumers depend on (SettingsWindow and DataDialog)
  // and forwards through to the panel. It also hosts the maximized master-detail
  // ExposuresDialog (rendering the same panel in its expanded variant): the compact panel
  // opens it from Maximize, on the first exposure, or from an exposure's name, on that one.
  // Both consumers get this for free.
  //
  // `selectedItem` is the host element the exposures belong to — a canvas Node/Edge
  // (the SettingsWindow canvas selection) OR a minimal { id, data: { label } } shape
  // (a Data entity opened from DataDialog).
  interface Props {
    selectedItem: Node | Edge | { id: string; data?: { label?: string | null } } | null;
    exposures: Exposure[];
    /** The findings about an item, each on its holder: an On column, and actions on the row's holder. */
    about?: boolean;
    /** The host opens a holding on `open-holding`: a held finding offers to record the holding's protection. */
    recordHoldings?: boolean;
    /** The host opens the element's own answers on `open-answers`: a finding that names a question offers to. */
    openAnswers?: boolean;
    /** What no check has looked at, said over the findings; `link-data` asks the host to link a data item. */
    notAssessed?: NotAssessed[];
  }

  withDefaults(defineProps<Props>(), { about: false, recordHoldings: false, openAnswers: false, notAssessed: () => [] })

  const emit = defineEmits<{
    /** Record the protection of a holding: the expanded view has closed; the host opens the holding. */
    'open-holding': [target: HoldingTarget];
    /** Open the element's answers on a question: the expanded view has closed. */
    'open-answers': [key: string];
    'link-data': [];
    'updateForm': [];
    'redirect:issue': [];
    /** Parent renders the badge using this count. */
    'update:staleCount': [count: number];
    /** Parent renders the "awaiting review" badge using this count. */
    'update:pendingCount': [count: number];
  }>()

  const root = ref<HTMLElement | null>(null)
  const showExposuresDialog = ref(false)
  /** The exposure the dialog opens on: null from Maximize, which opens on the first. */
  const openedOn = ref<string | null>(null)

  const openExpanded = (exposureId: string | null) => {
    openedOn.value = exposureId
    showExposuresDialog.value = true
  }

  // Focus goes back to what opened the dialog: the exposure's name, or Maximize. A name no longer shown (the exposure
  // was deleted in the dialog, or is on another page) leaves Maximize, so focus never falls to the page.
  const onDialogClose = async () => {
    const id = openedOn.value
    showExposuresDialog.value = false
    await nextTick()
    const name = id
      ? [...(root.value?.querySelectorAll<HTMLElement>('.name-link[data-exposure-id]') ?? [])].find(el => el.dataset.exposureId === id)
      : undefined
    ;(name ?? root.value?.querySelector<HTMLElement>('.exposures-maximize'))?.focus()
  }

  // The expanded view closes first, its focus left to what the host opens.
  const onRecordHolding = (target: HoldingTarget) => {
    showExposuresDialog.value = false
    emit('open-holding', target)
  }
  const onOpenAnswers = (key: string) => {
    showExposuresDialog.value = false
    emit('open-answers', key)
  }
</script>

<template>
  <div ref="root">
    <ExposuresPanel
      variant="compact"
      :selected-item="selectedItem"
      :exposures="exposures"
      :about="about"
      :not-assessed="notAssessed"
      @link-data="emit('link-data')"
      @update-form="emit('updateForm')"
      @redirect:issue="emit('redirect:issue')"
      @update:stale-count="emit('update:staleCount', $event)"
      @update:pending-count="emit('update:pendingCount', $event)"
      @maximize="openExpanded(null)"
      @open-exposure="openExpanded"
    />
    <ExposuresDialog
      v-if="showExposuresDialog"
      :initial-exposure-id="openedOn"
      :show="showExposuresDialog"
      :selected-item="selectedItem"
      :exposures="exposures"
      :about="about"
      :open-answers="openAnswers"
      :record-holdings="recordHoldings"
      @close="onDialogClose"
      @open-answers="onOpenAnswers"
      @update-form="emit('updateForm')"
      @redirect:issue="emit('redirect:issue')"
      @record-holding="onRecordHolding"
    />
  </div>
</template>
