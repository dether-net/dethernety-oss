<script setup lang="ts">
  // A settings table's description: one line, cut, with the whole text in a tooltip that wraps at 400px. Nothing for
  // an empty description.
  defineProps<{ text?: string | null }>()
</script>

<template>
  <v-tooltip v-if="text" location="top" max-width="400" :text="text">
    <template #activator="{ props: descriptionProps }">
      <span v-bind="descriptionProps" class="d-block text-truncate description-cell">{{ text }}</span>
    </template>
  </v-tooltip>
</template>
