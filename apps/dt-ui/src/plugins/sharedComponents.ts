// src/plugins/shared-components.ts
import type { App } from 'vue'
import AnalysisFlowDialog from '@/components/Dialogs/Analysis/AnalysisFlowDialog.vue'

export function registerSharedComponents(app: App) {
  app.component('AnalysisFlowDialog', AnalysisFlowDialog)
}
