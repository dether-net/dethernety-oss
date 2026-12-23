<script setup lang="ts">
  /**
   * The Linked band of an expanded issue: each link with its state now, where it opens, and Unlink; and linking a
   * model. The links to look at come first; a long list has pages.
   */
  import { computed, nextTick, ref } from 'vue'
  import { useDate } from 'vuetify'
  import type { IssueLink, IssueRecord } from '@dethernety/dt-core'
  import { usePagedRows } from '@/composables/usePagedRows'
  import { useAuthStore } from '@/stores/authStore'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import { linkView, orderedLinks, type LinkDestination } from '@/utils/issues/issueLinks'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'
  import IssueBand from './IssueBand.vue'
  import LinkModelForm from './LinkModelForm.vue'

  const props = defineProps<{
    issue: IssueRecord
    busy: boolean
    /** Link a model and report a failure; whether it was linked. */
    linkModel: (modelId: string) => Promise<boolean>
  }>()
  const emit = defineEmits<{ unlink: [link: IssueLink]; open: [to: LinkDestination['to']] }>()

  const auth = useAuthStore()
  const adapter = useDate()

  const all = computed(() => orderedLinks(props.issue))
  const { page, pageSize, paged, rows: shown, turnTo } = usePagedRows(all)
  const rows = computed(() => {
    const ctx = { day: (iso: string | null | undefined) => formatDateTime(adapter, iso, 'fullDate'), me: auth.user?.id ?? null }
    return shown.value.map((link) => ({ link, view: linkView(link, ctx) }))
  })
  const linkedModels = computed(() => props.issue.links.filter((l) => l.kind === 'model').map((l) => l.targetId))

  const linking = ref(false)
  const linkButton = ref<{ $el: HTMLElement } | null>(null)
  const closeForm = async () => {
    linking.value = false
    await nextTick()
    linkButton.value?.$el.focus()
  }
  const submitModel = async (modelId: string) => {
    if (await props.linkModel(modelId)) await closeForm()
  }
</script>

<template>
  <IssueBand :title="ISSUE_COPY.linked">
    <p v-if="rows.length === 0" class="issue-links-none">{{ ISSUE_COPY.noneLinked }}</p>
    <ul v-else class="issue-links">
      <li v-for="{ link, view } in rows" :key="link.id" class="issue-link" :data-link="link.id">
        <div class="issue-link-text">
          <div class="issue-link-name">{{ link.name }}</div>
          <div class="text-body-small text-medium-emphasis" :title="view.title">
            <div class="issue-link-state">{{ view.kindLine }} · {{ view.stateLine }}</div>
            <div>{{ view.provenance }}</div>
          </div>
        </div>
        <v-btn
          v-if="view.destination"
          :aria-label="ISSUE_COPY.openLabel(view.destination.action, link.name)"
          class="issue-link-open text-none"
          color="secondary"
          size="small"
          variant="text"
          @click="emit('open', view.destination.to)"
        >{{ view.destination.action }}</v-btn>
        <v-btn
          :aria-label="ISSUE_COPY.unlinkLabel(link.name)"
          class="issue-link-unlink text-none"
          color="secondary"
          :disabled="busy"
          size="small"
          variant="text"
          @click="emit('unlink', link)"
        >{{ ISSUE_COPY.unlink }}</v-btn>
      </li>
    </ul>
    <SettingsTablePager
      v-if="paged"
      ref="pager"
      v-model:items-per-page="pageSize"
      :aria-label="ISSUE_COPY.linkedPages"
      :length="all.length"
      :page="page"
      role="group"
      @update:page="turnTo"
    />
    <div class="issue-links-foot">
      <LinkModelForm v-if="linking" :busy="busy" :linked-ids="linkedModels" @cancel="closeForm" @submit="submitModel" />
      <v-btn
        v-else
        ref="linkButton"
        class="issue-link-model text-none"
        color="secondary"
        :disabled="busy"
        size="small"
        variant="text"
        @click="linking = true"
      >{{ ISSUE_COPY.linkModel }}</v-btn>
    </div>
  </IssueBand>
</template>

<style scoped>
  .issue-links {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .issue-links-none {
    margin: 0;
    padding: 12px;
    opacity: 0.7;
  }
  .issue-link {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    padding: 8px 4px 8px 12px;
    border-bottom: thin solid rgba(var(--v-border-color), 0.12);
  }
  .issue-link-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .issue-link-name {
    font-weight: 500;
  }
  .issue-links-foot {
    padding: 6px 4px;
  }
</style>
