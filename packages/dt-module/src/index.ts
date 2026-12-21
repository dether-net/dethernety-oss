export * from './interfaces/module-interface';
export * from './interfaces/securityboundary-class-metadata-interface';
export * from './interfaces/component-class-metadata-interface';
export * from './interfaces/dataflow-class-metadata-interface';
export * from './interfaces/data-class-metadata-interface';
export * from './interfaces/control-class-metadata-interface';
export * from './interfaces/analysis-class-metadata-interface';
export * from './interfaces/module-metadata-interface';
export * from './interfaces/mitre-ref-interface';
export * from './interfaces/exposure-interface';
export * from './interfaces/countermeasure-interface';
export * from './interfaces/lg-analysis-config-interface';
export * from './interfaces/module-resolver-interface';
export * from './interfaces/kg-client-interface';

export * from './db-ops';
export * from './flat-keys';
export * from './link-fields';
export * from './protection-facts';
export { EngineProbeError, probeEngine, resolveEngine } from './engine';
export type { Dialect, EngineInfo } from './engine';
export * from './ddl';
export { ensureSchema, dropSchemaObject } from './schema';
export { writeLockClause } from './locks';
// The risk register's contract; also the pure subpath `./risk-register`.
export * from './risk-register';
export type {
  ConstraintSpec,
  CypherRunner,
  IndexSpec,
  RelationshipIndexSpec,
  SchemaPlan,
  SchemaReport,
  SchemaTarget,
} from './schema';
export { createKgClient } from './kg/factory';
export type { KgClientContext, KgClientDeps } from './kg/factory';
export { KgUnavailableError } from './kg/unavailable-client';
export { DtRemoteKnowledgeGraphModule } from './kg/remote-kg-module';
/** The capability fragment, shared so a locally-installed knowledge-graph module declares exactly
 * the same field — the whole point being that a consumer's selection validates in either mode. */
export { KG_CAPABILITY_SDL } from './kg/schema';
/** The whole remote fragment. Exported so a consumer can PROVE its document validates against the
 * surface a cloud-mode deployment serves, rather than establishing it by reading two files. The
 * field list is deliberately narrower than the local schema's, and a consumer selecting outside it
 * fails at query validation — which is only useful if the consumer can check before shipping. */
export { KG_REMOTE_SDL } from './kg/schema';
/** Exported for a module that IS the local graph and should say so, rather than going through the
 * factory and risking a stray service URL turning its own probe into a network call. */
export { LocalKgClient } from './kg/local-client';
export * from './embedding-file-cache';
export * from './embedding-text';
export * from './dt-file-opa-module';
export * from './dt-remote-module';
export {
  OPERATION_OPERATOR_KEY,
  OPERATION_PRODUCT_KEY,
  OPERATION_VERSION_KEY,
  RESERVED_ATTRIBUTE_PREFIX,
  CONTRIBUTED_ATTRIBUTE_PREFIX,
  OPERATOR_VALUES,
  OPERATION_FIELD_KEYS,
  OPERATION_CATEGORY_LABEL,
  withOperationFields,
  withOperationGuide,
  withoutPlatformAttributes,
  withoutReservedAttributes,
} from './operation-fields';
export type { OperatedClassType } from './operation-fields';
export {
  CONTRIBUTABLE_CLASS_TYPES,
  CONTRIBUTION_PREFIX_PATTERN,
  uniquelyClaimed,
  withContributedFields,
  withContributedContent,
  withGuideSentence,
} from './contributed-fields';
export type { ContributableClassType } from './contributed-fields';
// The runtime half; the contract-test helper is on the `./frontend-manifest` subpath only.
export {
  FRONTEND_MANIFEST_FILE,
  FRONTEND_MANIFEST_VERSION,
  FrontendManifestError,
  parseFrontendManifest,
  validateFrontendManifest,
} from './frontend-manifest';
export type { FrontendManifest, HostApiRange } from './frontend-manifest';
export {
  CloudSessionExpiredError,
  EvaluationNotEntitledError,
  RemoteModuleUnavailableError,
  ContentRecalledError,
  RemoteModuleMisconfiguredError,
} from './remote/errors';
export type { DenialInfo, RecallInfo, WireErrorCode } from './remote/errors';
export { REMOTE_MODULE_CALL_TIMEOUT_MS } from './remote/wire-client';
export * from './rego-engine';
export * from './rego-lint';
export * from './rego-adhoc';
export * from './rego-builtins';
export * from './rego-mapping';
export * from './policy-hash';
export { HELD_EVALUATION_REVISION, canonicalInputHash } from './policy-input';
export type { HeldInput, HeldJudgedValues } from './policy-input';
export * from './dt-lg-analysis-ops';
export * from './dt-lg-document-ops';
export * from './dt-lg-module';
export * from './schema-utils';
export * from './constants';
export * from './identity';