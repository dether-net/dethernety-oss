<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'

  const emits = defineEmits(['commit-and-change', 'discard-and-change', 'cancel'])

  interface Props {
    show: boolean;
    hasDirtyEdits?: boolean;
    /** 'change' = rebind to another class (default); 'remove' = unassign the class; the same two for a model. */
    mode?: 'change' | 'remove' | 'link-model' | 'remove-model';
  }

  const props = withDefaults(defineProps<Props>(), { mode: 'change' })

  watch(
    () => props.show,
    newVal => {
      showDialog.value = newVal
    }
  )

  const showDialog = ref(props.show)

  const COPY = {
    change: {
      title: 'Change the class',
      warning: 'Changing the class will clear this element’s attributes. Threats and exposures will be recomputed on the next analysis run.',
      dirty: 'Commit them and change class, or discard them?',
    },
    remove: {
      title: 'Remove the class',
      warning: 'Removing the class will delete its auto-generated exposures and clear this element’s attributes. Exposures you created yourself are kept.',
      dirty: 'Commit them and remove the class, or discard them?',
    },
    'link-model': {
      title: 'Link the model',
      warning: 'This element will represent the chosen model. If it has a class, that is removed, with its auto-generated exposures and this element’s attributes. Exposures you created yourself are kept.',
      dirty: 'Commit them and link the model, or discard them?',
    },
    'remove-model': {
      title: 'Remove the model',
      warning: 'This element will no longer represent the model. The model itself is kept.',
      dirty: 'Commit them and remove the model, or discard them?',
    },
  } as const
  const isRemove = computed(() => props.mode === 'remove' || props.mode === 'remove-model')
  const title = computed(() => COPY[props.mode].title)
  const warningCopy = computed(() => COPY[props.mode].warning)
  const dirtyCopy = computed(() => `You also have unsaved edits on this element. ${COPY[props.mode].dirty}`)
  const discardLabel = computed(() => isRemove.value ? 'Discard & remove' : 'Discard & change')
  const confirmLabel = computed(() => {
    if (isRemove.value) return props.hasDirtyEdits ? 'Commit & remove' : 'Remove'
    return props.hasDirtyEdits ? 'Commit & change' : 'Confirm'
  })

  const onCancel = () => {
    emits('cancel')
  }

  const onCommitAndChange = () => {
    emits('commit-and-change')
  }

  const onDiscardAndChange = () => {
    emits('discard-and-change')
  }

</script>

<template>
  <div class="confirm-dialog-host">
    <v-dialog
      v-model="showDialog"
      max-width="480"
      persistent
      @keydown.esc="onCancel"
    >
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
        <DialogBanner close-label="Cancel" icon="mdi-shape-outline" :title="title" @close="onCancel" />
        <div class="px-4 py-3 text-body-large">
          <p class="mb-0">{{ warningCopy }}</p>
          <p v-if="hasDirtyEdits" class="mt-3 mb-0">{{ dirtyCopy }}</p>
        </div>
        <DialogFoot
          :main-color="isRemove ? 'error' : 'secondary'"
          :main-label="confirmLabel"
          @cancel="onCancel"
          @main="onCommitAndChange"
        >
          <template #end>
            <v-btn v-if="hasDirtyEdits" color="secondary" variant="text" @click="onDiscardAndChange">{{ discardLabel }}</v-btn>
          </template>
        </DialogFoot>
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
