<script setup lang="ts">
  /**
   * The Log band of an expanded issue, newest first, with "Add a note" above it. A user edits and deletes the notes
   * they wrote; the log's own entries are fixed. What is typed and not saved yet is kept in the store.
   */
  import { computed, nextTick, ref } from 'vue'
  import { useDate } from 'vuetify'
  import type { IssueEntry } from '@dethernety/dt-core'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'
  import { usePagedRows } from '@/composables/usePagedRows'
  import { useAuthStore } from '@/stores/authStore'
  import { useIssuesStore } from '@/stores/issuesStore'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import { NOTE_CAP, entryLine, isOwnNote, textProblem } from '@/utils/issues/issueText'
  import { actorLabel } from '@/utils/riskRegister/riskActor'
  import IssueBand from './IssueBand.vue'
  import IssueTextForm from './IssueTextForm.vue'

  const props = defineProps<{
    issueId: string
    busy: boolean
    /** Add a note, or save one, and report a failure; whether it was saved. */
    addNote: (text: string) => Promise<boolean>
    saveNote: (entryId: string, text: string) => Promise<boolean>
  }>()
  const emit = defineEmits<{ 'delete-note': [entry: IssueEntry] }>()

  const store = useIssuesStore()
  const auth = useAuthStore()
  const adapter = useDate()
  const time = (iso: string) => formatDateTime(adapter, iso)
  const day = (iso: string) => formatDateTime(adapter, iso, 'fullDate')

  const detail = computed(() => store.detailOf(props.issueId))
  const failed = computed(() => store.detailState.get(props.issueId) === 'failed')
  const all = computed(() => detail.value?.entries ?? [])
  const { page, pageSize, paged, rows, turnTo } = usePagedRows(all)
  const entries = computed(() => {
    const me = auth.user?.id ?? null
    return rows.value.map((entry) => ({
      entry,
      line: entryLine(entry, day),
      by: actorLabel(entry.by, me),
      own: isOwnNote(entry, me),
    }))
  })

  const note = computed({
    get: () => store.draftOf(props.issueId, 'note') ?? '',
    set: (text) => store.setDraft(props.issueId, 'note', text || null),
  })
  const noteField = ref<{ focus: () => void } | null>(null)
  const problem = computed(() => textProblem(note.value, NOTE_CAP))
  const submitNote = async () => {
    if (props.busy || problem.value || note.value.trim() === '') return
    if (!(await props.addNote(note.value.trim()))) return
    // The new note is the newest entry.
    page.value = 1
    await nextTick()
    noteField.value?.focus()
  }

  const editing = ref<string | null>(null)
  const list = ref<HTMLElement | null>(null)
  /** Close the edit form; focus goes back to the note's Edit button. */
  const stopEditing = async () => {
    const id = editing.value
    editing.value = null
    await nextTick()
    if (id) list.value?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(id)}"] .issue-note-edit`)?.focus()
  }
  const cancelEditing = (entry: IssueEntry) => {
    store.setDraft(props.issueId, `entry:${entry.id}`, null)
    return stopEditing()
  }
  const submitEdit = async (entry: IssueEntry, text: string) => {
    if (await props.saveNote(entry.id, text)) await stopEditing()
  }
</script>

<template>
  <IssueBand :title="ISSUE_COPY.log">
    <form class="issue-note-add" @submit.prevent="submitNote">
      <v-textarea
        ref="noteField"
        v-model="note"
        auto-grow
        color="secondary"
        density="compact"
        :error-messages="problem ?? undefined"
        hide-details="auto"
        :label="ISSUE_COPY.addNote"
        max-rows="10"
        :readonly="busy"
        rows="1"
        variant="outlined"
      />
      <v-btn
        class="issue-note-save"
        color="secondary"
        :disabled="busy || !!problem || note.trim() === ''"
        size="small"
        type="submit"
        variant="outlined"
      >{{ ISSUE_COPY.addNote }}</v-btn>
    </form>

    <p v-if="failed" class="issue-log-failed" role="alert">
      {{ ISSUE_COPY.logFailed }}
      <v-btn class="text-none" color="secondary" size="small" variant="text" @click="store.fetchDetail(issueId)">{{ ISSUE_COPY.tryAgain }}</v-btn>
    </p>
    <p v-else-if="!detail" class="issue-log-note">{{ ISSUE_COPY.loadingLog }}</p>

    <ol v-if="detail" ref="list" class="issue-log" tabindex="-1">
      <li v-for="{ entry, line, by, own } in entries" :key="entry.id" class="issue-entry" :data-entry="entry.id">
        <IssueTextForm
          v-if="editing === entry.id"
          :busy="busy"
          :cap="NOTE_CAP"
          :confirm-label="ISSUE_COPY.save"
          :label="ISSUE_COPY.editNote"
          :needs="ISSUE_COPY.needsText"
          :text="store.draftOf(issueId, `entry:${entry.id}`) ?? entry.text ?? ''"
          @cancel="cancelEditing(entry)"
          @close="stopEditing"
          @submit="(text) => submitEdit(entry, text)"
          @update:text="(text) => store.setDraft(issueId, `entry:${entry.id}`, text)"
        />
        <template v-else>
          <div :class="['issue-entry-line', { 'issue-entry-line--note': entry.kind === 'note' }]">{{ line }}</div>
          <div v-if="entry.kind === 'status' && entry.text" class="issue-entry-line issue-entry-line--note">{{ entry.text }}</div>
          <div class="issue-entry-meta">
            <span :title="by.full ?? undefined">{{ by.text }}</span> · {{ time(entry.at) }}
            <span v-if="entry.editedAt" class="issue-entry-edited" :title="time(entry.editedAt)"> · {{ ISSUE_COPY.edited }}</span>
            <template v-if="own">
              <v-btn
                :aria-label="ISSUE_COPY.editNoteLabel(time(entry.at))"
                class="issue-note-edit text-none"
                color="secondary"
                :disabled="busy"
                size="x-small"
                variant="text"
                @click="editing = entry.id"
              >{{ ISSUE_COPY.edit }}</v-btn>
              <v-btn
                :aria-label="ISSUE_COPY.deleteNoteLabel(time(entry.at))"
                class="issue-note-delete text-none"
                color="error"
                :disabled="busy"
                size="x-small"
                variant="text"
                @click="emit('delete-note', entry)"
              >{{ ISSUE_COPY.delete }}</v-btn>
            </template>
          </div>
        </template>
      </li>
    </ol>
    <SettingsTablePager
      v-if="paged"
      ref="pager"
      v-model:items-per-page="pageSize"
      :aria-label="ISSUE_COPY.logPages"
      :length="all.length"
      :page="page"
      role="group"
      @update:page="turnTo"
    />
    <p v-if="detail?.entriesTruncated" class="issue-log-note">{{ ISSUE_COPY.logTruncated(all.length) }}</p>
  </IssueBand>
</template>

<style scoped>
  .issue-note-add {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: thin solid rgba(var(--v-border-color), 0.12);
  }
  .issue-note-save {
    margin-top: 6px;
  }
  .issue-log {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .issue-log-note,
  .issue-log-failed {
    margin: 0;
    padding: 8px 12px;
    font-size: 0.8125rem;
  }
  .issue-log-note {
    opacity: 0.7;
  }
  .issue-entry {
    padding: 8px 12px;
  }
  .issue-entry + .issue-entry {
    border-top: thin solid rgba(var(--v-border-color), 0.12);
  }
  .issue-log:focus {
    outline: none;
  }
  .issue-entry-line {
    overflow-wrap: anywhere;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
  /* A person's own words stand out from the automatic entries, and keep their line breaks. */
  .issue-entry-line--note {
    white-space: pre-line;
    color: rgb(var(--v-theme-on-surface));
  }
  .issue-entry-meta {
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
  /* The dark theme's error reads about 3.3:1 on the page blue-grey: mixed with white, 5.0:1. */
  .issue-entry-meta .issue-note-delete {
    color: color-mix(in srgb, rgb(var(--v-theme-error)) 70%, white);
  }
  .v-theme--light .issue-entry-meta .issue-note-delete {
    color: color-mix(in srgb, rgb(var(--v-theme-error)) 20%, white);
  }
</style>
