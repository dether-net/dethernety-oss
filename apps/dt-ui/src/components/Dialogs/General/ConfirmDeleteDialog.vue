<script setup lang="ts">
  import { ref, watch } from 'vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'

  interface Props {
    show: boolean
    message: string
    title?: string
    icon?: string
    confirmIcon?: string
    /** `error` for what cannot be undone; `secondary` for the rest. */
    confirmColor?: 'secondary' | 'error'
    confirmLabel?: string
    cancelLabel?: string
  }

  const props = withDefaults(defineProps<Props>(), {
    title: 'Confirm delete',
    icon: 'mdi-trash-can-outline',
    confirmIcon: 'mdi-trash-can-outline',
    confirmColor: 'error',
    confirmLabel: 'Delete',
    cancelLabel: 'Cancel',
  })

  const showDialog = ref(props.show)
  const emits = defineEmits(['delete:canceled', 'delete:confirmed'])
  // Set while confirming so closing the dialog (which trips the showDialog watcher)
  // doesn't also fire a spurious delete:canceled alongside delete:confirmed.
  let isConfirming = false

  watch(
    () => props.show,
    newVal => {
      showDialog.value = newVal
    }
  )

  watch(showDialog, newVal => {
    if (isConfirming) {
      isConfirming = false
      return
    }
    if (newVal !== props.show) emits('delete:canceled', newVal)
  })

  const cancelDelete = () => {
    showDialog.value = false
    emits('delete:canceled', false)
  }

  const confirmDelete = () => {
    isConfirming = true
    showDialog.value = false
    emits('delete:confirmed')
  }
</script>

<template>
  <div class="confirm-dialog-host">
    <v-dialog
      v-model="showDialog"
      max-width="400"
      persistent
      @keydown.esc="cancelDelete"
      @update:model-value="cancelDelete"
    >
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
        <!-- The window's close is the cancel: named as it. -->
        <DialogBanner :close-label="cancelLabel" :icon="icon" :title="title" @close="cancelDelete" />
        <div class="px-4 py-3 text-body-large">{{ message }}</div>
        <DialogFoot
          :cancel-label="cancelLabel"
          :main-color="confirmColor"
          :main-icon="confirmIcon"
          :main-label="confirmLabel"
          @cancel="cancelDelete"
          @main="confirmDelete"
        />
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
  /* The dialog opens over the page (its content is teleported): where it is mounted, its root takes no room. */
  .confirm-dialog-host {
    display: contents;
  }
</style>
