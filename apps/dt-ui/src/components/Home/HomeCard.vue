<script setup lang="ts">
  // The surface of a card on the home page: the page's blue-grey at 85%, so only the fill lets the dotted page through,
  // never the text (docs/architecture/frontend/DESIGN_LANGUAGE.md). Without a title it is the bare surface.
  defineProps<{ icon?: string, title?: string }>()
</script>

<template>
  <v-card border="thin opacity-25" class="home-card pa-4 rounded-lg h-100" elevation="2">
    <h3 v-if="title" class="d-flex align-center mb-2 text-title-large">
      <v-icon class="mr-2" color="secondary" :icon="icon" />
      {{ title }}
    </h3>
    <slot />
  </v-card>
</template>

<style scoped>
  .home-card {
    background-color: rgba(var(--v-theme-background), 0.85);
  }
  /* The light theme's background is a light grey under the surface's light text: the card keeps the surface there. */
  .v-theme--light .home-card {
    background-color: rgb(var(--v-theme-surface));
  }
  /* A secondary text or outlined button's label reads too faint on the blue-grey: the secondary text colour there. */
  .v-theme--dark .home-card :deep(.v-btn.text-secondary) {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
  }
</style>
