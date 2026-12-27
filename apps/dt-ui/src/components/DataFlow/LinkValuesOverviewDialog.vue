<script setup lang="ts">
  // Data holdings: every holding of the model in one view, in a dialog of its own off the rail. Its edits are saved
  // through the list of what a save writes, and every way out of it asks first while they are unsaved, before its
  // action starts. A link that opens it hears once what became of its ask (`landing`).
  import { computed, ref, useId, watch } from 'vue'
  import { useRouter } from 'vue-router'
  import { leaveTo } from '@/composables/useLinkLeaveGuard'
  import { useHoldings, type HoldingsViewApi } from '@/composables/useHoldings'
  import type { BackLink, HoldingsView } from '@/utils/editorLink'
  import LinkValuesOverview from '@/components/DataFlow/LinkValuesOverview.vue'
  import LinkValuesReview from '@/components/Dialogs/Model/LinkValuesReview.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import LinkBackButton from '@/components/Dialogs/General/LinkBackButton.vue'
  import DataItemEditor, { type DataItemEditorOpen } from '@/components/Dialogs/DataFlow/DataItemEditor.vue'
  import { useFlowStore } from '@/stores/flowStore'
  import { droppedWithItem } from '@/composables/useLinkEdits'

  interface Props {
    modelId: string
    modelName: string
    /** How the view shows its holdings at first: from a link, or as they were before a holder's name was followed. */
    initialView?: HoldingsView
    /** The way back to the module view a link opened the dialog from. */
    back?: BackLink
    /** A link opened it: what became of its ask is said once it is known. */
    landing?: boolean
  }
  const props = withDefaults(defineProps<Props>(), { initialView: undefined, back: undefined, landing: false })
  // open-holder: a holder's name was followed. landing: what became of a link's ask, once known: 'shown', or
  // 'unreadable' (the link fields could not be read).
  // update:snackBar: passed on from the item's Data dialog, which it opens over itself.
  const emit = defineEmits<{
    close: []
    'open-holder': [target: { holderId: string, itemId?: string, view: HoldingsView }]
    'open-flow': [target: { flowId: string, view: HoldingsView }]
    'landing': [outcome: 'shown' | 'unreadable']
    'update:snackBar': [payload: { show: boolean; message: string; color: string }]
  }>()

  const router = useRouter()
  const titleId = `holdings-${useId()}-title`
  const view = ref<HoldingsViewApi | null>(null)
  // Set up before the landing's watch below, so the read of the link fields it starts is under way when the watch first
  // looks: a read that failed at load is tried again, not taken as this link's answer.
  const holdings = useHoldings({ modelId: () => props.modelId, view })
  const title = computed(() => `Data holdings · ${props.modelName}`)

  // Edit on the item: its Data dialog opens over the view, which keeps everything, unsaved edits included. A delete from
  // it drops the item's unsaved holdings and fields, and the view says so once.
  const flowStore = useFlowStore()
  const editor = ref<{ open: (args: DataItemEditorOpen) => void } | null>(null)
  const onEditItem = (itemId: string) => editor.value?.open({ action: 'edit', itemId })
  const onEditorClosed = () => view.value?.focusEditItem()
  // A holder's name in the item's holders list: the holding here, grouped by item.
  const onOpenHolding = (target: { itemId: string, holderId: string }) => view.value?.focusHolding(target.itemId, target.holderId)
  let deletedName = ''
  const onItemDeleting = (itemId: string) => {
    deletedName = flowStore.dataItems.find((item: { id: string }) => item.id === itemId)?.name || 'the item'
    view.value?.itemDeleting(itemId)
  }
  const onItemDeleted = (itemId: string) => {
    const dropped = holdings.dropItem(itemId)
    void view.value?.itemDeleted(itemId, dropped ? droppedWithItem(deletedName) : '')
  }

  // The ways out.
  let closing = false
  const close = () => {
    if (closing) return
    closing = true
    emit('close')
  }
  const requestClose = () => holdings.guard(close, 'Close')
  const onModelValue = (open: boolean) => {
    if (!open) requestClose()
  }
  // A holder's name: the dialog closes before the editor opens the holder's settings, so the two never hold edits at
  // once.
  const onOpenHolder = (target: { holderId: string, itemId?: string, view: HoldingsView }) =>
    holdings.guard(() => {
      emit('open-holder', target)
      close()
    }, 'Open holder')
  // A flow's name in the pane: the same way.
  const onOpenFlow = (target: { flowId: string, view: HoldingsView }) =>
    holdings.guard(() => {
      emit('open-flow', target)
      close()
    }, 'Open flow')
  // The way back a link gave: true when the leave started at once. The dialog stays until the leave takes the editor
  // away.
  const onBack = (): boolean => holdings.guard(() => {
    if (!props.back) return false
    leaveTo(router, props.back)
    return true
  }, 'Back') === true

  // WHAT BECAME OF A LINK'S ASK, once the link fields are known, said once.
  let landingPending = props.landing
  watch(() => holdings.landing, outcome => {
    if (!landingPending || outcome === null) return
    landingPending = false
    emit('landing', outcome)
  }, { immediate: true })
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    class="rounded-lg"
    :close-on-back="false"
    height="85vh"
    :model-value="true"
    :persistent="holdings.dirty || holdings.saving"
    width="90vw"
    @click:outside="requestClose"
    @keydown.esc="requestClose"
    @update:model-value="onModelValue"
  >
    <v-card class="holdings-card d-flex flex-column overflow-hidden pa-0 ma-0 rounded-lg">
      <DialogBanner
        :dirty="holdings.dirty"
        icon="mdi-database-outline"
        :title="title"
        :title-id="titleId"
        @close="requestClose"
      >
        <template #actions>
          <LinkBackButton
            v-if="back"
            :back="back"
            class="holdings-back mr-2"
            color="foreground"
            :go="onBack"
            size="small"
          />
        </template>
      </DialogBanner>

      <!-- Under the header, the view fills the height left; only its rows scroll, and its foot stays in view. -->
      <div class="holdings-body">
        <LinkValuesOverview
          ref="view"
          :initial-view="initialView"
          :item-edits="holdings.items"
          :link-edits="holdings.edits"
          :read-state="holdings.readState"
          @cancel="requestClose"
          @edit-item="onEditItem"
          @open-flow="onOpenFlow"
          @open-holder="onOpenHolder"
          @retry="holdings.retry"
          @save="holdings.openReview"
        />
      </div>
    </v-card>
  </v-dialog>

  <!-- Opened by Edit on the item, over the view: mounted after it, so it is the top overlay. -->
  <DataItemEditor
    ref="editor"
    holding-links
    @closed="onEditorClosed"
    @open-holding="onOpenHolding"
    @deleted="onItemDeleted"
    @deleting="onItemDeleting"
    @update:snack-bar="emit('update:snackBar', $event)"
  />

  <UnsavedChangesPrompt
    changes="changes to holding details"
    :detail="holdings.promptDetail"
    :save-blocked-reason="holdings.saveBlockedReason"
    save-label="Review and save…"
    :saving="holdings.saving"
    :show="holdings.pendingAction !== null"
    @discard="holdings.discardAndRun"
    @keep-editing="holdings.keepEditing"
    @save-and-close="holdings.reviewThenRun"
  />
  <LinkValuesReview
    :can-save="holdings.ready"
    :entries="holdings.edits.changedEntries.value"
    :item-entries="holdings.items.changedEntries.value"
    :saving="holdings.saving"
    :show="holdings.reviewOpen"
    @back="holdings.reviewBack"
    @keep="holdings.keepCurrent"
    @keep-item="holdings.keepItem"
    @save="holdings.reviewSave"
  />
</template>

<style scoped>
  .holdings-card {
    height: 100%;
  }
  .holdings-body {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    padding: 12px 16px 0;
  }
</style>
