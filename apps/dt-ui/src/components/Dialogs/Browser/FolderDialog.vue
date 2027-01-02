<script setup lang="ts">
  // A folder's name and description: a new folder in `folder` (in Home without one), or an edit of `folder`.
  import { computed, ref, useId } from 'vue'
  import type { Folder } from '@dethernety/dt-core'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { useFolderStore } from '@/stores/folderStore'

  const props = defineProps<{
    show: boolean
    type: 'create' | 'edit'
    folder?: Folder
  }>()
  const emit = defineEmits<{ close: [], saved: [] }>()

  const folderStore = useFolderStore()
  const titleId = `folder-title-${useId()}`

  // As it was on opening: the store puts another object in its place while it is saved.
  const creating = props.type === 'create'
  const original = creating ? undefined : props.folder
  const parent = creating ? props.folder : props.folder?.parentFolder
  const name = ref(original?.name ?? '')
  const description = ref(original?.description ?? '')

  const title = creating ? `New folder in ${parent?.name || 'Home'}` : `Folder: ${original?.name ?? ''}`
  const isDirty = computed(() =>
    name.value !== (original?.name ?? '') || description.value !== (original?.description ?? ''),
  )
  useUnloadWarning(() => props.show && isDirty.value)

  const edited = computed<Folder>(() => ({
    id: original?.id,
    name: name.value.trim(),
    description: description.value,
    parentFolder: parent || undefined,
  }))
  const saving = ref(false)
  const saveError = ref('')
  const NEEDS_NAME = 'Give it a name to save it'
  // What stands in the way of a save. Not looked at while one runs: the store already lists the new folder by then.
  const problems = computed(() => {
    if (saving.value) return []
    return edited.value.name ? folderStore.validateFolder(edited.value) : [NEEDS_NAME]
  })
  const problem = computed(() => problems.value[0] ?? '')
  const hint = computed(() => {
    if (!creating && !isDirty.value) return 'No changes to save'
    return problem.value === NEEDS_NAME ? NEEDS_NAME : ''
  })
  // Each under its field; a missing name is in the foot.
  const aboutDescription = (text: string) => text.startsWith('Description')
  const shownProblems = computed(() => (isDirty.value ? problems.value.filter(text => text !== NEEDS_NAME) : []))
  const nameErrors = computed(() => shownProblems.value.filter(text => !aboutDescription(text)))
  const descriptionErrors = computed(() => shownProblems.value.filter(aboutDescription))

  const save = async () => {
    if (saving.value || !isDirty.value || problem.value) return
    saving.value = true
    saveError.value = ''
    try {
      await (creating ? folderStore.createFolder(edited.value) : folderStore.updateFolder(edited.value))
      emit('saved')
      emit('close')
    } catch {
      // The store has logged it, and has the reason in words.
      saveError.value = folderStore.error
      saving.value = false
    }
  }

  const askUnsaved = ref(false)
  const attemptClose = () => {
    if (saving.value) return
    if (isDirty.value) askUnsaved.value = true
    else emit('close')
  }
  const saveAndClose = () => {
    askUnsaved.value = false
    void save()
  }
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="560"
    :model-value="show"
    :persistent="isDirty || saving"
    @click:outside="attemptClose"
    @keydown.esc="attemptClose"
    @update:model-value="open => { if (!open) attemptClose() }"
  >
    <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner
        :close-disabled="saving"
        :dirty="isDirty"
        icon="mdi-folder-outline"
        :title="title"
        :title-id="titleId"
        @close="attemptClose"
      />
      <form @submit.prevent="save">
        <DialogBody>
          <div class="folder-fields">
            <v-text-field v-model="name" autofocus :error-messages="nameErrors" label="Name" />
            <v-textarea v-model="description" :error-messages="descriptionErrors" hide-details="auto" label="Description" />
          </div>
        </DialogBody>
        <DialogFoot
          :error="saveError"
          :hint="hint"
          :main-disabled="!isDirty || !!problem"
          main-icon="mdi-content-save-outline"
          :main-label="creating ? 'Create' : 'Save'"
          main-type="submit"
          :saving="saving"
          @cancel="attemptClose"
        />
      </form>
    </v-card>
  </v-dialog>
  <UnsavedChangesPrompt
    changes="changes to this folder"
    :save-blocked-reason="problem || undefined"
    :show="askUnsaved"
    @discard="emit('close')"
    @keep-editing="askUnsaved = false"
    @save-and-close="saveAndClose"
  />
</template>

<style scoped>
  .folder-fields {
    padding: 6px 4px;
  }
</style>
