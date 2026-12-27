<script setup lang="ts">
  // Imports a model from an exported archive into the folder that is open. The dialog stays open with the result, which
  // may have warnings, or name what could not be imported.
  import { computed, nextTick, ref, shallowRef, useId } from 'vue'
  import type { ImportProgress, ImportSplitResult, Model, SplitModel } from '@dethernety/dt-core'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import { useFolderStore } from '@/stores/folderStore'
  import { useModelsStore } from '@/stores/modelsStore'
  import { zipToSplitModel } from '@/utils/modelZipUtils'
  import { suggestModelName } from '@/utils/modelNameUtils'

  defineProps<{ show: boolean }>()
  // `open`: the imported model is to be opened in the editor.
  const emit = defineEmits<{ 'update:show': [show: boolean], 'open': [modelId: string] }>()

  const titleId = `import-model-title-${useId()}`
  const fileInput = ref<HTMLInputElement | null>(null)
  // Held as is, never wrapped, so a read can tell whether its file is still the chosen one.
  const importedFile = shallowRef<File | null>(null)
  const isImporting = ref(false)
  const importedModel = ref<Model | null>(null)
  // The archive read once a file is chosen, and the name the model will be imported under: the archive's, or the
  // next free "<name> (n)" when the folder it lands in already holds a model of that name. The user may change it.
  const splitModel = ref<SplitModel | null>(null)
  const modelName = ref('')
  const archiveName = ref('')
  const archiveNameTaken = ref(false)
  // Set when the folder's models could not be listed, so the name could not be told apart from one already there.
  const folderCheckFailed = ref(false)
  // While the chosen file is still being read there is no name to import it under yet, so Import waits.
  const readingArchive = ref(false)
  const errorMessages = ref<string[]>([])
  const warningMessages = ref<string[]>([])
  const importProgress = ref<ImportProgress>({
    currentStep: 0,
    totalSteps: 8,
    stepName: 'Ready to import',
    percentage: 0,
  })

  const folderStore = useFolderStore()
  const modelsStore = useModelsStore()
  const folderName = computed(() => folderStore.selectedFolder?.name || 'Home')

  const onProgressUpdate = (progress: ImportProgress) => {
    importProgress.value = progress
  }

  // Not while an import runs: its result would be lost.
  const handleClose = () => {
    if (!isImporting.value) emit('update:show', false)
  }

  const openModel = () => {
    if (importedModel.value?.id) emit('open', importedModel.value.id)
  }

  const resultEl = ref<HTMLElement | null>(null)
  const showResult = async () => {
    await nextTick()
    resultEl.value?.scrollIntoView?.({ block: 'nearest' })
  }

  const triggerFileInput = () => {
    fileInput.value?.click()
  }

  const handleFileSelected = async (event: Event) => {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    // So that the same file, corrected, can be chosen again.
    input.value = ''
    importedFile.value = file
    errorMessages.value = []
    warningMessages.value = []
    splitModel.value = null
    modelName.value = ''
    archiveName.value = ''
    archiveNameTaken.value = false
    folderCheckFailed.value = false
    readingArchive.value = true
    try {
      // A file chosen after this one, while this one was still being read, wins: each await checks it still is.
      const archive = zipToSplitModel(new Uint8Array(await readFileAsArrayBuffer(file)))
      if (importedFile.value !== file) return
      splitModel.value = archive
      archiveName.value = archive.manifest.model?.name ?? ''
      // Only the folder the model lands in counts: the same name elsewhere tells the two apart already.
      const inFolder = await modelsStore.readModelNames({ folderId: folderStore.selectedFolder?.id })
      if (importedFile.value !== file) return
      modelName.value = suggestModelName(archiveName.value, inFolder)
      archiveNameTaken.value = modelName.value !== archiveName.value.trim()
    } catch (error) {
      if (importedFile.value !== file) return
      console.error('Error reading model archive:', error)
      modelName.value = archiveName.value
      if (!splitModel.value) {
        errorMessages.value = [`The file could not be read as a model archive${error instanceof Error ? `: ${error.message}` : '.'}`]
        void showResult()
      } else {
        // The archive was read; only the folder lookup failed, so the name is the archive's, unchecked.
        folderCheckFailed.value = true
      }
    } finally {
      if (importedFile.value === file) readingArchive.value = false
    }
  }

  const nameHint = computed(() => {
    if (folderCheckFailed.value) return "Couldn't check this folder for a model of the same name, so this name may already be in use. You can change it."
    if (archiveNameTaken.value) return `This folder already has a model named “${archiveName.value.trim()}”, so the import is named apart. You can change the name.`
    return ''
  })

  const canImport = computed(() => !!splitModel.value && !readingArchive.value && !!modelName.value.trim())
  // What Import still needs.
  const footHint = computed(() => {
    if (isImporting.value) return ''
    if (!importedFile.value) return 'Choose a file to import it'
    if (readingArchive.value) return 'Reading the file…'
    if (splitModel.value && !modelName.value.trim()) return 'Give the model a name to import it'
    return ''
  })

  const readFileAsArrayBuffer = (file: File): Promise<ArrayBuffer> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result)
        } else {
          reject(new Error('File could not be read as binary'))
        }
      }
      reader.onerror = () => {
        reject(reader.error)
      }
      reader.readAsArrayBuffer(file)
    })
  }

  const importModel = async () => {
    const archive = splitModel.value
    if (!archive || !canImport.value || isImporting.value) return
    try {
      isImporting.value = true
      errorMessages.value = []
      warningMessages.value = []

      // The model is imported under the chosen name; the archive itself is left as it was.
      const name = modelName.value.trim()
      const named: SplitModel = { ...archive, manifest: { ...archive.manifest, model: { ...archive.manifest.model, name } } }
      const folderId = folderStore.selectedFolder?.id
      const result: ImportSplitResult = await modelsStore.importModel({ archive: named, folderId, onProgress: onProgressUpdate })

      errorMessages.value = result.errors.map(err => `${err.step}: ${err.error}`)
      warningMessages.value = result.warnings
      // With errors the model can still be there, without some of its parts. It counts as imported then: a second
      // Import would make another copy.
      if (result.model) {
        importedModel.value = { ...result.model, name }
        await modelsStore.fetchModels({ folderId })
      }
    } catch (error) {
      console.error('Error importing model:', error)
      errorMessages.value = [error instanceof Error ? error.message : 'An error occurred during import']
    } finally {
      isImporting.value = false
      void showResult()
    }
  }
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="560"
    :model-value="show"
    :persistent="isImporting"
    @update:model-value="open => { if (!open) handleClose() }"
  >
    <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner
        :close-disabled="isImporting"
        icon="mdi-import"
        :title="`Import model into ${folderName}`"
        :title-id="titleId"
        @close="handleClose"
      />
      <DialogBody>
        <div class="import-fields">
          <template v-if="!importedModel">
            <div class="d-flex align-center ga-3">
              <v-btn
                class="import-choose"
                color="secondary"
                :disabled="isImporting"
                prepend-icon="mdi-folder-zip-outline"
                variant="outlined"
                @click="triggerFileInput"
              >{{ importedFile ? 'Choose another' : 'Choose file' }}</v-btn>
              <span v-if="importedFile" class="import-file text-body-medium text-truncate" :title="importedFile.name">{{ importedFile.name }}</span>
              <span v-else class="import-faint text-body-medium">A model exported as a .zip archive</span>
            </div>
            <input
              ref="fileInput"
              accept=".zip"
              aria-label="Model archive"
              class="import-input"
              type="file"
              @change="handleFileSelected"
            >

            <v-text-field
              v-if="splitModel && !readingArchive"
              v-model="modelName"
              class="mt-4"
              :disabled="isImporting"
              :hint="nameHint"
              label="Model name"
              persistent-hint
              @keydown.enter="importModel"
            />

            <div v-if="isImporting" class="mt-4">
              <v-progress-linear aria-label="Import progress" color="secondary" :model-value="importProgress.percentage" />
              <div aria-live="polite" class="import-faint text-body-small mt-2">
                {{ importProgress.stepName }} ({{ importProgress.currentStep }} of {{ importProgress.totalSteps }})
              </div>
            </div>
          </template>

          <div ref="resultEl">
            <div v-if="importedModel" class="import-done d-flex align-center ga-2 text-body-large" role="status">
              <v-icon aria-hidden="true" color="tertiary" icon="mdi-vector-polyline" size="small" />
              <span>{{ importedModel.name }} is now in {{ folderName }}{{ errorMessages.length > 0 ? ', but some of it could not be imported' : '' }}.</span>
            </div>
            <v-alert
              v-if="errorMessages.length > 0"
              class="import-errors mt-4"
              density="compact"
              type="error"
              variant="tonal"
            >
              <div v-for="(error, index) in errorMessages" :key="index">{{ error }}</div>
            </v-alert>
            <v-alert
              v-if="warningMessages.length > 0"
              class="import-warnings mt-4"
              density="compact"
              type="warning"
              variant="tonal"
            >
              <div v-for="(warning, index) in warningMessages" :key="index">{{ warning }}</div>
            </v-alert>
          </div>
        </div>
      </DialogBody>
      <DialogFoot
        v-if="importedModel"
        cancel-label="Close"
        main-icon="mdi-vector-polyline"
        main-label="Open model"
        @cancel="handleClose"
        @main="openModel"
      />
      <DialogFoot
        v-else
        :hint="footHint"
        :main-disabled="!canImport"
        main-icon="mdi-import"
        main-label="Import"
        :saving="isImporting"
        @cancel="handleClose"
        @main="importModel"
      />
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .import-fields {
    padding: 6px 4px;
    overflow-wrap: anywhere;
  }
  .import-input {
    display: none;
  }
  .import-choose {
    flex: 0 0 auto;
  }
  .import-file {
    min-width: 0;
  }
  .import-faint {
    opacity: 0.7;
  }
</style>
