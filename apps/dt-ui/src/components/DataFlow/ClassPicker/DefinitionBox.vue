<script setup lang="ts">
  // What defines an element, a class or a model, in a box: its name, a line under it and its description, which scrolls;
  // or, where there is none yet, what the default slot puts there. The foot has what can be done with it.
  defineProps<{ name?: string | null, line?: string, description?: string | null }>()
</script>

<template>
  <section class="definition-box">
    <div v-if="name" class="definition">
      <h3 class="definition-name">{{ name }}</h3>
      <p v-if="line" class="definition-line md-faint">{{ line }}</p>
      <h4 class="definition-heading md-heading">Description</h4>
      <!-- It takes focus, so it can be scrolled with the keyboard. -->
      <div aria-label="Description" class="definition-text" role="region" tabindex="0">
        <template v-if="description">{{ description }}</template>
        <span v-else class="md-faint">No description</span>
      </div>
    </div>
    <slot v-else />
    <footer v-if="$slots.foot" class="definition-foot"><slot name="foot" /></footer>
  </section>
</template>

<style scoped src="../masterDetail.css"></style>

<style scoped>
  /* Its content adds nothing to its height: it takes the room there is, and what is longer scrolls inside. */
  .definition-box {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    min-height: 200px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    background: rgba(var(--v-theme-on-surface), 0.025);
    overflow: hidden;
  }
  .definition {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 10px 14px 0;
  }
  .definition-name {
    font-size: 1.0625rem;
    font-weight: 400;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .definition-line {
    margin: 0;
  }
  .definition-heading {
    margin-top: 8px;
  }
  .definition-text {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    font-size: 0.8125rem;
    line-height: 1.45;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .definition-text:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  .definition-foot {
    flex: none;
    display: flex;
    justify-content: flex-end;
    gap: 4px;
    padding: 3px 6px;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* Small in type, but high enough to hit. */
  .definition-foot > :slotted(.v-btn) {
    height: 28px;
  }
</style>
