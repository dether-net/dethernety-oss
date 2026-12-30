<!--
  ReportHeader.vue: one row over every tab. What the report is made from and whether the model changed since, then
  Recreate and Export. What the report could not read stands under it, before any number.
-->
<template>
  <header class="tr-header">
    <div class="tr-row">
      <h2 class="tr-title">{{ HEADER.title }}</h2>
      <span v-if="line" class="tr-meta" role="status">{{ line }}</span>
      <span v-if="state" :class="['tr-state', { 'tr-state--stale': lifecycle === 'stale' }]">
        <v-icon v-if="lifecycle === 'stale'" icon="mdi-alert-outline" size="small" aria-hidden="true" />{{ state }}
      </span>
      <v-spacer />
      <!-- Before the first report its own page has the button, and there is nothing to export. -->
      <v-btn v-if="made" :variant="lifecycle === 'fresh' ? 'text' : 'outlined'" size="small" color="secondary" :loading="lifecycle === 'generating'" :disabled="lifecycle === 'generating'" @click="$emit('generate')">{{ HEADER.recreate }}</v-btn>
      <v-menu v-if="made" location="bottom end">
        <template #activator="{ props: menu }">
          <v-btn v-bind="menu" variant="text" size="small" color="secondary" append-icon="mdi-chevron-down" :disabled="Boolean(exportOff)" :title="exportOff">{{ HEADER.export }}</v-btn>
        </template>
        <v-list density="compact">
          <v-list-item @click="$emit('export', 'html')">{{ HEADER.exportHtml }}</v-list-item>
          <v-list-item @click="$emit('export', 'json')">{{ HEADER.exportJson }}</v-list-item>
        </v-list>
      </v-menu>
    </div>
    <ul v-if="flags.length > 0" class="tr-flags">
      <li v-for="f in flags" :key="f.key">
        <v-icon v-if="f.severity === 'warning'" icon="mdi-alert-outline" size="small" color="warning" aria-hidden="true" />{{ f.label }}
      </li>
    </ul>
  </header>
</template>

<script setup>
  import { computed } from 'vue'
  import { HEADER } from '../lib/strings.js'

  const props = defineProps({
    /** 'never' | 'fresh' | 'stale' | 'generating' */
    lifecycle: { type: String, default: 'never' },
    /** Whether there is a report at all, also while it is being made again. */
    made: { type: Boolean, default: false },
    /** Whether the live model was compared at all: without that, nothing is said about it. */
    checked: { type: Boolean, default: false },
    generatedAt: { type: String, default: '' },
    flags: { type: Array, default: () => [] },
    /** Why Export is off; empty when it is on. */
    exportOff: { type: String, default: '' },
  })
  defineEmits(['generate', 'export'])

  const when = computed(() => {
    const d = new Date(props.generatedAt)
    return Number.isNaN(d.getTime()) ? props.generatedAt : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  })
  const line = computed(() => {
    if (props.lifecycle === 'generating') return HEADER.generating
    return props.made ? HEADER.drawn(when.value) : ''
  })
  const state = computed(() => {
    if (props.lifecycle === 'stale') return HEADER.stale
    return props.lifecycle === 'fresh' && props.checked ? HEADER.fresh : ''
  })
</script>

<style scoped>
  .tr-header { flex: 0 0 auto; margin-bottom: 0.25rem; }
  .tr-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 1rem; }
  .tr-title { font-size: 1.125rem; font-weight: 500; margin: 0; }
  .tr-meta, .tr-state { font-size: 0.8125rem; opacity: 0.7; }
  .tr-state--stale { opacity: 1; color: rgb(var(--v-theme-warning)); display: inline-flex; align-items: center; gap: 0.35rem; }
  .tr-flags { list-style: none; margin: 0.4rem 0 0; padding: 0; font-size: 0.8125rem; }
  .tr-flags li { display: flex; align-items: baseline; gap: 0.4rem; }
</style>
