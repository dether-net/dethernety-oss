<script setup lang="ts">
  // The MITRE entries of a finding in a table's cell, on one line: the first one's id, then "+N" for the rest, which
  // opens a list of every one. The id is cut by its own box, so "+N" always shows. An entry asks its host to open
  // its dialog. The line's tooltip lists each entry with its title.
  import { computed, ref } from 'vue'
  import UnresolvedReferencesBadge from '@/components/Disposition/UnresolvedReferencesBadge.vue'
  import type { MitreRow } from '@/utils/findingRows'

  const props = defineProps<{ techniques: MitreRow[], unresolved?: string[] | null }>()
  const emit = defineEmits<{
    /**
     * Open an entry's dialog. `refocus` gives focus back when it closes: the dialog has no activator, a click need not
     * focus what it clicks (Safari, Firefox on macOS), and a list item is gone once its list closes.
     */
    open: [technique: MitreRow, refocus: () => void]
  }>()

  const first = computed(() => props.techniques[0])
  const more = computed(() => props.techniques.length - 1)
  const tip = computed(() => props.techniques.map(t => `${t.id} ${t.name}`).join('\n'))

  const root = ref<HTMLElement | null>(null)
  const focusIn = (selector: string) => () => root.value?.querySelector<HTMLElement>(selector)?.focus()

  /** The tooltip is open by hover, or while keyboard focus is in the line; never while the list is, so they do not overlap. */
  const tipOpen = ref(false)
  const listOpen = ref(false)
  const onList = (open: boolean) => {
    // Closed too when the list closes: while it was open, the tooltip's own close on the pointer leaving was dropped.
    tipOpen.value = false
    listOpen.value = open
  }
  /** Whether an element has the browser's keyboard focus; false where `:focus-visible` is not supported. */
  const hasKeyboardFocus = (el: EventTarget | null): boolean => {
    try {
      return el instanceof Element && el.matches(':focus-visible')
    } catch {
      return false
    }
  }
  /**
   * Keyboard focus in the line opens the tooltip. A focus a click gives, or the one given back after a mouse user closes
   * an entry's dialog, does not: hover is how a mouse opens it, and one opened by focus would stay until focus left the
   * line, over the row's other tooltips.
   */
  const onFocusIn = (event: FocusEvent) => {
    if (hasKeyboardFocus(event.target)) tipOpen.value = true
  }
  /** Focus leaving the line closes the tooltip; focus moving within it does not. */
  const onFocusOut = (event: FocusEvent) => {
    const line = event.currentTarget as HTMLElement | null
    if (event.relatedTarget instanceof Node && line?.contains(event.relatedTarget)) return
    tipOpen.value = false
  }
  /** The pointer: it opens the tooltip, and leaving closes it, unless keyboard focus is still in the line. */
  const onHover = (open: boolean) => {
    const active = document.activeElement
    if (!open && root.value?.querySelector('.tech-line')?.contains(active) && hasKeyboardFocus(active)) return
    tipOpen.value = open
  }
</script>

<template>
  <div ref="root" class="tech-cell">
    <v-tooltip
      v-if="first"
      content-class="techniques-tooltip"
      location="top"
      :model-value="tipOpen && !listOpen"
      :text="tip"
      @update:model-value="onHover"
    >
      <template #activator="{ props: tipProps }">
        <span v-bind="tipProps" class="tech-line" @focusin="onFocusIn" @focusout="onFocusOut">
          <button
            :aria-label="`${first.id}, ${first.name}`"
            class="tech-link"
            type="button"
            @click="emit('open', first, focusIn('.tech-link'))"
          >{{ first.id }}</button>
          <v-menu v-if="more > 0" location="bottom start" @update:model-value="onList">
            <template #activator="{ props: menuProps }">
              <button
                v-bind="menuProps"
                :aria-label="more === 1 ? '1 more technique' : `${more} more techniques`"
                class="tech-more"
                type="button"
              >+{{ more }}</button>
            </template>
            <v-list class="py-0" density="compact">
              <v-list-item
                v-for="tech in techniques"
                :key="tech.key"
                class="tech-menu-item"
                @click="emit('open', tech, focusIn('.tech-more'))"
              >
                <v-list-item-title>{{ tech.id }} {{ tech.name }}</v-list-item-title>
              </v-list-item>
            </v-list>
          </v-menu>
        </span>
      </template>
    </v-tooltip>
    <template v-else>
      <span aria-hidden="true" class="text-medium-emphasis">—</span>
      <span class="d-sr-only">No technique</span>
    </template>
    <UnresolvedReferencesBadge :references="unresolved" />
  </div>
</template>

<style scoped>
  /* One line: the first id shrinks, cut with an ellipsis by its own box, so "+N" and the unresolved badge always show. */
  .tech-cell,
  .tech-line {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .tech-line {
    gap: 6px;
  }
  /* In the secondary colour at 500, underlined on hover and focus. */
  .tech-link,
  .tech-more {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .tech-link {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tech-more {
    flex: none;
  }
  .tech-link:hover,
  .tech-link:focus-visible,
  .tech-more:hover,
  .tech-more:focus-visible {
    text-decoration: underline;
  }
  .tech-link:focus-visible,
  .tech-more:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* The light theme's secondary is a dark grey on a blue-grey surface: the on-surface colour, always underlined. */
  .v-theme--light .tech-link,
  .v-theme--light .tech-more {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* One entry a line. Its content is teleported, so the rule is global and named. */
  :global(.techniques-tooltip) {
    white-space: pre-line;
  }
</style>
