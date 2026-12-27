<script setup lang="ts">
  // The attributes of an element or a data item at a glance: a row for each category of its class's questions, with the answers given and how
  // many are open. The questions are answered in the attributes dialog, which a row opens at its category.
  import { computed, ref } from 'vue'
  import type { Class } from '@dethernety/dt-core'
  import type { UISchemaElement } from '@jsonforms/core'
  import { useAttributeCategories, type AttributeCategory } from '@/composables/useAttributeCategories'

  const props = defineProps<{
    /** Said in place of the table while there is nothing to answer for: no element, or one not saved yet. */
    notice?: string
    itemClass: Class | null
    answers: object
    schema: object | null
    uischema: UISchemaElement | null
    loading: boolean
    /** The class has no usable form. */
    templateWarning: boolean
  }>()

  // open: the attributes dialog, at a category, or where it opens by itself.
  const emit = defineEmits<{ open: [category?: number] }>()

  const { categories, keysOf, openIn, total, totalOpen, titleOf, answerOf } =
    useAttributeCategories(() => props.schema, () => props.uischema, () => props.answers)

  /** The first column's width. A row's tooltip starts after it, so the category names stay in sight. */
  const NAME_WIDTH = 250
  /** A tooltip can't be scrolled, so a long category is cut in it. */
  const MOST = 12
  const rows = computed(() => categories.value.map((category: AttributeCategory) => {
    const questions = keysOf(category).map(key => ({ key, title: titleOf(key), answer: answerOf(key) }))
    return {
      index: category.index,
      label: category.label,
      questions,
      listed: questions.slice(0, MOST),
      more: Math.max(0, questions.length - MOST),
      summary: questions.filter(({ answer }) => answer !== null).map(({ title, answer }) => `${title}: ${answer}`).join(' · '),
      open: openIn(category),
    }
  }))

  // One tooltip at a time: the mouse can rest on one row while another has focus.
  const tipOf = ref<number | null>(null)
  const showTip = (index: number, shown: boolean) => {
    if (shown) tipOf.value = index
    else if (tipOf.value === index) tipOf.value = null
  }
  const openAt = (category?: number) => {
    tipOf.value = null
    emit('open', category)
  }
</script>

<template>
  <div class="st-tab attributes-overview">
    <div v-if="notice" class="pa-4 text-body-medium text-medium-emphasis">{{ notice }}</div>
    <v-skeleton-loader v-else-if="loading" class="st-main" type="table-tbody" />
    <div v-else-if="!itemClass" class="pa-4 text-body-medium text-medium-emphasis">
      No class yet. The attributes to answer come with the class: choose one on the General tab.
    </div>
    <div v-else-if="templateWarning || rows.length === 0" class="pa-4 text-body-medium text-medium-emphasis attributes-unusable" role="alert">
      The questions of this class could not be shown.
    </div>
    <div v-else class="st-main">
      <div class="st-toolbar">
        <span class="attributes-count text-body-small text-medium-emphasis">{{ itemClass.name }} · {{ total - totalOpen }} of {{ total }} answered</span>
        <v-tooltip location="top" text="Open expanded view">
          <template #activator="{ props: expandProps }">
            <v-btn
              v-bind="expandProps"
              aria-label="Open expanded view"
              class="attributes-expand"
              color="secondary"
              icon="mdi-window-maximize"
              size="small"
              variant="text"
              @click="openAt()"
            />
          </template>
        </v-tooltip>
      </div>
      <v-table class="st-table" density="compact" fixed-header>
        <colgroup>
          <col :style="{ width: `${NAME_WIDTH}px` }">
          <col>
          <col class="attributes-col-open">
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Answers</th>
            <th scope="col">Not answered</th>
          </tr>
        </thead>
        <tbody>
          <v-tooltip
            v-for="row in rows"
            :key="row.index"
            content-class="attributes-tooltip"
            :disabled="row.questions.length === 0"
            location="top start"
            max-width="560"
            :offset="[6, -NAME_WIDTH]"
            :model-value="tipOf === row.index"
            open-delay="400"
            @update:model-value="(shown: boolean) => showTip(row.index, shown)"
          >
            <!-- The whole row opens the dialog for a mouse; the category's name is the button for the keyboard, and its
                 focus opens the tooltip too. -->
            <template #activator="{ props: tip }">
              <tr v-bind="tip" class="attributes-row" @click="openAt(row.index)">
                <td>
                  <button
                    class="d-block text-truncate attributes-link"
                    type="button"
                    @blur="tip.onBlur"
                    @click.stop="openAt(row.index)"
                    @focus="tip.onFocus"
                  >{{ row.label }}</button>
                </td>
                <td><span :class="['d-block', 'text-truncate', { 'text-medium-emphasis': row.summary === '' }]">{{ row.summary || (row.questions.length > 0 ? 'None yet' : 'Nothing to answer') }}</span></td>
                <td>
                  <span v-if="row.open > 0" class="attributes-open"><v-icon aria-hidden="true" icon="mdi-circle-outline" size="x-small" />{{ row.open }}</span>
                  <span v-else class="text-medium-emphasis">–</span>
                </td>
              </tr>
            </template>
            <div class="attributes-tip-title">{{ row.label }}</div>
            <dl class="attributes-tip-list">
              <template v-for="question in row.listed" :key="question.key">
                <dt class="text-truncate">{{ question.title }}</dt>
                <dd :class="['text-truncate', { 'attributes-open': question.answer === null }]">{{ question.answer ?? 'Not answered' }}</dd>
              </template>
            </dl>
            <div v-if="row.more > 0" class="attributes-tip-more">and {{ row.more }} more</div>
          </v-tooltip>
        </tbody>
      </v-table>
    </div>
  </div>
</template>

<style scoped src="./settingsTable.css"></style>

<style scoped>
  .attributes-count {
    margin-right: auto;
    padding-left: 8px;
  }
  .attributes-expand {
    margin-right: 8px;
  }
  .attributes-col-open {
    width: 130px;
  }
  .attributes-row {
    cursor: pointer;
  }
  .attributes-row:hover {
    background: rgba(var(--v-theme-on-surface), 0.06);
  }
  /* As the names in the Controls tab. */
  .attributes-link {
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .attributes-row:hover .attributes-link,
  .attributes-link:focus-visible {
    text-decoration: underline;
  }
  .attributes-link:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .v-theme--light .attributes-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  .attributes-open {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: rgb(var(--v-theme-warning));
  }
</style>

<!-- The tooltip is teleported out of the tab, so its rules are global, under its own class. -->
<style>
  .attributes-tooltip.v-overlay__content {
    padding: 10px 14px;
    border: thin solid rgba(var(--v-border-color), 0.25);
    border-radius: 8px;
    background: rgb(var(--v-theme-surface));
    color: rgb(var(--v-theme-on-surface));
    font-size: 0.8125rem;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
  }
  .attributes-tooltip .attributes-tip-title {
    margin-bottom: 6px;
    font-weight: 500;
  }
  .attributes-tooltip .attributes-tip-list {
    display: grid;
    grid-template-columns: minmax(0, auto) minmax(0, auto);
    gap: 3px 20px;
    margin: 0;
  }
  .attributes-tooltip dt,
  .attributes-tooltip .attributes-tip-more {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  }
  .attributes-tooltip dd {
    margin: 0;
  }
  .attributes-tooltip dd.attributes-open {
    color: rgb(var(--v-theme-warning));
  }
  .attributes-tooltip .attributes-tip-more {
    margin-top: 6px;
  }
</style>
