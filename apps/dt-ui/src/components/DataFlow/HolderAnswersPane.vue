<script setup lang="ts">
  // All of one holder's items answered at once, beside the list of them: for each first question, how the items answer it
  // and its follow-ups now, and an answer to fill into the empty ones or, apart, to put in place of different ones.
  // It changes nothing itself: it hands each item's next edits to its owner, which keeps and saves them.
  import { computed, useId } from 'vue'
  import type { LinkColumn } from '@/stores/linkValuesStore'
  import { useLinkValuesStore } from '@/stores/linkValuesStore'
  import { bulkFollowUps } from '@/utils/linkEdits'
  import { fieldChoices, titleOf } from '@/utils/linkLabels'
  import {
    clearedBy, fillEmpty, replaceDifferent, summariseAnswers, summaryText, type Copy, type CopyChange,
  } from '@/utils/holderAnswers'

  const props = defineProps<{
    copies: Copy[]
    columns: LinkColumn[]
    /** The kind of holder in words, as "store". */
    holderWords: string
    saving?: boolean
  }>()
  const emit = defineEmits<{ apply: [changes: CopyChange[], done: string] }>()

  /** The replace button names this many items and counts the rest. */
  const NAMED = 3

  const store = useLinkValuesStore()
  const contributions = computed(() => store.contributions.map(({ contribution }) => contribution))
  /** By a question's key, the answer chosen for it here; none until one is chosen. The owner keeps it while the pane goes. */
  const chosen = defineModel<Record<string, string>>('chosen', { required: true })
  const uid = useId()
  const choose = (key: string, value: unknown) => {
    chosen.value = { ...chosen.value, [key]: typeof value === 'string' ? value : '' }
  }
  const counted = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`

  const sections = computed(() => props.columns.map(({ key, contribution }) => {
    const everAsked = new Set(fieldChoices(contribution, key).flatMap(({ value }) => bulkFollowUps(contribution, key, value)))
    const summaries = [key, ...Object.keys(contribution.properties).filter(question => everAsked.has(question))]
      .map(question => ({ key: question, summary: summariseAnswers(contributions.value, contribution, question, props.copies) }))
      .filter(({ summary }) => summary.total > 0)
      .map(({ key: question, summary }) => ({ key: question, text: summaryText(contribution, question, summary) }))
    const asked = bulkFollowUps(contribution, key, chosen.value[key] || null)
    const request = {
      contributions: contributions.value,
      contribution,
      key,
      copies: props.copies,
      chosen: chosen.value[key] ?? '',
      followUps: Object.fromEntries(asked.filter(question => chosen.value[question]).map(question => [question, chosen.value[question]])),
    }
    const fill = request.chosen ? fillEmpty(request) : []
    const replace = request.chosen ? replaceDifferent(request) : []
    const names = replace.map(({ copy }) => copy.name)
    const cleared = clearedBy(contributions.value, key, replace)
    return {
      key,
      title: titleOf(contribution, key),
      summaries,
      fields: [key, ...asked].map(question => ({
        key: question,
        title: titleOf(contribution, question),
        items: [{ value: '', title: question === key ? 'Choose an answer' : 'Leave as it is' }, ...fieldChoices(contribution, question)],
      })),
      fill,
      fillLabel: fill.length === 1 ? 'Fill the empty one' : fill.length > 1 ? `Fill the ${fill.length} empty ones` : 'Fill the empty ones',
      replace,
      replaceLabel: `Replace ${names.length} that ${names.length === 1 ? 'differs' : 'differ'}: ${names.slice(0, NAMED).join(', ')}` +
        (names.length > NAMED ? ` and ${names.length - NAMED} more` : ''),
      /** Every name, read and shown as a tooltip where the button counts some. */
      allNames: names.length > NAMED ? names.join(', ') : undefined,
      clearedLine: cleared.length > 0
        ? `Replacing clears ${cleared.map(entry => `${titleOf(contribution, entry.key)} on ${counted(entry.count)}`).join(', ')}`
        : '',
    }
  }))
</script>

<template>
  <div class="hap">
    <h3 class="hap-title text-title-large">All {{ copies.length }} items</h3>
    <p class="hap-note text-body-medium text-medium-emphasis">These fill in each item below. Nothing is kept on the {{ holderWords }} itself.</p>
    <section v-for="section in sections" :key="section.key" :aria-label="section.title" class="hap-section">
      <p v-for="line in section.summaries" :key="line.key" class="hap-summary text-body-medium">{{ line.text }}</p>
      <div class="hap-fields">
        <v-select
          v-for="question in section.fields"
          :key="question.key"
          class="hap-value"
          :data-key="question.key"
          density="compact"
          :disabled="saving"
          hide-details
          item-props
          :items="question.items"
          :label="question.title"
          :list-props="{ lines: false }"
          :model-value="chosen[question.key] ?? ''"
          variant="outlined"
          @update:model-value="choose(question.key, $event)"
        />
      </div>
      <div class="hap-actions">
        <v-btn
          class="hap-fill text-none"
          color="secondary"
          :disabled="saving || section.fill.length === 0"
          variant="outlined"
          @click="emit('apply', section.fill, `${section.title} filled on ${counted(section.fill.length)}, not saved`)"
        >{{ section.fillLabel }}</v-btn>
        <v-btn
          v-if="section.replace.length > 0"
          :aria-describedby="[section.allNames ? `${uid}-${section.key}-names` : null, section.clearedLine ? `${uid}-${section.key}-cleared` : null]
            .filter(Boolean).join(' ') || undefined"
          class="hap-replace text-none"
          color="warning"
          :disabled="saving"
          :title="section.allNames"
          variant="text"
          @click="emit('apply', section.replace, `${section.title} replaced on ${counted(section.replace.length)}, not saved`)"
        >{{ section.replaceLabel }}</v-btn>
        <span v-if="section.allNames" :id="`${uid}-${section.key}-names`" class="d-sr-only">{{ section.allNames }}</span>
      </div>
      <p v-if="section.clearedLine" :id="`${uid}-${section.key}-cleared`" class="hap-cleared text-body-small text-warning">{{ section.clearedLine }}</p>
    </section>
  </div>
</template>

<style scoped>
  .hap-title,
  .hap-note,
  .hap-summary,
  .hap-cleared {
    margin: 0;
  }
  .hap-note {
    margin-bottom: 12px;
  }
  .hap-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 16px;
    padding: 12px 14px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
  }
  .hap-fields {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px;
    margin-top: 4px;
  }
  .hap-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  /* A button that names items wraps instead of being cut off. */
  .hap-replace {
    height: auto;
    min-height: 36px;
    max-width: 100%;
    padding-block: 4px;
  }
  .hap-replace :deep(.v-btn__content) {
    white-space: normal;
    text-align: start;
  }
</style>
