<script setup lang="ts">
  // The facts of a folder, a model or a control in one line: "2 issues (1 critical) · 1 risk · opened 1h ago". A fact
  // with a place in `links`, by its key, opens that.
  import type { RouteLocationRaw } from 'vue-router'
  import type { TileFact } from '@/utils/browserFacts'
  import { SEVERITY_TEXT_CLASS } from '@/utils/issueSeverity'

  withDefaults(defineProps<{ facts: TileFact[], links?: Record<string, RouteLocationRaw> }>(), { links: () => ({}) })
</script>

<template>
  <span>
    <span v-for="fact in facts" :key="fact.key" class="fact">
      <component
        :is="links[fact.key] ? 'router-link' : 'span'"
        v-bind="links[fact.key] ? { class: 'name-link', title: fact.hint, to: links[fact.key] } : {}"
      >{{ fact.text }}<template v-if="fact.worst"> (<span :class="SEVERITY_TEXT_CLASS[fact.worst.severity]">{{ fact.worst.text }}</span>)</template></component>
    </span>
  </span>
</template>

<style scoped src="../DataFlow/SettingsTabs/nameLink.css"></style>

<style scoped>
  .fact {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fact + .fact::before {
    content: ' · ';
    white-space: pre;
  }
</style>
