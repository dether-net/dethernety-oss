export * from './interfaces/core-types-interface.js'
export type { ModelNode, ModelEdge, ModelNodeEdit, ModelEdgeEdit } from './interfaces/model-graph-interface.js'
export * from './dt-utils/dt-utils.js'
export * from './dt-utils/flat-keys.js'
export * from './dt-utils/link-delta.js'
export * from './dt-utils/connect-id.js'
export * from './dt-link-values/link-fields.js'
// The platform's protection facts: pure data, also served alone as the `protection-facts` subpath.
export * from './dt-link-values/protection-facts.js'
export * from './dt-link-values/dt-link-values.js'
// Pure holdings reader: no Apollo and no query, also served alone as the `holdings` subpath.
export * from './dt-holdings/holdings.js'
export * from './dt-model/dt-model.js'
export * from './dt-component/dt-component.js'
export * from './dt-boundary/dt-boundary.js'
// Pure determination engine — exported directly (not via dt-boundary.ts) to keep it free of Apollo.
export * from './dt-boundary/zone-determination.js'
// Pure operation determination, exported directly for the same reason.
export * from './dt-operation/operation-determination.js'
export * from './dt-dataflow/dt-dataflow.js'
export * from './dt-dataitem/dt-dataitem.js'
export * from './dt-exposure/dt-exposure.js'
export * from './dt-exposure/model-exposures.js'
export * from './interfaces/model-exposure-interface.js'
export * from './dt-hidden-edges/dt-hidden-edges.js'
export * from './interfaces/hidden-edge-candidate-interface.js'
export * from './dt-risk-register/dt-risk-register.js'
// The register's pure contract, also served alone as the `risk-register` subpath.
export * from './dt-risk-register/risk-register.js'
export type * from './interfaces/risk-register-interface.js'
export * from './dt-class/dt-class.js'
export * from './dt-class/class-resolver.js'
export * from './dt-mitreattack/dt-mitreattack.js'
export * from './dt-mitreatlas/dt-mitreatlas.js'
export * from './dt-mitredefend/dt-mitredefend.js'
export * from './dt-mitre/dt-mitre.js'
export * from './orchestration/execute-supersede-flow.js'
export * from './orchestration/execute-supersede-countermeasure-flow.js'
export * from './dt-control/dt-control.js'
export * from './dt-control/control-resolver.js'
export * from './dt-control-library/dt-control-library.js'
export * from './dt-control-resolution/dt-control-resolution.js'
export * from './dt-countermeasure/dt-countermeasure.js'
export * from './dt-module/dt-module.js'
export * from './dt-class-identity/dt-class-identity.js'
export * from './dt-analysis/dt-analysis.js'
export * from './dt-report-details/dt-report-details.js'
export type * from './interfaces/report-details-interface.js'
export * from './dt-folder/dt-folder.js'
export * from './dt-issues/dt-issues.js'
// The issue service's pure contract.
export * from './dt-issues/issues.js'
export type * from './interfaces/issues-interface.js'
export * from './dt-export/dt-export.js'
export * from './dt-export/dt-export-split.js'
export * from './dt-import/dt-import.js'
export * from './dt-import/dt-import-split.js'
export * from './dt-update/dt-update.js'
export * from './dt-update/dt-update-split.js'

// Graph tools: the client of the graph-tools module, the contract-1 answer types and the client validation, under
// GraphTools-prefixed names. The engine itself is the pure `./graph-routes` subpath.
export { DtGraphTools } from './dt-graph-tools/dt-graph-tools.js'
export type { GraphToolsAvailability } from './dt-graph-tools/dt-graph-tools.js'
export { validateAnswer as validateGraphToolsAnswer } from './dt-graph-routes/validate.js'
export type { QueryName as GraphToolsQueryName, Validated as GraphToolsValidated } from './dt-graph-routes/validate.js'
export type {
  Applied as GraphToolsApplied,
  Capped as GraphToolsCapped,
  ChokePointsArgs as GraphToolsChokePointsArgs,
  ChokePointsResult as GraphToolsChokePointsResult,
  Crossing as GraphToolsCrossing,
  Direction as GraphToolsDirection,
  EdgeRef as GraphToolsEdgeRef,
  ElementRef as GraphToolsElementRef,
  BoundaryRef as GraphToolsBoundaryRef,
  Gaps as GraphToolsGaps,
  GraphToolsOutcome,
  HiddenEdgeFacts as GraphToolsHiddenEdgeFacts,
  HiddenEdgeFlow as GraphToolsHiddenEdgeFlow,
  Hop as GraphToolsHop,
  OriginSpec as GraphToolsOriginSpec,
  Outcome as GraphToolsRouteOutcome,
  ReachArgs as GraphToolsReachArgs,
  ReachResult as GraphToolsReachResult,
  ReadGaps as GraphToolsReadGaps,
  RefusalCode as GraphToolsRefusalCode,
  Route as GraphToolsRoute,
  RouteGraph as GraphToolsRouteGraph,
  RouteGraphBoundary as GraphToolsRouteGraphBoundary,
  RouteGraphComponent as GraphToolsRouteGraphComponent,
  RouteGraphFlow as GraphToolsRouteGraphFlow,
  RoutesArgs as GraphToolsRoutesArgs,
  RoutesResult as GraphToolsRoutesResult,
  Sensitivity as GraphToolsSensitivity,
  TargetSpec as GraphToolsTargetSpec,
} from './dt-graph-routes/types.js'
// The model read's row types, for a CommonJS consumer that loads the pure `./graph-read` subpath at run time.
export type { GraphRows as GraphToolsGraphRows, Row as GraphToolsRow, Run as GraphToolsRun } from './dt-graph-read/reads.js'

// Schema exports - use explicit imports to avoid conflicts with core-types-interface
export {
  SCHEMA_VERSION,
  DEFAULT_FILE_NAMES,
  createManifest,
  flattenStructure,
  getAllElementIds,
  findElementById,
  validateDataFlows,
  getReferencedComponentIds,
  getFlowsForComponent,
  buildAdjacencyList,
  buildDataItemUsageMap,
  findOrphanedDataItems,
  groupDataItemsByClass,
  mergeAttributes,
  getElementAttributes,
  setElementAttributes,
  removeElementAttributes,
  createAttributesIndex,
  findElementsMissingAttributes,
  monolithicToSplit,
  splitToMonolithic,
  validateMonolithicModel,
  RECOMMENDED_REGULATORY_FLAGS,
  ORIGIN_LEVELS,
  UNTRUSTED_ORIGINS,
  RECOMMENDED_COMPLIANCE_DRIVERS,
  platformScopeToLocal,
} from './schemas/index.js'

// Schema types - prefixed or unique names to avoid conflicts
export type {
  UUID,
  ComponentType,
  ClassType,
  ConnectionHandle,
  ElementReference,
  ModuleReference,
  ClassReference,
  ModelReference,
  ControlReference,
  ControlFile,
  ControlFileClassEntry,
  ControlFilePlatformState,
  PendingEditBlock,
  PendingEditAuthor,
  ControlLifecycle,
  ControlSource,
  Position,
  Dimensions,
  Attributes,
  DataItemLinkValues,
  Identifiable,
  ModelManifest,
  ModelMetadata,
  ModelScopeLocal,
  FileReferences,
  ModelStructure,
  StructureBoundary,
  StructureComponent,
  FlattenedStructure,
  DataFlow,
  DataFlowsFile,
  DataFlowValidation,
  DataFlowValidationError,
  DataItemsFile,
  DataItemUsage,
  AttributeElementType,
  ElementAttributes,
  ConsolidatedAttributesFile,
  PerElementAttributesFile,
  AttributesIndex,
  AttributesStorageMode,
  MonolithicModel,
  MonolithicBoundary,
  MonolithicComponent,
  MonolithicDataFlow,
  MonolithicDataItem,
  SplitModel,
  ModelValidation,
  ModelValidationError,
  ModelValidationWarning,
} from './schemas/index.js'

// Re-export DataItem from schemas with a different name to avoid conflict
export type { DataItem as SchemaDataItem } from './schemas/index.js'