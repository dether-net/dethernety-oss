<script setup lang="ts">
  import { nextTick, ref } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { Exposure } from '@dethernety/dt-core'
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
  }

  defineProps<Props>()

  defineEmits<{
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
</script>

<template>
  <div ref="root">
    <ExposuresPanel
      variant="compact"
      :selected-item="selectedItem"
      :exposures="exposures"
      @update-form="$emit('updateForm')"
      @redirect:issue="$emit('redirect:issue')"
      @update:stale-count="$emit('update:staleCount', $event)"
      @update:pending-count="$emit('update:pendingCount', $event)"
      @maximize="openExpanded(null)"
      @open-exposure="openExpanded"
    />
    <ExposuresDialog
      v-if="showExposuresDialog"
      :initial-exposure-id="openedOn"
      :show="showExposuresDialog"
      :selected-item="selectedItem"
      :exposures="exposures"
      @close="onDialogClose"
      @update-form="$emit('updateForm')"
      @redirect:issue="$emit('redirect:issue')"
    />
  </div>
</template>
