<script setup lang="ts">
  /**
   * Which issue stays when others are closed as its duplicates. Opened on ticked rows it offers those; opened on one
   * issue it offers every other issue, with a search. Nothing is chosen beforehand. It says what closing does, and
   * hands the choice on: the page makes the change and closes the dialog once it is done.
   */
  import { computed, ref, useId, watch } from 'vue'
  import type { IssueRecord } from '@dethernety/dt-core'
  import { ISSUE_COPY, SEVERITY_LABELS } from '@/utils/issues/issueCopy'
  import { canStay, duplicateTargets } from '@/utils/issues/issueDuplicates'
  import { isUnfinished, modelLabel } from '@/utils/issues/issueFilters'
  import { statusLabel } from '@/utils/issues/issueText'
  import FilterSearch from '@/components/ListPage/FilterSearch.vue'

  /** How many issues the search shows at once. */
  const SHOWN = 50

  const props = defineProps<{
    show: boolean
    /** The issues to choose from: the ticked ones, or with `duplicate` every issue. */
    issues: IssueRecord[]
    /** The one issue to close as a duplicate; null when all of `issues` but the chosen one are closed. */
    duplicate: IssueRecord | null
    busy: boolean
    /** Why the last try failed. */
    error: string | null
  }>()
  const emit = defineEmits<{ confirm: [survivorId: string]; cancel: [] }>()

  const uid = useId()
  const chosenId = ref<string | null>(null)
  const search = ref('')
  watch(
    () => props.show,
    (show) => {
      if (!show) return
      chosenId.value = null
      search.value = ''
    },
  )

  const targets = computed(() =>
    props.duplicate ? duplicateTargets(props.duplicate, props.issues, search.value) : props.issues,
  )
  const offered = computed(() => (props.duplicate ? targets.value.slice(0, SHOWN) : targets.value))
  /** The choice, while it is among the issues shown and may stay: one hidden by the search is not confirmed unseen. */
  const chosen = computed(() => offered.value.find((i) => i.id === chosenId.value && canStay(i)) ?? null)

  const facts = (issue: IssueRecord): string =>
    [issue.severity ? SEVERITY_LABELS[issue.severity] : ISSUE_COPY.notRated, statusLabel(issue), modelLabel(issue)].join(' · ')
  const title = computed(() => (props.duplicate ? ISSUE_COPY.duplicateTitle : ISSUE_COPY.duplicatesTitle))
  const question = computed(() =>
    props.duplicate ? ISSUE_COPY.duplicateQuestion(props.duplicate.name) : ISSUE_COPY.duplicatesQuestion,
  )
  const effect = computed(() =>
    props.duplicate ? ISSUE_COPY.duplicateEffect(props.duplicate.name) : ISSUE_COPY.duplicatesEffect(props.issues.length - 1),
  )

  const cancel = () => {
    if (!props.busy) emit('cancel')
  }
  const confirm = () => {
    if (chosen.value && !props.busy) emit('confirm', chosen.value.id)
  }
</script>

<template>
  <v-dialog :aria-labelledby="`${uid}-title`" max-width="640" :model-value="show" :persistent="busy" scrollable @update:model-value="cancel">
    <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
      <v-sheet class="pa-2 d-flex align-center" color="primary">
        <v-icon color="tertiary" icon="mdi-content-duplicate" size="small" />
        <span :id="`${uid}-title`" class="ml-2 text-body-large">{{ title }}</span>
        <v-spacer />
        <v-btn :aria-label="ISSUE_COPY.close" color="foreground" :disabled="busy" icon="mdi-close" size="medium" variant="text" @click="cancel" />
      </v-sheet>
      <v-card-text class="px-4 py-3">
        <p v-if="error" class="duplicates-error text-error mb-2" role="alert">{{ error }}</p>
        <p :id="`${uid}-question`" class="text-body-large mb-2">{{ question }}</p>
        <FilterSearch v-if="duplicate" v-model="search" class="duplicates-search mb-2" :label="ISSUE_COPY.duplicatesSearch" />
        <div :aria-labelledby="`${uid}-question`" class="duplicates-list" role="radiogroup">
          <label v-for="issue in offered" :key="issue.id" :class="['duplicates-option', { 'duplicates-option--on': chosen?.id === issue.id }]">
            <input v-model="chosenId" :disabled="busy || !canStay(issue)" :name="`${uid}-stays`" type="radio" :value="issue.id">
            <span class="duplicates-text">
              <span class="duplicates-name">{{ issue.name }}</span>
              <span class="duplicates-facts">{{ facts(issue) }}</span>
              <span v-if="!canStay(issue)" class="duplicates-facts">{{ ISSUE_COPY.alreadyDuplicate }}</span>
            </span>
          </label>
          <p v-if="offered.length === 0" class="duplicates-facts pa-3 ma-0">{{ ISSUE_COPY.duplicatesNoMatch }}</p>
          <p v-else-if="targets.length > offered.length" class="duplicates-facts pa-3 ma-0">
            {{ ISSUE_COPY.duplicatesMore(targets.length - offered.length) }}
          </p>
        </div>
        <p v-if="chosen && !isUnfinished(chosen)" class="duplicates-closed mt-3 mb-0" role="status">{{ ISSUE_COPY.survivorClosed }}</p>
        <p class="duplicates-effect mt-3 mb-0">{{ effect }}</p>
      </v-card-text>
      <div class="duplicates-foot">
        <span class="duplicates-hint">{{ chosen ? '' : ISSUE_COPY.duplicatesPick }}</span>
        <v-btn class="duplicates-cancel" color="secondary" :disabled="busy" variant="text" @click="cancel">{{ ISSUE_COPY.cancel }}</v-btn>
        <v-btn class="duplicates-confirm" color="secondary" :disabled="!chosen" :loading="busy" variant="flat" @click="confirm">{{ title }}</v-btn>
      </div>
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .duplicates-search {
    width: 100%;
    max-width: none;
  }
  .duplicates-list {
    max-height: 40vh;
    overflow-y: auto;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
  }
  .duplicates-option {
    display: flex;
    gap: 12px;
    padding: 8px 12px;
    cursor: pointer;
  }
  .duplicates-option + .duplicates-option {
    border-top: thin solid rgba(var(--v-border-color), 0.12);
  }
  .duplicates-option:hover {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  .duplicates-option--on {
    background: rgba(var(--v-theme-secondary), 0.14);
    box-shadow: inset 0 0 0 1px rgb(var(--v-theme-secondary));
  }
  .duplicates-option input {
    flex: none;
    margin: 4px 0 0;
    accent-color: rgb(var(--v-theme-secondary));
  }
  .duplicates-option input:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .duplicates-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .duplicates-name {
    font-weight: 500;
  }
  .duplicates-facts,
  .duplicates-hint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .duplicates-foot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 16px;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .duplicates-hint {
    margin-right: auto;
  }
</style>
