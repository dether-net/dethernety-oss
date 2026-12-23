<script setup lang="ts">
  /**
   * An expanded issue on the Issues page: first why it is closed or on hold, then its text and fields, what it is
   * linked to, its log, and its actions. Putting on hold and "won't do" ask for a reason in place; the page makes the
   * status change and reports it.
   */
  import { computed, nextTick, ref, watch } from 'vue'
  import { useDate } from 'vuetify'
  import type { IssueEntry, IssueLink, IssueRecord, IssueRef, IssueStatusChange } from '@dethernety/dt-core'
  import { useAuthStore } from '@/stores/authStore'
  import { useIssuesStore } from '@/stores/issuesStore'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { classFieldLabel, classValueLabel, readClassForm } from '@/utils/issues/issueClassForm'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import type { LinkDestination } from '@/utils/issues/issueLinks'
  import { REASON_CAP, attributeLines, safeExternalUrl } from '@/utils/issues/issueText'
  import { actorLabel, actorsTitle } from '@/utils/riskRegister/riskActor'
  import IssueLinks from './IssueLinks.vue'
  import IssueLog from './IssueLog.vue'
  import IssueTextForm from './IssueTextForm.vue'

  const props = defineProps<{
    issue: IssueRecord
    /** The writes whose form waits for them: each reports a failure and answers whether it was saved. */
    linkModel: (modelId: string) => Promise<boolean>
    addNote: (text: string) => Promise<boolean>
    saveNote: (entryId: string, text: string) => Promise<boolean>
  }>()
  const emit = defineEmits<{
    edit: []
    'set-status': [change: IssueStatusChange]
    'duplicate-of': []
    delete: []
    unlink: [link: IssueLink]
    'delete-note': [entry: IssueEntry]
    open: [to: LinkDestination['to']]
    'open-issue': [id: string]
  }>()

  const store = useIssuesStore()
  const auth = useAuthStore()
  const adapter = useDate()
  const day = (iso: string | null | undefined) => (iso ? formatDateTime(adapter, iso, 'fullDate') : ISSUE_COPY.unknownDay)
  const actor = (id: string | null | undefined) => actorLabel(id, auth.user?.id ?? null)

  const busy = computed(() => store.isBusy(props.issue.id))
  const detail = computed(() => store.detailOf(props.issue.id))

  /** Why it is not being worked on: how it was closed, or put on hold, by whom and when. */
  const standing = computed<{ line: string; title: string | undefined } | null>(() => {
    const { status, closeReason, closedBy, closedAt } = props.issue
    if (status === 'closed') {
      const by = actor(closedBy)
      const how = closeReason === 'fixed' ? ISSUE_COPY.asFixed : closeReason === 'wont_do' ? ISSUE_COPY.asWontDo : ISSUE_COPY.asDuplicate
      return { line: ISSUE_COPY.closedLine(how, by.text, day(closedAt)), title: actorsTitle(by) ?? undefined }
    }
    if (status !== 'on_hold') return null
    // The issue keeps who closed it, not who put it on hold: the log's newest status entry does.
    const held = detail.value?.entries.find((e) => e.kind === 'status')
    if (held?.to !== 'on_hold') return { line: ISSUE_COPY.onHold, title: undefined }
    const by = actor(held.by)
    return { line: ISSUE_COPY.onHoldLine(by.text, day(held.at)), title: actorsTitle(by) ?? undefined }
  })

  // The class names its fields and their choices. Until the classes are read, or when they cannot be, the fields' keys
  // and the stored values stand in.
  if (store.classesState === 'idle' || store.classesState === 'failed') void store.fetchClasses()
  const classForms = computed(() => {
    const cls = store.classes.find((c) => c.id === props.issue.issueClass.id)
    const form = cls ? readClassForm(cls) : 'none'
    return typeof form === 'object' ? [form] : []
  })

  const fields = computed(() => {
    const { models, owner, dueDate, attributes } = props.issue
    const modelNames = models.map((m) => m.name).join(', ') || ISSUE_COPY.noModel
    return [
      ...attributeLines(
        attributes,
        (key) => classFieldLabel(key, classForms.value),
        (key, value) => classValueLabel(key, value, classForms.value),
      ),
      { key: ':model', label: models.length > 1 ? ISSUE_COPY.fieldModels : ISSUE_COPY.fieldModel, value: modelNames },
      ...(owner ? [{ key: ':owner', label: ISSUE_COPY.fieldOwner, value: owner }] : []),
      ...(dueDate ? [{ key: ':due', label: ISSUE_COPY.fieldDue, value: day(dueDate) }] : []),
    ]
  })
  const externalUrl = computed(() => safeExternalUrl(props.issue.externalUrl))
  const provenance = computed(() => {
    const created = actor(props.issue.createdBy)
    const updated = actor(props.issue.updatedBy)
    return {
      line: ISSUE_COPY.provenance(created.text, day(props.issue.createdAt), updated.text, day(props.issue.updatedAt)),
      title: actorsTitle(created, updated) ?? undefined,
    }
  })

  const duplicates = computed<IssueRef[]>(() => detail.value?.duplicates ?? [])

  /**
   * The status change a reason is asked for. The form stays open until the status has changed, on Cancel, or on Esc,
   * which keeps the reason typed so far.
   */
  const asking = ref<'on_hold' | 'wont_do' | null>(null)
  const reason = computed({
    get: () => (asking.value && store.draftOf(props.issue.id, asking.value)) ?? '',
    set: (text) => {
      if (asking.value) store.setDraft(props.issue.id, asking.value, text || null)
    },
  })
  const foot = ref<HTMLElement | null>(null)
  watch(
    () => props.issue.status,
    () => {
      asking.value = null
    },
  )
  const stopAsking = async () => {
    const button = asking.value === 'on_hold' ? '.issue-hold' : '.issue-close-wont-do'
    asking.value = null
    await nextTick()
    foot.value?.querySelector<HTMLElement>(button)?.focus({ preventScroll: true })
  }
  const cancelAsking = () => {
    reason.value = ''
    return stopAsking()
  }
  const giveReason = (text: string) => {
    if (asking.value === 'on_hold') emit('set-status', { status: 'on_hold', ...(text ? { note: text } : {}) })
    else emit('set-status', { status: 'closed', closeReason: 'wont_do', note: text })
  }
</script>

<template>
  <div class="issue-detail">
    <div class="issue-detail-grid">
      <div class="issue-detail-main">
        <div v-if="standing" class="issue-standing">
          <div class="issue-standing-line" :title="standing.title">{{ standing.line }}</div>
          <div v-if="issue.duplicateOf" class="issue-duplicate-of">
            {{ ISSUE_COPY.duplicateOf }}
            <button v-if="issue.duplicateOf.id" class="issue-ref" type="button" @click="emit('open-issue', issue.duplicateOf.id)">{{ issue.duplicateOf.name }}</button>
            <span v-else>{{ ISSUE_COPY.deletedIssue(issue.duplicateOf.name) }}</span>
          </div>
          <p v-if="issue.statusNote" class="issue-status-note">{{ issue.statusNote }}</p>
        </div>
        <!-- The table cuts a long name short: here it is whole. -->
        <p class="issue-full-name">{{ issue.name }}</p>
        <p v-if="issue.description" class="issue-description">{{ issue.description }}</p>
        <dl class="issue-fields">
          <template v-for="field in fields" :key="field.key">
            <dt>{{ field.label }}</dt>
            <dd>{{ field.value }}</dd>
          </template>
          <template v-if="issue.externalUrl">
            <dt>{{ ISSUE_COPY.fieldExternalUrl }}</dt>
            <dd>
              <a v-if="externalUrl" class="issue-ref" :href="externalUrl" rel="noopener noreferrer" target="_blank">{{ issue.externalUrl }}</a>
              <template v-else>{{ issue.externalUrl }}</template>
            </dd>
          </template>
        </dl>
        <div v-if="duplicates.length > 0" class="issue-duplicates">
          {{ ISSUE_COPY.hasDuplicates }}
          <ul>
            <li v-for="(duplicate, i) in duplicates" :key="duplicate.id ?? i">
              <button v-if="duplicate.id" class="issue-ref" type="button" @click="emit('open-issue', duplicate.id)">{{ duplicate.name }}</button>
              <template v-else>{{ duplicate.name }}</template>
            </li>
          </ul>
        </div>
        <p class="issue-provenance text-body-small text-medium-emphasis" :title="provenance.title">{{ provenance.line }}</p>
      </div>

      <div class="issue-detail-side">
        <IssueLinks
          :busy="busy"
          :issue="issue"
          :link-model="linkModel"
          @open="(to) => emit('open', to)"
          @unlink="(link) => emit('unlink', link)"
        />
        <IssueLog
          :add-note="addNote"
          :busy="busy"
          :issue-id="issue.id"
          :save-note="saveNote"
          @delete-note="(entry) => emit('delete-note', entry)"
        />
      </div>
    </div>

    <div ref="foot" class="issue-foot">
      <IssueTextForm
        v-if="asking"
        :key="asking"
        v-model:text="reason"
        :busy="busy"
        :cap="REASON_CAP"
        class="issue-reason"
        :confirm-label="asking === 'on_hold' ? ISSUE_COPY.holdConfirm : ISSUE_COPY.wontDoConfirm"
        :hint="asking === 'on_hold' ? undefined : ISSUE_COPY.wontDoHint"
        :label="asking === 'on_hold' ? ISSUE_COPY.holdLabel : ISSUE_COPY.wontDoLabel"
        :needs="asking === 'on_hold' ? undefined : ISSUE_COPY.needsReason"
        @cancel="cancelAsking"
        @close="stopAsking"
        @submit="giveReason"
      />
      <div v-else class="issue-actions">
        <v-btn
          class="issue-edit"
          color="secondary"
          :disabled="busy"
          prepend-icon="mdi-pencil-outline"
          size="small"
          variant="outlined"
          @click="emit('edit')"
        >{{ ISSUE_COPY.edit }}</v-btn>
        <template v-if="issue.status !== 'closed'">
          <v-btn
            v-if="issue.status !== 'in_progress'"
            class="issue-start text-none"
            color="secondary"
            :disabled="busy"
            size="small"
            variant="text"
            @click="emit('set-status', { status: 'in_progress' })"
          >{{ ISSUE_COPY.start }}</v-btn>
          <v-btn
            v-if="issue.status !== 'on_hold'"
            class="issue-hold text-none"
            color="secondary"
            :disabled="busy"
            size="small"
            variant="text"
            @click="asking = 'on_hold'"
          >{{ ISSUE_COPY.hold }}</v-btn>
          <v-btn
            v-if="issue.status !== 'open'"
            class="issue-back-to-open text-none"
            color="secondary"
            :disabled="busy"
            size="small"
            variant="text"
            @click="emit('set-status', { status: 'open' })"
          >{{ ISSUE_COPY.backToOpen }}</v-btn>
          <div :aria-label="ISSUE_COPY.closeAs" class="issue-close" role="group">
            <span aria-hidden="true" class="issue-close-label">{{ ISSUE_COPY.closeAs }}</span>
            <v-btn
              class="issue-close-fixed text-none"
              color="secondary"
              :disabled="busy"
              size="small"
              variant="text"
              @click="emit('set-status', { status: 'closed', closeReason: 'fixed' })"
            >{{ ISSUE_COPY.closeFixed }}</v-btn>
            <v-btn
              class="issue-close-wont-do text-none"
              color="secondary"
              :disabled="busy"
              size="small"
              variant="text"
              @click="asking = 'wont_do'"
            >{{ ISSUE_COPY.closeWontDo }}</v-btn>
            <v-btn
              class="issue-close-duplicate text-none"
              color="secondary"
              :disabled="busy"
              size="small"
              variant="text"
              @click="emit('duplicate-of')"
            >{{ ISSUE_COPY.closeDuplicate }}</v-btn>
          </div>
        </template>
        <v-btn
          v-else
          class="issue-reopen text-none"
          color="secondary"
          :disabled="busy"
          size="small"
          variant="text"
          @click="emit('set-status', { status: 'open' })"
        >{{ ISSUE_COPY.reopen }}</v-btn>
        <v-spacer />
        <v-btn class="issue-delete text-none" color="error" :disabled="busy" size="small" variant="text" @click="emit('delete')">
          {{ ISSUE_COPY.delete }}
        </v-btn>
      </div>
    </div>
  </div>
</template>

<style scoped>
  /* The issue's text and fields beside its links and log; one column on a narrow screen. */
  .issue-detail-grid {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 12px;
    align-items: start;
  }
  /* The width of the list the row is in, not of the window: the list's scrolling part is the container. */
  @container (max-width: 880px) {
    .issue-detail-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .issue-detail-main {
    overflow-wrap: anywhere;
  }
  .issue-detail-side {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  /* Why it is not being worked on, before anything else. */
  .issue-standing {
    margin-bottom: 12px;
    padding: 8px 12px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
  }
  .issue-standing-line {
    font-weight: 500;
  }
  .issue-status-note,
  .issue-description {
    margin: 0 0 8px;
    max-width: 75ch;
    white-space: pre-line;
  }
  .issue-standing .issue-status-note {
    margin: 4px 0 0;
  }
  .issue-full-name {
    margin: 0 0 4px;
    font-size: 1rem;
    font-weight: 500;
  }
  .issue-fields {
    display: grid;
    grid-template-columns: minmax(0, 16ch) minmax(0, 1fr);
    gap: 4px 12px;
    margin: 0 0 8px;
  }
  .issue-fields dt {
    align-self: baseline;
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .issue-fields dd {
    margin: 0;
    align-self: baseline;
    white-space: pre-line;
  }
  .issue-duplicates {
    margin-bottom: 8px;
  }
  .issue-duplicates ul {
    margin: 0;
    padding-inline-start: 2ch;
  }
  .issue-provenance {
    margin: 0;
  }
  /* A name or an address that opens something: in the secondary text colour, underlined on hover and focus. */
  .issue-ref {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font: inherit;
    text-align: start;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .issue-ref:hover,
  .issue-ref:focus-visible {
    text-decoration: underline;
  }
  .issue-ref:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .v-theme--light .issue-ref {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* In view at the foot of the list however long the issue is, on the page's solid blue-grey: the row scrolls under it. */
  .issue-foot {
    position: sticky;
    bottom: 0;
    z-index: 1;
    margin-top: 12px;
    padding: 8px 0;
    background: rgb(var(--v-theme-background));
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* The light theme's shell keeps the surface, so what sticks to it does too. */
  .v-theme--light .issue-foot {
    background: rgb(var(--v-theme-surface));
  }
  .issue-reason {
    max-width: 75ch;
  }
  .issue-actions,
  .issue-close {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .issue-close {
    margin-inline-start: 8px;
  }
  .issue-close-label {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  /* The dark theme's error colour reads about 3.3:1 on the page blue-grey: 70% of it mixed with white reads 5.0:1. */
  .issue-actions .issue-delete {
    color: color-mix(in srgb, rgb(var(--v-theme-error)) 70%, white);
  }
  /* The light theme's secondary falls short on its blue-grey surface: the on-surface colour there. */
  .v-theme--light .issue-detail :deep(.v-btn.text-secondary) {
    color: rgb(var(--v-theme-on-surface));
  }
  .v-theme--light .issue-actions .issue-delete {
    color: color-mix(in srgb, rgb(var(--v-theme-error)) 20%, white);
  }
</style>
