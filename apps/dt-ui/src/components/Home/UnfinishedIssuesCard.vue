<script setup lang="ts">
  /** The home page's unfinished issues, over the list `issuesStore` holds; the page starts its read. */
  import { computed, ref } from 'vue'
  import type { IssueRecord } from '@dethernety/dt-core'
  import { useIssuesStore } from '@/stores/issuesStore'
  import { STALE_AFTER_DAYS, summariseIssues } from '@/utils/homeIssues'
  import { ISSUE_COPY, SEVERITY_LABELS } from '@/utils/issues/issueCopy'
  import { isUnfinished } from '@/utils/issues/issueFilters'
  import { SEVERITY_COLOR, SEVERITY_ORDER } from '@/utils/issueSeverity'
  import { formatRelative } from '@/utils/relativeTime'
  import StateBlock from '@/components/ListPage/StateBlock.vue'
  import HomeCard from './HomeCard.vue'

  /** How many stale issues the expanded line lists. */
  const STALE_SHOWN = 5

  const store = useIssuesStore()
  const showStale = ref(false)

  const unfinished = computed(() => store.issues.filter(isUnfinished))
  const summary = computed(() => summariseIssues(unfinished.value))
  const severityChips = computed(() =>
    SEVERITY_ORDER.map(severity => ({ severity, count: summary.value.bySeverity[severity] })).filter(chip => chip.count > 0),
  )

  // With no rated issue among them, the list is ordered by last change alone and its heading says so.
  const topHeading = computed(() => (summary.value.top.some(issue => issue.severity) ? 'Most severe' : 'Recently changed'))

  const lists = computed(() => [
    { key: 'top', issues: summary.value.top },
    { key: 'stale', issues: showStale.value ? summary.value.stale.slice(0, STALE_SHOWN) : [] },
  ])
  const exactTime = (iso: string): string => new Date(iso).toLocaleString()
  const issueLink = (issue: IssueRecord) => ({ path: '/issues', query: { issue: issue.id } })
</script>

<template>
  <HomeCard icon="mdi-alert-outline" title="Unfinished issues">
    <v-skeleton-loader v-if="store.listState === 'idle' || store.listState === 'loading'" color="transparent" type="chip@3, list-item@4" />

    <StateBlock v-else-if="store.listState === 'forbidden'" icon="mdi-lock-outline" :title="ISSUE_COPY.forbidden" />

    <StateBlock v-else-if="store.listState === 'failed'" failed icon="mdi-alert-circle-outline" :title="ISSUE_COPY.loadFailed">
      <v-btn class="home-issues-retry mt-4" color="secondary" prepend-icon="mdi-refresh" variant="outlined" @click="store.fetchAll()">Retry</v-btn>
    </StateBlock>

    <StateBlock v-else-if="unfinished.length === 0" icon="mdi-alert-outline" title="No unfinished issues.">
      <v-btn class="mt-4" color="secondary" to="/issues" variant="outlined">Go to Issues</v-btn>
    </StateBlock>

    <template v-else>
      <!-- With no issue rated there is nothing to chip, and the workspace header already gives the total. -->
      <div v-if="severityChips.length > 0" class="d-flex flex-wrap align-center ga-2 mb-3">
        <v-chip
          v-for="chip in severityChips"
          :key="chip.severity"
          class="home-issues-severity"
          :color="SEVERITY_COLOR[chip.severity]"
          size="small"
          :to="{ path: '/issues', query: { severity: chip.severity } }"
          variant="flat"
        >
          {{ chip.count }} {{ SEVERITY_LABELS[chip.severity] }}
        </v-chip>
        <span v-if="summary.bySeverity.unrated > 0" class="text-body-small text-medium-emphasis">
          {{ summary.bySeverity.unrated }} not rated
        </span>
      </div>

      <div class="text-label-medium text-uppercase text-medium-emphasis">{{ topHeading }}</div>
      <template v-for="list in lists" :key="list.key">
        <v-btn
          v-if="list.key === 'stale' && summary.stale.length > 0"
          aria-controls="home-stale-issues"
          :aria-expanded="showStale"
          :append-icon="showStale ? 'mdi-chevron-up' : 'mdi-chevron-down'"
          class="home-issues-stale mt-2 px-1 text-none"
          color="warning"
          prepend-icon="mdi-clock-alert-outline"
          size="small"
          variant="text"
          @click="showStale = !showStale"
        >
          {{ summary.stale.length }} with no change in {{ STALE_AFTER_DAYS }} days
        </v-btn>
        <v-list
          v-if="list.issues.length > 0"
          :id="list.key === 'stale' ? 'home-stale-issues' : undefined"
          bg-color="transparent"
          class="pa-0"
          density="compact"
        >
          <v-list-item v-for="issue in list.issues" :key="issue.id" :data-issue="issue.id" rounded="lg" :to="issueLink(issue)">
            <v-list-item-title :title="issue.name">{{ issue.name }}</v-list-item-title>
            <template #append>
              <div class="d-flex align-center ga-3 ml-3 text-no-wrap">
                <v-chip v-if="issue.severity" :color="SEVERITY_COLOR[issue.severity]" size="x-small" variant="flat">
                  {{ SEVERITY_LABELS[issue.severity] }}
                </v-chip>
                <span class="text-body-small text-medium-emphasis" :title="exactTime(issue.updatedAt)">
                  changed {{ formatRelative(issue.updatedAt) }}
                </span>
              </div>
            </template>
          </v-list-item>
        </v-list>
      </template>
    </template>
  </HomeCard>
</template>
