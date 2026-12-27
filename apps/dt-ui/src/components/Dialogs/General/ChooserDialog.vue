<script setup lang="ts">
  // A dialog that chooses one thing out of many: a searchable list, with filters over it, and the details of the selected
  // row beside it. The host filters the rows and draws the details; choosing is the main action, a double click or Enter
  // in the search. In a host that takes several, it stays open.
  import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
  import FilterSearch from '@/components/ListPage/FilterSearch.vue'
  import type { ChooserRow } from '@/utils/chooser'

  const props = withDefaults(defineProps<{
    icon: string
    title: string
    searchLabel: string
    rows: ChooserRow[]
    /** How many there are, over the list. */
    count: string
    /** The search or a filter is on: offers to clear them. */
    filtered: boolean
    loading?: boolean
    /** Why the rows could not be read; empty while they could. */
    error?: string
    emptyText?: string
    /** Select the first row when the selected one is not in the list. */
    pickFirst?: boolean
    mainLabel?: string
    mainDisabled?: boolean
    cancelLabel?: string
    hint?: string
    /** Focus goes back to what had it when the dialog opened; a host whose opener is gone by then does it itself. */
    returnFocus?: boolean
  }>(), {
    loading: false,
    error: '',
    emptyText: 'Nothing matches. Change the search or the filters.',
    pickFirst: true,
    mainLabel: 'Select',
    mainDisabled: false,
    cancelLabel: 'Cancel',
    hint: '',
    returnFocus: true,
  })
  const emit = defineEmits<{ close: [], confirm: [], clear: [], retry: [] }>()
  const search = defineModel<string>('search', { required: true })
  const selected = defineModel<string | null>('selected', { required: true })

  const titleId = `chooser-title-${useId()}`
  const root = ref<HTMLElement | null>(null)
  const list = ref<HTMLElement | null>(null)

  const opener = document.activeElement
  onUnmounted(() => {
    if (props.returnFocus && opener instanceof HTMLElement && opener.isConnected) opener.focus()
  })
  const focusSearch = () => root.value?.querySelector<HTMLElement>('.chooser-search')?.focus()

  defineExpose({ focusSearch })

  const rowOf = (id: string | null) => [...(list.value?.querySelectorAll<HTMLElement>('[data-row-id]') ?? [])].find(row => row.dataset.rowId === id)
  const showSelected = (block: ScrollLogicalPosition) => rowOf(selected.value)?.scrollIntoView({ block })

  // THE SELECTION is always one of the rows, or none. Only a row the person can see to be a match is picked for them: not
  // one under a heading of its own.
  watch(() => props.rows, rows => {
    if (rows.some(row => row.id === selected.value) || (props.loading && rows.length === 0)) return
    const first = props.pickFirst ? rows.find(row => !row.disabled && !row.group) : undefined
    selected.value = first?.id ?? null
  }, { immediate: true })
  // Another search or filter starts at the top of its list.
  watch(() => [search.value, props.count], () => { if (list.value) list.value.scrollTop = 0 }, { flush: 'post' })
  // The row it opens on is in view, also when the rows come after it has opened.
  let opened = false
  const showFirst = async () => {
    if (opened || props.rows.length === 0) return
    opened = true
    await nextTick()
    showSelected('center')
  }
  watch(() => props.rows, showFirst, { flush: 'post' })
  onMounted(showFirst)

  const move = async (by: 1 | -1) => {
    const open = props.rows.filter(row => !row.disabled)
    if (open.length === 0) return
    const at = open.findIndex(row => row.id === selected.value)
    selected.value = open[at < 0 ? 0 : Math.min(Math.max(at + by, 0), open.length - 1)].id
    await nextTick()
    showSelected('nearest')
    // On a row, focus goes along; in the search it stays, so typing can go on.
    if (list.value?.contains(document.activeElement)) rowOf(selected.value)?.focus()
  }
  const confirm = async () => {
    if (props.mainDisabled) return
    emit('confirm')
    // Still open: the host takes several, and the button may have turned off under the focus.
    await nextTick()
    focusSearch()
  }
  const confirmRow = (row: ChooserRow) => {
    if (!row.disabled) void confirm()
  }

  const headed = computed(() => props.rows.map((row, i) => ({ row, heading: row.group && row.group !== props.rows[i - 1]?.group ? row.group : '' })))
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="1160"
    :model-value="true"
    @after-enter="focusSearch"
    @update:model-value="open => { if (!open) emit('close') }"
  >
    <v-card class="d-flex flex-column overflow-hidden pa-0 ma-0 rounded-lg">
      <DialogBanner :icon="icon" :title="title" :title-id="titleId" @close="emit('close')" />
      <div ref="root" class="chooser">
        <div class="chooser-body md-body">
          <div class="chooser-master md-master">
            <div class="chooser-head">
              <div class="chooser-search-box" @keydown.down.prevent="move(1)" @keydown.enter.prevent="confirm" @keydown.up.prevent="move(-1)">
                <v-icon class="chooser-search-icon" icon="mdi-magnify" size="20" />
                <FilterSearch v-model="search" class="chooser-search" :label="searchLabel" />
              </div>
              <slot name="filters" />
              <div class="chooser-count md-faint">
                <span role="status">{{ loading && rows.length === 0 ? 'Loading…' : count }}</span>
                <button v-if="filtered" class="name-link" type="button" @click="emit('clear'); focusSearch()">Clear filters</button>
              </div>
            </div>
            <div ref="list" :aria-busy="loading" class="chooser-list" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)">
              <p v-if="error" class="chooser-none" role="alert">
                <span class="text-error">{{ error }}</span>
                <v-btn class="ml-2" color="secondary" size="small" variant="text" @click="emit('retry')">Try again</v-btn>
              </p>
              <p v-else-if="rows.length === 0 && !loading" class="chooser-none md-faint">{{ emptyText }}</p>
              <template v-for="{ row, heading } in headed" :key="row.id">
                <h3 v-if="heading" class="chooser-group md-heading">{{ heading }}</h3>
                <button
                  :aria-current="row.id === selected ? 'true' : undefined"
                  :class="['chooser-row', 'md-row', { 'md-row--active': row.id === selected }]"
                  :data-row-id="row.id"
                  :disabled="row.disabled"
                  :style="row.depth ? { paddingInlineStart: `${15 + row.depth * 16}px` } : undefined"
                  type="button"
                  @click="selected = row.id"
                  @dblclick="confirmRow(row)"
                >
                  <span class="chooser-row-top">
                    <span class="md-row-name">{{ row.name }}</span>
                    <span v-if="row.badge" class="chooser-badge">{{ row.badge }}</span>
                    <slot name="row-end" :row="row" />
                  </span>
                  <span v-if="row.line" class="chooser-row-line md-faint">
                    <span class="chooser-row-line-text" :title="row.lineTitle"><v-icon v-if="row.lineIcon" class="mr-1" :icon="row.lineIcon" size="14" />{{ row.line }}</span>
                    <span v-if="row.lineEnd" class="chooser-row-line-end">{{ row.lineEnd }}</span>
                  </span>
                </button>
              </template>
            </div>
          </div>
          <!-- Keyed: another row's details start at their top. It takes focus, so it can be scrolled with the keyboard. -->
          <div :key="selected ?? ''" aria-label="Details" class="chooser-detail md-pane" role="region" tabindex="0">
            <slot name="detail" />
          </div>
        </div>
        <DialogFoot
          :cancel-label="cancelLabel"
          :hint="hint"
          :main-disabled="mainDisabled"
          :main-label="mainLabel"
          @cancel="emit('close')"
          @main="confirm"
        >
          <template v-if="$slots['foot-start']" #start><slot name="foot-start" /></template>
        </DialogFoot>
      </div>
    </v-card>
  </v-dialog>
</template>

<!-- The list and the details, laid out as in the attributes dialog, and a name as a link. -->
<style scoped src="../../DataFlow/masterDetail.css"></style>
<style scoped src="../../DataFlow/SettingsTabs/nameLink.css"></style>

<style scoped>
  /* One height for every list, so the dialog does not jump as it is searched. */
  .chooser {
    display: flex;
    flex-direction: column;
    height: min(620px, calc(100vh - 96px));
  }
  /* The list scrolls under its head, not with it: the filters' menus open over it. */
  .chooser-master {
    flex-basis: 440px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .chooser-head {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px;
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .chooser-search-box {
    position: relative;
    display: flex;
  }
  .chooser-search-icon {
    position: absolute;
    top: 8px;
    left: 9px;
    opacity: 0.7;
    pointer-events: none;
  }
  .chooser-search-box .chooser-search {
    min-width: 0;
    max-width: none;
    height: 36px;
    padding-left: 36px;
    font-size: 0.875rem;
  }
  .chooser-count {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  .chooser-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
  }
  .chooser-none {
    margin: 0;
    padding: 28px 16px;
    text-align: center;
  }
  .chooser-group {
    margin: 0;
    padding: 12px 15px 6px;
  }
  /* Rows out of sight are not laid out: a list can have hundreds. */
  .chooser-row {
    justify-content: center;
    gap: 0;
    min-height: 40px;
    padding-block: 5px;
    line-height: 1.3;
    content-visibility: auto;
    contain-intrinsic-size: auto 44px;
  }
  .chooser-row:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .chooser-row:disabled:hover {
    background: none;
  }
  .chooser-row-top {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .chooser-row .md-row-name,
  .chooser-row-line {
    line-height: 17px;
  }
  .chooser-row-line {
    display: flex;
    white-space: nowrap;
  }
  .chooser-row-line-text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chooser-row-line-end {
    flex: none;
    margin-inline-start: auto;
    padding-inline-start: 12px;
  }
  .chooser-badge {
    flex: none;
    padding: 0 8px;
    border-radius: 9px;
    font-size: 0.6875rem;
    line-height: 16px;
    background: rgba(var(--v-theme-on-surface), 0.16);
  }
  .chooser-detail {
    overflow-y: auto;
    padding: 14px 18px;
  }
  .chooser-detail:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  @media (max-width: 800px) {
    .chooser-body {
      flex-direction: column;
    }
    .chooser-master {
      flex: 0 0 60%;
      border-right: none;
      border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    }
  }
</style>
