<script setup lang="ts">
  // The head of a chosen row's details in `ChooserDialog`: its name, its mark, and the line under it. The slot is what
  // comes below. `removable` offers to take back what was added: away from the main button, so that a second click or Enter
  // does not undo the first.
  defineProps<{ name: string, badge?: string, line?: string, removable?: boolean }>()
  const emit = defineEmits<{ remove: [] }>()
</script>

<template>
  <header class="chooser-detail-head">
    <h2 class="chooser-detail-name text-title-large">
      <span>{{ name }}</span>
      <span v-if="badge" class="chooser-detail-badge">{{ badge }}</span>
      <slot name="mark" />
      <v-btn
        v-if="removable"
        :aria-label="`Remove ${name}`"
        class="chooser-remove"
        color="secondary"
        density="compact"
        prepend-icon="mdi-close"
        size="small"
        variant="text"
        @click="emit('remove')"
      >Remove</v-btn>
    </h2>
    <p class="chooser-detail-line text-body-medium text-medium-emphasis">{{ line }}<slot name="line" /></p>
  </header>
  <slot />
</template>

<style scoped>
  .chooser-detail-head {
    flex: none;
    margin-bottom: 14px;
  }
  .chooser-detail-name {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 10px;
    font-weight: 400;
    overflow-wrap: anywhere;
  }
  .chooser-detail-badge {
    flex: none;
    padding: 0 8px;
    border-radius: 9px;
    font-size: 0.6875rem;
    letter-spacing: normal;
    line-height: 16px;
    background: rgba(var(--v-theme-on-surface), 0.16);
  }
  .chooser-detail-line {
    margin: 0;
  }
</style>
