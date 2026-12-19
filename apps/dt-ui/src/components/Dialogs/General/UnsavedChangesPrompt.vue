<script setup lang="ts">
  // Asked before a dialog with unsaved changes closes: keep editing, discard them, or save them and close. It holds no
  // state; the dialog that shows it decides what each answer does. Esc and the header's close button keep editing.
  import { useId } from 'vue'

  interface Props {
    show: boolean
    /** The changes in words, as in "Unsaved <changes>". */
    changes: string
    /** A save is running: every answer waits for it. */
    saving?: boolean
    /** Why the changes cannot be saved now; Save & Close is offered only without one. */
    saveBlockedReason?: string
    /** The save button's words, where saving first shows what will be saved. */
    saveLabel?: string
    /** A line under the question, such as how much is unsaved. */
    detail?: string
  }
  const props = withDefaults(defineProps<Props>(), {
    saving: false,
    saveBlockedReason: undefined,
    saveLabel: 'Save & Close',
    detail: undefined,
  })
  const emit = defineEmits<{ 'keep-editing': [], discard: [], 'save-and-close': [] }>()

  const uid = useId()
  const titleId = `unsaved-title-${uid}`
  const reasonId = `unsaved-reason-${uid}`

  const keepEditing = () => {
    if (!props.saving) emit('keep-editing')
  }

  const saveAndClose = () => {
    if (!props.saving && !props.saveBlockedReason) emit('save-and-close')
  }
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="500"
    :model-value="show"
    persistent
    @keydown.esc.stop="keepEditing"
  >
    <v-card class="pa-0 ma-0 rounded-lg">
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 text-body-large d-flex flex-row justify-space-between" color="primary" density="compact" variant="plain">
          <div>
            <v-icon color="foreground" icon="mdi-pencil-off-outline" size="small" />
            <span :id="titleId" class="ml-2 text-body-large">Unsaved {{ changes }}</span>
          </div>
          <v-btn
            aria-label="Keep editing"
            class="unsaved-keep-x"
            color="foreground"
            :disabled="saving"
            icon="mdi-close"
            size="medium"
            variant="text"
            @click="keepEditing"
          />
        </v-sheet>
      </v-card-title>
      <v-card-text class="pa-0 px-5 pt-5 ma-2">
        <span class="text-body-large">You have unsaved {{ changes }}. Save them, discard them, or keep editing?</span>
        <p v-if="detail" class="unsaved-detail text-body-medium mt-2 mb-0">{{ detail }}</p>
        <p v-if="saveBlockedReason" :id="reasonId" class="unsaved-save-reason text-body-medium text-medium-emphasis mt-2 mb-0">{{ saveBlockedReason }}</p>
      </v-card-text>
      <v-card-actions class="py-6 px-6 d-flex justify-end flex-wrap">
        <v-btn
          class="mr-2 unsaved-keep"
          color="grey"
          :disabled="saving"
          variant="text"
          @click="keepEditing"
        >
          Keep Editing
        </v-btn>
        <v-btn
          class="mr-2 unsaved-discard"
          color="warning"
          :disabled="saving"
          prepend-icon="mdi-close-circle-outline"
          variant="text"
          @click="emit('discard')"
        >
          Discard
        </v-btn>
        <v-btn
          :aria-describedby="saveBlockedReason ? reasonId : undefined"
          class="unsaved-save"
          color="secondary"
          :disabled="saving || !!saveBlockedReason"
          :loading="saving"
          prepend-icon="mdi-content-save-outline"
          variant="outlined"
          @click="saveAndClose"
        >
          {{ saveLabel }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
