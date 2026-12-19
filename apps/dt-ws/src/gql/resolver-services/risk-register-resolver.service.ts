import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRegistryService } from '../module-management-services/module-registry.service';
import { AuthorizationService } from '../services/authorization.service';
import { AuthorizationContext } from '../interfaces/authorization.interface';
import { ResolverMap, ResolverService } from '../interfaces/resolver.interface';
import { GqlConfig } from '../gql.config';
import { authenticationRequired, authenticationRequiredError } from '../services/schema.service';
import { safeErrorMessage } from '../../common/utils/safe-error-message';
import { RiskRegisterError, toGraphQLError } from './shared/risk-register/errors';
import { RiskJudges } from './shared/risk-register/judge';
import { RiskRegisterStore, RiskSession } from './shared/risk-register/store';

type Operation =
  | 'riskRegister'
  | 'riskRegisterAll'
  | 'riskRegisterCreate'
  | 'riskRegisterUpdate'
  | 'riskRegisterLink'
  | 'riskRegisterUnlink'
  | 'riskRegisterRelink'
  | 'riskRegisterSetStatus'
  | 'riskRegisterDelete';

/**
 * The platform's risk register: risks on a model, each with the evidence that grounds it. Evidence of a kind a module
 * declares is judged by that module's hook before it is written; the platform owns every risk field, the anchors and
 * the storage. Reads and writes go only through these fields: no `AnalyzedRisk` type is in the GraphQL schema, so no
 * generated query or mutation reaches the nodes.
 *
 * A refusal carries a stable `extensions.code` (RISK_*), the only part of an error a production client receives.
 */
@Injectable()
export class RiskRegisterResolverService implements ResolverService {
  private readonly logger = new Logger(RiskRegisterResolverService.name);
  private readonly userRequired: boolean;
  private readonly store: RiskRegisterStore;

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: any,
    private readonly configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
    private readonly moduleRegistry: ModuleRegistryService,
  ) {
    this.userRequired = authenticationRequired(this.configService.get<GqlConfig>('gql') ?? { enableNoauth: false });
    const judges: RiskJudges = {
      judgeOf: (kind) => this.moduleRegistry.getRiskEvidenceJudge(kind),
      origins: () => this.moduleRegistry.getRiskOrigins(),
    };
    this.store = new RiskRegisterStore(judges, { warn: (message, meta) => this.logger.warn(message, meta) });
  }

  getResolvers(): ResolverMap {
    const ctx = (context: any) => this.authorizationService.extractAuthContext(context);
    return {
      Query: {
        riskRegister: async (_parent, args, context) => this.riskRegister(String(args?.modelId ?? ''), ctx(context)),
        riskRegisterAll: async (_parent, args, context) => this.riskRegisterAll(args?.modelIds, ctx(context)),
      },
      Mutation: {
        riskRegisterCreate: async (_parent, args, context) =>
          this.riskRegisterCreate(String(args?.modelId ?? ''), args?.input, ctx(context)),
        riskRegisterUpdate: async (_parent, args, context) =>
          this.riskRegisterUpdate(String(args?.riskId ?? ''), args?.expectedRev, args?.input, ctx(context)),
        riskRegisterLink: async (_parent, args, context) =>
          this.riskRegisterLink(String(args?.riskId ?? ''), args?.evidence, ctx(context)),
        riskRegisterUnlink: async (_parent, args, context) =>
          this.riskRegisterUnlink(String(args?.riskId ?? ''), String(args?.evidenceKey ?? ''), ctx(context)),
        riskRegisterRelink: async (_parent, args, context) =>
          this.riskRegisterRelink(String(args?.riskId ?? ''), args?.evidence, ctx(context)),
        riskRegisterSetStatus: async (_parent, args, context) =>
          this.riskRegisterSetStatus(String(args?.riskId ?? ''), args?.status, args?.expectedRev, ctx(context)),
        riskRegisterDelete: async (_parent, args, context) =>
          this.riskRegisterDelete(String(args?.riskId ?? ''), args?.expectedRev, ctx(context)),
      },
    };
  }

  /** One model's register as a JSON array, in a string. */
  async riskRegister(modelId: string, auth: AuthorizationContext): Promise<string> {
    await this.authorize(auth, 'query', 'riskRegister', 'Model', modelId);
    return JSON.stringify(await this.withSession('riskRegister', (s) => this.store.read(s, modelId)));
  }

  /**
   * Risks across models as a JSON object, in a string: { risks, truncated, limit }. Authorized as a read of models
   * with no single resource: every authenticated user reads every model today. A per-model policy would have to
   * narrow `modelIds` to the models it allows (and the all-models read to those) before the store is called.
   */
  async riskRegisterAll(modelIds: unknown, auth: AuthorizationContext): Promise<string> {
    await this.authorize(auth, 'query', 'riskRegisterAll', 'Model', undefined);
    return JSON.stringify(await this.withSession('riskRegisterAll', (s) => this.store.readAll(s, modelIds)));
  }

  async riskRegisterCreate(modelId: string, input: unknown, auth: AuthorizationContext): Promise<string | null> {
    const actor = await this.authorizeWrite(auth, 'riskRegisterCreate', 'Model', modelId);
    return this.withSession('riskRegisterCreate', (s) => this.store.create(s, modelId, input, actor, this.now()));
  }

  async riskRegisterUpdate(riskId: string, expectedRev: unknown, input: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.authorizeWrite(auth, 'riskRegisterUpdate', 'AnalyzedRisk', riskId);
    return this.withSession('riskRegisterUpdate', (s) =>
      this.store.update(s, riskId, Number(expectedRev), input, actor, this.now()),
    );
  }

  async riskRegisterLink(riskId: string, evidence: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.authorizeWrite(auth, 'riskRegisterLink', 'AnalyzedRisk', riskId);
    return this.withSession('riskRegisterLink', (s) => this.store.link(s, riskId, evidence, actor, this.now()));
  }

  async riskRegisterUnlink(riskId: string, evidenceKey: string, auth: AuthorizationContext): Promise<boolean> {
    await this.authorizeWrite(auth, 'riskRegisterUnlink', 'AnalyzedRisk', riskId);
    return this.withSession('riskRegisterUnlink', (s) => this.store.unlink(s, riskId, evidenceKey));
  }

  async riskRegisterRelink(riskId: string, evidence: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.authorizeWrite(auth, 'riskRegisterRelink', 'AnalyzedRisk', riskId);
    return this.withSession('riskRegisterRelink', (s) => this.store.relink(s, riskId, evidence, actor, this.now()));
  }

  async riskRegisterSetStatus(riskId: string, status: unknown, expectedRev: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.authorizeWrite(auth, 'riskRegisterSetStatus', 'AnalyzedRisk', riskId);
    return this.withSession('riskRegisterSetStatus', (s) =>
      this.store.setStatus(s, riskId, status, Number(expectedRev), actor, this.now()),
    );
  }

  async riskRegisterDelete(riskId: string, expectedRev: unknown, auth: AuthorizationContext): Promise<boolean> {
    await this.authorizeWrite(auth, 'riskRegisterDelete', 'AnalyzedRisk', riskId);
    return this.withSession('riskRegisterDelete', (s) => this.store.delete(s, riskId, Number(expectedRev)));
  }

  /** The server clock, in UTC ISO form. */
  private now(): string {
    return new Date().toISOString();
  }

  /** A verified user first (see authenticationRequired), then the authorization check. */
  private async authorize(
    auth: AuthorizationContext,
    operationType: 'query' | 'mutation',
    operationName: Operation,
    resourceType: 'Model' | 'AnalyzedRisk',
    resourceId: string | undefined,
  ): Promise<void> {
    if (this.userRequired && !auth.user) {
      this.logger.warn(`${operationName} called without authentication`);
      throw authenticationRequiredError();
    }
    const result = await this.authorizationService.checkAuthorization(auth, {
      operationType,
      operationName,
      resourceType,
      resourceId,
    });
    if (!result.allowed) throw new ForbiddenException(result.reason || `Not authorized to ${operationName}`);
  }

  /** A write is stamped with its user: refused without one (in development the auth guard supplies one). */
  private async authorizeWrite(
    auth: AuthorizationContext,
    operationName: Operation,
    resourceType: 'Model' | 'AnalyzedRisk',
    resourceId: string,
  ): Promise<string> {
    await this.authorize(auth, 'mutation', operationName, resourceType, resourceId);
    const actor = (auth.user as { sub?: unknown } | undefined)?.sub;
    if (typeof actor !== 'string' || actor.length === 0) {
      this.logger.warn(`${operationName} called without a user to stamp`);
      throw authenticationRequiredError();
    }
    return actor;
  }

  /** Runs `work` on a fresh session, maps a register refusal to its coded GraphQL error, and closes the session. */
  private async withSession<T>(operationName: Operation, work: (session: RiskSession) => Promise<T>): Promise<T> {
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    try {
      return await work(session);
    } catch (error) {
      if (error instanceof RiskRegisterError) throw toGraphQLError(error);
      this.logger.error(`${operationName} failed`, { error: safeErrorMessage(error) });
      throw error;
    } finally {
      await session.close();
    }
  }
}
