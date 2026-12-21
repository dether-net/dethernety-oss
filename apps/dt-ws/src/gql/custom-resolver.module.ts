import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { RESOLVER_SERVICES } from './resolvers.constants';
import { BootstrapModule } from '../bootstrap/bootstrap.module';
import { TemplateResolverService } from './resolver-services/template-resolver.service';
import { ModuleRegistryService } from './module-management-services/module-registry.service';
import { ModuleManagementService } from './module-management-services/module-management.service';
import { ClassReconciler } from './module-management-services/class-reconciler.service';
import { ClassIdentityEventLog } from './module-management-services/class-identity-event-log.service';
import { ClassIdentityMigrationService } from './module-management-services/class-identity-migration.service';
import { ModuleManagementResolverService } from './resolver-services/module-management-resolver.service';
import { SetInstantiationAttributesService } from './resolver-services/set-instantiation-attributes.service';
import { ElementBindingService } from './resolver-services/element-binding.service';
import { FindingReevaluationService } from './resolver-services/finding-reevaluation.service';
import { HeldEvaluationService } from './resolver-services/held-evaluation.service';
import { DispositionResolverService } from './resolver-services/disposition-resolver.service';
import { AnalysisResolverService } from './resolver-services/analysis-resolver.service';
import { ReportDetailsResolverService } from './resolver-services/report-details-resolver.service';
import { RiskRegisterResolverService } from './resolver-services/risk-register-resolver.service';
import { LinkValuesService } from './resolver-services/link-values.service';
import { ProtectionFactsService } from './resolver-services/protection-facts.service';
import { HeldFindingsResolverService } from './resolver-services/held-findings-resolver.service';
import { HELD_EVALUATION } from './resolver-services/held-evaluation.port';
import { ModelResolverService } from './resolver-services/model-resolver.service';
import { IssueResolverService } from './resolver-services/issue-resolver.service';
import { MatchClassesResolverService } from './resolver-services/match-classes-resolver.service';
import { MatchMitreTechniquesResolverService } from './resolver-services/match-mitre-techniques-resolver.service';
import { ListClassesResolverService } from './resolver-services/list-classes-resolver.service';
import { ControlGapsResolverService } from './resolver-services/control-gaps-resolver.service';
import { ControlCandidatesResolverService } from './resolver-services/control-candidates-resolver.service';
import { ClassIdentityResolverService } from './resolver-services/class-identity-resolver.service';
import { OrphanSweepResolverService } from './resolver-services/orphan-sweep-resolver.service';
import { AuthorizationService } from './services/authorization.service';
import { MonitoringService } from './services/monitoring.service';
import { TemplateCacheService } from './services/template-cache.service';
import { AnalysisCacheService } from './services/analysis-cache.service';
import { EmbeddingService } from './services/embedding.service';
import { VectorSearchService } from './services/vector-search.service';
import gqlConfig from './gql.config';
const resolverServiceClasses = [
  TemplateResolverService,
  ModuleManagementResolverService,
  SetInstantiationAttributesService,
  ElementBindingService,
  DispositionResolverService,
  AnalysisResolverService,
  ReportDetailsResolverService,
  RiskRegisterResolverService,
  LinkValuesService,
  ProtectionFactsService,
  // Reconcile a model's held findings; the evaluation context of a finding.
  HeldFindingsResolverService,
  ModelResolverService,
  IssueResolverService,
  MatchClassesResolverService,
  MatchMitreTechniquesResolverService,
  ListClassesResolverService,
  ControlGapsResolverService,
  ControlCandidatesResolverService,
  // Admin GraphQL surface for class-identity (events + admin mutations).
  ClassIdentityResolverService,
  // Admin GraphQL surface for the one-time orphan sweep.
  OrphanSweepResolverService,
];

@Module({
  imports: [
    ConfigModule.forFeature(gqlConfig),
    // BootstrapModule exports EnsureConstraintsService so the admin
    // surface's `Module.constraintsHealthy` resolver can read the
    // singleton bootstrap result.
    BootstrapModule,
  ],
  providers: [
    // Core services
    ModuleRegistryService,
    ModuleManagementService,
    ClassReconciler,
    ClassIdentityEventLog,
    ClassIdentityMigrationService,

    // Shared services
    AuthorizationService,
    MonitoringService,
    TemplateCacheService,
    AnalysisCacheService,
    EmbeddingService,
    VectorSearchService,
    // Re-evaluates elements whose class policy changed, after installs and at start.
    FindingReevaluationService,
    // Findings about data held by components and boundaries, from the data classes' held-data rules.
    HeldEvaluationService,
    // What a protection-fact write asks of the held-data evaluation after it commits: that service.
    { provide: HELD_EVALUATION, useExisting: HeldEvaluationService },

    // Resolver services
    AnalysisResolverService,
    IssueResolverService,
    ...resolverServiceClasses,

    // Resolver services provider
    {
      provide: RESOLVER_SERVICES,
      useFactory: (...services) => services,
      inject: resolverServiceClasses,
    },
  ],
  exports: [
    // Core services
    ModuleRegistryService,
    ModuleManagementService,
    ClassReconciler,
    ClassIdentityEventLog,
    ClassIdentityMigrationService,

    // Shared services
    AuthorizationService,
    MonitoringService,
    TemplateCacheService,
    AnalysisCacheService,
    EmbeddingService,
    VectorSearchService,

    // Resolver services
    ...resolverServiceClasses,
    RESOLVER_SERVICES
  ],
})
export class CustomResolverModule {}
