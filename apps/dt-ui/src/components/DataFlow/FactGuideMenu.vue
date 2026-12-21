<script setup lang="ts">
  import type { GuideLayer } from '@/utils/guide'
  import FactGuide from './FactGuide.vue'

  /** A field's guide behind an info button, for forms with no guide column. Nothing shows when it has no layer. */
  defineProps<{ title: string, layers: GuideLayer[] }>()
</script>

<template>
  <v-menu v-if="layers.length > 0" location="end" max-width="420" :close-on-content-click="false">
    <template #activator="{ props: activator }">
      <v-btn
        v-bind="activator"
        :aria-label="`${title}: guide`"
        class="fact-guide-open"
        color="secondary"
        density="comfortable"
        icon="mdi-information-outline"
        size="small"
        variant="text"
      />
    </template>
    <v-card class="fact-guide-card text-body-small" role="dialog" :aria-label="`${title}: guide`">
      <v-card-title class="text-title-small">{{ title }}</v-card-title>
      <v-card-text>
        <FactGuide :layers="layers" />
      </v-card-text>
    </v-card>
  </v-menu>
</template>

<style scoped>
  .fact-guide-card {
    line-height: 1.45;
  }
</style>
