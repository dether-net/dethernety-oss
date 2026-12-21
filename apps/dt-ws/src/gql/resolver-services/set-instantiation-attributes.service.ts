import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRegistryService } from '../module-management-services/module-registry.service';
import { safeErrorMessage } from '../../common/utils/safe-error-message';
import { isRetriableError } from 'neo4j-driver';
import {
  sanitiseExposureAttrs,
  sanitiseCountermeasureAttrs,
} from './shared/finding-attrs';
import {
  ReferenceKind,
  classifyReference,
  isToleratedWhenUnresolved,
  referenceKey,
  RESOLVE_REFERENCES_CYPHER,
  resolveReferencesParams,
  ALL_REFERENCE_PAIRS,
  REFERENCE_LABELS,
  linkKey,
  linkKeyCypher,
} from './shared/reference-resolution';
import { AuthorizationService } from '../services/authorization.service';
import { MonitoringService } from '../services/monitoring.service';
import {
  SetAttributesRequest,
  SetAttributesResult,
  ExternalObjectTarget,
  LinkExternalObjectRequest,
  DatabaseTransaction,
  DatabaseSession,
  ComponentMetadata,
  UpsertExposuresRequest,
  UpsertCountermeasuresRequest,
  UpsertFindingsResult,
  DeleteObsoleteObjectsRequest,
  DatabaseOperationResult,
  SetAttributesValidationResult,
  ExternalObjectValidationResult,
  BatchOperationEntry,
  BatchProcessingStatistics,
  SetInstantiationStatistics,
  ConcurrentOperation,
  SetInstantiationError,
  SetInstantiationErrorType,
  SetInstantiationConfig,
  ModuleOperationResult,
  ComponentType,
  MitreTechniqueReference,
  MitreResponseReference,
} from '../interfaces/set-instantiation-attributes.interface';
import { AuthorizationContext } from '../interfaces/authorization.interface';
import { GqlConfig } from '../gql.config';
import type { Countermeasure, DTModule } from '@dethernety/dt-module';
import {
  CONTRIBUTED_ATTRIBUTE_PREFIX,
  RESERVED_ATTRIBUTE_PREFIX,
  coerceNeoInt,
  unflattenFlatKeys,
} from '@dethernety/dt-module';
import { sameIds, sortedIds } from './held/held-ids';
import {
  STAMP_POLICY_CYPHER,
  UNSTAMP_POLICY_CYPHER,
  stampCurrentCypher,
  stampCurrentParams,
  stampPolicyParams,
  unstampPolicyParams,
} from './shared/policy-stamp';
import { lockElementInTx } from './shared/element-db-lock';
import {
  capErrorLines,
  changesAnswers,
  describeNonPrimitiveValue,
  describeRefusedFlatKeys,
  flatKeysRefusedByMerge,
  malformedFlatKeyLines,
  malformedFlatKeys,
  printableFlatKey,
  propertyViolations,
  requestWrites,
  withRequestShapes,
} from '../utils/property-values';

/** Statement 0 of setAttributes: the answers stored on the element's binding to the class, before the write. */
export const STORED_ATTRIBUTES_CYPHER = `
  MATCH (c {id: $componentId})
  WITH c
  MATCH (c)-[r:IS_INSTANCE_OF]->(t)
  WHERE t.id = $classId
  RETURN properties(r) AS storedAttrs
`;

/**
 * Narrow an unknown thrown value to a structured SetInstantiationError. Errors
 * raised via createSetInstantiationError carry a string `type` and a curated,
 * client-safe `message`; the resolver surfaces those verbatim in the result
 * envelope (bypassing the production error mask) and masks everything else.
 */
function isSetInstantiationError(
  error: unknown,
): error is SetInstantiationError {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { type?: unknown }).type === 'string' &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

// Allowlist + sanitiser helpers live in ./shared/finding-attrs (re-used by
// ElementBindingService for the changeElementBinding mutation).

/**
 * Edge-property allowlist — the symmetric counterpart of the node-property allowlists
 * in ./shared/finding-attrs. Widen deliberately (same discipline as adding a verb).
 * Keys outside this set are dropped at the boundary, so a buggy or malicious module
 * cannot flatten arbitrary keys onto a graph edge.
 */
export const EDGE_ATTR_KEYS = ['justification'] as const;

/**
 * Apply the edge allowlist to a ref's `attributes`, returning only the keys safe to
 * write onto the edge, one `SET` per allowlisted key. A non-primitive value is dropped with a warning,
 * never thrown — a bad provenance string must not abort the whole upsert. Reuses
 * describeNonPrimitiveValue for the primitive guard. Exported for unit testing.
 */
export function sanitiseEdgeAttributes(
  attributes: Record<string, unknown> | undefined,
  context: { originName: string; relationName: string },
  logger: { warn: (message: string, meta?: unknown) => void },
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!attributes) return out;
  for (const key of EDGE_ATTR_KEYS) {
    const value = attributes[key];
    if (value === undefined || value === null) continue;
    const violation = describeNonPrimitiveValue(value);
    if (violation) {
      logger.warn('Dropping non-primitive MITRE edge attribute', { key, ...context, violation });
      continue;
    }
    out[key] = value as string | number | boolean;
  }
  return out;
}

/**
 * Countermeasure verb field → graph relationship type. Closed set — adding a verb is a
 * deliberate cross-layer change (the dt-module Countermeasure interface + this map + the
 * GraphQL schema). `respondsWith` is intentionally absent: it is the identity block,
 * written as RESPONDS_WITH to its own target labels (Mitigation + D3FEND) by the existing
 * loop. These map values are the ONLY relationship-type strings written for verb edges —
 * never data-derived.
 */
const COUNTERMEASURE_VERB_EDGES = {
  mitigates: 'COUNTERMEASURE_MITIGATES',
  protectsAgainst: 'COUNTERMEASURE_PROTECTS_AGAINST',
  detects: 'COUNTERMEASURE_DETECTS',
  isolates: 'COUNTERMEASURE_ISOLATES',
  deceives: 'COUNTERMEASURE_DECEIVES',
  evicts: 'COUNTERMEASURE_EVICTS',
  restores: 'COUNTERMEASURE_RESTORES',
  respondsTo: 'COUNTERMEASURE_RESPONDS_TO',
  // `satisfies` ties every key to a real Countermeasure field — renaming a verb
  // field in the dt-module interface becomes a compile error here rather than a
  // silently-dropped edge.
} satisfies Partial<Record<keyof Countermeasure, string>>;

/** One reference of a derived finding, as the module declared it. */
interface PlannedReference {
  finding: string;
  field: string;
  relationName: string;
  kind: ReferenceKind;
  ref: unknown;
}

/** One link the writer will write, with the `linkKey` it is compared under. */
interface PlannedLink {
  relationName: string;
  target: ExternalObjectTarget;
  key: string;
}

/** What the writer does with a batch of references, keyed by finding name. */
interface ReferencePlan {
  links: Map<string, PlannedLink[]>;
  unresolved: Map<string, string[]>;
}

/**
 * The relationship types the writer owns, per finding kind: the only edges it writes from
 * a finding, and so the only ones it reconciles. Constants, never data-derived.
 */
const EXPOSURE_LINK_TYPES: readonly string[] = ['EXPLOITED_BY'];
const COUNTERMEASURE_LINK_TYPES: readonly string[] = ['RESPONDS_WITH', ...Object.values(COUNTERMEASURE_VERB_EDGES)];

/** One edge property `SET` per allowlisted key; a key the ref does not carry is set to null, which removes it. */
const EDGE_ATTR_SET = EDGE_ATTR_KEYS.map(key => `rel.${key} = $edge.${key}`).join(', ');

/** One finding's links as read before the upsert. */
interface FindingLinksBefore {
  name: string;
  keys: Set<string>;
  flaggable: boolean;
}

/** Which findings a link statement reaches: the element, the class, and the finding kind's edge and link types. */
interface FindingLinkScope {
  componentId: string;
  classId: string;
  findingRelation: 'HAS_EXPOSURE' | 'HAS_COUNTERMEASURE';
  linkTypes: readonly string[];
}

/** Joins a finding's name to a `linkKey` in the keep list; a unit separator, which no name or id carries. */
const FINDING_KEY_SEPARATOR = '\u001f';

/** What the save path asks of held evaluation after an answer change or a binding change. */
export interface HeldEvaluationCallbacks {
  reevaluateElement(elementId: string): Promise<unknown>;
}

const hasJustification = (target: ExternalObjectTarget) => {
  const value = target.attributes?.justification;
  return (typeof value === 'string' && value.length > 0) || typeof value === 'number' || typeof value === 'boolean';
};

@Injectable()
export class SetInstantiationAttributesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SetInstantiationAttributesService.name);
  private readonly config: SetInstantiationConfig;
  private readonly concurrentOperations = new Map<string, ConcurrentOperation>();
  /** The elements the current async call chain holds through `runExclusive`, to refuse a nested wait on one of them. */
  private readonly exclusiveHeld = new AsyncLocalStorage<ReadonlySet<string>>();
  private heldEvaluation: HeldEvaluationCallbacks | null = null;
  private readonly batchQueue = new Map<string, BatchOperationEntry[]>();
  private readonly batchTimeouts = new Map<string, NodeJS.Timeout>();
  private cleanupInterval: NodeJS.Timeout;
  private statistics: SetInstantiationStatistics = {
    totalOperations: 0,
    successfulOperations: 0,
    failedOperations: 0,
    averageResponseTime: 0,
    longestOperation: 0,
    shortestOperation: Infinity,
    operationsByType: {
      setAttributes: 0,
      upsertExposures: 0,
      upsertCountermeasures: 0,
      linkExternalObjects: 0,
    },
    retriableConflicts: 0,
    batchProcessing: {
      totalBatches: 0,
      totalOperations: 0,
      averageBatchSize: 0,
      averageWaitTime: 0,
      debouncingActive: false,
      pendingOperations: 0,
    },
  };

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: any,
    private readonly configService: ConfigService,
    private readonly moduleRegistry: ModuleRegistryService,
    private readonly authorizationService: AuthorizationService,
    private readonly monitoringService: MonitoringService,
  ) {
    const gqlConfig = this.configService.get<GqlConfig>('gql')!;
    
    // Set instantiation attributes specific configuration
    this.config = {
      batchEnabled: true,
      batchDebounceTime: 1000, // 1 second debounce for auto-save
      maxBatchSize: 10,
      operationTimeout: 30000, // 30 seconds
      maxConcurrentOperations: 50,
      transactionTimeout: 10000, // 10 seconds
      retryAttempts: 3,
      enableDetailedMetrics: true,
      metricsRetentionPeriod: 24 * 60 * 60 * 1000, // 24 hours
    };
  }

  async onModuleInit(): Promise<void> {
    this.logger.log('SetInstantiationAttributesService initializing...', {
      batchEnabled: this.config.batchEnabled,
      batchDebounceTime: this.config.batchDebounceTime,
      operationTimeout: this.config.operationTimeout,
    });

    this.startCleanupInterval();
    this.logger.log('SetInstantiationAttributesService initialized successfully');
  }

  async onModuleDestroy(): Promise<void> {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    
    // Clear all batch timeouts
    for (const timeout of this.batchTimeouts.values()) {
      clearTimeout(timeout);
    }
    this.batchTimeouts.clear();
    
    // Clear concurrent operations
    for (const operation of this.concurrentOperations.values()) {
      clearTimeout(operation.timeout);
    }
    this.concurrentOperations.clear();
    
    this.logger.log('SetInstantiationAttributesService destroyed');
  }

  /**
   * Link component to external MITRE objects (techniques, mitigations)
   * Uses modern Neo4j v5 transaction patterns
   *
   * The origin-finding anchor mirrors the upsert's scope: the finding must
   * be bound to `classId` (IS_EXPOSURE_OF / IS_COUNTERMEASURE_OF) and be
   * SYSTEM-authored (or legacy null-createdBy). Hand-authored USER findings
   * of the same name — which can legitimately be class-bound — are invisible
   * to this writer by design, as are same-named countermeasures on other
   * classes of a multi-class Control.
   */
  private async linkToExternalObject(
    tx: DatabaseTransaction,
    request: LinkExternalObjectRequest,
  ): Promise<DatabaseOperationResult> {
    const operationId = `linkExternal-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const startTime = Date.now();

    try {
      this.logger.debug('Linking to external object', {
        elementId: request.elementId,
        originName: request.originName,
        targetLabel: request.target.label,
        operationId,
      });

      // Validate external object target
      const validation = this.validateExternalObjectTarget(request.target);
      if (!validation.isValid) {
        throw this.createSetInstantiationError(
          'VALIDATION_ERROR',
          `Invalid external object target: ${validation.error}`,
          request.elementId
        );
      }

      // Validate Cypher identifiers before interpolation
      const cypherIdentifierRegex = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
      if (!cypherIdentifierRegex.test(request.elementToOriginRelation)) {
        throw new Error(`Invalid relationship type: ${request.elementToOriginRelation}`);
      }
      if (!cypherIdentifierRegex.test(request.relationName)) {
        throw new Error(`Invalid relationship name: ${request.relationName}`);
      }

      // Provenance to copy onto the edge — allowlisted + primitive-guarded. A bad value is
      // dropped (warn), never thrown, so it cannot abort the upsert. Every allowlisted key is
      // set, null when the ref does not carry it, so a value an earlier policy wrote is cleared.
      const edgeAttrs = sanitiseEdgeAttributes(
        request.target.attributes,
        { originName: request.originName, relationName: request.relationName },
        this.logger,
      );

      // Anchored at the element and expanded outward: a write never walks a class's incoming edges, where other
      // transactions are creating findings for the same class (Memgraph raises on reading a vertex its snapshot
      // does not hold). The class is checked by property on the far side of the element's own findings.
      const result = await tx.run(
        `
        MATCH (c {id: $elementId})
        WITH c
        MATCH (c)-[:${request.elementToOriginRelation}]->(e {name: $originName})-[:IS_EXPOSURE_OF|IS_COUNTERMEASURE_OF]->(klass)
        WHERE klass.id = $classId AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
        OPTIONAL MATCH (t:${request.target.label}) WHERE t.${request.target.property} = $value
        WITH e, t
        WHERE t IS NOT NULL
        MERGE (e)-[rel:${request.relationName}]->(t)
        SET ${EDGE_ATTR_SET}
        RETURN COUNT(*) as relationshipsCreated
        `,
        {
          elementId: request.elementId,
          originName: request.originName,
          classId: request.classId,
          value: request.target.value,
          edge: Object.fromEntries(EDGE_ATTR_KEYS.map(key => [key, edgeAttrs[key] ?? null])),
        },
      );

      const relationshipsCreated = result.records[0]?.get('relationshipsCreated')?.toNumber() || 0;
      const duration = Date.now() - startTime;
      
      if (relationshipsCreated === 0) {
        // The reference pre-pass already confirmed the target exists, so zero
        // means the origin finding is outside the link scope (not bound to
        // $classId, or USER-authored), or the target was removed in between.
        this.logger.warn(
          'External link wrote no edge (origin finding not in class/SYSTEM scope, or target removed since the pre-pass)',
          {
          elementId: request.elementId,
          originName: request.originName,
          targetLabel: request.target.label,
          targetProperty: request.target.property,
          targetValue: request.target.value,
          operationId,
          duration,
        });
      } else {
        this.logger.debug('External object linked successfully', {
          elementId: request.elementId,
          originName: request.originName,
          relationshipsCreated,
          operationId,
          duration,
        });
      }

      // Record operation metrics
      this.recordOperation('linkExternalObjects', true, duration, {
        elementId: request.elementId,
        relationshipsCreated,
      });

      return {
        success: true,
        recordsAffected: relationshipsCreated,
      };

    } catch (error) {
      // A transient conflict must reach the managed transaction, which retries it; anything else is logged and
      // the link is skipped, as before.
      if (isRetriableError(error)) {
        this.noteRetriableConflict('linkExternalObjects', operationId, error, Date.now() - startTime);
        throw error;
      }
      const duration = Date.now() - startTime;
      this.recordOperation('linkExternalObjects', false, duration, {
        elementId: request.elementId,
        error: error.message,
      });

      this.logger.error('Failed to link to external object', {
        elementId: request.elementId,
        originName: request.originName,
        targetLabel: request.target.label,
        operationId,
        duration,
        error: error.message,
        stack: error.stack,
      });

      return {
        success: false,
        error: safeErrorMessage(error),
        recordsAffected: 0,
      };
    }
  }

  /**
   * Delete obsolete external objects (exposures/countermeasures)
   * Uses modern Neo4j v5 transaction patterns
   */
  private async deleteObsoleteExternalObjects(
    tx: DatabaseTransaction,
    request: DeleteObsoleteObjectsRequest,
  ): Promise<DatabaseOperationResult> {
    const operationId = `deleteObsolete-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const startTime = Date.now();

    try {
      // Validate relationship type before Cypher interpolation
      const cypherIdentifierRegex = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
      if (!cypherIdentifierRegex.test(request.relation)) {
        throw new Error(`Invalid relationship type: ${request.relation}`);
      }

      this.logger.debug('Deleting obsolete external objects', {
        elementId: request.elementId,
        relation: request.relation,
        validNamesCount: request.validNames.length,
        operationId,
      });

      // The `createdBy = 'SYSTEM' OR createdBy IS NULL` clause protects
      // hand-authored findings (createdBy = 'USER') from being deleted by
      // this cleanup path even if their name is absent from the module's
      // current declaration. Legacy null-createdBy nodes (pre-provenance-
      // field data) are treated as SYSTEM-style and are eligible for
      // cleanup.
      // Anchored at the element and expanded outward: a write never walks a class's incoming edges, where other
      // transactions are creating findings for the same class (Memgraph raises on reading a vertex its snapshot
      // does not hold). The class is checked by property on the far side of the element's own findings.
      const result = await tx.run(
        `
        MATCH (c {id: $elementId})
        WITH c
        MATCH (c)-[r:${request.relation}]->(e)-[:IS_EXPOSURE_OF|IS_COUNTERMEASURE_OF]->(class)
        WHERE class.id = $classId
          AND NOT e.name IN $validNames
          AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
        DETACH DELETE e
        RETURN COUNT(e) as deletedCount
        `,
        {
          elementId: request.elementId,
          validNames: request.validNames,
          classId: request.classId,
        },
      );

      const deletedCount = result.records[0]?.get('deletedCount')?.toNumber() || 0;
      const duration = Date.now() - startTime;

      if (deletedCount > 0) {
        this.logger.debug('Obsolete external objects deleted', {
          elementId: request.elementId,
          relation: request.relation,
          deletedCount,
          operationId,
          duration,
        });
      }

      return {
        success: true,
        recordsAffected: deletedCount,
      };

    } catch (error) {
      // A transient conflict must reach the managed transaction, which retries it.
      if (isRetriableError(error)) {
        this.noteRetriableConflict('deleteObsolete', operationId, error, Date.now() - startTime);
        throw error;
      }
      const duration = Date.now() - startTime;
      
      this.logger.error('Failed to delete obsolete external objects', {
        elementId: request.elementId,
        relation: request.relation,
        operationId,
        duration,
        error: error.message,
        stack: error.stack,
      });

      return {
        success: false,
        error: safeErrorMessage(error),
        recordsAffected: 0,
      };
    }
  }

  /**
   * Tx-bound obsolete-finding cleanup for one class: deletes the element's SYSTEM findings
   * of `classId` whose names the module no longer emits, with their links. Throws on
   * failure, so the caller's transaction rolls back. `changeElementBinding` runs it after
   * its upsert, for every class the element is bound to, so a binding change also leaves
   * exactly what the module declares now.
   */
  public async deleteObsoleteFindingsInTx(
    tx: DatabaseTransaction,
    request: DeleteObsoleteObjectsRequest,
  ): Promise<number> {
    const result = await this.deleteObsoleteExternalObjects(tx, request);
    if (!result.success) throw new Error(`Failed to delete obsolete findings: ${result.error}`);
    return result.recordsAffected ?? 0;
  }

  /**
   * Resolve every reference of a batch of derived findings in one statement, before
   * any edge is written. A reference is linked when it maps onto the closed set of
   * label/key pairs for its field and its node exists. Anything else is not written
   * and does not fail the save: an unresolved RegulatoryRequirement is tolerated
   * (warning only); every other miss is logged at error level, recorded on its
   * finding and returned to the caller.
   */
  private async planReferences(
    tx: DatabaseTransaction,
    scope: { componentId: string; classId: string; findingKind: 'exposure' | 'countermeasure' },
    refs: PlannedReference[],
  ): Promise<ReferencePlan> {
    const classified = refs.map(r => ({ r, c: classifyReference(r.kind, r.ref) }));

    const found = new Set<string>();
    const linkable = classified.flatMap(({ c }) => (c.status === 'allowed' ? [c] : []));
    if (linkable.length > 0) {
      const result = await tx.run(RESOLVE_REFERENCES_CYPHER, resolveReferencesParams(linkable));
      for (const record of result.records) {
        if (!record.get('found')) continue;
        const raw = record.get('pairIndex');
        const pairIndex = typeof raw === 'number' ? raw : raw.toNumber();
        found.add(referenceKey(ALL_REFERENCE_PAIRS[pairIndex], record.get('value')));
      }
    }

    const plan: ReferencePlan = { links: new Map(), unresolved: new Map() };
    const notWritten: { finding: string; field: string; reference: string }[] = [];
    const toleratedMisses: { finding: string; field: string; reference: string }[] = [];
    for (const { r, c } of classified) {
      if (c.status === 'allowed' && found.has(referenceKey(c.pair, c.target.value))) {
        const links = plan.links.get(r.finding) ?? [];
        const key = linkKey(r.relationName, c.pair, c.target.value);
        const same = links.findIndex(link => link.key === key);
        // One edge per type and target: a target named twice is written once, and a
        // justified mention wins over a bare one whatever the order.
        if (same === -1) links.push({ relationName: r.relationName, target: c.target, key });
        else if (!hasJustification(links[same].target) && hasJustification(c.target)) links[same] = { relationName: r.relationName, target: c.target, key };
        plan.links.set(r.finding, links);
      } else if (c.status === 'allowed' && isToleratedWhenUnresolved(c.pair)) {
        toleratedMisses.push({ finding: r.finding, field: r.field, reference: c.target.value });
      } else {
        const reference = c.status === 'allowed' ? c.target.value : c.display;
        notWritten.push({ finding: r.finding, field: r.field, reference });
        const unresolved = plan.unresolved.get(r.finding) ?? [];
        if (!unresolved.includes(reference)) unresolved.push(reference);
        plan.unresolved.set(r.finding, unresolved);
      }
    }

    if (notWritten.length > 0) {
      this.logger.error('Finding references not written: not in the graph, or not an allowed target for their field', {
        elementId: scope.componentId,
        classId: scope.classId,
        findingKind: scope.findingKind,
        references: notWritten,
      });
    }
    if (toleratedMisses.length > 0) {
      this.logger.warn('Regulatory requirement references not in the graph; not linked', {
        elementId: scope.componentId,
        classId: scope.classId,
        findingKind: scope.findingKind,
        references: toleratedMisses,
      });
    }
    return plan;
  }

  /** The distinct unresolved references across a plan, in first-seen order. */
  private static unresolvedOf(plan: ReferencePlan): string[] {
    return [...new Set([...plan.unresolved.values()].flat())];
  }

  /**
   * The module's findings, each with the attributes to write: allowlisted (`sanitise`) and without the values the
   * database cannot store (see describeNonPrimitiveValue). Each such value is dropped with a warning, not thrown,
   * as sanitiseEdgeAttributes does, so one malformed tag list does not cost the element its other findings; a
   * finding that already holds a value for that key keeps it (`SET += ` leaves an absent key alone). A finding
   * whose name is such a value cannot be matched or created, so it is skipped whole, before any read.
   */
  private storableFindings<F extends { name: string }>(
    findings: F[],
    sanitise: (finding: F) => Record<string, unknown>,
    context: { componentId: string; classId: string; findingKind: 'exposure' | 'countermeasure' },
  ): { finding: F; attributes: Record<string, unknown> }[] {
    const out: { finding: F; attributes: Record<string, unknown> }[] = [];
    for (const finding of findings) {
      const attributes = sanitise(finding);
      const violations = propertyViolations(attributes);
      if (violations.some(v => v.key === 'name')) {
        this.logger.warn('Skipping a module finding whose name cannot be stored', { ...context, violations });
        continue;
      }
      if (violations.length > 0) {
        this.logger.warn('Dropping module finding attributes that cannot be stored', {
          ...context,
          finding: attributes.name,
          violations,
        });
        for (const { key } of violations) delete attributes[key];
      }
      out.push({ finding, attributes });
    }
    return out;
  }

  /**
   * The links each of the given SYSTEM findings has now, of the writer's own types and
   * targets, keyed by `linkKey`; and whether the finding carries a disposition not yet
   * flagged for review. Keyed by node id, so two same-named findings (the upsert race)
   * are compared one by one. Read before the upsert, so the reconcile can tell which
   * findings' links the save changes. A finding with no such link has an empty set.
   */
  private async readFindingLinks(
    tx: DatabaseTransaction,
    scope: FindingLinkScope,
    names: string[],
  ): Promise<Map<string, FindingLinksBefore>> {
    const before = new Map<string, FindingLinksBefore>();
    if (names.length === 0) return before;
    const result = await this.runLinkStatement(scope, () =>
      tx.run(
        `
        MATCH (c {id: $elementId})
        WITH c
        MATCH (c)-[:${scope.findingRelation}]->(e)-[:IS_EXPOSURE_OF|IS_COUNTERMEASURE_OF]->(klass)
        WHERE klass.id = $classId AND e.name IN $names AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
        OPTIONAL MATCH (e)-[r:${scope.linkTypes.join('|')}]->(t)
        WHERE any(l IN labels(t) WHERE l IN $targetLabels)
        WITH e, CASE WHEN r IS NULL THEN null ELSE ${linkKeyCypher('r', 't')} END AS linkKey
        RETURN e.id AS findingId, e.name AS findingName, collect(linkKey) AS linkKeys,
               e.dispositionKind IS NOT NULL AND coalesce(e.dispositionStale, false) = false AS flaggable
        `,
        this.linkStatementParams(scope, names),
      ),
    );
    for (const record of result.records) {
      const id = record.get('findingId') as string;
      const keys = new Set(((record.get('linkKeys') as string[]) ?? []).filter(Boolean));
      before.set(id, { name: record.get('findingName') as string, keys, flaggable: record.get('flaggable') === true });
    }
    return before;
  }

  /**
   * Bring the links of the SYSTEM findings this call wrote to the plan: a link of the
   * writer's own types and targets that the policy no longer emits, or that no longer
   * resolves, is deleted. Then a dispositioned finding whose link set changed is flagged
   * `dispositionStale`, as an attribute change flags it. Returns the number flagged.
   * "Changed" compares the links before with the links planned: a planned link the link
   * write skipped (logged there) still counts as written.
   */
  private async reconcileLinks(
    tx: DatabaseTransaction,
    scope: FindingLinkScope,
    names: string[],
    plan: ReferencePlan,
    before: Map<string, FindingLinksBefore>,
  ): Promise<number> {
    if (names.length === 0) return 0;
    const planned = (name: string) => new Set((plan.links.get(name) ?? []).map(link => link.key));
    const keep = names.flatMap(name => [...planned(name)].map(key => `${name}${FINDING_KEY_SEPARATOR}${key}`));

    await this.runLinkStatement(scope, () =>
      tx.run(
        `
        MATCH (c {id: $elementId})
        WITH c
        MATCH (c)-[:${scope.findingRelation}]->(e)-[:IS_EXPOSURE_OF|IS_COUNTERMEASURE_OF]->(klass)
        WHERE klass.id = $classId AND e.name IN $names AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
        MATCH (e)-[r:${scope.linkTypes.join('|')}]->(t)
        WHERE any(l IN labels(t) WHERE l IN $targetLabels)
        WITH e, r, ${linkKeyCypher('r', 't')} AS linkKey
        // A target without its key property is not one the writer links by key: it is left alone.
        WHERE linkKey IS NOT NULL
        WITH e, e.name + $separator + linkKey AS findingLinkKey, collect(r) AS rels
        // A link the policy keeps stays once: any parallel copy of it goes, with every link it dropped.
        WITH CASE WHEN findingLinkKey IN $keep THEN tail(rels) ELSE rels END AS doomed
        UNWIND doomed AS r
        DELETE r
        RETURN count(*) AS prunedCount
        `,
        { ...this.linkStatementParams(scope, names), keep, separator: FINDING_KEY_SEPARATOR },
      ),
    );

    const changed = [...before.entries()]
      .filter(([, { name, keys, flaggable }]) => {
        if (!flaggable) return false;
        const now = planned(name);
        return now.size !== keys.size || [...now].some(key => !keys.has(key));
      })
      .map(([id]) => id);
    if (changed.length === 0) return 0;

    const flipped = await this.runLinkStatement(scope, () =>
      tx.run(
        `
        MATCH (c {id: $elementId})
        WITH c
        MATCH (c)-[:${scope.findingRelation}]->(e)-[:IS_EXPOSURE_OF|IS_COUNTERMEASURE_OF]->(klass)
        WHERE klass.id = $classId AND e.id IN $ids AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
          AND e.dispositionKind IS NOT NULL AND coalesce(e.dispositionStale, false) = false
        SET e.dispositionStale = true
        RETURN count(e) AS linkStaleFlipped
        `,
        { elementId: scope.componentId, classId: scope.classId, ids: changed },
      ),
    );
    const raw = flipped.records[0]?.get('linkStaleFlipped');
    const count = typeof raw === 'number' ? raw : typeof raw?.toNumber === 'function' ? raw.toNumber() : Number(raw ?? 0);
    if (count > 0) {
      this.logger.log('Dispositions flipped stale by a change of their links', {
        elementId: scope.componentId,
        classId: scope.classId,
        flippedCount: count,
      });
    }
    return count;
  }

  private linkStatementParams(scope: FindingLinkScope, names: string[]) {
    return {
      elementId: scope.componentId,
      classId: scope.classId,
      names,
      targetLabels: REFERENCE_LABELS,
    };
  }

  /** A transient conflict reaches the managed transaction, which retries it; any other error fails the write. */
  private async runLinkStatement<T>(scope: FindingLinkScope, run: () => Promise<T>): Promise<T> {
    const startTime = Date.now();
    const operationId = `reconcileLinks-${startTime}-${Math.random().toString(36).substr(2, 9)}`;
    try {
      return await run();
    } catch (error) {
      if (isRetriableError(error)) this.noteRetriableConflict('reconcileLinks', operationId, error, Date.now() - startTime);
      else this.logger.error('Failed to reconcile finding links', { elementId: scope.componentId, classId: scope.classId, operationId, error: safeErrorMessage(error) });
      throw error;
    }
  }

  /**
   * Tx-bound exposure upsert primitive. Runs the scoped Cypher upsert
   * + MITRE technique linking for each exposure in `request.exposures`.
   * Does NOT run obsolete-finding cleanup — that semantic belongs to the
   * caller (the `setInstantiationAttributes` rebuild path keeps the
   * legacy "match module exactly" behavior; `changeElementBinding`'s flow
   * runs an explicit destructive sweep before this and a per-class cleanup
   * after it, `deleteObsoleteFindingsInTx`). It does reconcile the
   * links of each finding it writes to that finding's resolved references,
   * and flags a dispositioned finding whose links changed (`staleFlipped`).
   *
   * Public so `ElementBindingService` can call it from inside its own
   * `executeWrite` transaction. Returns the list of finding names that
   * landed, deduplicated by Cypher's `RETURN DISTINCT`.
   */
  public async upsertExposuresInTx(
    tx: DatabaseTransaction,
    request: UpsertExposuresRequest,
  ): Promise<UpsertFindingsResult> {
    await lockElementInTx(tx, request.componentId);
    const exposures = this.storableFindings(request.exposures, sanitiseExposureAttrs, {
      componentId: request.componentId,
      classId: request.classId,
      findingKind: 'exposure',
    });
    const plan = await this.planReferences(
      tx,
      { componentId: request.componentId, classId: request.classId, findingKind: 'exposure' },
      exposures.flatMap(({ finding: exposure }) =>
        (exposure.exploitedBy || []).map(ref => ({
          finding: exposure.name,
          field: 'exploitedBy',
          relationName: 'EXPLOITED_BY',
          kind: 'technique' as const,
          ref,
        })),
      ),
    );

    const scope: FindingLinkScope = {
      componentId: request.componentId,
      classId: request.classId,
      findingRelation: 'HAS_EXPOSURE',
      linkTypes: EXPOSURE_LINK_TYPES,
    };
    const names = [...new Set(exposures.map(({ finding }) => finding.name))];
    const before = await this.readFindingLinks(tx, scope, names);

    const instantiated: string[] = [];
    for (const { finding: exposure, attributes } of exposures) {
      // Scoped exposure upsert: USER-authored same-name nodes are
      // invisible to the OPTIONAL MATCH (scoped to SYSTEM-or-null
      // createdBy), so a class-derived exposure named "X" coexists with
      // a hand-authored "X" rather than silently merging. The
      // FOREACH(_ IN CASE WHEN ...) construct is Cypher's idiom for a
      // conditional CREATE (MERGE doesn't accept WHERE on its pattern).
      // RETURN DISTINCT defends against duplicate-row returns in the
      // documented v1 concurrent-upsert race.
      //
      // NOTE: `name` MUST be set inline at CREATE time. Without it, the
      // post-FOREACH MATCH (which filters by name) cannot find the
      // just-created node, and the subsequent SET silently no-ops.
      const result = await tx.run(
        `
        MATCH (c {id: $componentId})
        WITH c
        MATCH (klass {id: $classId})
        WHERE any(l IN labels(klass) WHERE l ENDS WITH 'Class')
        WITH c, klass
        OPTIONAL MATCH (c)-[:HAS_EXPOSURE]->(existing:Exposure {name: $attributes.name})-[:IS_EXPOSURE_OF]->(ofClass)
          WHERE ofClass = klass AND (existing.createdBy = 'SYSTEM' OR existing.createdBy IS NULL)
        WITH c, klass, existing
        FOREACH (_ IN CASE WHEN existing IS NULL THEN [1] ELSE [] END |
          CREATE (c)-[:HAS_EXPOSURE]->(:Exposure {
            id: randomUUID(),
            name: $attributes.name,
            createdBy: 'SYSTEM'
          })-[:IS_EXPOSURE_OF]->(klass)
        )
        WITH c, klass
        MATCH (c)-[:HAS_EXPOSURE]->(e:Exposure {name: $attributes.name})-[:IS_EXPOSURE_OF]->(ofClass)
        WHERE ofClass = klass AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)
        SET e += $attributes
        SET e.createdBy = 'SYSTEM'
        SET e.unresolvedReferences = $unresolvedReferences
        RETURN DISTINCT e.name AS instantiatedName
        `,
        {
          componentId: request.componentId,
          attributes,
          classId: request.classId,
          unresolvedReferences: plan.unresolved.get(exposure.name) ?? null,
        },
      );
      for (const record of result.records) {
        const name = record.get('instantiatedName') as string | null;
        if (name) instantiated.push(name);
      }

      // Link the techniques the pre-pass resolved.
      for (const { relationName, target } of plan.links.get(exposure.name) ?? []) {
        await this.linkToExternalObject(tx, {
          elementId: request.componentId,
          elementToOriginRelation: 'HAS_EXPOSURE',
          originName: exposure.name,
          relationName,
          classId: request.classId,
          target,
        });
      }
    }
    const staleFlipped = await this.reconcileLinks(tx, scope, names, plan, before);
    return { instantiated, unresolved: SetInstantiationAttributesService.unresolvedOf(plan), staleFlipped };
  }

  /**
   * Session-bound exposure upsert used by the `setInstantiationAttributes`
   * rebuild path. Opens an executeWrite transaction, delegates the
   * per-exposure work to `upsertExposuresInTx`, and then runs the
   * obsolete-cleanup step that gives this entry point its
   * "match the module's current declaration" semantic.
   */
  private async upsertExposures(
    session: DatabaseSession,
    request: UpsertExposuresRequest,
  ): Promise<DatabaseOperationResult> {
    const operationId = `upsertExposures-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const startTime = Date.now();

    try {
      this.logger.debug('Upserting exposures', {
        componentId: request.componentId,
        exposureCount: request.exposures.length,
        operationId,
      });

      const exposureNames = request.exposures.map((exposure) => exposure.name);
      let totalProcessed = 0;
      let unresolvedReferences: string[] = [];
      let staleFlippedCount = 0;

      await session.executeWrite(async (tx: DatabaseTransaction) => {
        const { instantiated, unresolved, staleFlipped } = await this.upsertExposuresInTx(tx, request);
        totalProcessed = instantiated.length;
        unresolvedReferences = unresolved;
        staleFlippedCount = staleFlipped;

        // Clean up obsolete exposures (rebuild-to-match semantic — owned
        // by setInstantiationAttributes; ElementBindingService runs its own
        // sweep before upsertExposuresInTx and deleteObsoleteFindingsInTx after it).
        const deleteRequest: DeleteObsoleteObjectsRequest = {
          elementId: request.componentId,
          relation: 'HAS_EXPOSURE',
          validNames: exposureNames,
          classId: request.classId,
        };

        const deleteResult = await this.deleteObsoleteExternalObjects(tx, deleteRequest);
        if (!deleteResult.success) {
          throw this.createSetInstantiationError(
            'DATABASE_ERROR',
            `Failed to delete obsolete exposures: ${deleteResult.error}`,
            request.componentId
          );
        }
      });

      const duration = Date.now() - startTime;
      this.recordOperation('upsertExposures', true, duration, {
        componentId: request.componentId,
        exposureCount: request.exposures.length,
        totalProcessed,
      });

      this.logger.debug('Exposures upserted successfully', {
        componentId: request.componentId,
        exposureCount: request.exposures.length,
        totalProcessed,
        operationId,
        duration,
      });

      return {
        success: true,
        recordsAffected: totalProcessed,
        unresolvedReferences,
        staleFlippedCount,
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      this.recordOperation('upsertExposures', false, duration, {
        componentId: request.componentId,
        exposureCount: request.exposures.length,
        error: error.message,
      });

      this.logger.error('Failed to upsert exposures', {
        componentId: request.componentId,
        exposureCount: request.exposures.length,
        operationId,
        duration,
        error: error.message,
        stack: error.stack,
      });

      return {
        success: false,
        error: safeErrorMessage(error),
        recordsAffected: 0,
      };
    }
  }

  /**
   * Tx-bound countermeasure upsert primitive. Symmetric to
   * `upsertExposuresInTx` — see that method's docblock. No obsolete cleanup;
   * the links of each countermeasure it writes are reconciled.
   */
  public async upsertCountermeasuresInTx(
    tx: DatabaseTransaction,
    request: UpsertCountermeasuresRequest,
  ): Promise<UpsertFindingsResult> {
    await lockElementInTx(tx, request.componentId);
    const countermeasures = this.storableFindings(request.countermeasures, sanitiseCountermeasureAttrs, {
      componentId: request.componentId,
      classId: request.classId,
      findingKind: 'countermeasure',
    });
    // respondsWith is the identity block (mitigations, D3FEND techniques, regulatory
    // requirements); each verb block → COUNTERMEASURE_<VERB> edges to techniques.
    // relationName comes only from the closed COUNTERMEASURE_VERB_EDGES map.
    const plan = await this.planReferences(
      tx,
      { componentId: request.componentId, classId: request.classId, findingKind: 'countermeasure' },
      countermeasures.flatMap(({ finding: countermeasure }) => [
        ...(countermeasure.respondsWith || []).map(ref => ({
          finding: countermeasure.name,
          field: 'respondsWith',
          relationName: 'RESPONDS_WITH',
          kind: 'response' as const,
          ref,
        })),
        ...(Object.keys(COUNTERMEASURE_VERB_EDGES) as (keyof typeof COUNTERMEASURE_VERB_EDGES)[]).flatMap(field =>
          ((countermeasure[field] as unknown[] | undefined) || []).map(ref => ({
            finding: countermeasure.name,
            field,
            relationName: COUNTERMEASURE_VERB_EDGES[field],
            kind: 'technique' as const,
            ref,
          })),
        ),
      ]),
    );

    const scope: FindingLinkScope = {
      componentId: request.componentId,
      classId: request.classId,
      findingRelation: 'HAS_COUNTERMEASURE',
      linkTypes: COUNTERMEASURE_LINK_TYPES,
    };
    const names = [...new Set(countermeasures.map(({ finding }) => finding.name))];
    const before = await this.readFindingLinks(tx, scope, names);

    const instantiated: string[] = [];
    for (const { finding: countermeasure, attributes } of countermeasures) {
      // Scoped countermeasure upsert (mirrors the exposure variant). See
      // upsertExposuresInTx sibling for full pattern rationale and the
      // `name` inline-set requirement.
      const result = await tx.run(
        `
        MATCH (c {id: $componentId})
        WITH c
        MATCH (klass {id: $classId})
        WHERE any(l IN labels(klass) WHERE l ENDS WITH 'Class')
        WITH c, klass
        OPTIONAL MATCH (c)-[:HAS_COUNTERMEASURE]->(existing:Countermeasure {name: $attributes.name})-[:IS_COUNTERMEASURE_OF]->(ofClass)
          WHERE ofClass = klass AND (existing.createdBy = 'SYSTEM' OR existing.createdBy IS NULL)
        WITH c, klass, existing
        FOREACH (_ IN CASE WHEN existing IS NULL THEN [1] ELSE [] END |
          CREATE (c)-[:HAS_COUNTERMEASURE]->(:Countermeasure {
            id: randomUUID(),
            name: $attributes.name,
            createdBy: 'SYSTEM'
          })-[:IS_COUNTERMEASURE_OF]->(klass)
        )
        WITH c, klass
        MATCH (c)-[:HAS_COUNTERMEASURE]->(cm:Countermeasure {name: $attributes.name})-[:IS_COUNTERMEASURE_OF]->(ofClass)
        WHERE ofClass = klass AND (cm.createdBy = 'SYSTEM' OR cm.createdBy IS NULL)
        SET cm += $attributes
        SET cm.createdBy = 'SYSTEM'
        SET cm.unresolvedReferences = $unresolvedReferences
        RETURN DISTINCT cm.name AS instantiatedName
        `,
        {
          componentId: request.componentId,
          attributes,
          classId: request.classId,
          unresolvedReferences: plan.unresolved.get(countermeasure.name) ?? null,
        },
      );
      for (const record of result.records) {
        const name = record.get('instantiatedName') as string | null;
        if (name) instantiated.push(name);
      }

      // Link the references the pre-pass resolved; each ref's attributes (e.g.
      // justification) ride onto the edge via linkToExternalObject.
      for (const { relationName, target } of plan.links.get(countermeasure.name) ?? []) {
        await this.linkToExternalObject(tx, {
          elementId: request.componentId,
          elementToOriginRelation: 'HAS_COUNTERMEASURE',
          originName: countermeasure.name,
          relationName,
          classId: request.classId,
          target,
        });
      }
    }
    const staleFlipped = await this.reconcileLinks(tx, scope, names, plan, before);
    return { instantiated, unresolved: SetInstantiationAttributesService.unresolvedOf(plan), staleFlipped };
  }

  /**
   * Session-bound countermeasure upsert used by the
   * `setInstantiationAttributes` rebuild path. Delegates the per-cm work to
   * `upsertCountermeasuresInTx`, then runs the obsolete-cleanup step.
   */
  private async upsertCountermeasures(
    session: DatabaseSession,
    request: UpsertCountermeasuresRequest,
  ): Promise<DatabaseOperationResult> {
    const operationId = `upsertCountermeasures-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const startTime = Date.now();

    try {
      this.logger.debug('Upserting countermeasures', {
        componentId: request.componentId,
        countermeasureCount: request.countermeasures.length,
        operationId,
      });

      const countermeasureNames = request.countermeasures.map(
        (countermeasure) => countermeasure.name,
      );
      let totalProcessed = 0;
      let unresolvedReferences: string[] = [];
      let staleFlippedCount = 0;

      await session.executeWrite(async (tx: DatabaseTransaction) => {
        const { instantiated, unresolved, staleFlipped } = await this.upsertCountermeasuresInTx(tx, request);
        totalProcessed = instantiated.length;
        unresolvedReferences = unresolved;
        staleFlippedCount = staleFlipped;

        const deleteRequest: DeleteObsoleteObjectsRequest = {
          elementId: request.componentId,
          relation: 'HAS_COUNTERMEASURE',
          validNames: countermeasureNames,
          classId: request.classId,
        };

        const deleteResult = await this.deleteObsoleteExternalObjects(tx, deleteRequest);
        if (!deleteResult.success) {
          throw this.createSetInstantiationError(
            'DATABASE_ERROR',
            `Failed to delete obsolete countermeasures: ${deleteResult.error}`,
            request.componentId
          );
        }
      });

      const duration = Date.now() - startTime;
      this.recordOperation('upsertCountermeasures', true, duration, {
        componentId: request.componentId,
        countermeasureCount: request.countermeasures.length,
        totalProcessed,
      });

      this.logger.debug('Countermeasures upserted successfully', {
        componentId: request.componentId,
        countermeasureCount: request.countermeasures.length,
        totalProcessed,
        operationId,
        duration,
      });

      return {
        success: true,
        recordsAffected: totalProcessed,
        unresolvedReferences,
        staleFlippedCount,
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      this.recordOperation('upsertCountermeasures', false, duration, {
        componentId: request.componentId,
        countermeasureCount: request.countermeasures.length,
        error: error.message,
      });

      this.logger.error('Failed to upsert countermeasures', {
        componentId: request.componentId,
        countermeasureCount: request.countermeasures.length,
        operationId,
        duration,
        error: error.message,
        stack: error.stack,
      });

      return {
        success: false,
        error: safeErrorMessage(error),
        recordsAffected: 0,
      };
    }
  }

  /**
   * Set instantiation attributes with modern Neo4j v5 patterns and proper session management
   * Supports batch processing for frequent frontend updates
   */
  /**
   * `quiet` moves the per-save log lines (no-op, success, failure) to debug, for a caller that saves many elements
   * and reports them in one summary of its own.
   */
  async setAttributes(
    request: SetAttributesRequest,
    context?: AuthorizationContext,
    { quiet = false }: { quiet?: boolean } = {},
  ): Promise<SetAttributesResult> {
    const operationId = `setAttributes-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const startTime = Date.now();
    const session = this.neo4jDriver.session({
      database: this.configService.get('database.name'),
    }) as DatabaseSession;
    // What the answers' write committed, reported even when the evaluation after it fails: the answers did change.
    let committed: Pick<SetAttributesResult, 'valueChanged' | 'changedKeys' | 'elementType'> = {};

    try {
      this.logger.debug('Setting instantiation attributes', {
        componentId: request.componentId,
        classId: request.classId,
        operationId,
        attributeKeys: Object.keys(request.attributes),
      });

      // Input validation
      const validation = this.validateSetAttributesRequest(request);
      if (!validation.isValid) {
        throw this.createSetInstantiationError(
          'VALIDATION_ERROR',
          `Invalid request: ${validation.errors.join(', ')}`,
          request.componentId,
          request.classId
        );
      }

      // Authorization check (blank implementation as per established pattern)
      await this.checkAuthorization(context, 'setInstantiationAttributes', {
        componentId: request.componentId,
        classId: request.classId,
      });

      // Statement 0 (a lock and a read, see below), then a two-statement Cypher:
      //  Statement 1: write attributes AND detect whether any value actually changed
      //               (compares priorAttrs vs newAttrs element-wise; direct `<>` is
      //               correct on Memgraph 3.8.1 for both scalars AND lists —
      //               toString() was rejected because it throws on list-valued
      //               properties).
      //  Statement 2: when statement 1 reported a real value change, flip
      //               `dispositionStale = true` on the element's dispositioned
      //               findings — a sibling pair of single-edge statements: the
      //               exposure flip (HAS_EXPOSURE, for component-like elements)
      //               and the countermeasure flip (HAS_COUNTERMEASURE, for a
      //               Control). The two are disjoint per element (a node carries
      //               exposures XOR countermeasures), so each no-ops for the
      //               wrong element type; the returned `staleFlippedCount` sums
      //               both. Gated at the TS level on `valueChanged` (see the note
      //               at the gate below for why we don't rely on the WHERE
      //               returning zero rows), and skipped when only contributed
      //               fields changed. The same change removes the element's
      //               policy stamp for the class in this transaction, so an
      //               evaluation that then fails leaves the binding unstamped
      //               for the re-evaluation sweep (the stamp's known limits are
      //               in SET_INSTANTIATION_ATTRIBUTES.md, "The policy stamp").
      // Use label-free matching on the seed node to support all element types
      // (Component, SecurityBoundary, DataFlow, Data, Control).
      const txResult = await session.executeWrite(async (tx: DatabaseTransaction) => {
        // ----- Statement 0 (only for a request that writes a value) -----
        // The request was checked on its own; the write merges it into the answers already stored. Lock the
        // element first (the read below decides the write, across processes too), read the stored answers, and
        // let the request's shape win: a stored key whose place disagrees with one the request writes (a whole
        // list `tags` against `tags[0]`, or the reverse — what an import and a later update leave — at any depth)
        // is cleared in this same write. Then refuse a merge that would still leave out a key the request writes,
        // or one the stored answers alone kept; thrown here, nothing is written. A request that writes nothing (the
        // re-evaluation sweep's {}, or one that only clears) cannot do either, and skips both statements.
        let attributes = request.attributes;
        let answersChange = true;
        if (requestWrites(request.attributes)) {
          await lockElementInTx(tx, request.componentId);
          const r0 = await tx.run(STORED_ATTRIBUTES_CYPHER, { componentId: request.componentId, classId: request.classId });
          // An element bound to one class more than once has one row per binding; statement 1 writes them all, so all
          // are read and merged here.
          const rows: Record<string, unknown>[] = r0.records.map((rec: any) => rec.get('storedAttrs') ?? {});
          const stored: Record<string, unknown> = Object.assign({}, ...rows);
          attributes = withRequestShapes(stored, request.attributes);
          const refused = flatKeysRefusedByMerge(stored, attributes);
          if (refused.length > 0) {
            throw this.createSetInstantiationError(
              'VALIDATION_ERROR',
              `Invalid request: ${capErrorLines(refused).join(', ')}`,
              request.componentId,
              request.classId,
            );
          }
          answersChange = rows.length === 0 || rows.some((row) => changesAnswers(row, attributes));
        }

        // ----- Statement 1 -----
        // Orphan-aware: :HAS_CLASS implicitly excludes orphans — setting
        // attributes on an instantiation requires the class to be active
        // (operators can't reconfigure retired classes).
        const r1 = await tx.run(
          `
          MATCH (c {id: $componentId})
          WITH c
          // The class is reached over the element's own binding (never from the class's side, whose edges other
          // writes are changing); only its HAS_CLASS edges, which module installs write, are read backwards.
          MATCH (c)-[r:IS_INSTANCE_OF]->(t)
          WHERE t.id = $classId
          MATCH (t)<-[:HAS_CLASS]-(m:Module)
          // First WITH: snapshot priorAttrs from the relationship BEFORE any SET.
          WITH c, t, m, r, properties(r) AS priorAttrs, $attributes AS newAttrs
          // Second WITH: materialise changedKeys as a scalar list.
          // Direct Cypher equality is element-wise on lists and exact on scalars.
          // toString() coercion was rejected: it throws at runtime on list-valued
          // properties.
          // classKeysSame: every key the request writes is a contributed one or
          // keeps its value. A comparison that gives null (a list holding null)
          // counts as a change here, where changedKeys' <> leaves the key out.
          // stampCurrent: the element's findings for the class follow its current
          // policy (shared with the re-evaluation sweep).
          WITH c, t, m, r, newAttrs,
               [k IN keys(newAttrs)
                  WHERE (NOT k IN keys(priorAttrs))
                     OR (priorAttrs[k] IS NULL AND newAttrs[k] IS NOT NULL)
                     OR (priorAttrs[k] IS NOT NULL AND newAttrs[k] IS NULL)
                     OR (priorAttrs[k] IS NOT NULL AND newAttrs[k] IS NOT NULL
                         AND priorAttrs[k] <> newAttrs[k])
               ] AS changedKeys,
               all(k IN keys(newAttrs)
                  WHERE k STARTS WITH $contributedPrefix
                     OR (priorAttrs[k] IS NULL AND newAttrs[k] IS NULL)
                     OR coalesce(priorAttrs[k] = newAttrs[k], false)
               ) AS classKeysSame,
               ${stampCurrentCypher('c', 't')} AS stampCurrent
          // Third WITH: pin valueChanged as a scalar so the planner can't
          // re-read properties(r) after the SET below.
          WITH c, t, m, r, newAttrs, size(changedKeys) > 0 AS valueChanged, changedKeys, classKeysSame, stampCurrent
          SET r += newAttrs
          RETURN m.name AS moduleName, labels(c)[0] AS type,
                 valueChanged AS valueChanged,
                 changedKeys AS changedKeys,
                 classKeysSame AS classKeysSame,
                 stampCurrent AS stampCurrent,
                 t.policyHash AS policyHash
          `,
          {
            componentId: request.componentId,
            classId: request.classId,
            attributes,
            contributedPrefix: CONTRIBUTED_ATTRIBUTE_PREFIX,
            ...stampCurrentParams(),
          },
        );

        if (r1.records.length === 0 ||
            !r1.records[0].get('moduleName') ||
            !r1.records[0].get('type')) {
          const diagnosis = await this.diagnoseSetAttributesFailure(
            tx,
            request.componentId,
            request.classId,
          );
          throw this.createSetInstantiationError(
            'DATABASE_ERROR',
            diagnosis,
            request.componentId,
            request.classId
          );
        }

        // Statement 1 returns one row per binding, so an element bound twice to one class gives two rows; every row
        // counts.
        const rows: Array<{ get: (key: string) => unknown }> = r1.records;
        // A key changed, and the answers did: moving an answer to the other shape alone flips nothing stale.
        const valueChanged = rows.some((row) => row.get('valueChanged') === true) && answersChange;
        const changedKeys = [...new Set(rows.flatMap((row) => (row.get('changedKeys') as string[] | null) ?? []))];
        // Only contributed fields changed: the class's findings do not read them (their evaluation input leaves them
        // out), so they flip nothing stale, and need no evaluation while the findings follow the class's current
        // answers under its current policy (stampCurrent on every row).
        const contributedOnly =
          valueChanged &&
          changedKeys.length > 0 &&
          changedKeys.every((key) => key.startsWith(CONTRIBUTED_ATTRIBUTE_PREFIX)) &&
          rows.every((row) => row.get('classKeysSame') === true);
        const stampCurrent = rows.every((row) => row.get('stampCurrent') === true);

        // ----- Statement 2 -----
        // Flip dispositionStale on every dispositioned exposure of the element
        // when statement 1 reported a real value change. The Cypher itself is
        // safe to run unconditionally (its WHERE filter returns zero rows when
        // valueChanged is false), but Memgraph 3.8.1's planner does not
        // constant-fold a Bolt-parameter boolean ahead of the seed lookup, so
        // an unconditional run wastes a `MATCH (c {id})-[:HAS_EXPOSURE]->(e)`
        // expansion on every no-op save. We gate at the TS level instead —
        // skipping the round-trip entirely when there's nothing to flip. The
        // post-state (`staleFlippedCount = 0` when valueChanged is false) is
        // identical to running the Cypher; the invariant is preserved.
        let staleFlippedCount = 0;
        if (valueChanged && !contributedOnly) {
          // Coerce a Memgraph count() (Neo4j Integer) to a JS number defensively.
          const coerceCount = (raw: any): number =>
            typeof raw === 'number'
              ? raw
              : typeof raw?.toNumber === 'function'
                ? raw.toNumber()
                : Number(raw ?? 0);

          // Exposure flip — matches the not-yet-stale dispositioned exposures of
          // a component element (zero rows for a Control, which has no
          // HAS_EXPOSURE edges). The already-stale exclusion keeps
          // staleFlippedCount reporting *newly* flipped rows, so a second
          // attribute change doesn't re-count rows already pending review.
          const r2 = await tx.run(
            `
            MATCH (c {id: $componentId})-[:HAS_EXPOSURE]->(e:Exposure)
            WHERE e.dispositionKind IS NOT NULL
              AND coalesce(e.dispositionStale, false) = false
              // A held finding follows the held data's input, not the holder's own answers.
              AND coalesce(e.heldData, false) = false
            SET e.dispositionStale = true
            RETURN count(e) AS staleFlippedCount
            `,
            { componentId: request.componentId },
          );

          // Sibling countermeasure flip — matches the dispositioned
          // countermeasures of a Control element (zero rows for a component,
          // which has no HAS_COUNTERMEASURE edges). The two are disjoint per
          // element: a component carries exposures, a Control carries
          // countermeasures, never both on one node.
          const r2cm = await tx.run(
            `
            MATCH (c {id: $componentId})-[:HAS_COUNTERMEASURE]->(cm:Countermeasure)
            WHERE cm.dispositionKind IS NOT NULL
              AND coalesce(cm.dispositionStale, false) = false
            SET cm.dispositionStale = true
            RETURN count(cm) AS staleFlippedCount
            `,
            { componentId: request.componentId },
          );

          staleFlippedCount =
            coerceCount(r2.records[0]?.get('staleFlippedCount')) +
            coerceCount(r2cm.records[0]?.get('staleFlippedCount'));

          // The class answers changed, so the findings no longer follow them until the evaluation below succeeds and
          // stamps again. Removed in this write, so an evaluation that fails leaves the binding unstamped, for the
          // re-evaluation sweep, rather than stamped over findings a contributed-only save would then leave alone.
          // An issue derives nothing, so it is neither stamped nor unstamped.
          if (r1.records[0].get('type') !== 'Issue') {
            await this.unstampPolicyInTx(tx, request.componentId, request.classId);
          }
        }

        // Read before the module evaluates, so the stamp written after it never names a newer policy than the one
        // evaluated (an install between the two only makes the stamp older, and the binding is re-evaluated).
        const policyHash = r1.records[0].get('policyHash');
        return {
          moduleName: r1.records[0].get('moduleName') as string,
          componentType: r1.records[0].get('type') as ComponentType,
          valueChanged,
          changedKeys,
          leavesFindings: contributedOnly && stampCurrent,
          staleFlippedCount,
          policyHash: typeof policyHash === 'string' ? policyHash : null,
        };
      });
      const metadata = {
        moduleName: txResult.moduleName,
        componentType: txResult.componentType,
      };
      const valueChanged = txResult.valueChanged;
      const changedKeys = txResult.changedKeys;
      const staleFlippedCount = txResult.staleFlippedCount;
      committed = { valueChanged, changedKeys, elementType: txResult.componentType };

      // Observability: log the stale-flip outcome.
      if (valueChanged && staleFlippedCount > 0) {
        this.logger.log('Dispositions flipped stale by attribute change', {
          componentId: request.componentId,
          classId: request.classId,
          flippedCount: staleFlippedCount,
          changedAttributeKeys: changedKeys,
        });
      } else if (!valueChanged) {
        this.logger[quiet ? 'debug' : 'log']('setInstantiationAttributes no-op (no value change)', {
          componentId: request.componentId,
          classId: request.classId,
        });
      }

      this.logger.debug('Component metadata retrieved', {
        componentId: request.componentId,
        moduleName: metadata.moduleName,
        componentType: metadata.componentType,
        operationId,
      });

      // Get module instance
      const moduleInstance = this.moduleRegistry.getModuleByName(metadata.moduleName);
      if (!moduleInstance) {
        throw this.createSetInstantiationError(
          'MODULE_ERROR',
          `Module not found: ${metadata.moduleName}`,
          request.componentId,
          request.classId
        );
      }

      // Process based on component type (preserving existing business logic).
      // Unresolved references never fail the save: they are recorded on their
      // findings and returned alongside success.
      let unresolvedReferences: string[] | undefined;
      let linkStaleFlipped = 0;
      if (txResult.leavesFindings) {
        // Only contributed fields changed, and the findings already follow the class's current answers under its
        // current policy: an evaluation would derive them again unchanged.
        this.logger.debug('Only contributed fields changed and the findings are current; not re-evaluated', {
          componentId: request.componentId,
          classId: request.classId,
          changedAttributeKeys: changedKeys,
          operationId,
        });
      } else if (metadata.componentType === 'Issue') {
        // Issues don't require additional processing
        this.logger.debug('Issue component processed', {
          componentId: request.componentId,
          operationId,
        });
      } else if (metadata.componentType === 'Control') {
        // Handle countermeasures for controls
        ({ unresolved: unresolvedReferences, staleFlipped: linkStaleFlipped } = await this.processControlCountermeasures(
          session,
          request.componentId,
          request.classId,
          moduleInstance,
          operationId,
          context?.token
        ));
      } else {
        // Handle exposures for other component types
        ({ unresolved: unresolvedReferences, staleFlipped: linkStaleFlipped } = await this.processComponentExposures(
          session,
          request.componentId,
          request.classId,
          moduleInstance,
          operationId,
          context?.token
        ));
      }
      // An issue derives nothing, so it is neither stamped nor unstamped; findings left alone keep their stamp.
      if (!txResult.leavesFindings && metadata.componentType !== 'Issue') {
        const stampHash = await this.policyHashToStamp(moduleInstance, request.classId, txResult.policyHash);
        await this.stampPolicy(session, request.componentId, request.classId, stampHash, operationId);
      }

      // Record successful operation
      const duration = Date.now() - startTime;
      this.recordOperation('setAttributes', true, duration, {
        componentId: request.componentId,
        classId: request.classId,
        componentType: metadata.componentType,
        moduleName: metadata.moduleName,
      });

      this.logger[quiet ? 'debug' : 'log']('Instantiation attributes set successfully', {
        componentId: request.componentId,
        classId: request.classId,
        componentType: metadata.componentType,
        moduleName: metadata.moduleName,
        operationId,
        duration,
      });

      return {
        success: true,
        ...committed,
        // Flagged by the attribute change, plus findings whose links this save changed.
        staleFlippedCount: staleFlippedCount + linkStaleFlipped,
        unresolvedReferences: unresolvedReferences?.length ? unresolvedReferences : undefined,
        metadata: {
          operationId,
          timestamp: new Date().toISOString(),
          duration,
          componentId: request.componentId,
          classId: request.classId,
          componentType: metadata.componentType,
          moduleName: metadata.moduleName,
        },
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      this.recordOperation('setAttributes', false, duration, {
        componentId: request.componentId,
        classId: request.classId,
        error: error.message,
      });

      this.logger[quiet ? 'debug' : 'error']('Failed to set instantiation attributes', {
        componentId: request.componentId,
        classId: request.classId,
        operationId,
        duration,
        error: error.message,
        stack: error.stack,
      });

      // setAttributes catches its own failures and returns a result (it does
      // not rethrow — the batch path resolves on this). Preserve the structured
      // diagnosis from createSetInstantiationError (curated, client-safe — e.g.
      // the wrong-class-kind message) so the resolver can surface it; mask only
      // unanticipated errors via safeErrorMessage.
      const structured = isSetInstantiationError(error);
      return {
        success: false,
        ...committed,
        error: structured ? error.message : safeErrorMessage(error),
        errorCode: structured ? error.type : 'UNKNOWN_ERROR',
        metadata: {
          operationId,
          timestamp: new Date().toISOString(),
          duration,
          componentId: request.componentId,
          classId: request.classId,
        },
      };

    } finally {
      // Ensure session is always closed (modern pattern)
      await session.close();
    }
  }

  /**
   * The hash to stamp after `moduleInstance` evaluated `classId`, given the class's stored hash read before the
   * evaluation: that hash, when the module evaluates with the same policy, and null otherwise. A module that cannot
   * report its hash is taken at the stored one. On a rolling or multi-instance deployment an instance still holding an
   * older policy then leaves the binding unstamped, and a later sweep re-evaluates it.
   */
  public async policyHashToStamp(moduleInstance: DTModule, classId: string, storedHash: string | null): Promise<string | null> {
    if (!storedHash) return null;
    if (typeof moduleInstance.getPolicyHash !== 'function') return storedHash;
    try {
      return (await moduleInstance.getPolicyHash(classId)) === storedHash ? storedHash : null;
    } catch {
      return null;
    }
  }

  /**
   * Record on the element that its findings for `classId` follow the policy with hash `policyHash`.
   * Inside the caller's transaction, for a write that derives findings in one (the binding change).
   */
  public async stampPolicyInTx(tx: DatabaseTransaction, elementId: string, classId: string, policyHash: string): Promise<void> {
    await tx.run(STAMP_POLICY_CYPHER, stampPolicyParams(elementId, classId, policyHash));
  }

  /**
   * Record on the element that its findings for `classId` follow no policy the platform can name: remove its stamp for
   * the class, so an older one does not go on vouching for them. A no-op when it holds none. Inside the caller's
   * transaction, as `stampPolicyInTx`.
   */
  public async unstampPolicyInTx(tx: DatabaseTransaction, elementId: string, classId: string): Promise<void> {
    await tx.run(UNSTAMP_POLICY_CYPHER, unstampPolicyParams(elementId, classId));
  }

  /**
   * The save's stamp, in its own transaction once the findings are written: `policyHash` when there is one to stamp,
   * otherwise the class's stamp removed. A failure here does not fail the save: the findings are already right. A failed
   * stamp leaves the binding to be re-evaluated once more; a failed removal leaves the earlier stamp until a later save
   * replaces or removes it.
   */
  private async stampPolicy(
    session: DatabaseSession,
    elementId: string,
    classId: string,
    policyHash: string | null,
    operationId: string,
  ): Promise<void> {
    try {
      await session.executeWrite((tx: DatabaseTransaction) =>
        policyHash
          ? this.stampPolicyInTx(tx, elementId, classId, policyHash)
          : this.unstampPolicyInTx(tx, elementId, classId),
      );
    } catch (error) {
      this.logger.warn('Could not record the policy the findings were evaluated under', {
        componentId: elementId,
        classId,
        operationId,
        error: safeErrorMessage(error),
      });
    }
  }

  /**
   * Process countermeasures for control components
   */
  private async processControlCountermeasures(
    session: DatabaseSession,
    componentId: string,
    classId: string,
    moduleInstance: any,
    operationId: string,
    token?: string,
  ): Promise<{ unresolved: string[]; staleFlipped: number }> {
    this.logger.debug('Processing control countermeasures', {
      componentId,
      classId,
      operationId,
    });

    const countermeasures = await moduleInstance.getCountermeasures(componentId, classId, token);
    if (!countermeasures) {
      throw this.createSetInstantiationError(
        'MODULE_ERROR',
        'Failed to get countermeasures from module',
        componentId,
        classId
      );
    }

    const upsertRequest: UpsertCountermeasuresRequest = {
      componentId,
      countermeasures,
      classId,
    };

    const result = await this.upsertCountermeasures(session, upsertRequest);
    if (!result.success) {
      throw this.createSetInstantiationError(
        'DATABASE_ERROR',
        `Failed to upsert countermeasures: ${result.error}`,
        componentId,
        classId
      );
    }

    this.logger.debug('Control countermeasures processed successfully', {
      componentId,
      countermeasureCount: countermeasures.length,
      recordsAffected: result.recordsAffected,
      operationId,
    });
    return { unresolved: result.unresolvedReferences ?? [], staleFlipped: result.staleFlippedCount ?? 0 };
  }

  /**
   * Process exposures for non-control components
   */
  private async processComponentExposures(
    session: DatabaseSession,
    componentId: string,
    classId: string,
    moduleInstance: any,
    operationId: string,
    token?: string,
  ): Promise<{ unresolved: string[]; staleFlipped: number }> {
    this.logger.debug('Processing component exposures', {
      componentId,
      classId,
      operationId,
    });

    const exposures = await moduleInstance.getExposures(componentId, classId, token);
    if (exposures === undefined) {
      throw this.createSetInstantiationError(
        'MODULE_ERROR',
        'Failed to get exposures from module',
        componentId,
        classId
      );
    }

    const upsertRequest: UpsertExposuresRequest = {
      componentId,
      exposures,
      classId,
    };

    const result = await this.upsertExposures(session, upsertRequest);
    if (!result.success) {
      throw this.createSetInstantiationError(
        'DATABASE_ERROR',
        `Failed to upsert exposures: ${result.error}`,
        componentId,
        classId
      );
    }

    this.logger.debug('Component exposures processed successfully', {
      componentId,
      exposureCount: exposures.length,
      recordsAffected: result.recordsAffected,
      operationId,
    });
    return { unresolved: result.unresolvedReferences ?? [], staleFlipped: result.staleFlippedCount ?? 0 };
  }

  // ============================================================================
  // Validation Methods
  // ============================================================================

  private validateSetAttributesRequest(request: SetAttributesRequest): SetAttributesValidationResult {
    const errors: string[] = [];

    if (!request.componentId || typeof request.componentId !== 'string') {
      errors.push('componentId is required and must be a string');
    }

    if (!request.classId || typeof request.classId !== 'string') {
      errors.push('classId is required and must be a string');
    }

    // An empty object is a valid request: it writes nothing and evaluates the element against the answers already
    // on its binding, so an element bound to a class with no answers still gets that class's exposures.
    if (!request.attributes || typeof request.attributes !== 'object' || Array.isArray(request.attributes)) {
      errors.push('attributes is required and must be an object');
    } else {
      // Pre-validate value shapes. Property values are primitives or
      // homogeneous lists of primitives with no null element — anything else
      // fails at Bolt level with an unhelpful protocol error, or on one engine
      // only. Catch it here so the operator gets a clean VALIDATION_ERROR.
      for (const [key, value] of Object.entries(request.attributes)) {
        const violation = describeNonPrimitiveValue(value);
        if (violation) {
          errors.push(`attributes.${printableFlatKey(key)}: ${violation}`);
        }
      }
      // The keys are flattened paths (`name[3]`, `name.part`), rebuilt into the policy input on every evaluation.
      // Refuse here any key the rebuild would leave out — an index or list total over its limit, too many parts, a
      // reserved name, or keys in this request that disagree about one place — so the author gets a reason instead
      // of an answer that silently reads as unanswered. A key sent as null clears its property and is always let
      // through, so a key written before these limits can still be removed.
      // A key not in its plain form gets that one reason, and is kept out of the rebuild, where it could collide with a
      // plain key and have that one blamed.
      const malformedKeys = malformedFlatKeys(request.attributes);
      const malformed = new Set(malformedKeys.map(([key]) => key));
      const written = Object.fromEntries(
        Object.entries(request.attributes).filter(
          ([key, value]) => value !== null && value !== undefined && !malformed.has(key),
        ),
      );
      errors.push(...describeRefusedFlatKeys(unflattenFlatKeys(written).dropped));
      errors.push(...malformedFlatKeyLines(malformedKeys));
    }

    return {
      isValid: errors.length === 0,
      // A large request gets a short answer.
      errors: capErrorLines(errors),
    };
  }

  private validateExternalObjectTarget(target: ExternalObjectTarget): ExternalObjectValidationResult {
    // Regex for safe Cypher identifiers (alphanumeric + underscore only)
    const cypherIdentifierRegex = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

    if (!target.label || typeof target.label !== 'string') {
      return { isValid: false, error: 'target.label is required and must be a string' };
    }
    if (!cypherIdentifierRegex.test(target.label)) {
      return { isValid: false, error: `target.label contains invalid characters: ${target.label}` };
    }

    if (!target.property || typeof target.property !== 'string') {
      return { isValid: false, error: 'target.property is required and must be a string' };
    }
    if (!cypherIdentifierRegex.test(target.property)) {
      return { isValid: false, error: `target.property contains invalid characters: ${target.property}` };
    }

    if (!target.value || typeof target.value !== 'string') {
      return { isValid: false, error: 'target.value is required and must be a string' };
    }

    return { isValid: true };
  }

  // ============================================================================
  // Authorization and Monitoring
  // ============================================================================

  private async checkAuthorization(
    context: AuthorizationContext | undefined,
    operation: string,
    resource: Record<string, any>,
  ): Promise<void> {
    // Blank authorization implementation as per established pattern
    // Authorization is handled by the GraphQL schema directives
    return;
  }

  /**
   * A transient conflict inside a finding write, about to be rethrown for the managed transaction to retry: logged
   * and counted on its own (it is not a finished operation), so a run of them shows.
   */
  private noteRetriableConflict(operation: 'linkExternalObjects' | 'deleteObsolete' | 'reconcileLinks', operationId: string, error: unknown, duration: number): void {
    const code = (error as { code?: string } | null)?.code;
    this.statistics.retriableConflicts++;
    this.logger.warn('Transient conflict in a finding write; the transaction will retry', { operation, operationId, code });
    this.monitoringService.recordOperation({
      operationName: 'setInstantiation.retriableConflict',
      success: false,
      duration,
      timestamp: new Date(),
      metadata: { operation, operationId, code },
    });
  }

  private recordOperation(
    operationType: keyof SetInstantiationStatistics['operationsByType'],
    success: boolean,
    duration: number,
    metadata: Record<string, any> = {},
  ): void {
    this.statistics.totalOperations++;
    this.statistics.operationsByType[operationType]++;

    if (success) {
      this.statistics.successfulOperations++;
    } else {
      this.statistics.failedOperations++;
    }

    // Update response time statistics
    const totalTime = this.statistics.averageResponseTime * (this.statistics.totalOperations - 1);
    this.statistics.averageResponseTime = (totalTime + duration) / this.statistics.totalOperations;

    this.statistics.longestOperation = Math.max(this.statistics.longestOperation, duration);
    this.statistics.shortestOperation = Math.min(this.statistics.shortestOperation, duration);

    // Record in monitoring service
    this.monitoringService.recordOperation({
      operationName: `setInstantiation.${operationType}`,
      success,
      duration,
      timestamp: new Date(),
      metadata,
    });
  }

  // INVARIANT: `message` reaches the client verbatim — the resolver surfaces a
  // structured SetInstantiationError's message in the result envelope,
  // *bypassing* the production error mask (safeErrorMessage). Every call site
  // must pass a self-curated, client-safe string: no raw driver/stack text, no
  // internal paths. Sub-results interpolated into the message (e.g.
  // `${result.error}`) must already be mask-wrapped by their own helper. A
  // future edit that drops that wrapping would silently start leaking here.
  private createSetInstantiationError(
    type: SetInstantiationErrorType,
    message: string,
    componentId?: string,
    classId?: string,
  ): SetInstantiationError {
    return {
      type,
      message,
      componentId,
      classId,
      timestamp: Date.now(),
      context: {
        service: 'SetInstantiationAttributesService',
        concurrentOperations: this.concurrentOperations.size,
        batchQueueSize: Array.from(this.batchQueue.values()).reduce((sum, queue) => sum + queue.length, 0),
      },
    };
  }

  /**
   * Diagnose why statement 1 of the attribute write matched zero rows.
   *
   * The happy-path write is a single round trip; this runs ONLY on the
   * zero-records failure path, so its extra read costs nothing on success. It
   * pinpoints the cause — element missing, class missing, the class id resolves
   * to the wrong kind (e.g. a ComponentClass bound to a Control), the class is
   * orphaned (no active module), or there is simply no IS_INSTANCE_OF edge — so
   * callers get an actionable message instead of the opaque "not found".
   *
   * The expected class label is derived from the element's own label
   * (`Control` -> `ControlClass`), so the same diagnosis works for every
   * element type. Unlabeled `(... {id})` lookups scan on Memgraph, but this is
   * the error path only.
   */
  private async diagnoseSetAttributesFailure(
    tx: DatabaseTransaction,
    componentId: string,
    classId: string,
  ): Promise<string> {
    const pickClassLabel = (labels: unknown): string | null => {
      if (!Array.isArray(labels)) return null;
      return (labels as string[]).find(l => l.endsWith('Class')) ?? null;
    };

    try {
      const diag = await tx.run(
        `
        OPTIONAL MATCH (c {id: $componentId})
        WITH c
        OPTIONAL MATCH (c)-[r:IS_INSTANCE_OF]->(bound)
        WHERE bound.id = $classId
        WITH c, r
        OPTIONAL MATCH (t {id: $classId})
        WITH c, r, t
        OPTIONAL MATCH (t)<-[:HAS_CLASS]-(m:Module)
        RETURN c IS NOT NULL AS elementFound,
               labels(c) AS elementLabels,
               t IS NOT NULL AS classFound,
               labels(t) AS classLabels,
               t.name AS className,
               m.name AS moduleName,
               r IS NOT NULL AS edgeExists
        `,
        { componentId, classId },
      );

      const row = diag.records[0];
      if (!row) {
        return `Component or class not found, or failed to set attributes (component=${componentId}, class=${classId})`;
      }

      const elementFound = row.get('elementFound') as boolean;
      const classFound = row.get('classFound') as boolean;
      if (!elementFound) {
        return `element "${componentId}" not found`;
      }
      if (!classFound) {
        return `class "${classId}" not found`;
      }

      const elementLabel = ((row.get('elementLabels') as string[] | null) ?? [])[0] ?? 'element';
      const expectedClassLabel = `${elementLabel}Class`;
      const actualClassLabel = pickClassLabel(row.get('classLabels'));
      const className = (row.get('className') as string | null) ?? classId;
      const moduleName = row.get('moduleName') as string | null;
      const edgeExists = row.get('edgeExists') as boolean;

      if (actualClassLabel && actualClassLabel !== expectedClassLabel) {
        return `class "${classId}" ("${className}") is a ${actualClassLabel} — a ${elementLabel} can only bind ${expectedClassLabel}`;
      }
      if (!moduleName) {
        return `class "${classId}" ("${className}") has no active module (retired or orphaned) — its instantiation attributes cannot be set`;
      }
      if (!edgeExists) {
        return `no IS_INSTANCE_OF relationship between ${elementLabel} "${componentId}" and class "${classId}" ("${className}") — assign the class to the element before setting attributes`;
      }
      return `Component or class not found, or failed to set attributes (component=${componentId}, class=${classId})`;
    } catch {
      // Diagnosis is best-effort — never let it mask the original failure.
      return `Component or class not found, or failed to set attributes (component=${componentId}, class=${classId})`;
    }
  }

  // ============================================================================
  // Batch Processing for Frontend Auto-Save
  // ============================================================================

  /**
   * Process set attributes with batch debouncing for frequent frontend updates
   */
  private async setAttributesWithBatching(
    request: SetAttributesRequest,
    context?: AuthorizationContext,
  ): Promise<SetAttributesResult> {
    return new Promise((resolve, reject) => {
      const batchEntry: BatchOperationEntry = {
        request,
        timestamp: Date.now(),
        resolve,
        reject,
      };

      // Add to batch queue
      if (!this.batchQueue.has(request.componentId)) {
        this.batchQueue.set(request.componentId, []);
      }
      this.batchQueue.get(request.componentId)!.push(batchEntry);
      this.statistics.batchProcessing.pendingOperations++;

      // Clear existing timeout and set new one
      const existingTimeout = this.batchTimeouts.get(request.componentId);
      if (existingTimeout) {
        clearTimeout(existingTimeout);
      }

      const timeout = setTimeout(() => {
        this.processBatch(request.componentId, context);
      }, this.config.batchDebounceTime);

      this.batchTimeouts.set(request.componentId, timeout);
      this.statistics.batchProcessing.debouncingActive = true;

      this.logger.debug('Added to batch queue', {
        componentId: request.componentId,
        queueSize: this.batchQueue.get(request.componentId)!.length,
        debounceTime: this.config.batchDebounceTime,
      });
    });
  }

  /**
   * Process batched operations for a specific component
   */
  private async processBatch(
    componentId: string,
    context?: AuthorizationContext,
  ): Promise<void> {
    const batchEntries = this.batchQueue.get(componentId) || [];
    if (batchEntries.length === 0) {
      return;
    }

    this.logger.debug('Processing batch', {
      componentId,
      batchSize: batchEntries.length,
    });

    // Clear the batch
    this.batchQueue.delete(componentId);
    this.batchTimeouts.delete(componentId);
    this.statistics.batchProcessing.totalBatches++;
    this.statistics.batchProcessing.totalOperations += batchEntries.length;
    this.statistics.batchProcessing.pendingOperations -= batchEntries.length;

    // Process the latest request (most recent attributes)
    const latestEntry = batchEntries[batchEntries.length - 1];
    const averageWaitTime = batchEntries.reduce((sum, entry) => 
      sum + (Date.now() - entry.timestamp), 0) / batchEntries.length;
    
    this.statistics.batchProcessing.averageWaitTime = averageWaitTime;
    this.statistics.batchProcessing.averageBatchSize = 
      this.statistics.batchProcessing.totalOperations / this.statistics.batchProcessing.totalBatches;

    try {
      // Execute the latest request
      const result = await this.setAttributes(latestEntry.request, context);
      
      // Resolve all entries with the same result
      batchEntries.forEach(entry => entry.resolve(result));
      
      this.logger.debug('Batch processed successfully', {
        componentId,
        batchSize: batchEntries.length,
        averageWaitTime,
        success: result.success,
      });

    } catch (error) {
      // Reject all entries with the error
      batchEntries.forEach(entry => entry.reject(error));
      
      this.logger.error('Batch processing failed', {
        componentId,
        batchSize: batchEntries.length,
        error: error.message,
      });
    }

    this.statistics.batchProcessing.debouncingActive = this.batchQueue.size > 0;
  }

  // ============================================================================
  // Concurrency Control (Following Established Pattern)
  // ============================================================================

  /**
   * Runs `fn` outside every element's exclusion: whatever it starts (a background sweep, for one) holds no element, so
   * it can take the exclusion of an element the caller is holding once the caller lets go, instead of being refused.
   */
  outsideExclusive<T>(fn: () => T): T {
    return this.exclusiveHeld.exit(fn);
  }

  /**
   * Mutual exclusion on one element, for the whole of `operation`.
   *
   * THE RECORD IS REMOVED BY THE OPERATION THAT CREATED IT, AND BY NOTHING ELSE. Any other release —
   * a timer, a sweep, anything on a clock — frees the key while the work is still running, which admits
   * a second caller onto the element and leaves the first's timer armed and unowned to fire into that
   * second caller's life. That is the failure this exclusion exists to prevent, so the mechanism cannot
   * be allowed to cause it.
   */
  async runExclusive<T>(
    elementId: string,
    type: ConcurrentOperation['type'],
    operation: () => Promise<T>,
  ): Promise<T> {
    const operationId = `concurrent-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    // A call made from inside an operation that already holds this element would wait for itself forever: refuse it.
    const held = this.exclusiveHeld.getStore();
    if (held?.has(elementId)) {
      throw new Error(`runExclusive was called again for element ${elementId} by the operation that holds it`);
    }

    // Check if operation is already in progress
    if (this.concurrentOperations.has(elementId)) {
      const existing = this.concurrentOperations.get(elementId)!;
      this.logger.debug('Operation already in progress, waiting', {
        componentId: elementId,
        existingOperationId: existing.operationId,
        operationId,
      });

      // Wait for existing operation to complete
      return new Promise((resolve, reject) => {
        const checkInterval = setInterval(() => {
          if (!this.concurrentOperations.has(elementId)) {
            clearInterval(checkInterval);
            // Retry the operation
            this.runExclusive(elementId, type, operation)
              .then(resolve)
              .catch(reject);
          }
        }, 100);
      });
    }

    // The budget timer WARNS and does not release. An operation outliving its budget is a thing to look
    // at, not a lock to break: the element is still being written, and handing the key to someone else
    // is how two writers end up on one element. There is no abort to offer instead — the operation would
    // carry on and commit regardless, so a caller told it had timed out would be told a falsehood.
    const timeout = setTimeout(() => {
      this.logger.warn('Operation still running past its timeout budget', {
        componentId: elementId,
        operationId,
        type,
      });
    }, this.config.operationTimeout);

    const concurrentOp: ConcurrentOperation = {
      componentId: elementId,
      operationId,
      startTime: Date.now(),
      timeout,
      type,
    };

    this.concurrentOperations.set(elementId, concurrentOp);

    try {
      const result = await this.exclusiveHeld.run(new Set([...(held ?? []), elementId]), operation);
      return result;
    } finally {
      clearTimeout(timeout);
      // Release only what this call took. Shutdown clears the map out from under running operations, so
      // the record sitting here is not unconditionally ours, and deleting it blind would evict a second
      // caller who legitimately holds the element.
      if (this.concurrentOperations.get(elementId)?.operationId === operationId) {
        this.concurrentOperations.delete(elementId);
      }
    }
  }

  // ============================================================================
  // Cleanup and Health Methods
  // ============================================================================

  // Batch entries only. There is deliberately no companion sweep over the concurrency records: a sweep
  // can only evict a record whose operation is still running, which is the failure the exclusion exists
  // to prevent. Release belongs to the operation.
  private startCleanupInterval(): void {
    this.cleanupInterval = setInterval(() => {
      this.cleanupStaleBatches();
    }, 60000); // 1 minute cleanup interval

    this.logger.debug('Cleanup interval started');
  }

  private cleanupStaleBatches(): void {
    const now = Date.now();
    const staleThreshold = 10 * 60 * 1000; // 10 minutes
    let cleaned = 0;

    for (const [componentId, entries] of this.batchQueue.entries()) {
      const staleEntries = entries.filter(entry => now - entry.timestamp > staleThreshold);
      if (staleEntries.length > 0) {
        // Reject stale entries
        staleEntries.forEach(entry => 
          entry.reject(new Error('Batch operation timed out'))
        );
        
        // Remove stale entries
        const freshEntries = entries.filter(entry => now - entry.timestamp <= staleThreshold);
        if (freshEntries.length > 0) {
          this.batchQueue.set(componentId, freshEntries);
        } else {
          this.batchQueue.delete(componentId);
          const timeout = this.batchTimeouts.get(componentId);
          if (timeout) {
            clearTimeout(timeout);
            this.batchTimeouts.delete(componentId);
          }
        }
        
        cleaned += staleEntries.length;
        this.statistics.batchProcessing.pendingOperations -= staleEntries.length;
      }
    }

    if (cleaned > 0) {
      this.logger.debug('Cleaned up stale batch entries', { cleaned });
    }
  }

  // ============================================================================
  // Public API Methods
  // ============================================================================

  /**
   * Get comprehensive statistics for set instantiation operations
   */
  getStatistics(): SetInstantiationStatistics {
    return {
      ...this.statistics,
      batchProcessing: {
        ...this.statistics.batchProcessing,
        debouncingActive: this.batchQueue.size > 0,
        pendingOperations: Array.from(this.batchQueue.values())
          .reduce((sum, queue) => sum + queue.length, 0),
      },
    };
  }

  /**
   * Reset statistics (for testing or monitoring reset)
   */
  resetStatistics(): void {
    this.statistics = {
      totalOperations: 0,
      successfulOperations: 0,
      failedOperations: 0,
      averageResponseTime: 0,
      longestOperation: 0,
      shortestOperation: Infinity,
      operationsByType: {
        setAttributes: 0,
        upsertExposures: 0,
        upsertCountermeasures: 0,
        linkExternalObjects: 0,
      },
      retriableConflicts: 0,
      batchProcessing: {
        totalBatches: 0,
        totalOperations: 0,
        averageBatchSize: 0,
        averageWaitTime: 0,
        debouncingActive: this.batchQueue.size > 0,
        pendingOperations: Array.from(this.batchQueue.values())
          .reduce((sum, queue) => sum + queue.length, 0),
      },
    };

    this.logger.log('Set instantiation attributes statistics reset');
  }

  /**
   * Get health status of set instantiation attributes service
   */
  getHealthStatus(): {
    isHealthy: boolean;
    statistics: SetInstantiationStatistics;
    concurrentOperations: number;
    batchQueueSize: number;
    issues: string[];
  } {
    const statistics = this.getStatistics();
    const issues: string[] = [];

    // Check for potential issues
    if (this.concurrentOperations.size > this.config.maxConcurrentOperations * 0.8) {
      issues.push('High number of concurrent operations');
    }

    if (statistics.failedOperations / statistics.totalOperations > 0.1 && statistics.totalOperations > 10) {
      issues.push('High failure rate detected');
    }

    const batchQueueSize = Array.from(this.batchQueue.values())
      .reduce((sum, queue) => sum + queue.length, 0);
    
    if (batchQueueSize > this.config.maxBatchSize * 5) {
      issues.push('Large batch queue detected');
    }

    return {
      isHealthy: issues.length === 0,
      statistics,
      concurrentOperations: this.concurrentOperations.size,
      batchQueueSize,
      issues,
    };
  }

  // ============================================================================
  // GraphQL Resolver Interface
  // ============================================================================

  /** Held evaluation registers itself here: it depends on this service, so this one cannot depend on it. */
  registerHeldEvaluation(callbacks: HeldEvaluationCallbacks): void {
    this.heldEvaluation = callbacks;
  }

  /**
   * After an element's answers or binding changed and its exclusion was released: re-evaluate the held findings it feeds. A
   * failure is a warning and never changes the result of the write that triggered it; the next reconcile repairs it.
   */
  async reevaluateHeldAfter(elementId: string): Promise<void> {
    if (!this.heldEvaluation) return;
    try {
      await this.heldEvaluation.reevaluateElement(elementId);
    } catch (error) {
      this.logger.warn('Held findings not re-evaluated after a change; the next reconcile repairs them', {
        elementId,
        error: safeErrorMessage(error),
      });
    }
  }

  /**
   * The held re-evaluation a committed answer change calls for: a data item's holdings. Never run inside the element's
   * `runExclusive`.
   */
  private async afterAnswersChanged(componentId: string, result: SetAttributesResult): Promise<void> {
    if (result.valueChanged !== true || result.elementType !== 'Data') return;
    const changedKeys = result.changedKeys ?? [];
    // Platform-owned keys (contributed or reserved) are stripped from every held input: changing only those changes none.
    const platformOwned = (key: string) => {
      // A flat key can start with its path's own punctuation: `.name` or `[name]`.
      const name = key.replace(/^[.[]+/, '');
      return name.startsWith(CONTRIBUTED_ATTRIBUTE_PREFIX) || name.startsWith(RESERVED_ATTRIBUTE_PREFIX);
    };
    if (changedKeys.length > 0 && changedKeys.every(platformOwned)) return;
    await this.reevaluateHeldAfter(componentId);
  }

  getResolvers() {
    return {
      Mutation: {
        setInstantiationAttributes: async (_parent: any, args: any, context: any) => {
          const authContext = this.authorizationService.extractAuthContext(context);
          const request: SetAttributesRequest = {
            componentId: args.componentId,
            classId: args.classId,
            attributes: args.attributes,
          };

          this.logger.debug('GraphQL setInstantiationAttributes called', {
            componentId: args.componentId,
            classId: args.classId,
            attributeKeys: Object.keys(args.attributes || {}),
          });

          // Use concurrency control following established pattern.
          // GraphQL envelope shape: { success, staleFlippedCount } per
          // SetInstantiationAttributesResult — see schema.graphql.
          try {
            const result = await this.runExclusive(
              args.componentId,
              'setAttributes',
              async () => {
                // Use batch processing if enabled
                if (this.config.batchEnabled) {
                  return await this.setAttributesWithBatching(request, authContext);
                } else {
                  return await this.setAttributes(request, authContext);
                }
              },
            );
            // The element's exclusion is released: held findings that read its answers follow them now.
            await this.afterAnswersChanged(args.componentId, result);
            // setAttributes resolves (does not reject) on a handled failure,
            // carrying its diagnosis in result.error/result.errorCode — surface
            // those when success is false. A genuine throw is handled below.
            return {
              success: result.success,
              staleFlippedCount: result.staleFlippedCount ?? null,
              unresolvedReferences: result.unresolvedReferences ?? null,
              errorCode: result.success ? null : (result.errorCode ?? 'UNKNOWN_ERROR'),
              errorMessage: result.success ? null : (result.error ?? null),
            };
          } catch (error) {
            this.logger.error('GraphQL setInstantiationAttributes failed', {
              componentId: args.componentId,
              error: error?.message,
            });
            // Surface the diagnosis instead of collapsing to a bare
            // success:false. Errors raised through createSetInstantiationError
            // carry a `type` and a curated, client-safe message (e.g. the
            // wrong-kind-class diagnosis) — pass those straight through, since
            // the envelope's purpose is to bypass the production error mask for
            // intentional diagnoses. Anything WITHOUT a `type` is an
            // unanticipated error (raw DB/driver fault) and is masked in
            // production via safeErrorMessage.
            const structured = isSetInstantiationError(error);
            return {
              success: false,
              staleFlippedCount: null,
              unresolvedReferences: null,
              errorCode: structured ? error.type : 'UNKNOWN_ERROR',
              errorMessage: structured ? error.message : safeErrorMessage(error),
            };
          }
        },
      },
    };
  }
}
