<script setup lang="ts">
  import { ref, useId, watch } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import { Exposure } from '@dethernety/dt-core'
  import ExposuresPanel from '@/components/DataFlow/ExposuresPanel.vue'
  import type { HoldingTarget } from '@/utils/editorLink'
  import { elementName } from '@/utils/elementName'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'

  // Maximized master-detail view of an element's exposures. A thin 90vw×85vh shell
  // (modeled on AttributesDialog) around <ExposuresPanel variant="expanded">. The panel
  // owns the body and the foot under the title bar, all action handlers, the nested
  // dialogs and the snackbar — this component is purely the dialog frame + header.
  //
  // No buffered/persistent/discard path: exposures commit immediately (every action
  // refreshes via updateForm), so the dialog is plainly dismissable.
  interface Props {
    show: boolean;
    selectedItem: Node | Edge | { id: string; data?: { label?: string | null } } | null;
    exposures: Exposure[];
    /** The exposure to open on, with focus on it; the first when it is not in the list. */
    initialExposureId?: string | null;
    /** The findings about an item, each on its holder (as the panel's `about`). */
    about?: boolean;
    /** The host can open a holding (as the panel's `recordHoldings`). */
    recordHoldings?: boolean;
    /** The host can open the element's own answers (as the panel's `openAnswers`). */
    openAnswers?: boolean;
  }

  const props = withDefaults(defineProps<Props>(), { initialExposureId: null, about: false, recordHoldings: false, openAnswers: false })

  const titleId = `exposures-title-${useId()}`

  // Once the dialog has entered, after its own focus capture, focus goes to the exposure it was opened on.
  const panel = ref<InstanceType<typeof ExposuresPanel> | null>(null)
  const onAfterEnter = () => {
    if (props.initialExposureId) panel.value?.focusSelected()
  }

  const emit = defineEmits<{
    'close': [];
    'updateForm': [];
    /** Record the protection of a held finding's holding: the host closes this dialog and opens the holding. */
    'record-holding': [target: HoldingTarget];
    /** Open the element's answers on a question: the host closes this dialog first. */
    'open-answers': [key: string];
  }>()

  const showDialog = ref(props.show)
  watch(() => props.show, v => { showDialog.value = v })

  const onClose = () => {
    showDialog.value = false
    emit('close')
  }
</script>

<template>
  <v-dialog
    v-model="showDialog"
    :aria-labelledby="titleId"
    class="rounded-lg"
    height="85vh"
    width="90vw"
    @after-enter="onAfterEnter"
    @click:outside="onClose"
    @keydown.esc="onClose"
    @update:model-value="(val) => { if (!val) onClose() }"
  >
    <v-card class="d-flex flex-column overflow-hidden pa-0 ma-0 rounded-lg">
      <!-- A flow keeps its name elsewhere than a node; without a name, a word rather than "Exposures of ". -->
      <DialogBanner
        icon="mdi-bug-outline"
        :title="about
          ? `Exposures about ${elementName(selectedItem) || 'this item'}, on its holders`
          : `Exposures of ${elementName(selectedItem) || 'this element'}`"
        :title-id="titleId"
        @close="onClose"
      />
      <ExposuresPanel
        ref="panel"
        variant="expanded"
        :initial-exposure-id="initialExposureId"
        :selected-item="selectedItem"
        :exposures="exposures"
        :about="about"
        :open-answers="openAnswers"
        :record-holdings="recordHoldings"
        @open-answers="emit('open-answers', $event)"
        @update-form="emit('updateForm')"
        @record-holding="emit('record-holding', $event)"
      />
    </v-card>
  </v-dialog>
</template>
