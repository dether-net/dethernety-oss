<script setup lang="ts">
  // One titled part of an expanded issue: a band of small tertiary capitals, then its content.
  defineProps<{ title: string }>()
</script>

<template>
  <section :aria-label="title" class="issue-band">
    <h3 class="issue-band-title">{{ title }}</h3>
    <slot />
  </section>
</template>

<style scoped>
  .issue-band {
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: clip;
  }
  .issue-band-title {
    margin: 0;
    padding: 6px 12px;
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
    background: rgba(var(--v-theme-on-surface), 0.04);
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* The light theme declares no tertiary, and gold falls short on its surface: the on-surface colour there. */
  .v-theme--light .issue-band-title {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
</style>
