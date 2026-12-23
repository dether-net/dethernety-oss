import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRegistryService } from '../module-management-services/module-registry.service';
import { AuthorizationService } from '../services/authorization.service';
import { AuthorizationContext } from '../interfaces/authorization.interface';
import { ResolverMap, ResolverService } from '../interfaces/resolver.interface';
import { ResolverGate, serverNow } from './shared/resolver-gate';
import { RiskRegisterError, toGraphQLError } from './shared/risk-register/errors';
import { RiskJudges } from './shared/risk-register/judge';
import { RiskRegisterStore } from './shared/risk-register/store';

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
  private readonly gate: ResolverGate<'Model' | 'AnalyzedRisk'>;
  private readonly store: RiskRegisterStore;

  constructor(
    @Inject('NEO4J_DRIVER') neo4jDriver: any,
    configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
    private readonly moduleRegistry: ModuleRegistryService,
  ) {
    this.gate = new ResolverGate(neo4jDriver, configService, authorizationService, this.logger, (error) =>
      error instanceof RiskRegisterError ? toGraphQLError(error) : null,
    );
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
    await this.gate.authorize(auth, 'query', 'riskRegister', 'Model', modelId);
    return JSON.stringify(await this.gate.withSession('riskRegister', (s) => this.store.read(s, modelId)));
  }

  /**
   * Risks across models as a JSON object, in a string: { risks, truncated, limit }. Authorized as a read of models
   * with no single resource: every authenticated user reads every model today. A per-model policy would have to
   * narrow `modelIds` to the models it allows (and the all-models read to those) before the store is called.
   */
  async riskRegisterAll(modelIds: unknown, auth: AuthorizationContext): Promise<string> {
    await this.gate.authorize(auth, 'query', 'riskRegisterAll', 'Model', undefined);
    return JSON.stringify(await this.gate.withSession('riskRegisterAll', (s) => this.store.readAll(s, modelIds)));
  }

  async riskRegisterCreate(modelId: string, input: unknown, auth: AuthorizationContext): Promise<string | null> {
    const actor = await this.gate.authorizeWrite(auth, 'riskRegisterCreate', 'Model', modelId);
    return this.gate.withSession('riskRegisterCreate', (s) => this.store.create(s, modelId, input, actor, serverNow()));
  }

  async riskRegisterUpdate(riskId: string, expectedRev: unknown, input: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'riskRegisterUpdate', 'AnalyzedRisk', riskId);
    return this.gate.withSession('riskRegisterUpdate', (s) =>
      this.store.update(s, riskId, Number(expectedRev), input, actor, serverNow()),
    );
  }

  async riskRegisterLink(riskId: string, evidence: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'riskRegisterLink', 'AnalyzedRisk', riskId);
    return this.gate.withSession('riskRegisterLink', (s) => this.store.link(s, riskId, evidence, actor, serverNow()));
  }

  async riskRegisterUnlink(riskId: string, evidenceKey: string, auth: AuthorizationContext): Promise<boolean> {
    await this.gate.authorizeWrite(auth, 'riskRegisterUnlink', 'AnalyzedRisk', riskId);
    return this.gate.withSession('riskRegisterUnlink', (s) => this.store.unlink(s, riskId, evidenceKey));
  }

  async riskRegisterRelink(riskId: string, evidence: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'riskRegisterRelink', 'AnalyzedRisk', riskId);
    return this.gate.withSession('riskRegisterRelink', (s) => this.store.relink(s, riskId, evidence, actor, serverNow()));
  }

  async riskRegisterSetStatus(riskId: string, status: unknown, expectedRev: unknown, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'riskRegisterSetStatus', 'AnalyzedRisk', riskId);
    return this.gate.withSession('riskRegisterSetStatus', (s) =>
      this.store.setStatus(s, riskId, status, Number(expectedRev), actor, serverNow()),
    );
  }

  async riskRegisterDelete(riskId: string, expectedRev: unknown, auth: AuthorizationContext): Promise<boolean> {
    await this.gate.authorizeWrite(auth, 'riskRegisterDelete', 'AnalyzedRisk', riskId);
    return this.gate.withSession('riskRegisterDelete', (s) => this.store.delete(s, riskId, Number(expectedRev)));
  }
}
