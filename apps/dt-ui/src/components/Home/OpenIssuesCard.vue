<script setup lang="ts">
  import { computed, ref } from 'vue'
  import type { Issue } from '@dethernety/dt-core'
  import { severityOf, SEVERITY_COLOR, SEVERITY_ORDER } from '@/utils/issueSeverity'
  import { lastChangedAt, STALE_AFTER_DAYS, summariseOpenIssues } from '@/utils/homeIssues'
  import { formatRelative } from '@/utils/relativeTime'

  /** How many stale issues the expanded line lists. */
  const STALE_SHOWN = 5

  const props = defineProps<{
    /** The open issues; null until loaded or when loading failed. */
    issues: Issue[] | null
    loading: boolean
    failed: boolean
  }>()

  const emit = defineEmits<{ (e: 'retry'): void }>()

  const showStale = ref(false)

  const summary = computed(() => (props.issues ? summariseOpenIssues(props.issues) : null))
  const severityChips = computed(() =>
    SEVERITY_ORDER
      .map(severity => ({ severity, count: summary.value?.bySeverity[severity] ?? 0 }))
      .filter(chip => chip.count > 0),
  )

  // With no rated issue among them, the list is ordered by last change alone and its heading says so.
  const topHeading = computed(() =>
    summary.value?.top.some(issue => severityOf(issue)) ? 'Most severe' : 'Recently changed',
  )

  /** When the issue last changed, relative and exact; null for an issue with no usable timestamp. */
  const changed = (issue: Issue): { relative: string, exact: string } | null => {
    const t = lastChangedAt(issue)
    if (t === null) return null
    const iso = new Date(t).toISOString()
    return { relative: formatRelative(iso), exact: new Date(t).toLocaleString() }
  }
  const issueLink = (issue: Issue) => ({ path: '/issues', query: { issue: issue.id } })
</script>

<template>
  <v-sheet
    class="pa-4 opacity-80 border-thin rounded-lg elevation-3 h-100"
    color="background"
  >
    <h3 class="d-flex align-center mb-2 text-title-large">
      <v-icon class="mr-2" color="secondary" icon="mdi-alert-outline" />
      Open issues
    </h3>

    <v-skeleton-loader v-if="loading" type="chip@3, list-item@4" color="transparent" />

    <div v-else-if="failed" class="py-4">
      <p class="text-medium-emphasis mb-3">Couldn’t load issues.</p>
      <v-btn color="secondary" prepend-icon="mdi-refresh" variant="tonal" @click="emit('retry')">Retry</v-btn>
    </div>

    <div v-else-if="!summary || issues?.length === 0" class="py-4">
      <p class="text-medium-emphasis mb-3">No open issues.</p>
      <v-btn color="secondary" prepend-icon="mdi-alert-outline" variant="tonal" to="/issues">Go to Issues</v-btn>
    </div>

    <template v-else>
      <!-- With every issue unrated there is nothing to chip, and the workspace header already gives the total. -->
      <div v-if="severityChips.length > 0" class="d-flex flex-wrap align-center ga-2 mb-3">
        <v-chip
          v-for="chip in severityChips"
          :key="chip.severity"
          class="text-capitalize"
          :color="SEVERITY_COLOR[chip.severity]"
          size="small"
          :to="{ path: '/issues', query: { severity: chip.severity } }"
          variant="flat"
        >
          {{ chip.count }} {{ chip.severity }}
        </v-chip>
        <span v-if="summary.bySeverity.unrated > 0" class="text-body-small text-medium-emphasis">
          {{ summary.bySeverity.unrated }} unrated
        </span>
      </div>

      <div class="text-label-medium text-uppercase text-medium-emphasis">{{ topHeading }}</div>
      <v-list bg-color="transparent" density="compact" class="pa-0">
        <v-list-item v-for="issue in summary.top" :key="issue.id" rounded="lg" :to="issueLink(issue)">
          <v-list-item-title :title="issue.name">{{ issue.name }}</v-list-item-title>
          <template #append>
            <div class="d-flex align-center ga-3 ml-3 text-no-wrap">
              <v-chip
                v-if="severityOf(issue)"
                class="text-capitalize"
                :color="SEVERITY_COLOR[severityOf(issue)!]"
                size="x-small"
                variant="flat"
              >
                {{ severityOf(issue) }}
              </v-chip>
              <span v-if="changed(issue)" class="text-body-small text-medium-emphasis" :title="changed(issue)!.exact">
                changed {{ changed(issue)!.relative }}
              </span>
            </div>
          </template>
        </v-list-item>
      </v-list>

      <template v-if="summary.stale.length > 0">
        <v-btn
          aria-controls="home-stale-issues"
          :aria-expanded="showStale"
          class="mt-2 px-1"
          color="warning"
          :append-icon="showStale ? 'mdi-chevron-up' : 'mdi-chevron-down'"
          prepend-icon="mdi-clock-alert-outline"
          size="small"
          variant="text"
          @click="showStale = !showStale"
        >
          {{ summary.stale.length }} with no change in {{ STALE_AFTER_DAYS }} days
        </v-btn>
        <v-list v-if="showStale" id="home-stale-issues" bg-color="transparent" density="compact" class="pa-0">
          <v-list-item
            v-for="issue in summary.stale.slice(0, STALE_SHOWN)"
            :key="issue.id"
            rounded="lg"
            :to="issueLink(issue)"
          >
            <v-list-item-title :title="issue.name">{{ issue.name }}</v-list-item-title>
            <template #append>
              <div class="d-flex align-center ga-3 ml-3 text-no-wrap">
                <v-chip
                  v-if="severityOf(issue)"
                  class="text-capitalize"
                  :color="SEVERITY_COLOR[severityOf(issue)!]"
                  size="x-small"
                  variant="flat"
                >
                  {{ severityOf(issue) }}
                </v-chip>
                <span class="text-body-small text-medium-emphasis" :title="changed(issue)?.exact">
                  changed {{ changed(issue)?.relative }}
                </span>
              </div>
            </template>
          </v-list-item>
        </v-list>
      </template>
    </template>
  </v-sheet>
</template>
