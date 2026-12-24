<script setup lang="ts">
  // One folder, model or control in the Browser: its icon, its name and a line of facts, on a button that opens it. An
  // action of its own (a model's settings) goes in the slot, beside that button and not inside it, so each is reached
  // by keyboard. Every tile has the same height, so facts that come in later move nothing.
  import type { TileFact } from '@/utils/browserFacts'
  import { SEVERITY_TEXT_CLASS } from '@/utils/issueSeverity'

  withDefaults(defineProps<{
    icon: string
    name: string
    /** Shown in the tooltip only. */
    description?: string | null
    facts?: TileFact[]
  }>(), { description: '', facts: () => [] })
  const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <div class="browser-tile">
    <button class="tile-open" type="button" @click="emit('open')">
      <v-icon color="tertiary" :icon="icon" size="small" />
      <span class="tile-text">
        <span class="tile-name">{{ name }}</span>
        <span v-if="facts.length > 0" class="tile-facts">
          <span v-for="fact in facts" :key="fact.key" class="tile-fact">
            {{ fact.text }}
            <span v-if="fact.worst">(<span :class="SEVERITY_TEXT_CLASS[fact.worst.severity]">{{ fact.worst.text }}</span>)</span>
          </span>
        </span>
      </span>
      <v-tooltip activator="parent" location="bottom" max-width="60ch" open-delay="400">
        <div class="tip-name">{{ name }}</div>
        <div v-if="description?.trim()" class="tip-description">{{ description.trim() }}</div>
        <div v-for="fact in facts" :key="fact.key" class="tip-fact">{{ fact.hint }}</div>
      </v-tooltip>
    </button>
    <slot />
  </div>
</template>

<style scoped>
  .browser-tile {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 60px;
    border: thin solid rgba(var(--v-border-color), 0.24);
    border-radius: 8px;
  }
  .browser-tile:hover {
    border-color: rgb(var(--v-theme-secondary));
    background-color: rgba(var(--v-theme-secondary), 0.14);
  }
  .tile-open {
    flex: 1 1 auto;
    align-self: stretch;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 0 12px;
    border-radius: 8px;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .tile-open:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  .tile-text {
    flex: 1 1 auto;
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  /* One line each; what is cut is in the tooltip. */
  .tile-name,
  .tile-fact {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tile-name {
    font-size: 0.875rem;
    line-height: 1.35;
  }
  /* One line high: a fact that does not fit wraps below it, out of sight, so the last ones go first and go whole. */
  .tile-facts {
    display: flex;
    flex-wrap: wrap;
    height: 1.35em;
    overflow: hidden;
    font-size: 0.75rem;
    line-height: 1.35;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
  .tile-fact {
    max-width: 100%;
  }
  .tile-fact + .tile-fact::before {
    content: ' · ';
    white-space: pre;
  }
  .tip-name {
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  /* A long description is cut after six lines: the item's own dialog has it all. */
  .tip-description {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 6;
    line-clamp: 6;
    overflow: hidden;
    margin: 4px 0;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
</style>
