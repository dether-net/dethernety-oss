import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DbOps, withoutPlatformAttributes } from '@dethernety/dt-module';
import { AuthorizationService } from '../services/authorization.service';
import { AuthorizationContext } from '../interfaces/authorization.interface';
import { ResolverMap, ResolverService } from '../interfaces/resolver.interface';
import { GqlConfig } from '../gql.config';
import { authenticationRequired, authenticationRequiredError } from '../services/schema.service';
import { isId, MAX_ID_LENGTH } from './link-limits';
import { HeldBackError, HeldEvaluationResult, HeldEvaluationService } from './held-evaluation.service';
import { ELEMENTS_MODELS_CYPHER } from './held/held-cypher';
import { DatabaseSession, DatabaseTransaction } from '../interfaces/set-instantiation-attributes.interface';
import { sortedIds } from './held/held-ids';

/** The element kinds a finding's evaluation context is given for. */
const CONTEXT_KINDS = ['Component', 'SecurityBoundary', 'DataFlow', 'Data'] as const;
type ContextKind = (typeof CONTEXT_KINDS)[number];
const HOLDER_KINDS: ReadonlySet<string> = new Set(['Component', 'SecurityBoundary']);
const kindOf = (value: unknown): ContextKind | null =>
  CONTEXT_KINDS.includes(value as ContextKind) ? (value as ContextKind) : null;

/**
 * A finding, its classes and the elements above it, each aggregated in its own stage so that no row multiplies and a
 * missing class or element is an empty list, never a map of nulls.
 */
export const CONTEXT_FINDING_CYPHER = `
  MATCH (e:Exposure {id: $id})
  OPTIONAL MATCH (e)-[:IS_EXPOSURE_OF]->(k)
  WITH e, collect(DISTINCT CASE WHEN k IS NOT NULL THEN {id: k.id, policyHash: k.policyHash} END) AS classes
  OPTIONAL MATCH (p)-[:HAS_EXPOSURE]->(e)
  WITH e, classes, collect(DISTINCT CASE WHEN p IS NOT NULL THEN {id: p.id, kind: CASE WHEN p:Component THEN 'Component'
    WHEN p:SecurityBoundary THEN 'SecurityBoundary' WHEN p:DataFlow THEN 'DataFlow' WHEN p:Data THEN 'Data' END} END) AS parents
  OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)
  WITH e, classes, parents, collect(DISTINCT d.id) AS about
  RETURN e.createdBy AS createdBy, coalesce(e.heldData, false) AS held, about, classes, parents
`;

/**
 * One row per binding of the element to the class (one unbound row when there is none): its stored answers and the
 * modules that hold the class.
 */
const elementBindingCypher = (kind: ContextKind) => `
  MATCH (n:${kind} {id: $elementId})
  OPTIONAL MATCH (n)-[r:IS_INSTANCE_OF]->(t)
  WHERE t.id = $classId
  OPTIONAL MATCH (t)<-[:HAS_CLASS]-(m:Module)
  WITH r, collect(DISTINCT m.name) AS modules
  RETURN r IS NOT NULL AS bound, CASE WHEN r IS NULL THEN {} ELSE properties(r) END AS props, modules
`;

/** The context of one finding's evaluation, as the schema's `FindingEvaluationContext`. */
export interface FindingEvaluationContextResult {
  kind: 'element' | 'held';
  classId: string;
  classPolicyHash: string | null;
  inputs: { dataItemId: string | null; input: unknown; stampedHash: string | null }[];
}

interface ContextRead {
  createdBy: unknown;
  held: boolean;
  about: string[];
  classes: { id: string; policyHash: string | null }[];
  parents: { id: string; kind: ContextKind | null }[];
}

/**
 * The two operations over findings about held data: reconcile a model's held findings, and show how one finding was
 * evaluated, for evidence. Both require a user and authorize against the model before answering anything that would
 * show more than whether the id exists.
 */
@Injectable()
export class HeldFindingsResolverService implements ResolverService {
  private readonly logger = new Logger(HeldFindingsResolverService.name);
  private readonly userRequired: boolean;

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: { session(config: { database?: string }): DatabaseSession },
    private readonly configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
    private readonly heldEvaluation: HeldEvaluationService,
  ) {
    this.userRequired = authenticationRequired(this.configService.get<GqlConfig>('gql') ?? { enableNoauth: false });
  }

  getResolvers(): ResolverMap {
    return {
      Mutation: {
        reconcileHeldFindings: async (_parent, args, context) =>
          this.reconcileHeldFindings(args?.modelId, this.authorizationService.extractAuthContext(context)),
      },
      Query: {
        findingEvaluationContext: async (_parent, args, context) =>
          this.findingEvaluationContext(args?.exposureId, this.authorizationService.extractAuthContext(context)),
      },
    };
  }

  /** Bring a model's held findings up to date, after authorizing the caller on the model. */
  async reconcileHeldFindings(modelId: unknown, authContext: AuthorizationContext): Promise<HeldEvaluationResult> {
    if (!isId(modelId)) throw new BadRequestException(`The model id must be 1 to ${MAX_ID_LENGTH} characters`);
    this.requireUser(authContext, 'reconcileHeldFindings');
    await this.authorize(authContext, 'mutation', 'reconcileHeldFindings', modelId);
    return this.heldEvaluation.reconcileModel(modelId);
  }

  /**
   * How a system-written finding was evaluated: its class, the class's current policy hash, and the inputs its policy
   * evaluates now. Every model the finding's elements reach is authorized first. Null for no such finding, a finding
   * written by hand, one with no class or more than one, no element or more than one, an element of another kind, an
   * element in no model or in more than one, and a held finding not on a component or boundary.
   */
  async findingEvaluationContext(exposureId: unknown, authContext: AuthorizationContext): Promise<FindingEvaluationContextResult | null> {
    if (!isId(exposureId)) throw new BadRequestException(`The exposure id must be 1 to ${MAX_ID_LENGTH} characters`);
    this.requireUser(authContext, 'findingEvaluationContext');

    const finding = await this.read(async (tx) => {
      const r = (await tx.run(CONTEXT_FINDING_CYPHER, { id: exposureId })).records[0];
      if (!r) return null;
      return {
        createdBy: r.get('createdBy'),
        held: r.get('held') === true,
        about: ((r.get('about') as unknown[]) ?? []).filter((x): x is string => typeof x === 'string'),
        classes: ((r.get('classes') as any[]) ?? []).filter(Boolean),
        parents: ((r.get('parents') as any[]) ?? []).filter(Boolean).map((p) => ({ id: p.id as string, kind: kindOf(p.kind) })),
      } as ContextRead;
    });
    // An id that names no finding reveals no model.
    if (!finding) return null;

    // Every model the finding's supported elements reach, authorized before anything else is answered.
    const modelsByElement = new Map<string, string[]>();
    const elementIds = finding.parents.filter((p) => p.kind !== null).map((p) => p.id);
    if (elementIds.length > 0) {
      const rows = await this.read(async (tx) => (await tx.run(ELEMENTS_MODELS_CYPHER, { elementIds })).records);
      for (const r of rows) {
        modelsByElement.set(r.get('elementId'), sortedIds(new Set(((r.get('modelIds') as unknown[]) ?? []).filter((x): x is string => typeof x === 'string'))));
      }
    }
    const allModels = sortedIds(new Set([...modelsByElement.values()].flat()));
    for (const modelId of allModels) await this.authorize(authContext, 'query', 'findingEvaluationContext', modelId);

    if (finding.createdBy === 'USER') return null;
    if (finding.classes.length !== 1 || finding.parents.length !== 1) return null;
    const [cls] = finding.classes;
    const [element] = finding.parents;
    if (element.kind === null) return null;
    const models = modelsByElement.get(element.id) ?? [];
    if (models.length !== 1) return null;
    const [modelId] = models;

    if (finding.held) {
      if (!HOLDER_KINDS.has(element.kind)) return null;
      try {
        const inputs = await this.heldEvaluation.heldContextInputs(modelId, element.id, cls.id, finding.about);
        if (inputs === null) return null;
        return { kind: 'held', classId: cls.id, classPolicyHash: cls.policyHash ?? null, inputs };
      } catch (error) {
        // A closed judged gate: the inputs the rules would see cannot be named now.
        if (error instanceof HeldBackError) {
          throw new ServiceUnavailableException('The evaluation context is not available now');
        }
        throw error;
      }
    }

    return {
      kind: 'element',
      classId: cls.id,
      classPolicyHash: cls.policyHash ?? null,
      inputs: await this.elementInputs(element.id, element.kind, cls.id),
    };
  }

  /**
   * The input an element finding's policy evaluates now. None when the element no longer binds the class, or no module
   * holds it: there is no current input, and an empty one must not pass for evidence. For a class evaluated remotely,
   * the evaluator saw the subset of these answers that its schema declares.
   */
  private async elementInputs(elementId: string, kind: ContextKind, classId: string): Promise<FindingEvaluationContextResult['inputs']> {
    // An element bound to the class more than once has one row per binding: their answers merged, as the save merges
    // them.
    const rows = await this.read(async (tx) => (await tx.run(elementBindingCypher(kind), { elementId, classId })).records);
    const bound = rows.filter((r: any) => r.get('bound') === true);
    // No binding left gives no module either.
    const modules = sortedIds(new Set(bound.flatMap((r: any) => ((r.get('modules') as unknown[]) ?? []).filter((m): m is string => typeof m === 'string'))));
    if (modules.length === 0) return [];
    const stored = new DbOps(null).unflattenProperties(Object.assign({}, ...bound.map((r: any) => r.get('props') ?? {})));
    return [{ dataItemId: null, input: withoutPlatformAttributes(stored), stampedHash: null }];
  }

  private requireUser(authContext: AuthorizationContext, operationName: string): void {
    if (this.userRequired && !authContext.user) {
      this.logger.warn(`${operationName} called without authentication`);
      throw authenticationRequiredError();
    }
  }

  /** The authorization check for a model, as the link-value and protection-fact operations make it. */
  private async authorize(
    authContext: AuthorizationContext,
    operationType: 'query' | 'mutation',
    operationName: string,
    modelId: string,
  ): Promise<void> {
    const result = await this.authorizationService.checkAuthorization(authContext, {
      operationType,
      operationName,
      resourceType: 'Model',
      resourceId: modelId,
    });
    if (!result.allowed) throw new ForbiddenException(result.reason || `Not authorized to ${operationName}`);
  }

  private async read<T>(work: (tx: DatabaseTransaction) => Promise<T>): Promise<T> {
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    try {
      return await session.executeRead(work);
    } finally {
      await session.close();
    }
  }
}
