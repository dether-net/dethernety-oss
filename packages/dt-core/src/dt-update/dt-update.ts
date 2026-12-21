/**
 * Update functionality for the Dethernety threat modeling framework.
 *
 * This module provides the DtUpdate class which handles updating existing threat models
 * from JSON format conforming to the export-import-schema specification.
 */

import { gql } from 'graphql-tag'
import * as Apollo from '@apollo/client'
import type { ModelNode, ModelEdge } from '../interfaces/model-graph-interface.js'
import { DtUtils } from '../dt-utils/dt-utils.js'
import { Model, Module, Conduit, type ReconcileResult } from '../interfaces/core-types-interface.js'
import type { StoredItemFacts } from '../schemas/protection-facts-file.js'
import { writeProtectionFactsFromFile } from '../dt-link-values/protection-facts-writes.js'
import { DtModel } from '../dt-model/dt-model.js'
import { DtClass } from '../dt-class/dt-class.js'
import { DtComponent } from '../dt-component/dt-component.js'
import { DtBoundary } from '../dt-boundary/dt-boundary.js'
import { flattenConduits, prepareConduitsForWrite } from '../dt-boundary/boundary-zoning-utils.js'
import { DtDataflow } from '../dt-dataflow/dt-dataflow.js'
import { DtDataItem } from '../dt-dataitem/dt-dataitem.js'
import { DtModule } from '../dt-module/dt-module.js'
import { ClassResolver, ResolvableClassKind } from '../dt-class/class-resolver.js'
import { ControlOwner, ControlResolver, UnresolvedControl, describeControlOwner, describeUnresolvedControl } from '../dt-control/control-resolver.js'
import { DtControl } from '../dt-control/dt-control.js'
import { StrictControlResolver, type ControlErrorFields, type ControlResolution, type ResolvedControl } from '../dt-control-resolution/dt-control-resolution.js'
import type { LinkBaselines } from '../dt-utils/link-delta.js'
import { DtLinkValues } from '../dt-link-values/dt-link-values.js'
import {
  recordWrittenLinks,
  writeLinkValuesFromFile,
  writtenLinkIds,
  type LinkValuesCounts,
} from '../dt-link-values/link-values-from-file.js'

export interface UpdateProgress {
  currentStep: number
  totalSteps: number
  stepName: string
  percentage: number
}

export interface UpdateError extends ControlErrorFields {
  step: string
  elementName?: string
  elementId?: string
  error: string
  details?: any
}

export interface UpdateStats {
  created: number
  updated: number
  deleted: number
}

/** An element whose class the platform does not have: the update left its binding and answers as they were. */
export interface UnresolvedClass {
  /** The element's id in the update data (a reference id for an element this update created). */
  elementId: string | undefined
  elementName?: string
  kind: ResolvableClassKind
  /** The class reference as the update data gave it. */
  classData: unknown
}

export interface UpdateResult {
  success: boolean
  model?: Model | null
  errors: UpdateError[]
  warnings: string[]
  progress?: UpdateProgress
  stats: UpdateStats
  /**
   * Strict control resolution only, on a successful update: the controls linked to each element
   * (by ref: '@model', the element id as the input holds it, or `<group>[<n>]`), in list order, with
   * the catalog name as linked. An element whose controls key is absent has no entry.
   */
  resolvedControls?: Record<string, ResolvedControl[]>
  /** Elements whose class this platform does not have (see UnresolvedClass); a warning names each. */
  unresolvedClasses?: UnresolvedClass[]
  /** Control references that were not attached: no control or several controls matched; a warning names each. */
  unresolvedControls?: UnresolvedControl[]
  /**
   * What became of the values on holder links the file carried; present whenever it carried any. Unsent links are
   * also an error, so `success` is false; refused links, and dropped or skipped values, are warnings.
   */
  linkValues?: LinkValuesCounts
  /** What the reconcile of the model's held-data findings did after the update; absent when it failed (a warning says so). */
  reconcile?: ReconcileResult
}

export interface UpdateOptions {
  onProgress?: (progress: UpdateProgress) => void
  deleteOrphaned?: boolean
  /**
   * 'strict' links a control only by its id, or by a name exactly one catalog control has, and
   * refuses the update before the first write when any reference does not resolve. The default,
   * 'lenient', also takes the one control whose name matches ignoring case and surrounding spaces; a
   * reference no control or several controls match attaches nothing (a shared name keeps the
   * matching controls the element already has) and is listed in unresolvedControls, with a warning.
   */
  controlResolution?: ControlResolution
  /**
   * Called once, after every check this update runs and right before its first write. A message
   * returned refuses the update with nothing written (one error, step `before_first_write`).
   */
  beforeFirstWrite?: () => Promise<string | undefined>
  /**
   * Elements that exist on the platform, by their id in the update data, whose class and answers the caller knows the
   * platform already holds: their answers are not written again (each such write re-evaluates the element and changes
   * nothing). Their node update and class binding are sent as usual. An element the update creates is always written.
   */
  unchangedAnswers?: ReadonlySet<string>
}

// Attribute writes run this many at a time once every element is written (see attributeWrites).
const ATTRIBUTE_WRITE_CONCURRENCY = 4

/** An update error's element name: the element's name, or its id when it has none; none when it has neither. */
const labelOf = (name: string | undefined | null, id: string | undefined | null): string | undefined => name || id || undefined
/** How a message names an element: its name or id, quoted; with neither, plainly, since that is not a name. */
const quotedLabel = (name: string | undefined | null, id: string | undefined | null): string =>
  name || id ? `"${name || id}"` : 'an unnamed element'

export class DtUpdate {
  private apolloClient: Apollo.ApolloClient
  private dtUtils: DtUtils
  private dtModel: DtModel
  private dtClass: DtClass
  private dtComponent: DtComponent
  private dtBoundary: DtBoundary
  private dtDataflow: DtDataflow
  private dtDataitem: DtDataItem
  private dtModule: DtModule
  private dtControl: DtControl
  private dtLinkValues: DtLinkValues

  // Internal state for update process
  private idMapping: Map<string, string> = new Map()
  // Holder server id to the data item server ids its write in this run linked, as the platform returned them: the
  // links whose values the file may set.
  private writtenLinks: Map<string, Set<string>> = new Map()
  private linkValues: LinkValuesCounts | undefined
  private reconcile: ReconcileResult | undefined
  /** Each existing data item's protection facts as the platform holds them, read at the start of the run. */
  private storedFacts: Map<string, StoredItemFacts> = new Map()
  private errors: UpdateError[] = []
  private warnings: string[] = []
  private unresolvedClasses: UnresolvedClass[] = []
  // Attribute writes queued while the elements are written. Each write also evaluates the element's class, and the
  // platform holds every write for a short debounce, so they run a few at a time once all elements are written
  // rather than one by one.
  private attributeWrites: Array<() => Promise<void>> = []
  // The existing elements whose answers are not written again (UpdateOptions.unchangedAnswers).
  private unchangedAnswers: ReadonlySet<string> = new Set()
  private currentModelId: string = ''
  private defaultBoundaryId: string = ''
  private assignedModuleIds: string[] = []
  // Control references resolve through ControlResolver, whose catalog is fetched once per update batch. When the
  // catalog is incomplete or unavailable (not genuinely empty), resolveControls preserves the element's controls
  // rather than clearing them, and one error is surfaced so success reflects it.
  private controlResolver = new ControlResolver((folderId) => this.dtControl.getControls({ folderId }))
  private controlCatalogChecked = false
  private controlCatalogUnavailable = false
  private unresolvedControls: UnresolvedControl[] = []
  // The links each existing element has on the platform, by element id: read once at the start of the run, and
  // replaced by the list written each time this run writes one. They are the baselines every link write of an
  // existing element is a delta against (see linkBaseline). `connect` compiles to a bare relationship CREATE, so
  // the delta is what lets a push leave an unchanged link, and whatever its edge carries, alone.
  //
  // The controls of each existing boundary, component, data flow and data item. An ambiguous control reference
  // also keeps the candidates an element already has rather than removing them (see resolveControls).
  private attachedControlIds: Map<string, string[]> = new Map()
  // The data items each existing boundary, component and data flow handles.
  private attachedDataItemIds: Map<string, string[]> = new Map()
  private stats: UpdateStats = { created: 0, updated: 0, deleted: 0 }

  // Track existing elements to detect deletions
  private existingBoundaryIds: Set<string> = new Set()
  private existingComponentIds: Set<string> = new Set()
  private existingDataflowIds: Set<string> = new Set()
  private existingDataitemIds: Set<string> = new Set()

  // Server-side conduit baseline per boundary id (flattened from the fetched structure). Feeds the
  // conduit reconcile as `baselineConduits` so an unchanged edge is not re-connected (connect is
  // non-idempotent — a re-connect would duplicate the parallel edge).
  private existingConduitsByBoundary: Map<string, Conduit[]> = new Map()

  // Track processed elements to identify orphans
  private processedBoundaryIds: Set<string> = new Set()
  private processedComponentIds: Set<string> = new Set()
  private processedDataflowIds: Set<string> = new Set()
  private processedDataitemIds: Set<string> = new Set()

  // Set for a strict update, once its preflight resolved every controls list.
  private strict: StrictControlResolver | null = null

  private progress: UpdateProgress = {
    currentStep: 0,
    totalSteps: 9,
    stepName: 'Initializing',
    percentage: 0
  }
  private onProgress?: (progress: UpdateProgress) => void

  constructor(apolloClient: Apollo.ApolloClient) {
    this.apolloClient = apolloClient
    this.dtUtils = new DtUtils(apolloClient)
    this.dtModel = new DtModel(apolloClient)
    this.dtClass = new DtClass(apolloClient)
    this.dtComponent = new DtComponent(apolloClient)
    this.dtBoundary = new DtBoundary(apolloClient)
    this.dtDataflow = new DtDataflow(apolloClient)
    this.dtDataitem = new DtDataItem(apolloClient)
    this.dtModule = new DtModule(apolloClient)
    this.dtControl = new DtControl(apolloClient)
    this.dtLinkValues = new DtLinkValues(apolloClient)
  }

  private resetState(): void {
    this.idMapping = new Map()
    this.writtenLinks = new Map()
    this.linkValues = undefined
    this.reconcile = undefined
    this.storedFacts = new Map()
    this.errors = []
    this.warnings = []
    this.unresolvedClasses = []
    this.attributeWrites = []
    this.unchangedAnswers = new Set()
    this.currentModelId = ''
    this.defaultBoundaryId = ''
    this.assignedModuleIds = []
    this.stats = { created: 0, updated: 0, deleted: 0 }

    this.existingBoundaryIds = new Set()
    this.existingComponentIds = new Set()
    this.existingDataflowIds = new Set()
    this.existingDataitemIds = new Set()
    this.existingConduitsByBoundary = new Map()

    this.processedBoundaryIds = new Set()
    this.processedComponentIds = new Set()
    this.processedDataflowIds = new Set()
    this.processedDataitemIds = new Set()

    this.controlResolver = new ControlResolver((folderId) => this.dtControl.getControls({ folderId }))
    this.controlCatalogChecked = false
    this.controlCatalogUnavailable = false
    this.strict = null
    this.unresolvedControls = []
    this.attachedControlIds = new Map()
    this.attachedDataItemIds = new Map()

    this.progress = {
      currentStep: 0,
      totalSteps: 9,
      stepName: 'Initializing',
      percentage: 0
    }
  }

  private updateProgress(step: number, stepName: string): void {
    this.progress = {
      currentStep: step,
      totalSteps: 9,
      stepName,
      percentage: Math.floor((step / 9) * 100)
    }
    if (this.onProgress) {
      this.onProgress(this.progress)
    }
  }

  private validateImportData(data: any): { valid: boolean; error?: string } {
    if (!data || typeof data !== 'object') {
      return { valid: false, error: 'Import data must be an object' }
    }

    if (!data.name) {
      return { valid: false, error: 'Missing required field: name' }
    }

    if (!data.defaultBoundary) {
      return { valid: false, error: 'Missing required field: defaultBoundary' }
    }

    return { valid: true }
  }

  /**
   * Update an existing model from JSON data conforming to export-import-schema.
   *
   * Workflow:
   * 1. Fetch existing model structure
   * 2. Update model properties
   * 3. Update/sync modules
   * 4. Update default boundary
   * 5. Update/create/delete data items
   * 6. Update/create/delete boundaries (recursive hierarchy)
   * 7. Update/create/delete components
   * 8. Update/create/delete data flows
   * 9. Delete orphaned elements (if enabled)
   *
   * @param modelId - The ID of the model to update
   * @param jsonData - The updated model data (object or JSON string)
   * @param options - Update options
   * @returns UpdateResult with success status, model, errors, warnings, and stats
   */
  updateModel = async (
    modelId: string,
    jsonData: any,
    options: UpdateOptions = {}
  ): Promise<UpdateResult> => {
    try {
      // Reset state
      this.resetState()
      this.onProgress = options.onProgress
      this.unchangedAnswers = options.unchangedAnswers ?? new Set()
      this.currentModelId = modelId
      const deleteOrphaned = options.deleteOrphaned !== false // Default to true

      // Parse JSON if it's a string
      if (typeof jsonData === 'string') {
        try {
          jsonData = JSON.parse(jsonData)
        } catch (e) {
          return {
            success: false,
            errors: [{ step: 'validation', error: `Invalid JSON: ${(e as Error).message}` }],
            warnings: [],
            progress: this.progress,
            stats: this.stats
          }
        }
      }

      this.updateProgress(1, 'Validating update data')

      // Step 1: Validate JSON structure
      const validationResult = this.validateImportData(jsonData)
      if (!validationResult.valid) {
        return {
          success: false,
          errors: [{ step: 'validation', error: validationResult.error || 'Invalid update data format' }],
          warnings: [],
          progress: this.progress,
          stats: this.stats
        }
      }

      // Strict resolution reports by element id, so the ids must be unique before anything else.
      if (options.controlResolution === 'strict') {
        const idErrors = StrictControlResolver.validate(jsonData)
        if (idErrors.length > 0) {
          return { success: false, errors: idErrors, warnings: [], progress: this.progress, stats: this.stats }
        }
      }

      this.updateProgress(2, 'Fetching existing model structure')

      // Step 2: Fetch existing model structure
      const existingModel = await this.fetchExistingModelStructure()
      if (!existingModel) {
        return {
          success: false,
          errors: [{ step: 'fetch_model', error: `Model ${modelId} not found` }],
          warnings: [],
          progress: this.progress,
          stats: this.stats
        }
      }

      // Each element's class resolved as import does, before the first write; a class this platform does not have
      // leaves an existing element's binding and answers as they are, with a warning, instead of failing an update
      // that has already landed. It runs after the fetch, which tells existing elements from new ones.
      jsonData = await this.resolveClasses(jsonData)

      // Strict: every controls list resolves against one catalog snapshot before the first write.
      if (options.controlResolution === 'strict') {
        const prepared = await StrictControlResolver.prepare(jsonData, this.dtControl)
        if ('errors' in prepared) {
          return { success: false, errors: prepared.errors, warnings: this.warnings, unresolvedClasses: this.unresolvedClasses, progress: this.progress, stats: this.stats }
        }
        this.strict = prepared.resolver
        this.warnings.push(...prepared.warnings)
      }

      const held = await options.beforeFirstWrite?.()
      if (held !== undefined) {
        return {
          success: false,
          errors: [{ step: 'before_first_write', error: held }],
          warnings: this.warnings,
          unresolvedClasses: this.unresolvedClasses,
          progress: this.progress,
          stats: this.stats,
        }
      }

      this.updateProgress(3, 'Updating model properties')

      // Step 3: Update model properties (name/description/controls/modules/folder/scope)
      // in a SINGLE write. Module resolution is folded into updateModelProperties so
      // there is one source of truth — a second write (the former updateModules) re-sent
      // the pre-update name/description/controls and reverted this step.
      await this.updateModelProperties(jsonData, existingModel)

      this.updateProgress(4, 'Updating data items')

      // Step 5: Update/create data items FIRST — before any element (including the
      // default boundary, boundaries, components, and data flows) references them
      // via dataItemIds, so their ids are resolvable in this.idMapping.
      if (jsonData.dataItems) {
        await this.updateDataItems(jsonData.dataItems)
      }

      this.updateProgress(5, 'Updating default boundary')

      // Step 6: Update default boundary (may itself carry dataItemIds)
      await this.updateDefaultBoundary(jsonData.defaultBoundary)

      this.updateProgress(6, 'Updating boundaries and components')

      // Step 7: Update/create boundaries and components recursively
      if (jsonData.defaultBoundary?.boundaries) {
        await this.updateBoundariesRecursive(
          jsonData.defaultBoundary.boundaries,
          this.defaultBoundaryId
        )
      }

      // Step 8: Update/create components in default boundary
      if (jsonData.defaultBoundary?.components) {
        await this.updateComponents(
          jsonData.defaultBoundary.components,
          this.defaultBoundaryId
        )
      }

      // Conduits — after every boundary is created/mapped, and BEFORE orphan deletion (a conduit peer
      // that is being deleted must not be connected). Uses the fetched server baseline for a correct
      // delta (unchanged edge → no re-connect). Not a distinct progress step (avoids renumbering).
      await this.associateConduitsWithBoundaries(jsonData)

      this.updateProgress(7, 'Updating data flows')

      // Step 9: Update/create data flows
      if (jsonData.dataFlows) {
        await this.updateDataFlows(jsonData.dataFlows)
      }

      // The attribute writes queued while writing data items, boundaries, components and data flows
      await DtUtils.runWithConcurrency(this.attributeWrites, ATTRIBUTE_WRITE_CONCURRENCY)
      this.attributeWrites = []

      // The protection facts, once every element has its platform id: a sync, written only where they differ.
      await this.syncProtectionFacts(jsonData)

      // The values on holder links, once every link they sit on is written, and before an orphan's links go.
      await this.writeLinkValues(jsonData)

      this.updateProgress(8, 'Cleaning up orphaned elements')

      // Step 10: Delete orphaned elements if enabled
      if (deleteOrphaned) {
        await this.deleteOrphanedElements()
      }

      // The model's held-data findings last, after the orphans and their holdings are gone. A failure is a warning.
      await this.reconcileHeldFindings()

      this.updateProgress(9, 'Update completed')

      // Fetch updated model
      let updatedModel: Model | null = null
      try {
        updatedModel = await this.dtModel.getModel({ modelId })
      } catch (e) {
        // Non-fatal: model was updated successfully, but we can't fetch it
        this.warnings.push(`Update succeeded but failed to fetch updated model: ${(e as Error).message}`)
      }

      // Return result
      return {
        success: this.errors.length === 0,
        model: updatedModel,
        errors: this.errors,
        warnings: this.warnings,
        unresolvedClasses: this.unresolvedClasses,
        unresolvedControls: this.unresolvedControls,
        progress: this.progress,
        stats: this.stats,
        ...(this.linkValues ? { linkValues: this.linkValues } : {}),
        ...(this.reconcile ? { reconcile: this.reconcile } : {}),
        ...(this.strict && this.errors.length === 0 ? { resolvedControls: this.strict.resolved() } : {})
      }

    } catch (e) {
      this.errors.push({
        step: 'update',
        error: `Unexpected error during update: ${(e as Error).message}`
      })
      return {
        success: false,
        errors: this.errors,
        warnings: this.warnings,
        unresolvedClasses: this.unresolvedClasses,
        unresolvedControls: this.unresolvedControls,
        progress: this.progress,
        stats: this.stats
      }
    }
  }

  private fetchExistingModelStructure = async (): Promise<Model | null> => {
    try {
      const modelData = await this.dtModel.getModelData({ modelId: this.currentModelId })

      if (modelData && modelData.defaultBoundary) {
        const defaultBoundary = modelData.defaultBoundary
        this.defaultBoundaryId = defaultBoundary.id

        // Map the default boundary ID
        this.idMapping.set(defaultBoundary.id, this.defaultBoundaryId)

        // Track existing elements from allDescendant fields
        const allComponents = defaultBoundary.allDescendantComponents || []
        const allBoundaries = defaultBoundary.allDescendantBoundaries || []
        const allDataFlows = defaultBoundary.allDescendantDataFlows || []
        for (const element of [defaultBoundary, ...allComponents, ...allBoundaries, ...allDataFlows]) {
          this.attachedControlIds.set(element.id, writtenLinkIds(element.controls))
          this.attachedDataItemIds.set(element.id, writtenLinkIds(element.dataItems))
        }

        for (const component of allComponents) {
          this.existingComponentIds.add(component.id)
          this.idMapping.set(component.id, component.id)
        }

        // Conduit baseline: flatten the root's own conduit connections + every descendant's.
        // (getModelData = DUMP_MODEL_DATA selects outbound/inboundConduitsConnection on both.)
        this.existingConduitsByBoundary.set(this.defaultBoundaryId, flattenConduits(defaultBoundary))

        for (const boundary of allBoundaries) {
          this.existingBoundaryIds.add(boundary.id)
          this.idMapping.set(boundary.id, boundary.id)
          this.existingConduitsByBoundary.set(boundary.id, flattenConduits(boundary))
        }

        for (const dataflow of allDataFlows) {
          this.existingDataflowIds.add(dataflow.id)
          this.idMapping.set(dataflow.id, dataflow.id)
        }

        // Track data items
        if (modelData.dataItems) {
          for (const dataitem of modelData.dataItems) {
            this.existingDataitemIds.add(dataitem.id)
            this.idMapping.set(dataitem.id, dataitem.id)
            this.attachedControlIds.set(dataitem.id, writtenLinkIds(dataitem.controls))
            this.storedFacts.set(dataitem.id, {
              secrecyPeriod: dataitem.secrecyPeriod ?? null,
              secretUntil: typeof dataitem.secretUntil === 'number' ? dataitem.secretUntil : null,
            })
          }
        }
      }

      return modelData as Model

    } catch (e) {
      this.errors.push({
        step: 'fetch_existing_model',
        error: (e as Error).message
      })
      return null
    }
  }

  /**
   * Resolve control references to server control ids (see ControlResolver); each reference left unattached is
   * reported with the model or element it came from. A name several controls share never removes a control: the
   * candidates the element already has (`attached`) stay, and only when it has none is the reference reported.
   * Returns undefined when the input is undefined, or when the control catalog is incomplete or unavailable: callers
   * then leave the key unset, so the element's existing controls are preserved. A strict update resolves `element`
   * (the element's data as the input holds it) against its preflight snapshot instead; `label` names the element in
   * an unresolved reference and its warning.
   */
  private resolveControls = async (
    controls: any[] | undefined,
    element: object,
    label: ControlOwner,
    attached: string[] = []
  ): Promise<string[] | undefined> => {
    if (controls === undefined) return undefined
    // Strict: the preflight's snapshot, no fallback; an entry it cannot link throws.
    if (this.strict) return this.strict.resolve(element, controls).map(c => c.id)
    if (controls.length === 0) return []

    if (!this.controlCatalogChecked) {
      this.controlCatalogChecked = true
      // The 'all' fetch is the superset, so the catalog is complete exactly when it succeeded. A half-outage where
      // only the no-folder fetch worked would leave folder-scoped controls unresolvable and disconnect them as
      // silently as a full outage, so either case preserves, with ONE error so the run reports success:false.
      const status = await this.controlResolver.catalogStatus()
      if (status !== 'complete') {
        this.controlCatalogUnavailable = true
        this.errors.push({
          step: 'resolve_controls',
          error: status === 'incomplete'
            ? "Control catalog incomplete (the 'all' fetch failed) — controls preserved, not synced"
            : 'Control catalog unavailable (both fetches failed) — controls preserved, not synced',
        })
      }
    }
    if (this.controlCatalogUnavailable) return undefined

    const { ids, unresolved } = await this.controlResolver.resolve(controls)
    for (const u of unresolved) {
      const kept = u.reason === 'ambiguous' ? (u.candidates ?? []).map((c) => c.id).filter((id) => attached.includes(id)) : []
      if (kept.length > 0) {
        for (const id of kept) if (!ids.includes(id)) ids.push(id)
        this.warnings.push(`Control ${describeUnresolvedControl(u)}, on ${describeControlOwner(label)}: kept ${kept.join(', ')}, which it already had`)
        continue
      }
      this.unresolvedControls.push({ ...u, owner: label })
      this.warnings.push(`Could not resolve control: ${describeUnresolvedControl(u)}, on ${describeControlOwner(label)}`)
    }
    return ids
  }

  /**
   * Strict: records an element's controls as written once the write that carried them returned the
   * element. A write that returned nothing is an error, so the update does not report success over it.
   * (A write that threw is already an error at its call site.)
   */
  private recordControls = (owner: any, written: unknown): void => {
    if (!this.strict || owner.controls === undefined) return
    if (written === null || written === undefined) {
      this.errors.push({
        step: 'associate_controls',
        ref: this.strict.refOf(owner),
        elementName: owner.name,
        error: 'Controls were not written: the platform returned no element'
      })
      return
    }
    this.strict.record(owner, this.strict.resolve(owner, owner.controls))
  }

  /**
   * What an existing element's links were before this write: both keys, always. A baseline without `controls`
   * would make the controls write connect-only (see linkInput), so a removed control would stay.
   */
  private linkBaseline = (elementId: string): LinkBaselines => ({
    controls: this.attachedControlIds.get(elementId) ?? [],
    dataItems: this.attachedDataItemIds.get(elementId) ?? [],
  })

  /**
   * After a write the platform accepted, the lists it carried are the element's links, so a second write of the
   * same element in this run deltas against them rather than connecting the same ids again. A key the write did
   * not carry was not changed, and keeps its baseline.
   */
  private rememberWritten = (elementId: string, written: { controls?: unknown, dataItems?: unknown }): void => {
    if (written.controls !== undefined) this.attachedControlIds.set(elementId, writtenLinkIds(written.controls))
    if (written.dataItems !== undefined) this.attachedDataItemIds.set(elementId, writtenLinkIds(written.dataItems))
  }

  /**
   * The file's protection facts, synced with the platform's: the push is a full sync, so a fact the file leaves out or
   * gives as null is cleared, and a fact it gives is set. A value that is not the platform's is warned about, and so is
   * a period given beside a year. A period and a year exclude each other on the platform: a valid year is written (the
   * period goes with it), else a valid period (the year goes with it); with neither valid, a field the file gave a bad
   * value for keeps its stored value, and an absent or null one clears. An item whose facts already match is not written,
   * so a pulled file pushed back writes none. Every warning names the item and the field, never the value; a refused or
   * failed write is one too.
   */
  private syncProtectionFacts = async (jsonData: any): Promise<void> => {
    const warnings = await writeProtectionFactsFromFile({ dataItems: this.dtDataitem }, jsonData, {
      serverId: (fileId) => this.idMapping.get(fileId),
      stored: (serverId) => this.storedFacts.get(serverId),
      // update runs no file validation, so its warnings are given here
      warnProblems: true,
      concurrency: ATTRIBUTE_WRITE_CONCURRENCY,
    })
    this.warnings.push(...warnings)
  }

  /** The model's held-data findings, reconciled after everything the update wrote and removed; a failure is a warning. */
  private reconcileHeldFindings = async (): Promise<void> => {
    try {
      this.reconcile = await this.dtLinkValues.reconcileHeldFindings(this.currentModelId)
    } catch {
      this.warnings.push('The held-data findings were not reconciled after the update; the next reconcile of the model repairs them')
    }
  }

  /**
   * Sends the values on holder links the file carries, against what the platform shows in a read made now, after
   * this run's link writes: per key the file's entry carries, only a value that differs from the shown one.
   */
  private writeLinkValues = async (jsonData: any): Promise<void> => {
    const report = await writeLinkValuesFromFile(
      this.dtLinkValues,
      this.currentModelId,
      {
        root: jsonData.defaultBoundary,
        // The file's id for the default boundary may not be the platform's.
        rootServerId: this.defaultBoundaryId || undefined,
        holderServerId: (fileId) => this.idMapping.get(fileId),
        itemServerId: (fileId) => this.idMapping.get(fileId),
        writtenLinks: this.writtenLinks,
      },
      { readShown: true }
    )
    if (!report) return
    this.warnings.push(...report.warnings)
    if (report.error) this.errors.push({ step: 'link_values', error: report.error })
    this.linkValues = report.counts
  }

  /**
   * Resolve data-item reference ids through the id-mapping so newly-created
   * items carry their server ids; ids already on the platform fall through
   * unchanged. Returns [] when no ids are given. Used to populate
   * `node.data.dataItems` / `edge.data.dataItems`: the whole list the file
   * holds, which each write of an existing element sends as the change from
   * that element's baseline (see linkBaseline).
   */
  private mapDataItemIds = (ids?: string[]): string[] =>
    (ids ?? []).map(id => this.idMapping.get(id) || id)

  private updateModelProperties = async (data: any, existingModel: Model): Promise<void> => {
    try {
      // Modules: resolve the NEW target ids from the JSON when the key is present
      // (single source of truth for the model write). Preserve existing modules when
      // the key is absent, or when nothing resolves — parity with the former
      // updateModules, which skipped its write when no target module resolved. (So an
      // explicit empty list preserves rather than clears — pushes cannot unassign all
      // modules; that matches prior behaviour and is out of scope here.)
      const existingModuleIds = existingModel.modules?.map((m: Module) => m.id) || []
      let moduleIds = existingModuleIds
      if (data.modules !== undefined) {
        const resolved = await this.resolveTargetModuleIds(data.modules)
        moduleIds = resolved.length > 0 ? resolved : existingModuleIds
      }
      this.assignedModuleIds = moduleIds

      // Resolve controls from input, falling back to existing model controls. A catalog
      // outage makes resolveControls return undefined — preserve existing rather than
      // wipe (the `?? existing` fallback), matching the element paths. The list is written as
      // the change from the controls the model had, so the fallback, an absent key and an
      // unchanged list all send nothing.
      const existingControlIds = writtenLinkIds(existingModel.controls)
      let controlIds: string[]
      if (data.controls !== undefined) {
        const resolved = await this.resolveControls(data.controls, data, { kind: 'MODEL', name: data.name }, existingControlIds)
        controlIds = resolved ?? existingControlIds
      } else {
        controlIds = existingControlIds
      }

      const updated = await this.dtModel.updateModel({
        id: this.currentModelId,
        name: data.name || existingModel.name,
        description: data.description || existingModel.description || '',
        modules: moduleIds,
        controls: controlIds,
        baselineLinks: { controls: existingControlIds },
        // No folder is sent at all. A push is not a move, and the writer now leaves a relationship
        // it was not given alone — so saying nothing preserves the model's folder without writing the
        // relationship, where this previously had to name the current folder to avoid a disconnect-all.
        // Asset-context scope (grouped local shape; the builder lifts it onto the
        // flat platform fields with REPLACE semantics). Absent → platform untouched.
        scope: data.scope
      })
      this.recordControls(data, updated)
      this.stats.updated++
    } catch (e) {
      // A thrown model-property write is a HARD failure — route to errors so `success`
      // reflects it (was a swallowed warning that left success:true on a failed write).
      this.errors.push({
        step: 'update_model_properties',
        error: (e as Error).message
      })
    }
  }

  // Resolve module references (by id, then by name) to server module ids. Extracted
  // from the former updateModules so updateModelProperties is the single writer of the
  // model. NEVER lets a dtModule fetch error propagate: each fetch stays wrapped so a
  // transient module-fetch failure is a warning, not a run-failing error (the caller's
  // catch is now error-level). Only invoked with a present `modules` key.
  private resolveTargetModuleIds = async (modules: any): Promise<string[]> => {
    if (!Array.isArray(modules)) {
      this.warnings.push(`Modules is not an array: ${typeof modules}`)
      return []
    }

    const targetModuleIds: string[] = []
    for (const moduleRef of modules) {
      if (typeof moduleRef !== 'object') {
        this.warnings.push(`Invalid module reference (type: ${typeof moduleRef}): ${moduleRef}`)
        continue
      }

      const moduleId = moduleRef.id
      const moduleName = moduleRef.name
      let actualModuleId: string | null = null

      // Try to find module by ID first
      if (moduleId) {
        try {
          const module = await this.dtModule.getModuleById(moduleId)
          if (module) {
            actualModuleId = moduleId
          }
        } catch (e) {
          this.warnings.push(`Error fetching module ${moduleId}: ${(e as Error).message}`)
        }
      }

      // If not found by ID, try by name
      if (!actualModuleId && moduleName) {
        try {
          const modulesList = await this.dtModule.getModules()
          for (const mod of modulesList) {
            if (mod.name === moduleName) {
              actualModuleId = mod.id
              break
            }
          }
        } catch (e) {
          this.warnings.push(`Error fetching modules list: ${(e as Error).message}`)
        }
      }

      if (actualModuleId) {
        targetModuleIds.push(actualModuleId)
      } else {
        this.warnings.push(`Module not found: ${moduleName || moduleId}`)
      }
    }
    return targetModuleIds
  }

  private updateDefaultBoundary = async (boundaryData: any): Promise<void> => {
    try {
      if (!this.defaultBoundaryId) {
        this.errors.push({
          step: 'update_default_boundary',
          error: 'Default boundary ID not set'
        })
        return
      }

      // Create a ModelNode for updating
      const boundaryNode: ModelNode = {
        id: this.defaultBoundaryId,
        type: 'SECURITY_BOUNDARY',
        position: {
          x: boundaryData.positionX || 0,
          y: boundaryData.positionY || 0
        },
        data: {
          label: boundaryData.name || 'Default Boundary',
          description: boundaryData.description || '',
          zone: boundaryData.zone,
          domains: boundaryData.domains,
          planes: boundaryData.planes
        },
        width: boundaryData.dimensionsWidth,
        height: boundaryData.dimensionsHeight
      }

      // Controls are the whole list on a full sync: a genuinely-absent JSON key is the
      // empty list, and a present key is the resolved list (incl []). If a present input
      // can't be resolved (resolveControls → undefined), leave the key unset so the
      // builder omits it and the controls stay as they are.
      const resolvedControls = await this.resolveControls(
        boundaryData.controls,
        boundaryData,
        { kind: 'BOUNDARY', id: boundaryData.id, name: boundaryData.name },
        this.attachedControlIds.get(this.defaultBoundaryId)
      )
      if (boundaryData.controls === undefined) {
        boundaryNode.data.controls = []
      } else if (resolvedControls !== undefined) {
        boundaryNode.data.controls = resolvedControls
      }

      // Data items are the whole list on a full sync too (incl []). Both lists are written
      // as the change from the element's links (linkBaseline): an unchanged link is not
      // written, and a removed one is disconnected. The conduit pass omits this key (it
      // builds its own node), which leaves the links alone.
      boundaryNode.data.dataItems = this.mapDataItemIds(boundaryData.dataItemIds)

      const written = await this.dtBoundary.updateBoundaryNode({
        updatedNode: boundaryNode,
        defaultBoundaryId: this.defaultBoundaryId,
        baselineLinks: this.linkBaseline(this.defaultBoundaryId)
      })
      this.recordControls(boundaryData, written)
      if (written) this.rememberWritten(this.defaultBoundaryId, boundaryNode.data)
      recordWrittenLinks(this.writtenLinks, this.defaultBoundaryId, written)
      this.stats.updated++

    } catch (e) {
      // A thrown default-boundary write is a HARD failure — route to errors.
      this.errors.push({
        step: 'update_default_boundary',
        error: (e as Error).message
      })
    }

    try {
      // Update class if provided. Explicit null is the unassign sentinel: fire a
      // NONE rebind (idempotent — the platform sweeps SYSTEM-derived exposures and
      // keeps user-authored ones). Absent classData leaves the binding untouched.
      if (boundaryData.classData?.id) {
        await this.changeBinding(boundaryData.name, {
          elementId: this.defaultBoundaryId,
          target: { kind: 'CLASS', classIds: [boundaryData.classData.id] }
        })
      } else if (boundaryData.classData === null) {
        await this.changeBinding(boundaryData.name, {
          elementId: this.defaultBoundaryId,
          target: { kind: 'NONE' }
        })
      }

    } catch (e) {
      // A thrown class-bind is a HARD failure — route to errors (consistent with how
      // non-default boundaries treat the same operation in updateBoundary's outer catch).
      this.errors.push({
        step: 'update_default_boundary_class',
        error: (e as Error).message
      })
    }
  }

  private updateDataItems = async (dataItems: any[]): Promise<void> => {
    for (const itemData of dataItems) {
      try {
        const itemId = itemData.id

        // Check if data item exists
        if (itemId && this.existingDataitemIds.has(itemId)) {
          // When the file lists controls (including []), the item's controls become that list, written as the
          // change from the controls it had. When the key is absent they are left as they are. Unlike an
          // element's, an absent key is not a clear: files written before data items carried controls have no
          // key, and pushing one must not strip the controls set on the platform since. A list that cannot be
          // resolved (the catalogue is unavailable) is left unset as well, which preserves.
          const resolvedControls = await this.resolveControls(
            itemData.controls,
            itemData,
            { kind: 'DATA', id: itemId, name: itemData.name },
            this.attachedControlIds.get(itemId)
          )
          // Update existing data item
          const result = await this.dtDataitem.updateDataItem({
            dataItemId: itemId,
            name: itemData.name,
            description: itemData.description || '',
            // Explicit null classData must reach updateDataItem as null (its NONE
            // unassign path); `?.` alone would collapse it to undefined (no-op).
            classId: itemData.classData === null ? null : itemData.classData?.id,
            // Asset-context (REPLACE on update). Local snake `regulatory_flags`. The push is a full
            // sync, so a field the file omits is CLEARED — and the writer now leaves a field it was not
            // given alone, so that clear has to be stated rather than left to an absence.
            sensitivity: itemData.sensitivity ?? null,
            regulatoryFlags: itemData.regulatory_flags ?? [],
            origin: itemData.origin ?? null,
            isCredential: itemData.is_credential ?? null,
            controls: resolvedControls,
            baselineLinks: { controls: this.attachedControlIds.get(itemId) ?? [] }
          })
          // Map + mark processed regardless of outcome: the item EXISTS, so it must
          // not become an orphan-delete target even if the update itself failed.
          this.idMapping.set(itemId, itemId)
          this.processedDataitemIds.add(itemId)
          // A refused update wrote nothing, its controls included; its error is reported below.
          if (result.residualOk) {
            this.rememberWritten(itemId, { controls: resolvedControls })
            this.recordControls(itemData, result)
          }
          // updateDataItem bound the class; queue its attributes, even none, as for every other element kind: the
          // write is what persists edited answers and evaluates a class bound with no answers yet. A refused binding
          // writes no answers against a class the item is not bound to.
          if (itemData.classData?.id && result.residualOk && !this.unchangedAnswers.has(itemId)) {
            await this.setElementAttributes(itemId, itemData.classData.id, itemData.attributes ?? {}, itemData.name)
          }
          // updateDataItem never throws — it encodes failure as residualOk:false.
          // Count as updated only on genuine success; otherwise surface an error so
          // `success` reflects it (was an unconditional stats.updated++ = miscounted).
          if (result.residualOk) {
            this.stats.updated++
          } else {
            this.errors.push({
              step: 'update_data_items',
              elementName: labelOf(itemData.name, itemId),
              elementId: itemId,
              error: result.bindingResult?.errorCode
                ? `Data item ${quotedLabel(itemData.name, itemId)} update failed (binding: ${result.bindingResult.errorCode}${result.bindingResult.errorMessage ? `: ${result.bindingResult.errorMessage}` : ''})`
                : `Data item ${quotedLabel(itemData.name, itemId)} update failed (residual mutation did not persist)`
            })
          }
        } else {
          // Create new data item
          const createdControls = await this.resolveControls(
            itemData.controls,
            itemData,
            { kind: 'DATA', id: itemData.id, name: itemData.name }
          )
          const createdItem = await this.dtDataitem.createDataItem({
            name: itemData.name,
            description: itemData.description || '',
            // No holder: the create links the item to nothing, and the holders that list it connect it when
            // they are written. Linked to the root here, the item would keep a root link the root's write
            // cannot see (it was not there when the run read the links), or gain a second one.
            classId: itemData.classData?.id,
            modelId: this.currentModelId,
            sensitivity: itemData.sensitivity,
            regulatoryFlags: itemData.regulatory_flags,
            origin: itemData.origin,
            isCredential: itemData.is_credential,
            controls: createdControls
          })

          if (createdItem) this.recordControls(itemData, createdItem)
          if (createdItem) {
            // Counted whether or not the JSON had an id; mapped only from an id there is.
            if (itemData.id) this.idMapping.set(itemData.id, createdItem.id)
            this.processedDataitemIds.add(createdItem.id)
            this.stats.created++
          }
          if (createdItem && itemData.classData?.id) {
            // Set attributes, even none: the write also evaluates the class
            await this.setElementAttributes(createdItem.id, itemData.classData.id, itemData.attributes ?? {}, itemData.name)
          }
          if (!createdItem) {
            // createDataItem returned no row (the mutation didn't persist) — a real
            // errors throw is caught below; a silent null was previously ignored.
            this.errors.push({
              step: 'update_data_items',
              elementName: itemData.name || 'unknown',
              elementId: itemData.id,
              error: 'Data item create returned no result'
            })
          }
        }

      } catch (e) {
        this.errors.push({
          step: 'update_data_items',
          elementName: itemData.name || 'unknown',
          elementId: itemData.id,
          error: (e as Error).message
        })
      }
    }
  }

  private updateBoundariesRecursive = async (
    boundaries: any[],
    parentBoundaryId: string
  ): Promise<void> => {
    for (const boundaryData of boundaries) {
      try {
        const boundaryId = boundaryData.id

        // Track the server id of this boundary directly (not via idMapping) so a newly
        // created boundary with NO JSON id still parents its subtree. Keying idMapping
        // with '' (the old `boundaryData.id || ''`) collided all id-less boundaries and
        // made the child lookup resolve to '' → recursion was skipped, dropping the tree.
        let actualBoundaryId = ''

        // Check if boundary exists
        if (boundaryId && this.existingBoundaryIds.has(boundaryId)) {
          // Update existing boundary
          await this.updateBoundary(boundaryData, parentBoundaryId)
          this.idMapping.set(boundaryId, boundaryId)
          this.processedBoundaryIds.add(boundaryId)
          this.stats.updated++
          actualBoundaryId = boundaryId
        } else {
          // Create new boundary
          const created = await this.createBoundary(boundaryData, parentBoundaryId)
          if (created) {
            // Only map when there is a source id to map from — never pollute idMapping
            // with a '' key.
            if (boundaryId) {
              this.idMapping.set(boundaryId, created.id)
            }
            this.processedBoundaryIds.add(created.id)
            this.stats.created++
            actualBoundaryId = created.id
          }
        }

        if (actualBoundaryId) {
          // Process nested boundaries recursively
          if (boundaryData.boundaries) {
            await this.updateBoundariesRecursive(
              boundaryData.boundaries,
              actualBoundaryId
            )
          }

          // Process components within this boundary
          if (boundaryData.components) {
            await this.updateComponents(
              boundaryData.components,
              actualBoundaryId
            )
          }
        }

      } catch (e) {
        this.errors.push({
          step: 'update_boundaries_recursive',
          elementName: boundaryData.name || 'unknown',
          elementId: boundaryData.id,
          error: (e as Error).message
        })
      }
    }
  }

  private updateBoundary = async (
    boundaryData: any,
    parentBoundaryId: string
  ): Promise<void> => {
    try {
      const boundaryId = boundaryData.id
      if (!boundaryId) return

      const boundaryNode: ModelNode = {
        id: boundaryId,
        type: 'SECURITY_BOUNDARY',
        position: {
          x: boundaryData.positionX || 0,
          y: boundaryData.positionY || 0
        },
        data: {
          label: boundaryData.name,
          description: boundaryData.description || '',
          zone: boundaryData.zone,
          domains: boundaryData.domains,
          planes: boundaryData.planes
        },
        parentNode: parentBoundaryId,
        width: boundaryData.dimensionsWidth || 0,
        height: boundaryData.dimensionsHeight || 0
      }

      // Controls are the whole list on a full sync: a genuinely-absent JSON key is the
      // empty list, and a present key is the resolved list (incl []). If a present input
      // can't be resolved (resolveControls → undefined), leave the key unset so the
      // builder omits it and the controls stay as they are.
      const resolvedControls = await this.resolveControls(
        boundaryData.controls,
        boundaryData,
        { kind: 'BOUNDARY', id: boundaryId, name: boundaryData.name },
        this.attachedControlIds.get(boundaryId)
      )
      if (boundaryData.controls === undefined) {
        boundaryNode.data.controls = []
      } else if (resolvedControls !== undefined) {
        boundaryNode.data.controls = resolvedControls
      }

      // Data items are the whole list on a full sync too (incl []). Both lists are written
      // as the change from the element's links (linkBaseline): an unchanged link is not
      // written, and a removed one is disconnected. The conduit pass omits this key (it
      // builds its own node), which leaves the links alone.
      boundaryNode.data.dataItems = this.mapDataItemIds(boundaryData.dataItemIds)

      const written = await this.dtBoundary.updateBoundaryNode({
        updatedNode: boundaryNode,
        defaultBoundaryId: this.defaultBoundaryId,
        baselineLinks: this.linkBaseline(boundaryId)
      })
      this.recordControls(boundaryData, written)
      if (written) this.rememberWritten(boundaryId, boundaryNode.data)
      recordWrittenLinks(this.writtenLinks, boundaryId, written)

      // Update class if provided. Explicit null unassigns (NONE rebind, idempotent);
      // absent classData leaves the binding untouched.
      if (boundaryData.classData?.id) {
        const bound = await this.changeBinding(boundaryData.name, {
          elementId: boundaryId,
          target: { kind: 'CLASS', classIds: [boundaryData.classData.id] }
        })

        // Set instantiation attributes, even none: re-binding the same class changes nothing, so this write is
        // what evaluates an element that has no answers yet
        if (bound && !this.unchangedAnswers.has(boundaryId)) await this.setElementAttributes(
          boundaryId,
          boundaryData.classData.id,
          boundaryData.attributes ?? {},
          boundaryData.name
        )
      } else if (boundaryData.classData === null) {
        await this.changeBinding(boundaryData.name, {
          elementId: boundaryId,
          target: { kind: 'NONE' }
        })
      }

    } catch (e) {
      this.errors.push({
        step: 'update_boundary',
        elementName: boundaryData.name || 'unknown',
        elementId: boundaryData.id,
        error: (e as Error).message
      })
    }
  }

  private createBoundary = async (
    boundaryData: any,
    parentBoundaryId: string
  ): Promise<ModelNode | null> => {
    try {
      const classId = boundaryData.classData?.id || ''

      const boundaryNode: ModelNode = {
        id: '',
        type: 'SECURITY_BOUNDARY',
        position: {
          x: boundaryData.positionX || 0,
          y: boundaryData.positionY || 0
        },
        data: {
          label: boundaryData.name,
          description: boundaryData.description || ''
        },
        parentNode: parentBoundaryId,
        width: boundaryData.dimensionsWidth || 0,
        height: boundaryData.dimensionsHeight || 0
      }

      const createdBoundary = await this.dtBoundary.createBoundaryNode({
        newNode: boundaryNode,
        classId,
        // The fallback for an empty parentNode: the model root only for a top-level create.
        defaultBoundaryId: parentBoundaryId || this.defaultBoundaryId
      })

      // Sent even with no answers: the write also evaluates the class, which gives the element its exposures
      if (createdBoundary && classId) {
        await this.setElementAttributes(
          createdBoundary.id,
          classId,
          boundaryData.attributes ?? {},
          boundaryData.name
        )
      }

      // Associate controls and/or data items with the newly created boundary via a
      // follow-up update (the create mutation carries neither).
      if (createdBoundary) {
        const resolvedControls = await this.resolveControls(boundaryData.controls, boundaryData, { kind: 'BOUNDARY', id: boundaryData.id, name: boundaryData.name })
        const followUpControls = resolvedControls && resolvedControls.length > 0 ? resolvedControls : undefined
        const followUpDataItems = this.mapDataItemIds(boundaryData.dataItemIds)
        // createBoundaryNode (ADD_BOUNDARY) can't set zoning, so the follow-up must also fire when the
        // boundary declares any zoning — not only for controls/dataItems (else a zoning-only boundary loses it).
        const followUpZoning =
          boundaryData.zone !== undefined ||
          boundaryData.domains !== undefined ||
          boundaryData.planes !== undefined
        if (followUpControls || followUpDataItems.length > 0 || followUpZoning) {
          const updateNode: ModelNode = {
            id: createdBoundary.id,
            type: 'SECURITY_BOUNDARY',
            position: { x: boundaryData.positionX || 0, y: boundaryData.positionY || 0 },
            data: {
              label: boundaryData.name,
              description: boundaryData.description || '',
              zone: boundaryData.zone,
              domains: boundaryData.domains,
              planes: boundaryData.planes,
              ...(followUpControls ? { controls: followUpControls } : {}),
              ...(followUpDataItems.length > 0 ? { dataItems: followUpDataItems } : {})
            },
            parentNode: parentBoundaryId,
            width: boundaryData.dimensionsWidth || 0,
            height: boundaryData.dimensionsHeight || 0
          }
          const written = await this.dtBoundary.updateBoundaryNode({
            updatedNode: updateNode,
            defaultBoundaryId: this.defaultBoundaryId
          })
          if (followUpControls) this.recordControls(boundaryData, written)
          recordWrittenLinks(this.writtenLinks, createdBoundary.id, written)
        }
        if (!followUpControls) this.recordControls(boundaryData, createdBoundary)
      }

      return createdBoundary

    } catch (e) {
      this.errors.push({
        step: 'create_boundary',
        elementName: boundaryData.name || 'unknown',
        error: (e as Error).message
      })
      return null
    }
  }

  /**
   * Final conduit pass. Runs after every boundary is created/updated/mapped and BEFORE orphan deletion.
   * Writes each edge once from its OUTBOUND source (prepareConduitsForWrite), translating peer ids through
   * idMapping and passing the fetched server baseline so an unchanged edge is NOT re-connected (connect is
   * non-idempotent). A peer that is an orphan (present on the server but omitted from this update, so it is
   * about to be deleted) is dropped — its edge legitimately goes away.
   */
  private associateConduitsWithBoundaries = async (jsonData: any): Promise<void> => {
    const root = jsonData.defaultBoundary
    if (!root) return
    // The root host is always the server default boundary (updateDefaultBoundary resolves it the same
    // way, not via idMapping — the JSON's default id may not match the server's).
    await this.writeConduitsForBoundary(root, this.defaultBoundaryId)
    if (Array.isArray(root.boundaries)) {
      for (const child of root.boundaries) {
        await this.processElementForConduitAssociation(child)
      }
    }
  }

  private processElementForConduitAssociation = async (element: any): Promise<void> => {
    // Child boundaries resolve their server id through idMapping (existing → self, new → new id).
    const hostServerId = this.idMapping.get(element.id)
    if (hostServerId) {
      await this.writeConduitsForBoundary(element, hostServerId)
    }
    // Recurse into child boundaries (components carry no conduits).
    if (element.boundaries && Array.isArray(element.boundaries)) {
      for (const boundary of element.boundaries) {
        await this.processElementForConduitAssociation(boundary)
      }
    }
  }

  private writeConduitsForBoundary = async (element: any, hostServerId: string): Promise<void> => {
    // Decision 4: reconcile only when a conduits array is present (incl. []); absent ⇒ leave alone.
    if (!Array.isArray(element.conduits)) return

    const { conduits, dropped } = prepareConduitsForWrite(element.conduits, (oldId: string) => {
      const n = this.idMapping.get(oldId)
      // Drop unresolved peers and peers pending orphan-deletion (existing but not processed).
      if (!n || (this.existingBoundaryIds.has(n) && !this.processedBoundaryIds.has(n))) return undefined
      return n
    })
    for (const peerId of dropped) {
      this.warnings.push(`Dropped conduit on ${element.name || hostServerId}: peer ${peerId} unresolved or pending deletion`)
    }
    const baseline = this.existingConduitsByBoundary.get(hostServerId) ?? []
    // Write is OUTBOUND-canonical: prepareConduitsForWrite strips the INBOUND mirror from `conduits`, so
    // the baseline must be OUTBOUND-only too. Passing the full baseline (which includes the re-derived
    // INBOUND mirror) makes updateBoundaryNode's INBOUND reconcile see empty current vs a populated INBOUND
    // baseline and disconnect every inbound mirror — silently deleting an A→B channel that peer A still
    // declares, on any boundary that both sends and receives conduits. (Import is safe: its baseline is [].)
    const baselineOutbound = baseline.filter(c => c.direction === 'OUTBOUND')
    // Skip only when there is genuinely nothing to reconcile (no desired + no existing outbound).
    if (conduits.length === 0 && baselineOutbound.length === 0) return

    try {
      // Safe node: carry conduits, re-send name/description/position/dimensions, and OMIT
      // controls/dataItems/zoning/parentNode so they are left untouched (controls were set in
      // Step 7; `controls: []` would disconnect-ALL — never send it here).
      const updatedNode = {
        id: hostServerId,
        type: 'SECURITY_BOUNDARY',
        data: {
          label: element.name,
          description: element.description || '',
          conduits,
        },
        position: { x: element.positionX || 0, y: element.positionY || 0 },
        width: element.dimensionsWidth || 0,
        height: element.dimensionsHeight || 0,
      }
      await this.dtBoundary.updateBoundaryNode({
        updatedNode,
        defaultBoundaryId: this.defaultBoundaryId,
        baselineConduits: baselineOutbound,
      })
    } catch (e) {
      // A thrown conduit reconcile is a HARD failure — route to errors (a dropped peer,
      // handled above via `dropped`, stays an advisory warning).
      this.errors.push({
        step: 'associate_conduits',
        elementName: element.name || hostServerId,
        elementId: hostServerId,
        error: (e as Error).message
      })
    }
  }

  private updateComponents = async (
    components: any[],
    parentBoundaryId: string
  ): Promise<void> => {
    for (const componentData of components) {
      try {
        const componentId = componentData.id

        // Check if component exists
        if (componentId && this.existingComponentIds.has(componentId)) {
          // Update existing component
          await this.updateComponent(componentData, parentBoundaryId)
          this.idMapping.set(componentId, componentId)
          this.processedComponentIds.add(componentId)
          this.stats.updated++
        } else {
          // Create new component
          const created = await this.createComponent(componentData, parentBoundaryId)
          if (created) {
            // Counted whether or not the JSON had an id; mapped only from an id there is.
            if (componentData.id) this.idMapping.set(componentData.id, created.id)
            this.processedComponentIds.add(created.id)
            this.stats.created++
          }
        }

      } catch (e) {
        this.errors.push({
          step: 'update_components',
          elementName: componentData.name || 'unknown',
          elementId: componentData.id,
          error: (e as Error).message
        })
      }
    }
  }

  private updateComponent = async (
    componentData: any,
    parentBoundaryId: string
  ): Promise<void> => {
    try {
      const componentId = componentData.id
      if (!componentId) return

      const componentNode: ModelNode = {
        id: componentId,
        type: componentData.type,
        position: {
          x: componentData.positionX || 0,
          y: componentData.positionY || 0
        },
        data: {
          label: componentData.name,
          description: componentData.description || '',
          // Lifted crown-jewel flag (REPLACE on the primary structure update —
          // always set true/false so an unmark propagates).
          crownJewel: componentData.crownJewel === true
        },
        parentNode: parentBoundaryId
      }

      // Controls are the whole list on a full sync: a genuinely-absent JSON key is the
      // empty list, and a present key is the resolved list (incl []). If a present input
      // can't be resolved (resolveControls → undefined), leave the key unset so the
      // builder omits it and the controls stay as they are.
      const resolvedControls = await this.resolveControls(
        componentData.controls,
        componentData,
        { kind: 'COMPONENT', id: componentId, name: componentData.name },
        this.attachedControlIds.get(componentId)
      )
      if (componentData.controls === undefined) {
        componentNode.data.controls = []
      } else if (resolvedControls !== undefined) {
        componentNode.data.controls = resolvedControls
      }

      // Data items are the whole list on a full sync too (incl []). Both lists are written
      // as the change from the element's links (linkBaseline): an unchanged link is not
      // written, and a removed one is disconnected. The conduit pass omits this key (it
      // builds its own node), which leaves the links alone.
      componentNode.data.dataItems = this.mapDataItemIds(componentData.dataItemIds)

      const written = await this.dtComponent.updateComponent({
        updatedNode: componentNode,
        defaultBoundaryId: this.defaultBoundaryId,
        baselineLinks: this.linkBaseline(componentId)
      })
      this.recordControls(componentData, written)
      if (written) this.rememberWritten(componentId, componentNode.data)
      recordWrittenLinks(this.writtenLinks, componentId, written)

      // Update class if provided. Explicit null unassigns (NONE rebind, idempotent);
      // absent classData leaves the binding untouched.
      if (componentData.classData?.id) {
        const bound = await this.changeBinding(componentData.name, {
          elementId: componentId,
          target: { kind: 'CLASS', classIds: [componentData.classData.id] }
        })

        // Set instantiation attributes, even none: re-binding the same class changes nothing, so this write is
        // what evaluates an element that has no answers yet
        if (bound && !this.unchangedAnswers.has(componentId)) await this.setElementAttributes(
          componentId,
          componentData.classData.id,
          componentData.attributes ?? {},
          componentData.name
        )
      } else if (componentData.classData === null) {
        await this.changeBinding(componentData.name, {
          elementId: componentId,
          target: { kind: 'NONE' }
        })
      }

    } catch (e) {
      this.errors.push({
        step: 'update_component',
        elementName: componentData.name || 'unknown',
        elementId: componentData.id,
        error: (e as Error).message
      })
    }
  }

  private createComponent = async (
    componentData: any,
    parentBoundaryId: string
  ): Promise<ModelNode | null> => {
    try {
      const classId = componentData.classData?.id || ''

      const componentNode: ModelNode = {
        id: '',
        type: componentData.type,
        position: {
          x: componentData.positionX || 0,
          y: componentData.positionY || 0
        },
        data: {
          label: componentData.name,
          description: componentData.description || '',
          // Lifted crown-jewel flag → carried into ADD_COMPONENT (set when true).
          crownJewel: componentData.crownJewel === true
        },
        parentNode: parentBoundaryId
      }

      const createdComponent = await this.dtComponent.createComponentNode({
        newNode: componentNode,
        classId,
        // The fallback for an empty parentNode: the model root only for a top-level create.
        defaultBoundaryId: parentBoundaryId || this.defaultBoundaryId
      })

      // Sent even with no answers: the write also evaluates the class, which gives the element its exposures
      if (createdComponent && classId) {
        await this.setElementAttributes(
          createdComponent.id,
          classId,
          componentData.attributes ?? {},
          componentData.name
        )
      }

      // Associate controls and/or data items with the newly created component via a
      // follow-up update (the create mutation carries neither).
      if (createdComponent) {
        const resolvedControls = await this.resolveControls(componentData.controls, componentData, { kind: 'COMPONENT', id: componentData.id, name: componentData.name })
        const followUpControls = resolvedControls && resolvedControls.length > 0 ? resolvedControls : undefined
        const followUpDataItems = this.mapDataItemIds(componentData.dataItemIds)
        if (followUpControls || followUpDataItems.length > 0) {
          const updateNode: ModelNode = {
            id: createdComponent.id,
            type: componentData.type,
            position: { x: componentData.positionX || 0, y: componentData.positionY || 0 },
            data: {
              label: componentData.name,
              description: componentData.description || '',
              ...(followUpControls ? { controls: followUpControls } : {}),
              ...(followUpDataItems.length > 0 ? { dataItems: followUpDataItems } : {})
            },
            parentNode: parentBoundaryId
          }
          const written = await this.dtComponent.updateComponent({
            updatedNode: updateNode,
            defaultBoundaryId: this.defaultBoundaryId
          })
          if (followUpControls) this.recordControls(componentData, written)
          recordWrittenLinks(this.writtenLinks, createdComponent.id, written)
        }
        if (!followUpControls) this.recordControls(componentData, createdComponent)
      }

      return createdComponent

    } catch (e) {
      this.errors.push({
        step: 'create_component',
        elementName: componentData.name || 'unknown',
        error: (e as Error).message
      })
      return null
    }
  }

  private updateDataFlows = async (dataFlows: any[]): Promise<void> => {
    for (const flowData of dataFlows) {
      try {
        const flowId = flowData.id

        // Resolve source and target component IDs
        const sourceId = this.idMapping.get(flowData.source?.id)
        const targetId = this.idMapping.get(flowData.target?.id)

        if (!sourceId || !targetId) {
          this.errors.push({
            step: 'update_data_flows',
            elementName: flowData.name || 'unknown',
            elementId: flowId,
            error: 'Source or target component not found'
          })
          continue
        }

        // Check if data flow exists
        if (flowId && this.existingDataflowIds.has(flowId)) {
          // Update existing data flow
          await this.updateDataFlow(flowData, sourceId, targetId)
          this.idMapping.set(flowId, flowId)
          this.processedDataflowIds.add(flowId)
          this.stats.updated++
        } else {
          // Create new data flow
          const created = await this.createDataFlow(flowData, sourceId, targetId)
          if (created) {
            // Counted whether or not the JSON had an id; mapped only from an id there is.
            if (flowData.id) this.idMapping.set(flowData.id, created.id)
            this.processedDataflowIds.add(created.id)
            this.stats.created++
          }
        }

      } catch (e) {
        this.errors.push({
          step: 'update_data_flows',
          elementName: flowData.name || 'unknown',
          elementId: flowData.id,
          error: (e as Error).message
        })
      }
    }
  }

  private updateDataFlow = async (
    flowData: any,
    sourceId: string,
    targetId: string
  ): Promise<void> => {
    try {
      const flowId = flowData.id
      if (!flowId) return

      const edge: ModelEdge = {
        id: flowId,
        source: sourceId,
        target: targetId,
        sourceHandle: flowData.sourceHandle,
        targetHandle: flowData.targetHandle,
        label: flowData.name,
        data: {
          description: flowData.description || ''
        }
      }

      // Controls are the whole list on a full sync: a genuinely-absent JSON key is the
      // empty list, and a present key is the resolved list (incl []). If a present input
      // can't be resolved (resolveControls → undefined), leave the key unset so the
      // builder omits it and the controls stay as they are.
      const resolvedControls = await this.resolveControls(
        flowData.controls,
        flowData,
        { kind: 'DATA_FLOW', id: flowId, name: flowData.name },
        this.attachedControlIds.get(flowId)
      )
      if (flowData.controls === undefined) {
        edge.data.controls = []
      } else if (resolvedControls !== undefined) {
        edge.data.controls = resolvedControls
      }

      // Data items are the whole list on a full sync too (incl []). Both lists are written
      // as the change from the flow's links (linkBaseline): an unchanged link is not
      // written, and a removed one is disconnected.
      edge.data.dataItems = this.mapDataItemIds(flowData.dataItemIds)

      const written = await this.dtDataflow.updateDataFlow({
        edge,
        updates: {
          name: flowData.name,
          description: flowData.description || ''
        },
        baselineLinks: this.linkBaseline(flowId)
      })
      this.recordControls(flowData, written)
      if (written) this.rememberWritten(flowId, edge.data)

      // Update class if provided. Explicit null unassigns (NONE rebind, idempotent);
      // absent classData leaves the binding untouched.
      if (flowData.classData?.id) {
        const bound = await this.changeBinding(flowData.name, {
          elementId: flowId,
          target: { kind: 'CLASS', classIds: [flowData.classData.id] }
        })

        // Set instantiation attributes, even none: re-binding the same class changes nothing, so this write is
        // what evaluates an element that has no answers yet
        if (bound && !this.unchangedAnswers.has(flowId)) await this.setElementAttributes(
          flowId,
          flowData.classData.id,
          flowData.attributes ?? {},
          flowData.name
        )
      } else if (flowData.classData === null) {
        await this.changeBinding(flowData.name, {
          elementId: flowId,
          target: { kind: 'NONE' }
        })
      }

    } catch (e) {
      this.errors.push({
        step: 'update_data_flow',
        elementName: flowData.name || 'unknown',
        elementId: flowData.id,
        error: (e as Error).message
      })
    }
  }

  private createDataFlow = async (
    flowData: any,
    sourceId: string,
    targetId: string
  ): Promise<ModelEdge | null> => {
    try {
      const classId = flowData.classData?.id || ''

      const newEdge: ModelEdge = {
        id: '',
        source: sourceId,
        target: targetId,
        sourceHandle: flowData.sourceHandle,
        targetHandle: flowData.targetHandle,
        label: flowData.name,
        data: {
          description: flowData.description || ''
        }
      }

      const createdFlow = await this.dtDataflow.createDataFlow({
        newEdge,
        classId
      })

      // Sent even with no answers: the write also evaluates the class, which gives the element its exposures
      if (createdFlow && classId) {
        await this.setElementAttributes(
          createdFlow.id,
          classId,
          flowData.attributes ?? {},
          flowData.name
        )
      }

      // Associate controls and/or data items with the newly created data flow via a
      // follow-up update (the create mutation carries neither).
      if (createdFlow) {
        const resolvedControls = await this.resolveControls(flowData.controls, flowData, { kind: 'DATA_FLOW', id: flowData.id, name: flowData.name })
        const followUpControls = resolvedControls && resolvedControls.length > 0 ? resolvedControls : undefined
        const followUpDataItems = this.mapDataItemIds(flowData.dataItemIds)
        if (followUpControls || followUpDataItems.length > 0) {
          const updateEdge: ModelEdge = {
            id: createdFlow.id,
            source: sourceId,
            target: targetId,
            sourceHandle: flowData.sourceHandle,
            targetHandle: flowData.targetHandle,
            label: flowData.name,
            data: {
              description: flowData.description || '',
              ...(followUpControls ? { controls: followUpControls } : {}),
              ...(followUpDataItems.length > 0 ? { dataItems: followUpDataItems } : {})
            }
          }
          const written = await this.dtDataflow.updateDataFlow({
            edge: updateEdge,
            updates: {}
          })
          if (followUpControls) this.recordControls(flowData, written)
        }
        if (!followUpControls) this.recordControls(flowData, createdFlow)
      }

      return createdFlow

    } catch (e) {
      this.errors.push({
        step: 'create_data_flow',
        elementName: flowData.name || 'unknown',
        error: (e as Error).message
      })
      return null
    }
  }

  private deleteOrphanedElements = async (): Promise<void> => {
    try {
      // Delete orphaned data items
      const orphanedDataitemIds = new Set(
        [...this.existingDataitemIds].filter(id => !this.processedDataitemIds.has(id))
      )
      for (const dataitemId of orphanedDataitemIds) {
        try {
          await this.dtDataitem.deleteDataItem({ dataItemId: dataitemId })
          this.stats.deleted++
        } catch (e) {
          this.warnings.push(`Error deleting orphaned data item ${dataitemId}: ${(e as Error).message}`)
        }
      }

      // Delete orphaned data flows
      const orphanedDataflowIds = new Set(
        [...this.existingDataflowIds].filter(id => !this.processedDataflowIds.has(id))
      )
      for (const dataflowId of orphanedDataflowIds) {
        try {
          await this.dtDataflow.deleteDataFlow({ dataFlowId: dataflowId })
          this.stats.deleted++
        } catch (e) {
          this.warnings.push(`Error deleting orphaned data flow ${dataflowId}: ${(e as Error).message}`)
        }
      }

      // Delete orphaned components
      const orphanedComponentIds = new Set(
        [...this.existingComponentIds].filter(id => !this.processedComponentIds.has(id))
      )
      for (const componentId of orphanedComponentIds) {
        try {
          await this.dtComponent.deleteComponent({ componentId })
          this.stats.deleted++
        } catch (e) {
          this.warnings.push(`Error deleting orphaned component ${componentId}: ${(e as Error).message}`)
        }
      }

      // Delete orphaned boundaries
      const orphanedBoundaryIds = new Set(
        [...this.existingBoundaryIds].filter(id => !this.processedBoundaryIds.has(id))
      )
      for (const boundaryId of orphanedBoundaryIds) {
        try {
          await this.dtBoundary.deleteBoundary({ boundaryId })
          this.stats.deleted++
        } catch (e) {
          this.warnings.push(`Error deleting orphaned boundary ${boundaryId}: ${(e as Error).message}`)
        }
      }

    } catch (e) {
      this.warnings.push(`Error deleting orphaned elements: ${(e as Error).message}`)
    }
  }

  /**
   * A copy of the update data with every element's class id resolved on this platform: by id, then by module and
   * class name, as import does. An element whose class cannot be resolved gets no classData, which leaves its
   * binding and its answers as they are, and a warning that names it. When the module catalogue cannot be fetched
   * the ids are used as given.
   */
  private resolveClasses = async (jsonData: any): Promise<any> => {
    const resolver = new ClassResolver(() => this.dtModule.getModules())
    if (!(await resolver.catalogAvailable())) return jsonData
    const data = structuredClone(jsonData)
    const existing: Record<ResolvableClassKind, Set<string>> = {
      BOUNDARY: new Set([...this.existingBoundaryIds, this.defaultBoundaryId]),
      COMPONENT: this.existingComponentIds,
      DATA_FLOW: this.existingDataflowIds,
      DATA: this.existingDataitemIds,
    }
    const resolve = async (element: any, kind: ResolvableClassKind, what: string): Promise<void> => {
      if (!element?.classData?.id && !element?.classData?.name) return
      const resolved = await resolver.resolve(element.classData, kind)
      if (resolved.id) {
        element.classData = { ...element.classData, id: resolved.id }
        return
      }
      const outcome = element.id && existing[kind].has(element.id)
        ? 'it keeps its current class binding and answers.'
        : 'it is created without a class, and its answers are not written.'
      this.warnings.push(`${what} ${quotedLabel(element.name, element.id)}: ${resolved.unresolved}; ${outcome}`)
      this.unresolvedClasses.push({ elementId: element.id, elementName: element.name, kind, classData: element.classData })
      delete element.classData
    }
    const walk = async (boundary: any): Promise<void> => {
      for (const child of boundary?.boundaries ?? []) {
        await resolve(child, 'BOUNDARY', 'Boundary')
        await walk(child)
      }
      for (const component of boundary?.components ?? []) await resolve(component, 'COMPONENT', 'Component')
    }
    if (data.defaultBoundary) {
      await resolve(data.defaultBoundary, 'BOUNDARY', 'Boundary')
      await walk(data.defaultBoundary)
    }
    for (const flow of data.dataFlows ?? []) await resolve(flow, 'DATA_FLOW', 'Data flow')
    for (const item of data.dataItems ?? []) await resolve(item, 'DATA', 'Data item')
    return data
  }

  /**
   * Changes an element's class binding. A refusal is an error that names the element and the platform's reason;
   * it returns false so the caller does not also write answers against a class the element is not bound to.
   */
  private changeBinding = async (
    elementName: string | undefined,
    args: Parameters<DtClass['changeElementBinding']>[0]
  ): Promise<boolean> => {
    const result = await this.dtClass.changeElementBinding(args)
    if (result && result.success === false) {
      const target = args.target.kind === 'CLASS' ? `class ${args.target.classIds.join(', ')}` : 'no class'
      const label = labelOf(elementName, args.elementId)
      this.errors.push({
        step: 'change_element_binding',
        elementName: label,
        elementId: args.elementId,
        error: `Could not bind ${quotedLabel(elementName, args.elementId)} to ${target} (${result.errorCode ?? 'error'})${result.errorMessage ? `: ${result.errorMessage}` : ''}`
      })
      return false
    }
    return true
  }

  /** Queues the attribute write for `elementId`; updateModel runs the queue once every element is written. */
  private setElementAttributes = async (
    elementId: string,
    classId: string,
    attributes: any,
    elementName: string
  ): Promise<void> => {
    this.attributeWrites.push(() => this.writeElementAttributes(elementId, classId, attributes, elementName))
  }

  private writeElementAttributes = async (
    elementId: string,
    classId: string,
    attributes: any,
    elementName: string
  ): Promise<void> => {
    try {
      if (!attributes || typeof attributes !== 'object') {
        return
      }

      // Flatten attributes before setting them
      const flatAttributes = DtUtils.flattenProperties(attributes)

      // The variant that carries the platform's diagnosis (which class, which element, why) on failure
      const { success, errorMessage } = await this.dtClass.setInstantiationAttributesWithStaleCount({
        componentId: elementId,
        classId,
        attributes: flatAttributes
      })

      if (!success) {
        // A failed attribute write is silent partial data loss — route to errors so
        // `success` reflects it (the class-instantiation attributes did not persist).
        this.errors.push({
          step: 'set_element_attributes',
          elementName: labelOf(elementName, elementId),
          elementId,
          error: `Failed to set the answers of ${quotedLabel(elementName, elementId)} for class ${classId}${errorMessage ? `: ${errorMessage}` : ''}`
        })
      }

    } catch (e) {
      this.errors.push({
        step: 'set_element_attributes',
        elementName: labelOf(elementName, elementId),
        elementId,
        error: `Failed to set the answers of ${quotedLabel(elementName, elementId)} for class ${classId}: ${(e as Error).message}`
      })
    }
  }
}
