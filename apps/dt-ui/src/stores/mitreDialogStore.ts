/**
 * mitreDialogStore — open and close the app-level MITRE dialog (`MitreDialog`, mounted in `layouts/default.vue` while it
 * is open), for what can't mount it itself: a module's view. It only shows, so a caller awaits no more than its close.
 */
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { MitreEntryKind } from '@/utils/mitreEntry'

export interface MitreDialogArgs {
  kind: MitreEntryKind
  mitreId: string
}

export const useMitreDialogStore = defineStore('mitreDialog', () => {
  /** The entry it opened with, or null while it is closed. */
  const entry = shallowRef<MitreDialogArgs | null>(null)
  /** Raised on every open: the dialog is mounted anew for each entry. */
  const openCount = ref(0)
  let resolver: (() => void) | null = null

  const close = () => {
    entry.value = null
    resolver?.()
    resolver = null
  }

  /** Open the dialog; settles when it closes, or when another entry takes its place. */
  const open = ({ kind, mitreId }: MitreDialogArgs): Promise<void> => {
    close()
    entry.value = { kind, mitreId }
    openCount.value++
    return new Promise((resolve) => {
      resolver = resolve
    })
  }

  return { entry, openCount, open, close }
})
