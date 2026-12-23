<script setup lang="ts">
  /**
   * The "Add issue" button of a place an issue can be about: it opens the app-level issue dialog for its subject. How
   * many unfinished issues are there already is said in words in its accessible name and tooltip only, as
   * `AddRiskButton` does. `text` is a labelled text button; `icon` is a raised round outlined button, built as the
   * add-risk control it sits beside.
   */
  import { computed, onMounted, ref } from 'vue'
  import { useIssueEditorStore } from '@/stores/issueEditorStore'
  import { useIssuesStore } from '@/stores/issuesStore'
  import { focusOpener } from '@/utils/focusable'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import { existingText, type IssueSubject } from '@/utils/issues/issueForm'

  const props = withDefaults(defineProps<{ subject: IssueSubject; look?: 'text' | 'icon' }>(), { look: 'text' })

  const editor = useIssueEditorStore()
  const store = useIssuesStore()

  const countDetail = computed(() => existingText(store.issues, props.subject))
  /** The accessible name: the label, with the count in words when there is one. */
  const name = computed(() => (countDetail.value ? ISSUE_COPY.addIssueCountLabel(countDetail.value) : ISSUE_COPY.addIssue))

  const button = ref<HTMLElement | { $el?: unknown } | null>(null)
  const open = async () => {
    await editor.openFor(props.subject)
    // Unless the dialog now shows something else.
    if (!editor.show) await focusOpener(button.value)
  }

  // The count needs the list: read it once, when nothing has read it yet.
  onMounted(() => {
    if (store.listState === 'idle') void store.fetchAll()
  })
</script>

<template>
  <div v-if="look === 'icon'" ref="button" class="add-issue-fab">
    <!-- The host's classes land on this wrapper, once, and the name is the button's own hidden text: `AddRiskButton`
         says why v-fab needs both. -->
    <v-fab
      color="secondary"
      elevation="4"
      icon="mdi-alert-plus-outline"
      size="x-large"
      variant="outlined"
      @click="open"
    >
      <v-icon />
      <span class="d-sr-only">{{ name }}</span>
      <v-tooltip activator="parent" location="top" :text="countDetail || ISSUE_COPY.addIssue" />
    </v-fab>
  </div>
  <v-btn
    v-else
    ref="button"
    :aria-label="countDetail ? name : undefined"
    class="add-issue-btn"
    color="secondary"
    prepend-icon="mdi-alert-plus-outline"
    variant="text"
    @click="open"
  >
    {{ ISSUE_COPY.addIssue }}
    <v-tooltip v-if="countDetail" activator="parent" location="top" :text="countDetail" />
  </v-btn>
</template>

<style scoped>
  /* Not grown by its host's flex layout, as v-fab's wrapper is: only as large as the button. */
  .add-issue-fab {
    display: flex;
    flex: none;
  }
</style>
