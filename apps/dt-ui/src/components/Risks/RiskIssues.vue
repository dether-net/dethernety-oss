<script setup lang="ts">
  /** The issues linked to a risk, unfinished ones first, each opening on the Issues page; and Add issue for the risk. */
  import { computed } from 'vue'
  import type { RiskSummaryRow } from '@dethernety/dt-core'
  import { useIssuesStore } from '@/stores/issuesStore'
  import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
  import { ISSUE_COPY, SEVERITY_LABELS } from '@/utils/issues/issueCopy'
  import { isUnfinished } from '@/utils/issues/issueFilters'
  import type { IssueSubject } from '@/utils/issues/issueForm'
  import { statusLabel } from '@/utils/issues/issueText'

  const props = defineProps<{ row: RiskSummaryRow }>()

  // Add issue starts the list's read when nothing has read it yet.
  const store = useIssuesStore()
  const linked = computed(() =>
    store.issues
      .filter((issue) => issue.links.some((link) => link.targetId === props.row.riskId))
      .sort((a, b) => Number(isUnfinished(b)) - Number(isUnfinished(a)) || b.updatedAt.localeCompare(a.updatedAt)),
  )
  const subject = computed<IssueSubject>(() => ({
    finding: null,
    element: { id: props.row.riskId, name: props.row.eventText ?? '' },
    modelId: props.row.modelId,
    place: 'risk',
  }))
</script>

<template>
  <ul v-if="linked.length > 0" class="risk-issues">
    <li v-for="issue in linked" :key="issue.id" class="risk-issue" :data-issue="issue.id">
      <router-link class="risk-issue-open" :title="ISSUE_COPY.viewInIssues" :to="{ path: '/issues', query: { issue: issue.id } }">{{ issue.name }}</router-link>
      <div class="text-body-small text-medium-emphasis">
        {{ statusLabel(issue) }} · {{ issue.severity ? SEVERITY_LABELS[issue.severity] : ISSUE_COPY.notRated }}
      </div>
    </li>
  </ul>
  <p v-if="store.listState === 'failed' || store.listState === 'forbidden'" class="risk-issues-failed pa-3 ma-0 text-body-medium">
    {{ store.listState === 'forbidden' ? ISSUE_COPY.forbidden : ISSUE_COPY.loadFailed }}
    <v-btn v-if="store.listState === 'failed'" class="text-none" color="secondary" size="small" variant="text" @click="store.fetchAll()">
      {{ ISSUE_COPY.tryAgain }}
    </v-btn>
  </p>
  <p v-else-if="linked.length === 0" class="risk-issues-none pa-3 ma-0 text-body-medium text-medium-emphasis">
    {{ store.listState === 'ready' ? ISSUE_COPY.noRiskIssues : ISSUE_COPY.loadingIssues }}
  </p>
  <!-- One linked to the risk may be among those not read. -->
  <p v-if="store.listState === 'ready' && store.truncated" class="risk-issues-truncated px-3 pb-3 ma-0 text-body-small text-medium-emphasis">
    {{ ISSUE_COPY.truncated(store.issues.length) }}
  </p>
  <div class="risk-issues-add px-1 pb-1">
    <AddIssueButton :subject="subject" />
  </div>
</template>

<style scoped>
  .risk-issues {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .risk-issue {
    padding: 8px 14px;
  }
  .risk-issue + .risk-issue {
    border-top: thin solid rgba(var(--v-border-color), 0.12);
  }
  /* As an evidence title that opens its element: the secondary text colour, underlined on hover and focus. */
  .risk-issue-open {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font-weight: 500;
    overflow-wrap: anywhere;
    text-decoration: none;
    text-underline-offset: 2px;
  }
  .risk-issue-open:hover,
  .risk-issue-open:focus-visible {
    text-decoration: underline;
  }
  .risk-issue-open:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .v-theme--light .risk-issue-open {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .v-theme--light .risk-issues-add :deep(.v-btn) {
    color: rgb(var(--v-theme-on-surface));
  }
</style>
