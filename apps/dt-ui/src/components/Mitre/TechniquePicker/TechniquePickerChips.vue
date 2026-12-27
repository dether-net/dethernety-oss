<script setup lang="ts">
  import { nextTick, ref } from 'vue'
  import type { MitreKind } from '@dethernety/dt-core'
  import MitreDialog from '@/components/Dialogs/Mitre/MitreDialog.vue'
  import type { MitreEntryKind } from '@/utils/mitreEntry'

  /**
   * Always-visible chip row for selected techniques.
   *
   * Each chip: ID (monospace) + name. X-icon removes; chip body click opens
   * its details, in MitreDialog.
   *
   * ARIA model:
   *   - container: role="group" (not listbox — chips don't represent a
   *     selection state, they're already-selected items with a remove action)
   *   - each chip: aria-label explains the keyboard model explicitly
   *
   * Keyboard:
   *   - Tab cycles chips L→R then to input
   *   - Delete/Backspace on focused chip removes; focus moves to previous
   *     chip (or input if last)
   *   - Enter on focused chip opens its details; focus returns to it when they close
   *
   * Catalog-hydration race: chips render in ID-only skeleton state when the
   * parent passes selectedMitreIds before the catalog hydrates. The chips
   * snap to full label once `nameById` contains the id.
   */

  interface Props {
    mitreIds: string[]
    kind: MitreKind
    // Map from mitreId → display name. Sourced from the parent's hydrated catalog
    // and/or recent-results state. Missing entries render as skeleton chips.
    nameById?: Record<string, string>
    disabled?: boolean
  }
  const props = withDefaults(defineProps<Props>(), {
    nameById: () => ({}),
    disabled: false,
  })

  const emit = defineEmits<{
    remove: [mitreId: string]
  }>()

  const DIALOG_KINDS: Record<MitreKind, MitreEntryKind> = {
    ATTACK_TECHNIQUE: 'technique',
    ATTACK_MITIGATION: 'mitigation',
    DEFEND_TECHNIQUE: 'defend',
    ATLAS_TECHNIQUE: 'atlas-technique',
    ATLAS_MITIGATION: 'atlas-mitigation',
  }
  const detailId = ref<string | null>(null)
  const root = ref<HTMLElement | null>(null)

  function nameFor(mitreId: string): string | null {
    return props.nameById[mitreId] ?? null
  }

  function openDetail(mitreId: string): void {
    detailId.value = mitreId
  }

  async function closeDetail(): Promise<void> {
    const closed = detailId.value
    detailId.value = null
    await nextTick()
    ;[...(root.value?.querySelectorAll<HTMLElement>('[data-mitre-id]') ?? [])].find(chip => chip.dataset.mitreId === closed)?.focus()
  }

  function onChipKey(event: KeyboardEvent, mitreId: string): void {
    if (props.disabled) return
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      emit('remove', mitreId)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      openDetail(mitreId)
    }
  }

  function chipAriaLabel(mitreId: string): string {
    const name = nameFor(mitreId)
    const head = name ? `${mitreId} ${name}` : `Loading ${mitreId}`
    return `${head}. Press Enter to view details, or Delete to remove.`
  }
</script>

<template>
  <div
    v-if="mitreIds.length"
    ref="root"
    class="technique-picker-chips"
    role="group"
    aria-label="Selected items"
  >
    <v-chip
      v-for="mitreId in mitreIds"
      :key="mitreId"
      :aria-busy="!nameFor(mitreId)"
      :aria-label="chipAriaLabel(mitreId)"
      :tabindex="disabled ? -1 : 0"
      :closable="!disabled"
      class="ma-1"
      :data-mitre-id="mitreId"
      variant="tonal"
      @click="openDetail(mitreId)"
      @click:close="emit('remove', mitreId)"
      @keydown="onChipKey($event, mitreId)"
    >
      <span class="font-monospace text-body-small mr-2">{{ mitreId }}</span>
      <template v-if="nameFor(mitreId)">{{ nameFor(mitreId) }}</template>
      <v-skeleton-loader
        v-else
        type="text"
        class="skeleton-name"
      />
    </v-chip>

    <MitreDialog v-if="detailId" :kind="DIALOG_KINDS[kind]" :mitre-id="detailId" @close="closeDetail" />
  </div>
</template>

<style scoped>
  .technique-picker-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    margin: 4px 0;
  }
  .skeleton-name {
    display: inline-block;
    min-width: 120px;
    height: 16px;
    vertical-align: middle;
  }
</style>
