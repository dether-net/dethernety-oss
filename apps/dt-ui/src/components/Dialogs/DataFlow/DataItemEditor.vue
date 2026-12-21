<script setup lang="ts">
  // The Data dialog of one item, with its Delete, for every view that opens an item: the Data tab, and the Data
  // holdings views, over which it opens. Its owner opens it; it confirms a delete first and deletes the item from the
  // model. It says when the dialog has gone, and when the item is being deleted and was deleted, so the owner can put
  // focus where it belongs: `deleting` comes while the store still holds the item, `deleted` once it does not.
  import { nextTick, ref } from 'vue'
  import { useFlowStore } from '@/stores/flowStore'
  import DataDialog from '@/components/Dialogs/DataFlow/DataDialog.vue'
  import ConfirmUnlinkDataDialog from '@/components/Dialogs/DataFlow/ConfirmUnlinkDataDialog.vue'

  export interface DataItemEditorOpen {
    action: 'edit' | 'create'
    /** The item to edit; null to create one. */
    itemId: string | null
    /** The dialog's tab to open on, when not its default. */
    tab?: 'exposures'
  }
  type SnackBar = { show: boolean; message: string; color: string }

  // closed: how the dialog went, 'added' after an edit or a create, 'cancelled' when a create was not made.
  // open-holding: a holder's name in the item's holders list was followed; the dialog has gone, and the owner shows
  // the holding (in Data holdings, or on the holder's Data tab; it is given only to an owner that says it can, by
  // `holdingLinks`).
  const props = withDefaults(defineProps<{ holdingLinks?: boolean }>(), { holdingLinks: false })
  const emit = defineEmits<{
    closed: [outcome: 'added' | 'cancelled']
    deleting: [itemId: string]
    deleted: [itemId: string]
    'open-holding': [target: { itemId: string, holderId: string }]
    'redirect:issue': []
    'update:snackBar': [payload: SnackBar]
  }>()

  const flowStore = useFlowStore()
  const current = ref<(DataItemEditorOpen & { token: number }) | null>(null)
  /** The item whose delete is being confirmed: the one the dialog asks for, which may be one it has just created. */
  const deleteTarget = ref<string | null>(null)
  const dataDialog = ref<{ focusDelete: () => void } | null>(null)
  let token = 0
  let deleting = false

  const open = (args: DataItemEditorOpen) => {
    deleteTarget.value = null
    current.value = { ...args, token: ++token }
  }

  const finish = (outcome: 'added' | 'cancelled') => {
    current.value = null
    deleteTarget.value = null
    emit('closed', outcome)
  }

  const openHolding = (target: { itemId: string, holderId: string }) => {
    current.value = null
    deleteTarget.value = null
    emit('open-holding', target)
  }

  const askDelete = (itemId: string | null) => {
    if (itemId) deleteTarget.value = itemId
  }
  const backToDelete = async () => {
    await nextTick()
    dataDialog.value?.focusDelete()
  }
  const onDeleteCanceled = async () => {
    deleteTarget.value = null
    await backToDelete()
  }
  const onDeleteConfirmed = async () => {
    const itemId = deleteTarget.value
    if (!itemId || deleting) return
    deleting = true
    emit('deleting', itemId)
    let deleted = false
    try {
      deleted = await flowStore.deleteDataItem({ dataItemId: itemId })
    } catch (error) {
      console.error('Failed to delete data item:', error)
    }
    deleting = false
    deleteTarget.value = null
    if (!deleted) {
      emit('update:snackBar', { show: true, message: 'Failed to delete data item', color: 'error' })
      await backToDelete()
      return
    }
    current.value = null
    emit('deleted', itemId)
  }

  defineExpose({ open })
</script>

<template>
  <DataDialog
    v-if="current"
    :id="current.itemId"
    ref="dataDialog"
    :key="current.token"
    :action="current.action"
    :holding-links="props.holdingLinks"
    :initial-tab="current.tab"
    :show="true"
    @cancel-data="finish('cancelled')"
    @data-added="finish('added')"
    @delete-data="askDelete"
    @open-holding="openHolding"
    @redirect:issue="emit('redirect:issue')"
    @update:snack-bar="emit('update:snackBar', $event)"
  />
  <ConfirmUnlinkDataDialog
    v-if="deleteTarget"
    :item-ids="[deleteTarget]"
    mode="delete"
    :show="true"
    @canceled="onDeleteCanceled"
    @confirmed="onDeleteConfirmed"
  />
</template>
