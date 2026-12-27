<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import { useIssuesStore } from '@/stores/issuesStore'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'

  interface Props {
    show: boolean
    modelId: string
    modelName: string
  }

  const props = defineProps<Props>()

  const showDialog = ref(props.show)
  const emits = defineEmits(['delete:canceled', 'delete:confirmed'])
  const modelName = ref(props.modelName)
  const confirmNameToDelete = ref('')
  const nameMatches = computed(() => confirmNameToDelete.value === modelName.value)

  // How many issues go with the model. The delete does not wait for it: a failed count must not keep a model.
  const issuesStore = useIssuesStore()
  const issuesText = ref<string>(ISSUE_COPY.modelDeleteCounting)
  onMounted(async () => {
    const count = await issuesStore.modelDeleteCount(props.modelId)
    issuesText.value = count ? ISSUE_COPY.modelDeletes(count.total, count.unfinished) : ISSUE_COPY.modelDeleteNotCounted
  })

  const cancelDelete = () => {
    showDialog.value = false
    emits('delete:canceled', false)
  }

  watch(
    () => props.show,
    newVal => {
      showDialog.value = newVal
    }
  )

  watch(showDialog, newVal => {
    if (newVal !== props.show) emits('delete:canceled', newVal)
  })

  const deleteModel = () => {
    if (nameMatches.value) emits('delete:confirmed')
  }
</script>

<template>
  <!-- eslint-disable vue/v-on-event-hyphenation -->
  <v-dialog
    v-model="showDialog"
    max-width="550"
    scrollable
    @afterLeave="cancelDelete"
    @keydown.esc="cancelDelete"
  >
    <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner close-label="Cancel" icon="mdi-trash-can-outline" :title="`Delete model: ${modelName}`" @close="cancelDelete" />
      <v-card-text class="px-4 py-3">
        <p class="text-body-large mb-0">Delete {{ modelName }} and everything in it? This cannot be undone.</p>
        <p aria-live="polite" class="model-delete-issues my-3 text-body-medium">{{ issuesText }}</p>
        <v-text-field
          v-model="confirmNameToDelete"
          color="secondary"
          density="compact"
          hide-details
          label="Type the model name to confirm"
          variant="outlined"
        />
      </v-card-text>
      <v-card-actions class="px-4 py-3 border-t-thin">
        <span v-if="!nameMatches" class="model-delete-needs text-body-small text-medium-emphasis">Delete model needs: the model's name</span>
        <v-spacer />
        <v-btn class="model-delete-cancel" color="secondary" variant="text" @click="cancelDelete">Cancel</v-btn>
        <v-btn
          class="model-delete-confirm"
          color="error"
          :disabled="!nameMatches"
          prepend-icon="mdi-trash-can-outline"
          variant="flat"
          @click="deleteModel"
        >Delete model</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
