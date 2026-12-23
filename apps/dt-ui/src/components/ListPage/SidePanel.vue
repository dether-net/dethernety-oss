<script setup lang="ts">
  /**
   * The frame of a list page's side panel: a titled band over its content. Collapsed (`open` false), it is a narrow
   * rail instead: one button, with the panel's name, that brings it back. The page owns `open`, since the column's
   * width follows it; focus moves to the button that undoes the change.
   */
  import { nextTick, ref, type ComponentPublicInstance } from 'vue'

  defineProps<{ title: string; showLabel: string; hideLabel: string }>()
  const open = defineModel<boolean>('open', { default: true })

  const collapseButton = ref<ComponentPublicInstance | null>(null)
  const railButton = ref<HTMLButtonElement | null>(null)
  const setOpen = async (value: boolean) => {
    open.value = value
    await nextTick()
    if (value) (collapseButton.value?.$el as HTMLElement | undefined)?.focus()
    else railButton.value?.focus()
  }
</script>

<template>
  <div v-if="!open" class="side-panel-rail">
    <button
      ref="railButton"
      aria-expanded="false"
      :aria-label="showLabel"
      class="side-panel-toggle"
      type="button"
      @click="setOpen(true)"
    >
      <v-icon aria-hidden="true" class="side-panel-rail-icon" icon="mdi-chevron-right" size="small" />
      <span aria-hidden="true" class="side-panel-rail-label">{{ title }}</span>
    </button>
  </div>
  <section v-else :aria-label="title" class="side-panel">
    <div class="side-panel-band">
      <!-- A v-btn defaults to secondary: the band's buttons take its medium emphasis instead. -->
      <v-tooltip location="bottom" :text="hideLabel">
        <template #activator="{ props: tip }">
          <v-btn
            v-bind="tip"
            ref="collapseButton"
            aria-expanded="true"
            :aria-label="hideLabel"
            class="side-panel-collapse"
            color="medium-emphasis"
            density="compact"
            icon="mdi-chevron-left"
            size="small"
            variant="text"
            @click="setOpen(false)"
          />
        </template>
      </v-tooltip>
      <span class="side-panel-title">{{ title }}</span>
      <slot name="actions" />
    </div>
    <slot />
  </section>
</template>

<style scoped>
  /* The section band, as the editor's section headings: small capitals in the tertiary colour, with the dark theme's
     as a fallback, over a faint tint; the collapse button before the name, the panel's own buttons after it. */
  .side-panel-band {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0;
    padding: 2px 6px;
    min-height: 30px;
    background: rgba(var(--v-theme-on-surface), 0.04);
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .side-panel-title,
  .side-panel-rail-label {
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
  }
  .side-panel-title {
    flex: 1 1 auto;
    min-width: 0;
  }
  .side-panel-collapse {
    flex: none;
  }
  .side-panel-collapse:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 1px;
  }
  /* The light theme's surface is blue-grey and it declares no tertiary: the band takes the on-surface colour there. */
  .v-theme--light .side-panel-title,
  .v-theme--light .side-panel-rail-label {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  /* Collapsed: a rail as tall as the column, tinted as the band, with one button at its top: the chevron, then the
     panel's name read upwards. */
  .side-panel-rail {
    height: 100%;
    background: rgba(var(--v-theme-on-surface), 0.04);
  }
  .side-panel-toggle {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 0 12px;
    border: 0;
    background: none;
    font: inherit;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    cursor: pointer;
  }
  .side-panel-toggle:hover {
    background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity));
  }
  .side-panel-toggle:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: -2px;
  }
  .side-panel-rail-label {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    white-space: nowrap;
  }
  /* Below 960px the column stacks above the table: the rail is a strip across, its name level, and the chevrons point
     down to open and up to close. */
  @media (max-width: 959.98px) {
    .side-panel-toggle {
      flex-direction: row;
      padding: 6px 12px;
    }
    .side-panel-rail-label {
      writing-mode: horizontal-tb;
      transform: none;
    }
    .side-panel-rail-icon,
    .side-panel-collapse :deep(.v-icon) {
      transform: rotate(90deg);
    }
  }
</style>
