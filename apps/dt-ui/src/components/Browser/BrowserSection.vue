<script setup lang="ts">
  // One kind of thing in the folder on show, under its title: its tiles, or what stands in for them. An empty section is
  // one line with its create button, not the centred block of a list page: three of those would fill the Browser.
  defineProps<{
    title: string
    count: number
    /** Skeletons in place of the tiles. */
    skeleton: boolean
    /** A read is on its way: an empty list is not known to be empty yet. */
    loading: boolean
    /** Why the last read failed. */
    error?: string
    emptyText: string
    createLabel: string
  }>()
  const emit = defineEmits<{ create: [], retry: [] }>()
</script>

<template>
  <section :aria-label="title" class="browser-section">
    <h2 class="section-title">
      {{ title }}
      <span v-if="count > 0 && !skeleton && !error" class="section-count">{{ count }}</span>
    </h2>
    <div v-if="skeleton" class="section-tiles">
      <v-skeleton-loader v-for="n in 3" :key="n" class="section-skeleton" color="transparent" type="image" />
    </div>
    <div v-else-if="error" class="section-line" role="alert">
      <v-icon color="error" icon="mdi-alert-circle-outline" size="small" />
      <span>{{ error }}</span>
      <v-btn color="secondary" variant="outlined" @click="emit('retry')">Try again</v-btn>
    </div>
    <div v-else-if="count > 0" class="section-tiles">
      <slot />
    </div>
    <div v-else-if="!loading" class="section-line">
      <span class="section-empty">{{ emptyText }}</span>
      <v-btn color="secondary" prepend-icon="mdi-plus" variant="outlined" @click="emit('create')">{{ createLabel }}</v-btn>
    </div>
  </section>
</template>

<style scoped>
  .browser-section {
    padding: 12px 16px 16px;
  }
  .browser-section + .browser-section {
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .section-title {
    margin-bottom: 10px;
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary));
  }
  .section-count {
    margin-left: 6px;
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
  .section-tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(42ch, 100%), 1fr));
    gap: 10px;
  }
  .section-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    min-height: 52px;
    font-size: 0.875rem;
  }
  .section-empty {
    color: rgba(var(--v-theme-on-surface), 0.7);
  }
  /* As tall as a tile, so the content comes in without a shift. */
  .section-skeleton {
    height: 60px;
    border-radius: 8px;
    overflow: hidden;
  }
</style>
