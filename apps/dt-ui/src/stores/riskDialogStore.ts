/**
 * riskDialogStore — open and close the app-level risk dialog (`RiskDialog`, mounted once in `layouts/default.vue`),
 * as `issueEditorStore` does for issues. A caller awaits `open(args)`, which settles with what happened, or null on
 * cancel. The dialog owns the write path through `riskRegisterStore`.
 */
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { RiskSummaryRow } from '@dethernety/dt-core'
import type { RiskSubject } from '@/utils/riskRegister/riskForm'

export type RiskDialogArgs =
  | { mode: 'add'; subject: RiskSubject }
  | { mode: 'edit'; row: RiskSummaryRow }

export type RiskDialogResult =
  | { created: true; riskId: string }
  | { linked: true; riskId: string }
  | { saved: true; riskId: string }
  | null

export const useRiskDialogStore = defineStore('riskDialog', () => {
  const show = ref(false)
  const args = shallowRef<RiskDialogArgs | null>(null)
  /** Raised on every open, so the dialog re-seeds even when the same args come again. */
  const openCount = ref(0)
  let resolver: ((result: RiskDialogResult) => void) | null = null

  /** Open the dialog. A new open settles a pending one as null. */
  const open = (next: RiskDialogArgs): Promise<RiskDialogResult> => {
    if (resolver) {
      resolver(null)
      resolver = null
    }
    args.value = next
    openCount.value++
    show.value = true
    return new Promise((resolve) => {
      resolver = resolve
    })
  }

  const close = (result: RiskDialogResult = null) => {
    show.value = false
    if (resolver) {
      resolver(result)
      resolver = null
    }
  }

  return { show, args, openCount, open, close }
})
