// src/composables/useHostContext.ts
import { useRouter, useRoute, type RouteLocationRaw } from 'vue-router'
import { useAnalysisStore } from '@/stores/analysisStore'
import { useFlowStore } from '@/stores/flowStore'
import { useDispositionDialogStore, type OpenDispositionArgs } from '@/stores/dispositionDialogStore'
import { useIssueEditorStore } from '@/stores/issueEditorStore'
import { useRiskDialogStore } from '@/stores/riskDialogStore'
import { useMitreDialogStore, type MitreDialogArgs } from '@/stores/mitreDialogStore'
import {
  useClassifyDataItemStore,
  type ClassifyDataItemArgs,
  type ClassifyDataItemResult,
} from '@/stores/classifyDataItemStore'
import { affirmReasonFor } from '@/composables/useFindingDisposition'
import { componentRegistry } from '@/services/ComponentRegistry'
import { getPageDisplayName } from '@/utils/dataFlowUtils'
import { focusOpener } from '@/utils/focusable'
import type { SuggestedClass } from '@/utils/issues/issueForm'
import { dataItemLocation, linkValuesLocation, type DataItemLinkOptions, type LinkValuesLinkOptions } from '@/utils/editorLink'
import { openEditorWindow } from '@/utils/editorWindow'
import { DtUtils, DtModel, DtClass, DtMitreAttack, DtGraphTools, type DispositionMutationResult } from '@dethernety/dt-core'
import apolloClient from '@/plugins/apolloClient'
import { getReportingKit } from '@/reporting'

// A finding reference as passed by callers (incl. module bundles over the host
// bridge). Only `.id` is required; `.name`/`.description` enrich the issue text and
// the not-found copy when present. The services map these onto the canonical
// flowStore mutations — they never hand the store itself to the caller. (Supersede
// derives the full attribute set, incl. exploited techniques, from the hydrated
// Exposure, so the thin ref carries no `exploitedBy`.)
interface FindingRef {
  id: string
  name?: string | null
  description?: string | null
}

/** What became of a finding's issue dialog: a new issue, the finding added to an existing one, or nothing. */
export type FindingIssueResult = { created: true } | { linked: true } | null

/** An exposure a risk is raised on, with the decision on it as the caller knows it. */
export interface RiskExposureRef {
  id: string
  name?: string | null
  score?: number | null
  dispositionKind?: string | null
  dispositionedBy?: string | null
  dispositionedAt?: string | null
}

/** What became of the risk dialog: a new risk, the exposure or element added to an open one, or nothing. */
export type FindingRiskResult = { created: true } | { linked: true } | null

import {
  resolveComponent, 
  ref, 
  reactive, 
  computed, 
  watch, 
  getCurrentInstance,
  provide,
  inject,
  nextTick,
  onMounted,
  onUnmounted
} from 'vue'

export function useHostContext() {
  const router = useRouter()
  const route = useRoute()
  
  const analysisStore = useAnalysisStore()
  const flowStore = useFlowStore()
  const dispositionDialogStore = useDispositionDialogStore()
  const issueEditorStore = useIssueEditorStore()
  const riskDialogStore = useRiskDialogStore()
  const mitreDialogStore = useMitreDialogStore()
  const classifyDataItemStore = useClassifyDataItemStore()

  const safeResolveComponent = (name: string) => {
    try {
      return resolveComponent(name)
    } catch (error) {
      console.warn(`Failed to resolve component: ${name}`, error)
      return null
    }
  }
  
  return {
    router,
    route,
    // The same report kit as window.__HOST_DEPENDENCIES__.reporting.
    reporting: getReportingKit(),
    // Links into the editor, as route locations a module resolves or pushes: it builds no editor URL of its own. A
    // module checks `editorLinks?.linkValues` first, as for `reporting`.
    editorLinks: {
      // A holder's link values (its Data tab, Own; with an item, its page and the expanded view on it), or with no
      // holder the model's Data holdings; with a way back to the module's view. Null without a model.
      linkValues: (options: LinkValuesLinkOptions) => linkValuesLocation(options, to => router.resolve(to)),
      // A data item's Data dialog in its model (on General, where its secrecy is recorded), with a way back to the
      // module's view. Ids only. Null without a model or an item. A module checks `editorLinks?.dataItem` first.
      dataItem: (options: DataItemLinkOptions) => dataItemLocation(options, to => router.resolve(to)),
      // Opens a location of the editor in its own window beside this page, the same one each time; the editor asks
      // first when something in it is not saved. False for any other page, or when the browser lets no window open. A
      // module checks `editorLinks?.openWindow` first, and keeps its link to a new tab where it is missing.
      openWindow: (to: RouteLocationRaw): boolean => {
        const target = router.resolve(to)
        return target.path === '/dataflow' && openEditorWindow(target.href)
      },
    },
    stores: {
      analysisStore
    },
    services: {
      componentRegistry,
      // Open the platform's real disposition dialog from anywhere (incl. module
      // bundles). Resolves with the mutation result on save/clear, null on cancel.
      openDispositionDialog: (args: OpenDispositionArgs) => dispositionDialogStore.open(args),

      // Finding lifecycle actions — the SAME canonical flowStore→dt-core mutations
      // the dt-ui exposures tab calls, exposed as a narrow, session-scoped action
      // surface so module-loaded surfaces (e.g. the threat-report residual-risk
      // views) get identical behaviour that cannot drift from the platform's. The
      // store itself is never handed out; each service maps a finding ref onto one
      // authenticated mutation and returns its result envelope. The caller owns
      // feedback (snackbar/Undo) and refresh.

      // One-click affirm: confirm a finding is a real, live risk (kind AFFIRMED).
      affirmFinding: ({ finding }: { finding: FindingRef }): Promise<DispositionMutationResult> =>
        flowStore.disposeExposure({ exposureId: finding.id, kind: 'AFFIRMED', reason: affirmReasonFor('EXPOSURE') }),

      // Clear a disposition (Undo an affirm, or lift any disposition). Idempotent.
      clearFindingDisposition: ({ finding }: { finding: FindingRef }): Promise<DispositionMutationResult> =>
        flowStore.clearDisposition({ exposureId: finding.id }),

      // Supersede: create a USER-editable copy + mark the SYSTEM original SUPERSEDED.
      // Returns the partial-failure envelope so the caller can offer Retry. The caller
      // may pass only a thin finding ref (e.g. the report's residual-risk row has no
      // type/description/exploitedBy), so hydrate the full Exposure first — otherwise
      // createExposure receives an invalid input (a missing `type`) and the clone fails.
      supersedeFinding: async ({ finding, elementId }: { finding: FindingRef, elementId: string }) => {
        const exposure = await flowStore.getExposure({ exposureId: finding.id })
        // getExposure resolves undefined (it does not throw) when the row is gone —
        // a realistic race on a point-in-time report snapshot whose original was
        // deleted/superseded by another actor. Without this guard the undefined
        // flows into executeSupersedeFlow and derefs `.name`, surfacing a raw
        // "Cannot read properties of undefined" transport error instead of a clear
        // not-found. Fail with a readable domain error the caller already catches.
        if (!exposure) {
          throw new Error('The original finding no longer exists (it may have been deleted or superseded). Recreate the report to refresh.')
        }
        return flowStore.supersedeExposure({ exposureId: finding.id, elementId, exposure })
      },

      // Delete a (USER-authored) finding; the name drives the SYSTEM-supersede
      // companion flip in dt-core. Resolves true on success.
      deleteFinding: ({ finding }: { finding: FindingRef }): Promise<boolean> =>
        flowStore.deleteExposure({ exposureId: finding.id, exposureName: finding.name ?? undefined }),

      // Open the platform's issue dialog for a finding from anywhere (incl. module bundles): the exposures tab's own,
      // for a new issue or an existing one to add the finding to. The issue is linked to the finding when `finding.id`
      // names something in the graph, else to the element, and the dialog says which. Resolves with { created: true }
      // or { linked: true }, or null on cancel. The dialog tells the user the outcome itself, and focus goes back to
      // the button it was opened with. `suggestedClass` is where a new issue starts: a class by its category, and
      // values for its own fields. The person can change both. An issue about the element itself names the element as
      // its finding too. `topic` says what it is about when that is no finding of the graph, such as a rule a flow
      // breaks: the issue is named after it and linked to the element, and the dialog looks for no finding.
      openFindingIssueSelector: async (
        { finding, elementId, modelId, elementLabel, suggestedClass, topic }:
        { finding: FindingRef, elementId?: string, modelId: string, elementLabel?: string, suggestedClass?: SuggestedClass, topic?: string },
      ): Promise<FindingIssueResult> => {
        const opener = document.activeElement === document.body ? null : document.activeElement
        const result = await issueEditorStore.openFor({
          finding: topic || finding.id === elementId ? null : { id: finding.id, name: finding.name ?? '' },
          topic,
          element: elementId ? { id: elementId, name: elementLabel ?? '' } : null,
          modelId,
          // A module may raise a finding on the model itself.
          place: elementId && elementId === modelId ? 'model' : undefined,
          description: finding.description ?? undefined,
          suggested: suggestedClass,
        })
        // Unless the dialog now shows something else.
        if (!issueEditorStore.show) await focusOpener(opener)
        if (!result) return null
        return result.done === 'linked' ? { linked: true } : { created: true }
      },

      // Open the platform's risk dialog for an exposure on an element, or for the element itself, from anywhere (incl.
      // module bundles): the editor's own, for a new risk or an open one to add the exposure or element to. A new risk
      // starts with its cause alone, from the names here, or for an element from `cause`; the person writes and judges
      // the rest. Resolves with { created: true } or { linked: true }, or null on cancel. The dialog tells the user the
      // outcome itself, and focus goes back to the button it was opened with. Optional for modules: check for it.
      openRiskDialog: async (
        { modelId, elementId, elementLabel, exposure, cause }:
        { modelId: string, elementId: string, elementLabel?: string, exposure?: RiskExposureRef, cause?: string },
      ): Promise<FindingRiskResult> => {
        const opener = document.activeElement === document.body ? null : document.activeElement
        const element = { modelId, elementId, elementLabel: elementLabel ?? '' }
        const result = await riskDialogStore.open({
          mode: 'add',
          subject: exposure
            ? {
                kind: 'exposure',
                ...element,
                exposure: {
                  id: exposure.id,
                  name: exposure.name ?? '',
                  score: exposure.score ?? null,
                  dispositionKind: exposure.dispositionKind ?? null,
                  dispositionedBy: exposure.dispositionedBy ?? null,
                  dispositionedAt: exposure.dispositionedAt ?? null,
                },
              }
            : { kind: 'element', ...element, cause },
        })
        // Unless the dialog now shows something else.
        if (!riskDialogStore.show) await focusOpener(opener)
        if (!result) return null
        return 'linked' in result ? { linked: true } : { created: true }
      },

      // Open the platform's MITRE dialog on one entry (a technique or a mitigation of ATT&CK or ATLAS, or a D3FEND
      // technique) from anywhere, incl. module bundles. It reads the entry itself, and only shows. Resolves when it
      // closes, with focus back on the button it was opened with. Optional for modules: check for it before use.
      openMitreDialog: async ({ kind, mitreId }: MitreDialogArgs): Promise<void> => {
        const opener = document.activeElement === document.body ? null : document.activeElement
        await mitreDialogStore.open({ kind, mitreId })
        // Unless the dialog now shows something else.
        if (!mitreDialogStore.entry) await focusOpener(opener)
      },

      // Open the platform's classification dialog for a data item (its class picker, with similarity search) from
      // anywhere, incl. module bundles. The host binds the class, asking first when the item may have one. Resolves
      // with { dataItemId, classId, className } once bound, or null when closed without a bind; rejects only for an
      // empty dataItemId. Optional for modules: check for it before use.
      classifyDataItem: (args: ClassifyDataItemArgs): Promise<ClassifyDataItemResult | null> =>
        classifyDataItemStore.open(args),
    },
    vue: {
      ref,
      reactive,
      computed,
      watch,
      getCurrentInstance,
      provide,
      inject,
      nextTick,
      onMounted,
      onUnmounted,
      resolveComponent: safeResolveComponent
    },
    utils: {
      resolveComponent: safeResolveComponent,
      getPageDisplayName,
      dtUtils: new DtUtils(apolloClient),
      // dt-core model accessor for module bundles — a model's components/boundaries/flows/data, with
      // geometry + descriptions. Same construction pattern as dtUtils. Module bundles that render a
      // model minimap read it via getModelData; authorization stays enforced server-side on the shared
      // authenticated client (the class also carries create/update/delete — those are governed the same way).
      dtModel: new DtModel(apolloClient),
      // dt-core class accessor for module bundles — a class (component/boundary/dataflow/data/control) by id,
      // with its parsed guide/template. Same construction + server-side-authz pattern as dtUtils/dtModel.
      // Module bundles that render class-level reference docs read it via getClassById (the class also carries
      // instantiation-attribute + element-binding mutations — governed server-side the same way).
      dtClass: new DtClass(apolloClient),
      // dt-core ATT&CK accessor for module bundles — one technique's authoritative name/description/tactics
      // by attack_id. Same construction + server-side-authz pattern as dtUtils/dtModel/dtClass. Module bundles
      // that render technique reference detail on demand read it via getMitreAttackTechnique; the reader is
      // read-only (no mutations on this class). Descriptions run ~1KB each, so this is fetched lazily per
      // dialog-open rather than baked into any module's generated report.
      dtMitreAttack: new DtMitreAttack(apolloClient),
      // dt-core graph-tools accessor for module bundles — reach, routes and choke points over a model, answered by
      // the dethernety-graph-tools module. Read-only; same construction + server-side-authz pattern as the others.
      // When the module is not loaded each call resolves to { status: 'module_not_loaded' } rather than throwing, and
      // a bundle running on an older host finds no dtGraphTools here at all, so callers check for both.
      dtGraphTools: new DtGraphTools(apolloClient)
    }
  }
}