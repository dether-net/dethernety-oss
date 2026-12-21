import { DtUtils } from '../dt-utils/dt-utils.js'
import { gql } from 'graphql-tag'
import * as Apollo from '@apollo/client'
import {
  Model,
  ComponentData,
  BoundaryData,
  DataFlowData,
  DataItem,
  Module,
  Class,
  Control,
  type ReconcileResult,
} from '../interfaces/core-types-interface.js'
import { writeProtectionFactsFromFile } from '../dt-link-values/protection-facts-writes.js'
import { DtModel } from '../dt-model/dt-model.js'
import { DtClass } from '../dt-class/dt-class.js'
import { DtComponent } from '../dt-component/dt-component.js'
import { DtBoundary } from '../dt-boundary/dt-boundary.js'
import { prepareConduitsForWrite } from '../dt-boundary/boundary-zoning-utils.js'
import { DtDataflow } from '../dt-dataflow/dt-dataflow.js'
import { DtDataItem } from '../dt-dataitem/dt-dataitem.js'
import { DtModule } from '../dt-module/dt-module.js'
import { ClassResolver, ResolvableClassKind } from '../dt-class/class-resolver.js'
import { DtControl } from '../dt-control/dt-control.js'
import { ControlOwner, ControlResolver, UnresolvedControl, describeControlOwner, describeUnresolvedControl } from '../dt-control/control-resolver.js'
import { validateMonolithicModel } from '../schemas/model.schema.js'
import { StrictControlResolver, type ControlErrorFields, type ControlResolution, type ResolvedControl } from '../dt-control-resolution/dt-control-resolution.js'
import { DtLinkValues } from '../dt-link-values/dt-link-values.js'
import { recordWrittenLinks, writeLinkValuesFromFile, type LinkValuesCounts } from '../dt-link-values/link-values-from-file.js'

// Attribute writes run this many at a time once every element exists (see attributeWrites).
const ATTRIBUTE_WRITE_CONCURRENCY = 4

export interface ImportProgress {
  currentStep: number
  totalSteps: number
  stepName: string
  percentage: number
}

export interface ImportError extends ControlErrorFields {
  step: string
  elementName?: string
  elementId?: string
  error: string
  details?: any
}

export interface ImportResult {
  success: boolean
  /**
   * Snapshot of the reference-ID → server-ID mapping, captured inside the import
   * mutex before it releases. Present on the completed-import result (success or
   * partial); absent on early validation/terminal-failure returns. Consumers must
   * use this rather than reaching into DtImport's live private map, which a queued
   * concurrent import clears.
   */
  idMapping?: Map<string, string>
  model?: Model
  errors: ImportError[]
  warnings: string[]
  progress: ImportProgress
  /**
   * Strict control resolution only, on a successful import: the controls linked to each element
   * (by ref: '@model', the element id as the input holds it, or `<group>[<n>]`), in list order, with
   * the catalog name as linked. An element whose controls key is absent has no entry.
   */
  resolvedControls?: Record<string, ResolvedControl[]>
  /** Control references that were not attached: no control or several matched, or the catalog could not be fetched; a warning names each. */
  unresolvedControls?: UnresolvedControl[]
  /**
   * What became of the values on holder links the file carried; present whenever it carried any. Unsent links are
   * also an error, so `success` is false; refused links, and dropped or skipped values, are warnings.
   */
  linkValues?: LinkValuesCounts
  /** What the reconcile of the model's held-data findings did after the import; absent when it failed (a warning says so). */
  reconcile?: ReconcileResult
}

export interface ImportOptions {
  folderId?: string
  onProgress?: (progress: ImportProgress) => void
  /**
   * 'strict' links a control only by its id, or by a name exactly one catalog control has, and
   * refuses the import before anything is created when any reference does not resolve. The default,
   * 'lenient', also takes the one control whose name matches ignoring case and surrounding spaces, and
   * attaches nothing for a reference no control or several controls match: it is listed in
   * unresolvedControls, with a warning.
   */
  controlResolution?: ControlResolution
  /**
   * Called once, after every check this import runs and right before its first write. A message
   * returned refuses the import with nothing written (one error, step `before_first_write`).
   */
  beforeFirstWrite?: () => Promise<string | undefined>
}

export class DtImport {
  private dtUtils: DtUtils
  private apolloClient: Apollo.ApolloClient
  private dtModel: DtModel
  private dtClass: DtClass
  private dtComponent: DtComponent
  private dtBoundary: DtBoundary
  private dtDataflow: DtDataflow
  private dtDataitem: DtDataItem
  private dtModule: DtModule
  private dtControl: DtControl
  private dtLinkValues: DtLinkValues

  // Internal state for import process
  private idMapping: Map<string, string> = new Map()
  // Holder server id to the data item server ids its association write linked, as the platform returned them: the
  // links whose values the file may set.
  private writtenLinks: Map<string, Set<string>> = new Map()
  private linkValues: LinkValuesCounts | undefined
  private reconcile: ReconcileResult | undefined
  // Create-time parent (originalElementId -> parent server id): the boundary a node was
  // actually created under, so later update passes derive parentNode from the creation
  // structure instead of trusting the file's per-element `parentBoundary.id` (which a
  // crafted/omitted parent could use to re-parent a nested node).
  private elementParent: Map<string, string> = new Map()
  // Per-import catalog memo: the module and control catalogs are fetched once and reused
  // for the whole run (both are `network-only` and return the entire catalog — resolving
  // each element against a fresh fetch is the per-element DoS this replaces). Each resolver
  // fetches once; a catalog that failed stays empty for the whole import (a down catalog is
  // down for the whole import — retrying per element is the pathology, not the fix).
  private classResolver = new ClassResolver(() => this.dtModule.getModules())
  // Set for a strict import, once its preflight resolved every controls list.
  private strict: StrictControlResolver | null = null
  private controlResolver = new ControlResolver((folderId) => this.dtControl.getControls({ folderId }))
  private unresolvedControls: UnresolvedControl[] = []
  private errors: ImportError[] = []
  private warnings: string[] = []
  // Attribute writes queued while the elements are created. Each write also evaluates the element's class, and the
  // platform holds every write for a short debounce, so they run a few at a time once all elements exist rather than
  // one by one as each element is created.
  private attributeWrites: Array<() => Promise<void>> = []
  private currentModelId: string = ''
  private defaultBoundaryId: string = ''
  private pendingControlAssociations: Array<{elementId: string, controls: any[], elementType: 'component' | 'boundary' | 'dataflow'}> = [] // kept for backwards compat; no longer used
  private progress: ImportProgress = {
    currentStep: 0,
    totalSteps: 8,
    stepName: 'Initializing',
    percentage: 0
  }
  private onProgress?: (progress: ImportProgress) => void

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

  /**
   * Import a model from JSON data
   * @param jsonData - The exported model data
   * @param options - Import options
   * @returns Promise with import result
   */
  importModel = async (jsonData: any, options: ImportOptions = {}): Promise<ImportResult> => {
    // Constant key (not `importModel_${Date.now()}`, which minted a fresh key per call and
    // so never serialized): two concurrent imports on one DtImport share instance state
    // (idMapping/elementParent/caches/errors/currentModelId), so they must run one at a time.
    const mutexKey = 'importModel'
    return this.dtUtils.withMutex(mutexKey, async () => {
      try {
        // Reset state
        this.idMapping.clear()
        this.elementParent.clear()
        this.writtenLinks = new Map()
        this.linkValues = undefined
        this.reconcile = undefined
        this.classResolver = new ClassResolver(() => this.dtModule.getModules())
        this.strict = null
        this.controlResolver = new ControlResolver((folderId) => this.dtControl.getControls({ folderId }))
        this.unresolvedControls = []
        this.errors = []
        this.warnings = []
        this.attributeWrites = []
        this.currentModelId = ''
        this.defaultBoundaryId = ''
        this.progress = {
          currentStep: 0,
          totalSteps: 8,
          stepName: 'Initializing',
          percentage: 0
        }
        this.onProgress = options.onProgress

        this.updateProgress(1, 'Validating import data')

        // Step 1: Validate JSON structure
        const validationResult = this.validateImportData(jsonData)
        if (!validationResult.valid) {
          return {
            success: false,
            errors: [{ step: 'validation', error: validationResult.error || 'Invalid import data format' }],
            warnings: [],
            progress: this.progress
          }
        }

        // Strict resolution reports by element id, so the ids must be unique before anything else.
        if (options.controlResolution === 'strict') {
          const idErrors = StrictControlResolver.validate(jsonData)
          if (idErrors.length > 0) {
            return { success: false, errors: idErrors, warnings: [], progress: this.progress }
          }
        }

        // Type gate: reject scalar shapes that would fail GraphQL coercion mid-import
        // (a bad `type`/position) BEFORE any mutation, so a bad file can't leave a partial model.
        const typeErrors = this.validateElementTypes(jsonData)
        if (typeErrors.length > 0) {
          return {
            success: false,
            errors: typeErrors.map(error => ({ step: 'validation', error })),
            warnings: [],
            progress: this.progress
          }
        }

        // Structural validation (the repaired schema validator): duplicate ids,
        // dangling flow endpoints, component type enum — errors abort before any
        // mutation; warnings (e.g. orphaned data-item refs) surface but don't block.
        // Both entry paths land here (the split path passes splitToMonolithic output).
        const structural = validateMonolithicModel(jsonData)
        this.warnings.push(...structural.warnings.map(w => w.message))
        if (!structural.valid) {
          return {
            success: false,
            errors: structural.errors.map(e => ({ step: 'validation', error: e.message })),
            warnings: this.warnings,
            progress: this.progress
          }
        }

        // Strict: every controls list resolves against one catalog snapshot before the model exists.
        if (options.controlResolution === 'strict') {
          const prepared = await StrictControlResolver.prepare(jsonData, this.dtControl)
          if ('errors' in prepared) {
            return { success: false, errors: prepared.errors, warnings: this.warnings, progress: this.progress }
          }
          this.strict = prepared.resolver
          this.warnings.push(...prepared.warnings)
        }

        const held = await options.beforeFirstWrite?.()
        if (held !== undefined) {
          return { success: false, errors: [{ step: 'before_first_write', error: held }], warnings: this.warnings, progress: this.progress }
        }

        this.updateProgress(2, 'Creating model')

        // Step 2: Create the new model
        const createdModel = await this.createModel(jsonData, options.folderId)
        if (!createdModel) {
          return {
            success: false,
            errors: this.errors,
            warnings: this.warnings,
            progress: this.progress
          }
        }
        
        // Store the created model ID for later use
        this.currentModelId = createdModel.id

        this.updateProgress(3, 'Setting up default boundary')

        // Step 3: Setup default boundary
        await this.setupDefaultBoundary(jsonData.defaultBoundary, createdModel.id)

        this.updateProgress(4, 'Creating data items')

        // Step 4: Create data items FIRST (before boundaries/components so they can be referenced)
        if (jsonData.dataItems && Array.isArray(jsonData.dataItems)) {
          await this.createDataItems(jsonData.dataItems, createdModel.id, jsonData)
        }

        this.updateProgress(5, 'Creating boundaries and components')

        // Step 5: Create boundaries and components recursively
        if (jsonData.defaultBoundary) {
          const defaultBoundaryId = this.idMapping.get(jsonData.defaultBoundary.id)
          if (defaultBoundaryId) {
            await this.processHierarchy(jsonData.defaultBoundary, defaultBoundaryId)
          }
        }

        this.updateProgress(6, 'Creating data flows')

        // Step 6: Create data flows
        if (jsonData.dataFlows && Array.isArray(jsonData.dataFlows)) {
          await this.createDataFlows(jsonData.dataFlows)
        }

        // The attribute writes queued while creating data items, boundaries, components and data flows
        await DtUtils.runWithConcurrency(this.attributeWrites, ATTRIBUTE_WRITE_CONCURRENCY)
        this.attributeWrites = []

        // The protection facts, while no holding exists yet, so the platform's reconcile after each write has little
        // to do; the one after the link values does the rest. Not a numbered step.
        await this.writeProtectionFacts(jsonData)

        this.updateProgress(7, 'Associating data items with elements')

        // Step 7: Associate data items with their elements (now that all elements exist)
        if (jsonData.dataItems && Array.isArray(jsonData.dataItems)) {
          await this.associateDataItemsWithElements(jsonData)
        }

        this.updateProgress(8, 'Associating controls')

        // Step 7: Associate controls with elements (after all elements are created)
        await this.processControlAssociations()

        // Conduits LAST — after every boundary exists and is id-mapped (peers are often created later
        // in the hierarchy walk) AND after controls are set (this pass leaves controls untouched, but
        // must not run before them). Not a distinct progress step to avoid renumbering totalSteps.
        await this.associateConduitsWithBoundaries(jsonData)

        // The values on holder links last, once every link they sit on has been written. Not a numbered step either.
        await this.writeLinkValues(jsonData)

        // Then the model's held-data findings, from everything this import wrote. A failure is a warning: the
        // platform's sweep, or the next reconcile, repairs it.
        await this.reconcileHeldFindings()

        this.updateProgress(8, 'Import completed')

        return {
          success: this.errors.length === 0,
          model: createdModel,
          errors: this.errors,
          warnings: this.warnings,
          progress: this.progress,
          unresolvedControls: this.unresolvedControls,
          // Snapshot taken INSIDE the mutexed body: a queued second import's first act
          // is this.idMapping.clear(), so any post-await read of the live private Map
          // (as DtImportSplit.buildIdMapping used to do) races it. The copy is immutable
          // once returned.
          idMapping: new Map(this.idMapping),
          ...(this.linkValues ? { linkValues: this.linkValues } : {}),
          ...(this.reconcile ? { reconcile: this.reconcile } : {}),
          ...(this.strict && this.errors.length === 0 ? { resolvedControls: this.strict.resolved() } : {})
        }

      } catch (error) {
        this.dtUtils.handleError({ action: 'importModel', error })
        // Rollback on terminal failure: an exception aborted the import mid-way. If a model
        // was already created, delete it (best-effort) so the hard failure doesn't leave an
        // orphaned half-built model. Scoped to the model THIS import just created — never
        // pre-existing data. A delete failure is a warning, not a rethrow. Soft per-element
        // errors (accumulated in this.errors without throwing) keep partial-success semantics
        // and do NOT trigger rollback.
        if (this.currentModelId) {
          try {
            await this.dtModel.deleteModel({ modelId: this.currentModelId })
          } catch (rollbackError) {
            this.warnings.push(`Rollback failed — partial model ${this.currentModelId} may remain: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`)
          }
        }
        return {
          success: false,
          errors: [{ step: 'general', error: error instanceof Error ? error.message : 'Unknown error occurred' }],
          warnings: this.warnings,
          progress: this.progress
        }
      }
    })
  }

  private updateProgress = (step: number, stepName: string) => {
    this.progress = {
      currentStep: step,
      totalSteps: 8,
      stepName,
      percentage: Math.round((step / 8) * 100)
    }
    
    if (this.onProgress) {
      this.onProgress(this.progress)
    }
  }

  private validateImportData = (jsonData: any): { valid: boolean, error?: string } => {
    if (!jsonData || typeof jsonData !== 'object') {
      return { valid: false, error: 'Invalid JSON data' }
    }

    if (!jsonData.name || typeof jsonData.name !== 'string') {
      return { valid: false, error: 'Missing or invalid model name' }
    }

    if (!jsonData.defaultBoundary || typeof jsonData.defaultBoundary !== 'object') {
      return { valid: false, error: 'Missing or invalid default boundary' }
    }

    if (!jsonData.defaultBoundary.id || typeof jsonData.defaultBoundary.id !== 'string') {
      return { valid: false, error: 'Missing or invalid default boundary ID' }
    }

    return { valid: true }
  }

  // Lightweight up-front type gate: reject the scalar shapes that would fail GraphQL
  // coercion mid-import (e.g. positionX:"12", type:123) BEFORE any mutation, so a bad file
  // can't leave a partial model. Kept as a cheap pre-gate for arbitrary junk shapes; the
  // richer structural validator (validateMonolithicModel — duplicate ids, flow endpoints,
  // type enum) is now wired right after it in importModel.
  // Absent/null fields are allowed (they default); 0 is a valid position (never false-positive).
  private validateElementTypes = (jsonData: any): string[] => {
    const errors: string[] = []
    // Reject non-numbers AND non-finite numbers: Infinity is truthy, so it survives the
    // `|| default` fallbacks at create time and reaches GraphQL as an invalid coordinate.
    const badNumber = (v: any) => v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v))
    const badString = (v: any) => v !== undefined && v !== null && typeof v !== 'string'
    const numericFields = ['positionX', 'positionY', 'dimensionsWidth', 'dimensionsHeight', 'dimensionsMinWidth', 'dimensionsMinHeight']

    const checkElement = (el: any, kind: string) => {
      if (!el || typeof el !== 'object') return
      const label = el.name || el.id || '<unnamed>'
      for (const f of numericFields) {
        if (badNumber(el[f])) errors.push(`${kind} "${label}": ${f} must be a number, got ${typeof el[f]}`)
      }
      if (badString(el.type)) errors.push(`${kind} "${label}": type must be a string, got ${typeof el.type}`)
    }

    const walkBoundary = (boundary: any) => {
      if (!boundary || typeof boundary !== 'object') return
      checkElement(boundary, 'Boundary')
      if (Array.isArray(boundary.components)) {
        for (const c of boundary.components) checkElement(c, 'Component')
      }
      if (Array.isArray(boundary.boundaries)) {
        for (const b of boundary.boundaries) walkBoundary(b)
      }
    }

    walkBoundary(jsonData.defaultBoundary)
    if (Array.isArray(jsonData.dataFlows)) {
      for (const df of jsonData.dataFlows) checkElement(df, 'DataFlow')
    }
    if (Array.isArray(jsonData.dataItems)) {
      for (const di of jsonData.dataItems) checkElement(di, 'DataItem')
    }
    return errors
  }

  private createModel = async (jsonData: any, folderId?: string): Promise<Model | null> => {
    try {
      // Resolve module IDs
      const moduleIds = await this.resolveModuleIds(jsonData.modules || [])
      
      // If no modules found, try to get default module
      if (moduleIds.length === 0) {
        const modules = await this.getCachedModules()
        if (modules.length > 0) {
          moduleIds.push(modules[0].id)
          this.warnings.push('No matching modules found, using default module')
        }
      }

      // Resolve model-level controls (by id/name) so they are restored at create
      // time — the export→manifest→import round-trip carries them on jsonData.controls.
      const strictControls = this.strict ? this.strict.resolve(jsonData, jsonData.controls) : null
      const modelControlIds = strictControls
        ? strictControls.map(c => c.id)
        : jsonData.controls
          ? await this.resolveControls(jsonData.controls, { kind: 'MODEL', name: jsonData.name })
          : []

      const model = await this.dtModel.createModel({
        name: jsonData.name,
        description: jsonData.description || '',
        modules: moduleIds,
        folderId: folderId || undefined,
        // Asset-context scope (grouped local shape; builder sets present fields).
        scope: jsonData.scope,
        controls: modelControlIds
      })

      if (model) {
        if (this.strict && strictControls && jsonData.controls !== undefined) this.strict.record(jsonData, strictControls)
        return model
      } else {
        this.errors.push({ step: 'model_creation', error: 'Failed to create model' })
        return null
      }
    } catch (error) {
      this.errors.push({ 
        step: 'model_creation', 
        error: error instanceof Error ? error.message : 'Unknown error creating model' 
      })
      return null
    }
  }

  // The module catalog, fetched once per import (see ClassResolver): getModules() is `network-only` and returns
  // every class of every module, so a fetch per element is the perf-cliff this avoids.
  private getCachedModules = (): Promise<Module[]> => this.classResolver.catalog()

  private resolveModuleIds = async (modules: any[]): Promise<string[]> => {
    const moduleIds: string[] = []
    const availableModules = await this.getCachedModules()

    for (const moduleData of modules) {
      // Priority 1: Match by ID
      if (moduleData.id) {
        const existingModule = availableModules.find(m => m.id === moduleData.id)
        if (existingModule) {
          moduleIds.push(existingModule.id)
          continue
        }
      }

      // Priority 2: Match by name
      if (moduleData.name) {
        const existingModule = availableModules.find(m => m.name === moduleData.name)
        if (existingModule) {
          moduleIds.push(existingModule.id)
          continue
        }
      }

      this.warnings.push(`Could not find module: ${moduleData.name || moduleData.id || 'unnamed'}`)
    }

    return moduleIds
  }

  private setupDefaultBoundary = async (boundaryData: any, modelId: string): Promise<void> => {
    try {
      // Get the default boundary created with the model
      const modelData = await this.dtModel.dumpModelData({ modelId })
      if (!modelData || !modelData.defaultBoundary) {
        this.errors.push({ step: 'default_boundary_setup', error: 'No default boundary found in created model' })
        return
      }

      const defaultBoundaryId = modelData.defaultBoundary.id
      this.defaultBoundaryId = defaultBoundaryId
      this.idMapping.set(boundaryData.id, defaultBoundaryId)

      // Update the default boundary with imported data
      const updatedNode = {
        id: defaultBoundaryId,
        type: 'BOUNDARY',
        data: {
          label: boundaryData.name,
          description: boundaryData.description || '',
          controls: [],
          dataItems: [],
          minWidth: boundaryData.dimensionsMinWidth || 200,
          minHeight: boundaryData.dimensionsMinHeight || 150,
          zone: boundaryData.zone,
          domains: boundaryData.domains,
          planes: boundaryData.planes
        },
        position: {
          x: boundaryData.positionX || 0,
          y: boundaryData.positionY || 0
        },
        width: boundaryData.dimensionsWidth || 800,
        height: boundaryData.dimensionsHeight || 600,
        parentNode: undefined // Default boundary has no parent
      }
      
      await this.dtBoundary.updateBoundaryNode({
        updatedNode,
        defaultBoundaryId
      })

      // Set class and attributes for default boundary if available
      if (boundaryData.classData) {
        const classId = await this.resolveBoundaryClass(boundaryData.classData)
        if (classId) {
          try {
            // First set the class
            const bindingResult = await this.dtClass.changeElementBinding({
              elementId: defaultBoundaryId,
              target: { kind: 'CLASS', classIds: [classId] }
            })
            const success = !bindingResult.errorCode
            if (success) {
              // Then set attributes if available
              if (boundaryData.attributes) {
                await this.dtClass.setInstantiationAttributes({
                  componentId: defaultBoundaryId,
                  classId,
                  attributes: boundaryData.attributes
                })
              }
            } else {
              this.warnings.push(`Failed to set class for default boundary`)
            }
          } catch (error) {
            this.warnings.push(`Could not set class for default boundary: ${error}`)
          }
        }
      }

      // Set controls if available
      await this.setElementControls(defaultBoundaryId, boundaryData.controls || [], boundaryData, { kind: 'BOUNDARY', id: boundaryData.id, name: boundaryData.name })

      // Handle represented model if present
      if (boundaryData.representedModel?.id) {
        try {
          const representedModel = await this.dtModel.getModel({ modelId: boundaryData.representedModel.id })
          if (representedModel) {
            const bindingResult = await this.dtClass.changeElementBinding({
              elementId: defaultBoundaryId,
              target: { kind: 'REPRESENTED_MODEL', modelId: boundaryData.representedModel.id }
            })
            const success = !bindingResult.errorCode
            if (!success) {
              this.warnings.push(`Failed to set represented model for default boundary`)
            }
          } else {
            this.warnings.push(`Represented model ${boundaryData.representedModel.id} not found for default boundary`)
          }
        } catch (error) {
          this.warnings.push(`Could not set represented model for default boundary: ${error}`)
        }
      }

    } catch (error) {
      this.errors.push({
        step: 'default_boundary_setup',
        error: error instanceof Error ? error.message : 'Unknown error setting up default boundary'
      })
    }
  }

  private processHierarchy = async (element: any, parentBoundaryId: string): Promise<void> => {
    // Process child components
    if (element.components && Array.isArray(element.components)) {
      for (const component of element.components) {
        await this.createComponent(component, parentBoundaryId)
      }
    }

    // Process child boundaries
    if (element.boundaries && Array.isArray(element.boundaries)) {
      for (const boundary of element.boundaries) {
        const newBoundaryId = await this.createBoundary(boundary, parentBoundaryId)
        if (newBoundaryId) {
          await this.processHierarchy(boundary, newBoundaryId)
        }
      }
    }
  }

  private createComponent = async (componentData: any, parentBoundaryId: string): Promise<string | null> => {
    try {
      // Create a ModelNode structure
      const newNode = {
        id: `temp-${Math.random().toString(36).substring(2, 11)}`,
        type: componentData.type,
        position: {
          x: componentData.positionX || 0,
          y: componentData.positionY || 0,
        },
        data: {
          label: componentData.name,
          description: componentData.description || '',
          controls: [],
          dataItems: [],
          // Lifted crown-jewel flag → carried into ADD_COMPONENT (set when true).
          // Later control/data-item association updates omit it (no-clobber).
          crownJewel: componentData.crownJewel === true,
        },
        parentNode: parentBoundaryId,
      }

      const classId = await this.resolveComponentClass(componentData.classData)

      // Create component with class assigned at creation time
      // This ensures the IS_INSTANCE_OF relationship is properly established
      // (required by setInstantiationAttributes on the backend)
      const newComponent = await this.dtComponent.createComponentNode({
        newNode,
        classId: classId || '',
        defaultBoundaryId: parentBoundaryId
      })

      if (!newComponent) {
        this.errors.push({
          step: 'component_creation',
          elementName: componentData.name,
          error: 'Failed to create component'
        })
        return null
      }

      this.idMapping.set(componentData.id, newComponent.id)
      // Authoritative parent = the boundary this node was actually created under.
      this.elementParent.set(componentData.id, parentBoundaryId)

      // Queue the attribute write (the class was assigned at creation). Sent even with no answers: the write also
      // evaluates the class, which is what gives the element its exposures
      if (classId) {
        this.attributeWrites.push(async () => {
          try {
            await this.dtClass.setInstantiationAttributes({
              componentId: newComponent.id,
              classId,
              attributes: componentData.attributes ?? {}
            })
          } catch (error) {
            this.warnings.push(`Could not set attributes for component ${componentData.name}: ${error}`)
          }
        })
      }

      // Set controls directly (same pattern as boundaries and dataflows)
      await this.setElementControlsDirect(newComponent.id, componentData.controls || [], componentData, 'component', {
        type: componentData.type,
        name: componentData.name,
        description: componentData.description,
        positionX: componentData.positionX,
        positionY: componentData.positionY,
        parentBoundaryId: parentBoundaryId
      }, { kind: 'COMPONENT', id: componentData.id, name: componentData.name })

      // Handle represented model if present
      if (componentData.representedModel?.id) {
        try {
          const representedModel = await this.dtModel.getModel({ modelId: componentData.representedModel.id })
          if (representedModel) {
            const bindingResult = await this.dtClass.changeElementBinding({
              elementId: newComponent.id,
              target: { kind: 'REPRESENTED_MODEL', modelId: componentData.representedModel.id }
            })
            const success = !bindingResult.errorCode
            if (!success) {
              this.warnings.push(`Failed to set represented model for component ${componentData.name}`)
            }
          } else {
            this.warnings.push(`Represented model ${componentData.representedModel.id} not found for component ${componentData.name}`)
          }
        } catch (error) {
          this.warnings.push(`Could not set represented model for component ${componentData.name}: ${error}`)
        }
      }

      return newComponent.id

    } catch (error) {
      this.errors.push({
        step: 'component_creation',
        elementName: componentData.name,
        error: error instanceof Error ? error.message : 'Unknown error creating component'
      })
      return null
    }
  }

  private createBoundary = async (boundaryData: any, parentBoundaryId: string): Promise<string | null> => {
    try {
      // Create a ModelNode structure
      const newNode = {
        id: `temp-${Math.random().toString(36).substring(2, 11)}`,
        type: 'BOUNDARY',
        position: {
          x: boundaryData.positionX || 0,
          y: boundaryData.positionY || 0,
        },
        data: {
          label: boundaryData.name,
          description: boundaryData.description || '',
          controls: [],
          dataItems: [],
          minWidth: boundaryData.dimensionsMinWidth || 200,
          minHeight: boundaryData.dimensionsMinHeight || 150,
        },
        width: boundaryData.dimensionsWidth || 400,
        height: boundaryData.dimensionsHeight || 300,
        parentNode: parentBoundaryId,
      }

      const classId = await this.resolveBoundaryClass(boundaryData.classData)

      // Create boundary with class assigned at creation time
      const newBoundary = await this.dtBoundary.createBoundaryNode({
        newNode,
        classId: classId || '',
        defaultBoundaryId: parentBoundaryId
      })

      if (!newBoundary) {
        this.errors.push({
          step: 'boundary_creation',
          elementName: boundaryData.name,
          error: 'Failed to create boundary'
        })
        return null
      }

      this.idMapping.set(boundaryData.id, newBoundary.id)
      // Authoritative parent = the boundary this boundary was actually created under.
      this.elementParent.set(boundaryData.id, parentBoundaryId)

      // Persist zoning — createBoundaryNode (ADD_BOUNDARY) has no zoning input, so follow up with an
      // update when the boundary declares any. Reuse the create node shape (label/position/size are written
      // unconditionally) with the real id; parentNode is cleared so no redundant parent op fires (the parent
      // was bound at create). Guarded so a zoneless boundary incurs no extra mutation.
      if (
        boundaryData.zone !== undefined ||
        boundaryData.domains !== undefined ||
        boundaryData.planes !== undefined
      ) {
        await this.dtBoundary.updateBoundaryNode({
          updatedNode: {
            ...newNode,
            id: newBoundary.id,
            parentNode: undefined,
            data: {
              ...newNode.data,
              zone: boundaryData.zone,
              domains: boundaryData.domains,
              planes: boundaryData.planes
            }
          },
          defaultBoundaryId: this.defaultBoundaryId
        })
      }

      // Queue the attribute write (the class was assigned at creation). Sent even with no answers: the write also
      // evaluates the class, which is what gives the element its exposures
      if (classId) {
        this.attributeWrites.push(async () => {
          try {
            await this.dtClass.setInstantiationAttributes({
              componentId: newBoundary.id,
              classId,
              attributes: boundaryData.attributes ?? {}
            })
          } catch (error) {
            this.warnings.push(`Could not set attributes for boundary ${boundaryData.name}: ${error}`)
          }
        })
      }

      // Set controls
      await this.setElementControlsDirect(newBoundary.id, boundaryData.controls || [], boundaryData, 'boundary', {
        type: 'TRUST_BOUNDARY',
        name: boundaryData.name,
        description: boundaryData.description,
        positionX: boundaryData.positionX,
        positionY: boundaryData.positionY,
        width: boundaryData.dimensionsWidth,
        height: boundaryData.dimensionsHeight,
        parentBoundaryId: parentBoundaryId
      }, { kind: 'BOUNDARY', id: boundaryData.id, name: boundaryData.name })

      // Handle represented model if present
      if (boundaryData.representedModel?.id) {
        try {
          const representedModel = await this.dtModel.getModel({ modelId: boundaryData.representedModel.id })
          if (representedModel) {
            const bindingResult = await this.dtClass.changeElementBinding({
              elementId: newBoundary.id,
              target: { kind: 'REPRESENTED_MODEL', modelId: boundaryData.representedModel.id }
            })
            const success = !bindingResult.errorCode
            if (!success) {
              this.warnings.push(`Failed to set represented model for boundary ${boundaryData.name}`)
            }
          } else {
            this.warnings.push(`Represented model ${boundaryData.representedModel.id} not found for boundary ${boundaryData.name}`)
          }
        } catch (error) {
          this.warnings.push(`Could not set represented model for boundary ${boundaryData.name}: ${error}`)
        }
      }

      return newBoundary.id

    } catch (error) {
      this.errors.push({
        step: 'boundary_creation',
        elementName: boundaryData.name,
        error: error instanceof Error ? error.message : 'Unknown error creating boundary'
      })
      return null
    }
  }

  private createDataFlows = async (dataFlows: any[]): Promise<void> => {
    for (const dataFlowData of dataFlows) {
      try {
        const sourceId = this.idMapping.get(dataFlowData.source.id)
        const targetId = this.idMapping.get(dataFlowData.target.id)

        if (!sourceId || !targetId) {
          this.warnings.push(`Could not map source or target for data flow ${dataFlowData.name}`)
          continue
        }

        // Create a ModelEdge structure
        const newEdge = {
          id: `temp-${Math.random().toString(36).substring(2, 11)}`,
          source: sourceId,
          target: targetId,
          sourceHandle: dataFlowData.sourceHandle,
          targetHandle: dataFlowData.targetHandle,
          label: dataFlowData.name,
          data: {
            description: dataFlowData.description || '',
            controls: [],
            dataItems: [],
          },
          markerEnd: 'arrowclosed',
        }

        const classId = await this.resolveDataFlowClass(dataFlowData.classData)

        // Create data flow with class assigned at creation time
        const newDataFlow = await this.dtDataflow.createDataFlow({
          newEdge,
          classId: classId || ''
        })

        if (!newDataFlow) {
          this.errors.push({
            step: 'dataflow_creation',
            elementName: dataFlowData.name,
            error: 'Failed to create data flow'
          })
          continue
        }

        this.idMapping.set(dataFlowData.id, newDataFlow.id)

        // Queue the attribute write (the class was assigned at creation). Sent even with no answers: the write also
        // evaluates the class, which is what gives the element its exposures
        if (classId) {
          this.attributeWrites.push(async () => {
            try {
              await this.dtClass.setInstantiationAttributes({
                componentId: newDataFlow.id,
                classId,
                attributes: dataFlowData.attributes ?? {}
              })
            } catch (error) {
              this.warnings.push(`Could not set attributes for data flow ${dataFlowData.name}: ${error}`)
            }
          })
        }

        // Set controls
        await this.setElementControlsDirect(newDataFlow.id, dataFlowData.controls || [], dataFlowData, 'dataflow', {
          name: dataFlowData.name,
          description: dataFlowData.description,
          sourceId: newEdge.source,
          targetId: newEdge.target
        }, { kind: 'DATA_FLOW', id: dataFlowData.id, name: dataFlowData.name })

      } catch (error) {
        this.errors.push({
          step: 'dataflow_creation',
          elementName: dataFlowData.name,
          error: error instanceof Error ? error.message : 'Unknown error creating data flow'
        })
      }
    }
  }

  private createDataItems = async (dataItems: any[], modelId: string, _importData: any): Promise<void> => {
    for (const dataItemData of dataItems) {
      try {
        const classId = await this.resolveDataClass(dataItemData.classData)

        // Create the data item with the model as the primary element
        // Data items are created BEFORE boundaries/components, so we use model as initial element
        // The actual associations will be made when elements are created (they reference data items)
        // Controls are resolved against the catalogue and applied at create, as the model's own are. A strict import
        // links them from its preflight snapshot, as it does every element's.
        const strictControls = this.strict && dataItemData.controls !== undefined
          ? this.strict.resolve(dataItemData, dataItemData.controls)
          : null
        const controlIds = strictControls
          ? strictControls.map(c => c.id)
          : Array.isArray(dataItemData.controls) && dataItemData.controls.length > 0
            ? await this.resolveControls(dataItemData.controls, { kind: 'DATA', id: dataItemData.id, name: dataItemData.name })
            : []

        const newDataItem = await this.dtDataitem.createDataItem({
          name: dataItemData.name,
          description: dataItemData.description || '',
          // No holder at create: the holders are linked in the association pass.
          classId: classId || null,
          modelId: modelId,
          // Asset-context (set present fields on create). Local snake `regulatory_flags`.
          sensitivity: dataItemData.sensitivity,
          regulatoryFlags: dataItemData.regulatory_flags,
          origin: dataItemData.origin,
          isCredential: dataItemData.is_credential,
          controls: controlIds
        })

        if (!newDataItem) {
          this.errors.push({
            step: 'dataitem_creation',
            elementName: dataItemData.name,
            error: 'Failed to create data item'
          })
          continue
        }

        if (this.strict && strictControls) this.strict.record(dataItemData, strictControls)
        this.idMapping.set(dataItemData.id, newDataItem.id)

        // Queue the attribute write, even with no answers: the write also evaluates the class
        if (classId) {
          this.attributeWrites.push(async () => {
            try {
              await this.dtClass.setInstantiationAttributes({
                componentId: newDataItem.id,
                classId,
                attributes: dataItemData.attributes ?? {}
              })
            } catch (error) {
              this.warnings.push(`Could not set attributes for data item ${dataItemData.name}: ${error}`)
            }
          })
        }

      } catch (error) {
        this.errors.push({
          step: 'dataitem_creation',
          elementName: dataItemData.name,
          error: error instanceof Error ? error.message : 'Unknown error creating data item'
        })
      }
    }
    // Note: Data item associations with elements are handled when elements are created
    // because data items are now created BEFORE boundaries/components
  }

  private associateDataItemsWithElements = async (importData: any): Promise<void> => {
    // Process default boundary and its hierarchy
    if (importData.defaultBoundary) {
      await this.processElementForDataItemAssociation(importData.defaultBoundary)
    }

    // Process data flows
    if (importData.dataFlows && Array.isArray(importData.dataFlows)) {
      for (const dataFlow of importData.dataFlows) {
        // Check both dataItemIds (old format) and dataItems (new format)
        const dataItemIds = dataFlow.dataItemIds || dataFlow.dataItems?.map((di: any) => di.id) || []
        if (Array.isArray(dataItemIds) && dataItemIds.length > 0) {
          const newDataFlowId = this.idMapping.get(dataFlow.id)
          if (newDataFlowId) {
            const mappedDataItemIds = dataItemIds
              .map((id: string) => this.idMapping.get(id))
              .filter((id: string | undefined) => id !== undefined)
            
            if (mappedDataItemIds.length > 0) {
              try {
                // Get the current data flow to preserve existing data
                const sourceId = this.idMapping.get(dataFlow.source?.id) || ''
                const targetId = this.idMapping.get(dataFlow.target?.id) || ''
                
                // Create a minimal edge structure for update - just what's needed
                const currentEdge = {
                  id: newDataFlowId,
                  source: sourceId,
                  target: targetId,
                  sourceHandle: dataFlow.sourceHandle,
                  targetHandle: dataFlow.targetHandle,
                  label: dataFlow.name,
                  data: {
                    description: dataFlow.description || '',
                    // Controls were set at create time — OMIT the key so the builder
                    // preserves them (an explicit [] would disconnect-all).
                    dataItems: [], // Start with empty, will be updated
                  },
                  markerEnd: 'arrowclosed',
                }

                // The updates to apply
                const updates = {
                  data: {
                    dataItems: mappedDataItemIds,
                  }
                }

                await this.dtDataflow.updateDataFlow({
                  edge: currentEdge,
                  updates: updates
                })
              } catch (error) {
                this.warnings.push(`Could not associate data items with data flow ${dataFlow.name}: ${error}`)
              }
            }
          }
        }
      }
    }
  }

  private processElementForDataItemAssociation = async (element: any): Promise<void> => {
    // Process current element's data items
    // Check both dataItemIds (old format) and dataItems (new format)
    const dataItemIds = element.dataItemIds || element.dataItems?.map((di: any) => di.id) || []
    if (Array.isArray(dataItemIds) && dataItemIds.length > 0) {
      const newElementId = this.idMapping.get(element.id)
      if (newElementId) {
        const mappedDataItemIds = dataItemIds
          .map((id: string) => this.idMapping.get(id))
          .filter((id: string | undefined) => id !== undefined)
        
        if (mappedDataItemIds.length > 0) {
          try {
            if (element.type === 'BOUNDARY' || !element.type) { // Default boundary has no type
              // Update boundary with data items using a simpler approach
              const updatedNode = {
                id: newElementId,
                type: 'BOUNDARY',
                data: {
                  label: element.name,
                  description: element.description || '',
                  // Controls were set at create time — OMIT the key so the builder
                  // preserves them (an explicit [] would disconnect-all).
                  dataItems: mappedDataItemIds,
                  minWidth: element.dimensionsMinWidth || 200,
                  minHeight: element.dimensionsMinHeight || 150,
                },
                position: {
                  x: element.positionX || 0,
                  y: element.positionY || 0,
                },
                width: element.dimensionsWidth || 400,
                height: element.dimensionsHeight || 300,
                parentNode: this.elementParent.get(element.id),
              }

              const written = await this.dtBoundary.updateBoundaryNode({
                updatedNode,
                defaultBoundaryId: this.findDefaultBoundaryId()
              })
              recordWrittenLinks(this.writtenLinks, newElementId, written)
            } else {
              // Update component with data items
              const updatedNode = {
                id: newElementId,
                type: element.type,
                data: {
                  label: element.name,
                  description: element.description || '',
                  // Controls were set at create time — OMIT the key so the builder
                  // preserves them (an explicit [] would disconnect-all).
                  dataItems: mappedDataItemIds,
                },
                position: {
                  x: element.positionX || 0,
                  y: element.positionY || 0,
                },
                parentNode: this.elementParent.get(element.id) || this.findDefaultBoundaryId(),
              }

              const written = await this.dtComponent.updateComponent({
                updatedNode,
                defaultBoundaryId: this.findDefaultBoundaryId()
              })
              recordWrittenLinks(this.writtenLinks, newElementId, written)
            }
          } catch (error) {
            this.warnings.push(`Could not associate data items with element ${element.name}: ${error}`)
          }
        }
      }
    }

    // Process child components
    if (element.components && Array.isArray(element.components)) {
      for (const component of element.components) {
        await this.processElementForDataItemAssociation(component)
      }
    }

    // Process child boundaries
    if (element.boundaries && Array.isArray(element.boundaries)) {
      for (const boundary of element.boundaries) {
        await this.processElementForDataItemAssociation(boundary)
      }
    }
  }

  /**
   * Final pass: write boundary conduits once every boundary exists and every id is mapped.
   * Conduits reference peer boundaries by `peerId`, and a peer is frequently created LATER in the
   * hierarchy walk — so, like `associateDataItemsWithElements`, this must run after Step 5. On a fresh
   * import the baseline is empty and `prepareConduitsForWrite` keeps OUTBOUND only (each physical edge
   * connected once from its source; the peer's INBOUND mirror is re-derived on read), so no duplicate
   * parallel edge is created.
   */
  private associateConduitsWithBoundaries = async (importData: any): Promise<void> => {
    if (importData.defaultBoundary) {
      await this.processElementForConduitAssociation(importData.defaultBoundary)
    }
  }

  private processElementForConduitAssociation = async (element: any): Promise<void> => {
    // Conduits are boundary-only. Skip components (default boundary carries no `type`).
    const isBoundary = element.type === 'BOUNDARY' || !element.type
    if (isBoundary && Array.isArray(element.conduits)) {
      const newBoundaryId = this.idMapping.get(element.id)
      if (newBoundaryId) {
        const { conduits, dropped } = prepareConduitsForWrite(
          element.conduits,
          (oldId: string) => this.idMapping.get(oldId),
        )
        for (const peerId of dropped) {
          this.warnings.push(`Dropped conduit on ${element.name || newBoundaryId}: peer ${peerId} could not be resolved`)
        }
        if (conduits.length > 0) {
          try {
            // Safe node: re-send name/description/position/dimensions (updateBoundaryNode always `set`s
            // them), carry conduits, and OMIT controls/dataItems/zoning so they are left untouched.
            // NB: `controls: []` would disconnect-ALL — never send it here (controls are set just above).
            const updatedNode = {
              id: newBoundaryId,
              type: 'BOUNDARY',
              data: {
                label: element.name,
                description: element.description || '',
                conduits,
                minWidth: element.dimensionsMinWidth || 200,
                minHeight: element.dimensionsMinHeight || 150,
              },
              position: { x: element.positionX || 0, y: element.positionY || 0 },
              width: element.dimensionsWidth || 400,
              height: element.dimensionsHeight || 300,
              parentNode: this.elementParent.get(element.id),
            }
            await this.dtBoundary.updateBoundaryNode({
              updatedNode,
              defaultBoundaryId: this.findDefaultBoundaryId(),
              baselineConduits: [], // fresh model — every edge is an add
            })
          } catch (error) {
            this.warnings.push(`Could not associate conduits with boundary ${element.name}: ${error}`)
          }
        }
      }
    }

    // Recurse into child boundaries (components carry no conduits).
    if (element.boundaries && Array.isArray(element.boundaries)) {
      for (const boundary of element.boundaries) {
        await this.processElementForConduitAssociation(boundary)
      }
    }
  }

  /** Writes the values on holder links the file carries, for the links this import wrote, as the last step. */
  private writeLinkValues = async (jsonData: any): Promise<void> => {
    const report = await writeLinkValuesFromFile(
      this.dtLinkValues,
      this.currentModelId,
      {
        root: jsonData.defaultBoundary,
        rootServerId: typeof jsonData.defaultBoundary?.id === 'string' ? this.idMapping.get(jsonData.defaultBoundary.id) : undefined,
        holderServerId: (fileId) => this.idMapping.get(fileId),
        itemServerId: (fileId) => this.idMapping.get(fileId),
        writtenLinks: this.writtenLinks,
      },
      { readShown: false }
    )
    if (!report) return
    this.warnings.push(...report.warnings)
    if (report.error) this.errors.push({ step: 'link_values', error: report.error })
    this.linkValues = report.counts
  }

  /**
   * The file's protection facts on the data items this import created: an item's secrecy (the year winning over a
   * period). Only recorded facts are sent, since a new item has nothing to clear; a value that is not the platform's was
   * left out by the validation, which warned about it. A refused or failed write is a warning naming the item, never the
   * value, and the import goes on.
   */
  private writeProtectionFacts = async (jsonData: any): Promise<void> => {
    const warnings = await writeProtectionFactsFromFile({ dataItems: this.dtDataitem }, jsonData, {
      serverId: (fileId) => this.idMapping.get(fileId),
      // every item is new: nothing is stored, so only recorded facts are written
      stored: () => undefined,
      // the validation before the import already warned about the file's bad values
      warnProblems: false,
      concurrency: ATTRIBUTE_WRITE_CONCURRENCY,
    })
    this.warnings.push(...warnings)
  }

  /** The model's held-data findings, reconciled after everything the import wrote; a failure is a warning. */
  private reconcileHeldFindings = async (): Promise<void> => {
    try {
      this.reconcile = await this.dtLinkValues.reconcileHeldFindings(this.currentModelId)
    } catch {
      this.warnings.push('The held-data findings were not reconciled after the import; the next reconcile of the model repairs them')
    }
  }

  private findDefaultBoundaryId = (): string => {
    return this.defaultBoundaryId
  }

  private getCurrentModelId = (): string => {
    return this.currentModelId
  }


  private resolveComponentClass = async (classData: any): Promise<string | null> => {
    return this.resolveClass(classData, 'COMPONENT')
  }

  private resolveBoundaryClass = async (classData: any): Promise<string | null> => {
    return this.resolveClass(classData, 'BOUNDARY')
  }

  private resolveDataFlowClass = async (classData: any): Promise<string | null> => {
    return this.resolveClass(classData, 'DATA_FLOW')
  }

  private resolveDataClass = async (classData: any): Promise<string | null> => {
    return this.resolveClass(classData, 'DATA')
  }

  private resolveClass = async (classData: any, entityType: ResolvableClassKind): Promise<string | null> => {
    if (!classData) return null
    const resolved = await this.classResolver.resolve(classData, entityType)
    // Silently dropping a class link is a real failure mode: surface it so the import dialog shows it as a warning.
    if (resolved.warning) this.warnings.push(resolved.warning)
    return resolved.id
  }

  /**
   * `element` is the element's data as the input holds it (strict resolution keys on it); `label` names the element in
   * an unresolved reference and its warning.
   */
  private setElementControls = async (elementId: string, controls: any[], element: object, label: ControlOwner): Promise<void> => {
    if (this.strict) {
      return this.writeStrictControls(element, elementId, ids => this.associateControlsWithElement(elementId, ids))
    }
    if (!controls || !Array.isArray(controls) || controls.length === 0) {
      return
    }

    try {
      const resolvedControlIds = await this.resolveControls(controls, label)
      if (resolvedControlIds.length > 0) {
        await this.associateControlsWithElement(elementId, resolvedControlIds)
      }
    } catch (error) {
      this.warnings.push(`Could not set controls for element: ${error}`)
    }
  }

  private setElementControlsDirect = async (
    elementId: string,
    controls: any[],
    element: object,
    elementType: 'component' | 'boundary' | 'dataflow',
    elementData: any,
    label: ControlOwner
  ): Promise<void> => {
    if (this.strict) {
      return this.writeStrictControls(element, elementId, ids => this.associateControlsDirectly(elementId, ids, elementType, elementData))
    }
    if (!controls || !Array.isArray(controls) || controls.length === 0) {
      return
    }

    try {
      const resolvedControlIds = await this.resolveControls(controls, label)

      if (resolvedControlIds.length > 0) {
        await this.associateControlsDirectly(elementId, resolvedControlIds, elementType, elementData)
      }
    } catch (error) {
      this.warnings.push(`Could not set controls for element: ${error}`)
    }
  }

  /**
   * Strict: writes the element's resolved controls, and records them only once the write succeeded.
   * A failed write is an error, never a warning, so the import does not report success over it.
   */
  private writeStrictControls = async (owner: any, elementId: string, write: (ids: string[]) => Promise<boolean>): Promise<void> => {
    const strict = this.strict!
    if (owner.controls === undefined) return
    const controls = strict.resolve(owner, owner.controls)
    try {
      if (controls.length > 0 && !(await write(controls.map(c => c.id)))) {
        throw new Error('the platform returned no element')
      }
      strict.record(owner, controls)
    } catch (error) {
      this.errors.push({
        step: 'associate_controls',
        ref: strict.refOf(owner),
        elementName: owner.name,
        elementId,
        error: `Controls were not written: ${error instanceof Error ? error.message : String(error)}`
      })
    }
  }

  /** True when the element came back from the write. */
  private associateControlsDirectly = async (elementId: string, controlIds: string[], elementType: 'component' | 'boundary' | 'dataflow', elementData: any): Promise<boolean> => {
    try {
      switch (elementType) {
        case 'component':
          const updatedComponentNode = {
            id: elementId,
            type: elementData.type,
            data: {
              label: elementData.name,
              description: elementData.description || '',
              controls: controlIds, // Array of control ID strings
              dataItems: [], // Will be set later during data item association
            },
            position: {
              x: elementData.positionX || 0,
              y: elementData.positionY || 0,
            },
            parentNode: elementData.parentBoundaryId,
          }

          return (await this.dtComponent.updateComponent({
            updatedNode: updatedComponentNode,
            defaultBoundaryId: this.defaultBoundaryId
          })) !== null

        case 'boundary':
          const updatedBoundaryNode = {
            id: elementId,
            type: 'TRUST_BOUNDARY',
            data: {
              label: elementData.name,
              description: elementData.description || '',
              controls: controlIds,
              dataItems: [], // Will be set later during data item association
            },
            position: {
              x: elementData.positionX || 0,
              y: elementData.positionY || 0,
            },
            width: elementData.width || 400,
            height: elementData.height || 300,
            parentNode: elementData.parentBoundaryId,
          }

          return (await this.dtBoundary.updateBoundaryNode({
            updatedNode: updatedBoundaryNode,
            defaultBoundaryId: this.defaultBoundaryId
          })) !== null

        case 'dataflow':
          const dataFlowEdge = {
            id: elementId,
            source: elementData.sourceId,
            target: elementData.targetId,
            data: {
              label: elementData.name,
              description: elementData.description || '',
              controls: controlIds,
              dataItems: [] // Will be set later during data item association
            }
          }
          
          return (await this.dtDataflow.updateDataFlow({
            edge: dataFlowEdge,
            updates: {
              name: elementData.name,
              description: elementData.description || '',
              controls: controlIds
            }
          })) !== null
      }
      return false
    } catch (error) {
      throw error
    }
  }

  /** True when the element came back from the write. */
  private associateControlsWithElement = async (elementId: string, controlIds: string[]): Promise<boolean> => {
    try {
      // dumpModelData returns flat arrays (components: ModelNode[], boundaries: ModelNode[], dataFlows: ModelEdge[])
      const modelData = await this.dtModel.dumpModelData({ modelId: this.getCurrentModelId() })
      if (!modelData) return false

      const defaultBoundaryId = modelData.defaultBoundary?.id || ''

      // Search flat components array
      const component = modelData.components?.find((c: any) => c.id === elementId)
      if (component) {
        const updatedNode = {
          id: elementId,
          type: component.type,
          data: {
            label: component.data.label,
            description: component.data.description || '',
            controls: controlIds,
            dataItems: component.data.dataItems || [],
          },
          position: {
            x: component.position?.x || 0,
            y: component.position?.y || 0,
          },
          parentNode: component.parentNode || defaultBoundaryId,
        }

        return (await this.dtComponent.updateComponent({
          updatedNode,
          defaultBoundaryId
        })) !== null
      }

      // Search flat boundaries array
      const boundary = modelData.boundaries?.find((b: any) => b.id === elementId)
      if (boundary) {
        const updatedNode = {
          id: elementId,
          type: 'BOUNDARY',
          data: {
            label: boundary.data.label,
            description: boundary.data.description || '',
            controls: controlIds,
            dataItems: boundary.data.dataItems || [],
            minWidth: boundary.data.minWidth || 200,
            minHeight: boundary.data.minHeight || 150,
          },
          position: {
            x: boundary.position?.x || 0,
            y: boundary.position?.y || 0,
          },
          width: boundary.width || 400,
          height: boundary.height || 300,
          parentNode: boundary.parentNode || undefined,
        }

        return (await this.dtBoundary.updateBoundaryNode({
          updatedNode,
          defaultBoundaryId
        })) !== null
      }

      // Check if it's the default boundary itself
      if (modelData.defaultBoundary?.id === elementId) {
        const db = modelData.defaultBoundary
        const updatedNode = {
          id: elementId,
          type: 'BOUNDARY',
          data: {
            label: db.data.label,
            description: db.data.description || '',
            controls: controlIds,
            dataItems: db.data.dataItems || [],
          },
          position: db.position || { x: 0, y: 0 },
          parentNode: undefined,
        }

        return (await this.dtBoundary.updateBoundaryNode({
          updatedNode,
          defaultBoundaryId
        })) !== null
      }

      // Search flat data flows array
      const dataFlow = modelData.dataFlows?.find((df: any) => df.id === elementId)
      if (dataFlow) {
        const updatedEdge = {
          id: elementId,
          source: dataFlow.source || '',
          target: dataFlow.target || '',
          sourceHandle: dataFlow.sourceHandle,
          targetHandle: dataFlow.targetHandle,
          label: dataFlow.label,
          data: {
            description: dataFlow.data?.description || '',
            controls: controlIds,
            dataItems: dataFlow.data?.dataItems || [],
          },
          markerEnd: 'arrowclosed',
        }

        return (await this.dtDataflow.updateDataFlow({
          edge: updatedEdge,
          updates: {}
        })) !== null
      }

      throw new Error(`Element ${elementId} not found`)
    } catch (error) {
      throw error
    }
  }

  private processControlAssociations = async (): Promise<void> => {
    for (const association of this.pendingControlAssociations) {
      try {
        await this.setControlsAfterCreation(association.elementId, association.controls, association.elementType)
      } catch (error) {
        this.warnings.push(`Could not associate controls with ${association.elementType}: ${error}`)
      }
    }
  }

  private setControlsAfterCreation = async (elementId: string, controls: any[], elementType: 'component' | 'boundary' | 'dataflow'): Promise<void> => {
    try {
      const resolvedControlIds = await this.resolveControls(controls)
      if (resolvedControlIds.length === 0) {
        return
      }

      // Fetch current server state and update only controls, preserving all other properties
      await this.associateControlsWithElement(elementId, resolvedControlIds)
    } catch (error) {
      this.warnings.push(`Could not set controls for ${elementType}: ${error}`)
    }
  }

  /**
   * The ids of the controls a model file names (see ControlResolver); each reference left unattached is reported, with
   * the model or element it came from when the caller says.
   */
  private resolveControls = async (controls: any[], owner?: ControlOwner): Promise<string[]> => {
    const { ids, unresolved } = await this.controlResolver.resolve(controls)
    for (const u of unresolved) {
      this.unresolvedControls.push(owner ? { ...u, owner } : u)
      this.warnings.push(`Could not find control: ${describeUnresolvedControl(u)}${owner ? `, on ${describeControlOwner(owner)}` : ''}`)
    }
    return ids
  }
}
