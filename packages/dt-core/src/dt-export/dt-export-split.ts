/**
 * Split-file export functionality for the Dethernety threat modeling framework.
 *
 * This module provides the DtExportSplit class which handles exporting threat models
 * to the split-file format (SplitModel).
 */

import * as Apollo from '@apollo/client'

import { DtExport, ExportedModel, ExportedBoundary, ExportedComponent, ExportedDataFlow, ExportedDataItem } from './dt-export.js'
import { flattenConduits } from '../dt-boundary/boundary-zoning-utils.js'
import {
  SplitModel,
  ModelManifest,
  ModelStructure,
  StructureBoundary,
  StructureComponent,
  DataFlow,
  DataItem,
  ConsolidatedAttributesFile,
  ElementAttributes,
  ModuleReference,
  SCHEMA_VERSION,
  DEFAULT_FILE_NAMES,
  platformScopeToLocal,
  platformEnumToLocal,
} from '../schemas/index.js'

/**
 * Class for exporting models to split-file format.
 */
export class DtExportSplit {
  private dtExport: DtExport

  constructor(apolloClient: Apollo.ApolloClient) {
    this.dtExport = new DtExport(apolloClient)
  }

  /**
   * Export a model to split-file format (SplitModel).
   *
   * Uses existing DtExport.exportModel() to get monolithic data,
   * then converts to split format.
   *
   * @param modelId - The ID of the model to export
   * @returns SplitModel object
   */
  async exportModelToSplit(modelId: string): Promise<SplitModel> {
    // Get monolithic export
    const monolithic = await this.dtExport.exportModel(modelId)

    // Convert to split format
    return this.monolithicToSplit(monolithic)
  }

  /**
   * Convert a monolithic model export to split format.
   */
  private monolithicToSplit(model: ExportedModel): SplitModel {
    const defaultBoundaryId = model.defaultBoundary?.id || ''

    // Lower the platform's flat scope fields into the grouped, snake_case local
    // shape. Absent when nothing is set (keeps scope.json deterministic).
    const scope = platformScopeToLocal(model)

    // Build manifest
    const manifest: ModelManifest = {
      schemaVersion: SCHEMA_VERSION,
      format: 'split',
      model: {
        id: model.id || null,
        name: model.name || '',
        description: model.description,
        defaultBoundaryId,
        ...(scope ? { scope } : {}),
        // Model-level controls (present-only, like scope) so the split round-trip
        // can restore them at import.
        ...(model.controls && model.controls.length > 0
          ? { controls: model.controls.filter(c => c.id).map(c => ({ id: c.id!, name: c.name })) }
          : {}),
      },
      files: {
        structure: DEFAULT_FILE_NAMES.structure,
        dataFlows: DEFAULT_FILE_NAMES.dataFlows,
        dataItems: DEFAULT_FILE_NAMES.dataItems,
        attributes: DEFAULT_FILE_NAMES.attributes,
      },
      modules: this.extractModuleReferences(model.modules || []),
      exportedAt: new Date().toISOString(),
    }

    // Build structure (hierarchy without inline attributes)
    const structure: ModelStructure = {
      defaultBoundary: model.defaultBoundary
        ? this.convertToStructureBoundary(model.defaultBoundary)
        : {
            id: defaultBoundaryId,
            name: 'Default Boundary',
          },
    }

    // Extract data flows
    const dataFlows: DataFlow[] = (model.dataFlows || []).map(flow =>
      this.convertToDataFlow(flow)
    )

    // Extract data items
    const dataItems: DataItem[] = (model.dataItems || []).map(item =>
      this.convertToDataItem(item)
    )

    // Extract attributes into consolidated format
    const attributes = this.extractAttributes(model)

    return {
      manifest,
      structure,
      dataFlows,
      dataItems,
      attributes,
      // Beside the files, in none of them: the holders carry no link values because they could not be read.
      ...(model.linkValuesOmitted ? { linkValuesOmitted: true as const } : {}),
    }
  }

  /**
   * Extract module references from modules array.
   */
  private extractModuleReferences(modules: any[]): ModuleReference[] {
    return modules.map(mod => ({
      id: mod.id,
      name: mod.name,
      description: mod.description,
    }))
  }

  /**
   * Convert ExportedBoundary to StructureBoundary (without inline attributes).
   */
  private convertToStructureBoundary(boundary: ExportedBoundary): StructureBoundary {
    const result: StructureBoundary = {
      id: boundary.id,
      name: boundary.name,
      description: boundary.description,
      positionX: boundary.positionX,
      positionY: boundary.positionY,
      dimensionsWidth: boundary.dimensionsWidth,
      dimensionsHeight: boundary.dimensionsHeight,
      dimensionsMinWidth: boundary.dimensionsMinWidth,
      dimensionsMinHeight: boundary.dimensionsMinHeight,
    }

    // Add parent boundary reference if present
    if (boundary.parentBoundary) {
      result.parentBoundary = { id: boundary.parentBoundary.id }
    }

    // Add class reference if present
    if (boundary.classData) {
      result.classData = {
        id: boundary.classData.id,
        name: boundary.classData.name,
        module: boundary.classData.module,
      }
    }

    // Add control references if present
    if (boundary.controls && boundary.controls.length > 0) {
      // NOTE: control provenance (`source`) is intentionally NOT emitted — it is not
      // selected on export and import discards it (resolves controls by id/name only).
      // A real round-trip needs a backend edge property; out of scope for the library.
      result.controls = boundary.controls
        .filter(ctrl => ctrl.id)
        .map(ctrl => ({
          id: ctrl.id!,
          name: ctrl.name,
        }))
    }

    // Add data item IDs if present
    if (boundary.dataItemIds && boundary.dataItemIds.length > 0) {
      result.dataItemIds = boundary.dataItemIds
    }

    // The values on its links to data items (values only), present when any link has one
    if (boundary.dataItemLinkValues) {
      result.dataItemLinkValues = boundary.dataItemLinkValues
    }

    // Add represented model reference if present
    if (boundary.representedModel && boundary.representedModel.id) {
      result.representedModel = {
        id: boundary.representedModel.id,
        name: boundary.representedModel.name || '',
      }
    }

    // Zoning — first-class fields mirroring the platform; write only meaningful values
    // (null/empty ⇒ omit, matching the crownJewel idiom). Absent ≡ null = inherit, so this round-trips.
    if (boundary.zone != null) {
      result.zone = boundary.zone
    }
    if (boundary.domains && boundary.domains.length > 0) {
      result.domains = boundary.domains
    }
    if (boundary.planes && boundary.planes.length > 0) {
      result.planes = boundary.planes
    }
    // Conduits — flatten the raw outbound/inbound connection reads into the stored Conduit[]
    // (guarded-omit, matching the zoning idiom). Empty ⇒ omit, re-reads as undefined.
    const conduits = flattenConduits(boundary)
    if (conduits.length > 0) {
      result.conduits = conduits
    }

    // Convert nested boundaries
    if (boundary.boundaries && boundary.boundaries.length > 0) {
      result.boundaries = boundary.boundaries.map(b =>
        this.convertToStructureBoundary(b)
      )
    }

    // Convert components
    if (boundary.components && boundary.components.length > 0) {
      result.components = boundary.components.map(c =>
        this.convertToStructureComponent(c)
      )
    }

    return result
  }

  /**
   * Convert ExportedComponent to StructureComponent (without inline attributes).
   */
  private convertToStructureComponent(component: ExportedComponent): StructureComponent {
    const result: StructureComponent = {
      id: component.id,
      name: component.name,
      description: component.description,
      type: component.type as 'PROCESS' | 'EXTERNAL_ENTITY' | 'STORE',
      positionX: component.positionX || 0,
      positionY: component.positionY || 0,
    }

    // Add parent boundary reference if present
    if (component.parentBoundary) {
      result.parentBoundary = { id: component.parentBoundary.id }
    }

    // Add class reference if present
    if (component.classData) {
      result.classData = {
        id: component.classData.id,
        name: component.classData.name,
        module: component.classData.module,
      }
    }

    // Add control references if present
    if (component.controls && component.controls.length > 0) {
      // NOTE: control provenance (`source`) intentionally not emitted — see the
      // boundary converter above (not selected on export, discarded on import).
      result.controls = component.controls
        .filter(ctrl => ctrl.id)
        .map(ctrl => ({
          id: ctrl.id!,
          name: ctrl.name,
        }))
    }

    // Add data item IDs if present
    if (component.dataItemIds && component.dataItemIds.length > 0) {
      result.dataItemIds = component.dataItemIds
    }

    // The values on its links to data items (values only), present when any link has one
    if (component.dataItemLinkValues) {
      result.dataItemLinkValues = component.dataItemLinkValues
    }

    // Add represented model reference if present
    if (component.representedModel && component.representedModel.id) {
      result.representedModel = {
        id: component.representedModel.id,
        name: component.representedModel.name || '',
      }
    }

    // Author flag — first-class field mirroring platform Component.crownJewel.
    // Only `true` is written; false/null/absent ⇒ omit (absent ⇒ false).
    if (component.crownJewel === true) {
      result.crownJewel = true
    }

    return result
  }

  /**
   * Convert ExportedDataFlow to DataFlow.
   */
  private convertToDataFlow(flow: ExportedDataFlow): DataFlow {
    const result: DataFlow = {
      id: flow.id,
      name: flow.name,
      description: flow.description,
      source: { id: flow.source?.id || '' },
      target: { id: flow.target?.id || '' },
    }

    // Add handles if present
    if (flow.sourceHandle) {
      result.sourceHandle = flow.sourceHandle as any
    }
    if (flow.targetHandle) {
      result.targetHandle = flow.targetHandle as any
    }

    // Add class reference if present
    if (flow.classData) {
      result.classData = {
        id: flow.classData.id,
        name: flow.classData.name,
        module: flow.classData.module,
      }
    }

    // Add control references if present
    if (flow.controls && flow.controls.length > 0) {
      // NOTE: control provenance (`source`) intentionally not emitted — see the
      // boundary converter above (not selected on export, discarded on import).
      result.controls = flow.controls
        .filter(ctrl => ctrl.id)
        .map(ctrl => ({
          id: ctrl.id!,
          name: ctrl.name,
        }))
    }

    // Add data item IDs if present
    if (flow.dataItemIds && flow.dataItemIds.length > 0) {
      result.dataItemIds = flow.dataItemIds
    }

    return result
  }

  /**
   * Convert ExportedDataItem to DataItem.
   */
  private convertToDataItem(item: ExportedDataItem): DataItem {
    const result: DataItem = {
      id: item.id,
      name: item.name,
      description: item.description,
    }

    // Add class reference if present
    if (item.classData) {
      result.classData = {
        id: item.classData.id,
        name: item.classData.name,
        module: item.classData.module,
      }
    }

    // Asset-context first-class fields (lower the enum to local lowercase;
    // regulatory flags pass through as free-text).
    const sensitivity = platformEnumToLocal(item.sensitivity)
    if (sensitivity) result.sensitivity = sensitivity
    if (item.regulatoryFlags && item.regulatoryFlags.length > 0) {
      result.regulatory_flags = item.regulatoryFlags
    }
    const origin = platformEnumToLocal(item.origin)
    if (origin) result.origin = origin
    if (typeof item.isCredential === 'boolean') result.is_credential = item.isCredential

    // The item's protection facts, when recorded: a fact not recorded is absent, never null.
    if (item.secrecyPeriod) result.secrecy_period = item.secrecyPeriod
    if (typeof item.secretUntil === 'number') result.secret_until = item.secretUntil

    // Control references, present-only like every element's (provenance is not emitted; see convertToStructureBoundary).
    if (item.controls && item.controls.length > 0) {
      result.controls = item.controls
        .filter(ctrl => ctrl.id)
        .map(ctrl => ({
          id: ctrl.id!,
          name: ctrl.name,
        }))
    }

    return result
  }

  /**
   * Extract all attributes from a monolithic model into consolidated format.
   */
  private extractAttributes(model: ExportedModel): ConsolidatedAttributesFile {
    const result: ConsolidatedAttributesFile = {
      boundaries: {},
      components: {},
      dataFlows: {},
      dataItems: {},
    }

    // Process boundaries recursively
    if (model.defaultBoundary) {
      this.extractBoundaryAttributes(model.defaultBoundary, result)
    }

    // Process data flows
    if (model.dataFlows) {
      for (const flow of model.dataFlows) {
        if (flow.classData && flow.attributes && Object.keys(flow.attributes).length > 0) {
          result.dataFlows![flow.id] = {
            elementId: flow.id,
            elementType: 'dataFlow',
            elementName: flow.name,
            classData: {
              id: flow.classData.id,
              name: flow.classData.name,
              module: flow.classData.module,
            },
            attributes: flow.attributes,
          }
        }
      }
    }

    // Process data items
    if (model.dataItems) {
      for (const item of model.dataItems) {
        if (item.classData && item.attributes && Object.keys(item.attributes).length > 0) {
          result.dataItems![item.id] = {
            elementId: item.id,
            elementType: 'dataItem',
            elementName: item.name,
            classData: {
              id: item.classData.id,
              name: item.classData.name,
              module: item.classData.module,
            },
            attributes: item.attributes,
          }
        }
      }
    }

    return result
  }

  /**
   * Extract attributes from a boundary and its children recursively.
   */
  private extractBoundaryAttributes(
    boundary: ExportedBoundary,
    result: ConsolidatedAttributesFile
  ): void {
    // Extract boundary attributes
    if (boundary.classData && boundary.attributes && Object.keys(boundary.attributes).length > 0) {
      result.boundaries![boundary.id] = {
        elementId: boundary.id,
        elementType: 'boundary',
        elementName: boundary.name,
        classData: {
          id: boundary.classData.id,
          name: boundary.classData.name,
          module: boundary.classData.module,
        },
        attributes: boundary.attributes,
      }
    }

    // Extract component attributes
    if (boundary.components) {
      for (const component of boundary.components) {
        if (component.classData && component.attributes && Object.keys(component.attributes).length > 0) {
          result.components![component.id] = {
            elementId: component.id,
            elementType: 'component',
            elementName: component.name,
            classData: {
              id: component.classData.id,
              name: component.classData.name,
              module: component.classData.module,
            },
            attributes: component.attributes,
          }
        }
      }
    }

    // Process nested boundaries recursively
    if (boundary.boundaries) {
      for (const childBoundary of boundary.boundaries) {
        this.extractBoundaryAttributes(childBoundary, result)
      }
    }
  }
}
