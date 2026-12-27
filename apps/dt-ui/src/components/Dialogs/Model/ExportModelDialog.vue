<script setup lang="ts">
  import { ref } from 'vue'
  import { useModelsStore } from '@/stores/modelsStore'
  import { splitModelToZip } from '@/utils/modelZipUtils'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'

  interface Props {
    modelId: string
    show: boolean
  }

  const props = defineProps<Props>()
  const emits = defineEmits(['update:show'])
  const dialog = ref(props.show)
  const modelId = ref(props.modelId)
  const isExporting = ref(false)
  const errorMessage = ref('')
  // Set when the platform could not give the holding details: the file is written without them, and the dialog stays
  // open to say so instead of closing as if the export were whole.
  const linkValuesOmitted = ref(false)

  const modelsStore = useModelsStore()

  const handleClose = () => {
    emits('update:show', false)
  }

  const exportModel = async () => {
    try {
      isExporting.value = true
      errorMessage.value = ''
      linkValuesOmitted.value = false

      const splitModel = await modelsStore.exportModel({ modelId: modelId.value })
      const zipData = splitModelToZip(splitModel)

      const blob = new Blob([new Uint8Array(zipData)], { type: 'application/zip' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${splitModel.manifest.model.name || modelId.value}-export.zip`

      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)

      if (splitModel.linkValuesOmitted) linkValuesOmitted.value = true
      else handleClose()
    } catch (error) {
      console.error('Error exporting model:', error)
      errorMessage.value = error instanceof Error ? error.message : 'An error occurred during export'
    } finally {
      isExporting.value = false
    }
  }
</script>

<template>
  <v-dialog
    v-model="dialog"
    max-width="500"
    scrollable
    @click:outside="handleClose"
    @keydown.esc="handleClose"
    @update:model-value="handleClose"
  >
    <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner icon="mdi-download-outline" title="Export model" @close="handleClose" />
      <v-card-text class="px-4 py-3 text-body-large">
        <p>This will export the current model layout (boundaries, components, data flows) as a ZIP archive.</p>

        <v-alert
          v-if="linkValuesOmitted"
          class="mt-4 export-omitted"
          type="warning"
          variant="tonal"
        >The export has no holding details: they could not be read. Everything else is in the file.</v-alert>

        <v-alert
          v-if="errorMessage"
          class="mt-4"
          dismissible
          type="error"
        >
          {{ errorMessage }}
        </v-alert>
      </v-card-text>
      <DialogFoot
        main-icon="mdi-download-outline"
        main-label="Export"
        :saving="isExporting"
        @cancel="handleClose"
        @main="exportModel"
      />
    </v-card>
  </v-dialog>
</template>
