<script setup lang="ts">
  // The one surface of a list page over the canvas: the page's toolbar and its parts go inside, and only they scroll.
</script>

<template>
  <v-card border="thin opacity-25" class="page-shell mx-5 mt-2 pa-0 rounded-lg overflow-hidden d-flex flex-column" elevation="2">
    <slot />
  </v-card>
</template>

<style scoped>
  /*
   * As tall as the window leaves: only the shell's parts scroll, never the page. v-main pads itself by the room the app
   * bar takes (--v-layout-top, --v-layout-bottom), so the shell is the window less that room, its 8px top margin and a
   * 16px gap below: it ends 16px above the window's foot, at any window height.
   *
   * Its fill is the page's blue-grey at 85% (docs/architecture/frontend/DESIGN_LANGUAGE.md §3): only the fill lets the
   * dotted page through, never the text, so no opacity on the card itself.
   */
  .page-shell {
    height: calc(100dvh - var(--v-layout-top, 0px) - var(--v-layout-bottom, 0px) - 24px);
    background-color: rgba(var(--v-theme-background), 0.85);
  }
  /* The light theme's background is a light grey under the surface's light text: the shell keeps the surface there. */
  .v-theme--light .page-shell {
    background-color: rgb(var(--v-theme-surface));
  }
  /* Vuetify draws a secondary text or outlined button's label, and with it its border and icon, in the plain secondary,
     about 3.6:1 on the blue-grey: on the dark shell they take the secondary text colour (styles/main.scss). The light
     theme's buttons keep their own on-surface rules. */
  .v-theme--dark .page-shell :deep(.v-btn.text-secondary) {
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
  }
</style>
