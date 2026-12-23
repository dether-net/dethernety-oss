// The issue service's resolvers against a real database, for its integration suites: the real resolver service on a
// real driver, with stand-ins for configuration and authorization, and a small graph with every kind of target.

import type { Driver } from 'neo4j-driver';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../src/database/database.service';
import { EnsureConstraintsService } from '../../src/bootstrap/ensure-constraints.service';
import { EnsureIndexesService } from '../../src/bootstrap/ensure-indexes.service';
import { IssueServiceResolverService } from '../../src/gql/resolver-services/issue-service-resolver.service';
import { ClassIdentityResolverService } from '../../src/gql/resolver-services/class-identity-resolver.service';
import { ModelResolverService } from '../../src/gql/resolver-services/model-resolver.service';
import type { IssueDetail, IssueList, IssueModelDeleteCount, LinkTarget } from '../../src/gql/resolver-services/shared/issues/store';
import { CTX, run } from './risk-register-harness';
import { TEST_ENGINE } from './test-engine';

export const OTHER_CTX = { user: { sub: 'bob@example.com' } };

type Resolver = (parent: unknown, args: Record<string, unknown>, context: unknown) => Promise<unknown>;

export interface IssueHarness {
  service: IssueServiceResolverService;
  mutate: (name: string, args: Record<string, unknown>, context?: unknown) => Promise<unknown>;
  list: (modelId?: string) => Promise<IssueList>;
  detail: (id: string) => Promise<IssueDetail | null>;
  targets: (ids: string[]) => Promise<LinkTarget[]>;
  create: (input?: Record<string, unknown>) => Promise<string>;
  deleteCount: (modelId: string) => Promise<IssueModelDeleteCount>;
  deleteModel: (modelId: string) => Promise<{ nodesDeleted: number; relationshipsDeleted: number }>;
  deleteClass: (classId: string, classKind: string, cascade: boolean) => Promise<boolean>;
}

/** `classSession` opens the session a class delete runs on, for a test that steps between its statements. */
export function issueHarness(driver: Driver, classSession: () => unknown = () => driver.session()): IssueHarness {
  const config = { get: (key: string) => (key === 'gql' ? { enableNoauth: false } : undefined) } as unknown as ConfigService;
  const authorization: any = {
    extractAuthContext: (context: any) => ({ user: context?.user }),
    checkAuthorization: async () => ({ allowed: true }),
  };
  const service = new IssueServiceResolverService(driver, config, authorization);
  const models = new ModelResolverService(driver, config, { getAllModules: () => new Map() } as any, authorization);
  const classes = new ClassIdentityResolverService({} as any, {} as any, {} as any, { getSession: classSession } as any);
  const admin = { user: { sub: 'admin', roles: ['admin'] } };
  const { Query, Mutation } = service.getResolvers() as { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> };
  const mutate = (name: string, args: Record<string, unknown>, context: unknown = CTX) => Mutation[name](null, args, context);
  return {
    service,
    mutate,
    list: (modelId) => Query.issueList(null, modelId ? { modelId } : {}, CTX) as Promise<IssueList>,
    detail: (id) => Query.issueDetail(null, { id }, CTX) as Promise<IssueDetail | null>,
    targets: (ids) => Query.issueLinkTargets(null, { ids }, CTX) as Promise<LinkTarget[]>,
    deleteCount: (modelId) => Query.issueModelDeleteCount(null, { modelId }, CTX) as Promise<IssueModelDeleteCount>,
    deleteModel: (modelId) => models.deleteModel(modelId, CTX as any),
    deleteClass: (classId, classKind, cascade) =>
      classes.getResolvers().Mutation.deleteOrphanedClass({}, { classId, classKind, cascade }, admin as any),
    create: (input = {}) => mutate('issueCreate', { input: { classId: 'ic', name: 'An issue', ...input } }) as Promise<string>,
  };
}

/**
 * Two models and one target of every kind. The data item d_shared is handled in both models, the analysis a_two is
 * bound to a component of the one and to the other, and the control, its countermeasure and their analyses belong to
 * none.
 */
export async function seedTargets(driver: Driver): Promise<void> {
  await run(
    driver,
    `CREATE (:IssueClass {id: 'ic', name: 'Vulnerability'}),
       (m1:Model {id: 'm1', name: 'Cloud Shop'}), (m2:Model {id: 'm2', name: 'Payments'}),
       (m1)-[:CONTAINS]->(root:SecurityBoundary {id: 'b_root', name: 'Internet'}),
       (inner:SecurityBoundary {id: 'b_inner', name: 'Private network'})-[:BELONGS_TO]->(root),
       (api:Component {id: 'c_api', name: 'Order service'})-[:BELONGS_TO]->(inner),
       (db:Component {id: 'c_db', name: 'Order database'})-[:BELONGS_TO]->(inner),
       (api)-[:FLOWS]->(flow:DataFlow {id: 'f_sql', name: 'SQL'})-[:FLOWS]->(db),
       (m2)-[:CONTAINS]->(root2:SecurityBoundary {id: 'b_two', name: 'Payments network'}),
       (ledger:Component {id: 'c_ledger', name: 'Ledger'})-[:BELONGS_TO]->(root2),
       (m1)-[:CONTAINS]->(shared:Data {id: 'd_shared', name: 'Order'}),
       (api)-[:HANDLES]->(shared), (flow)-[:HANDLES]->(shared), (ledger)-[:HANDLES]->(shared),
       (api)-[:HAS_EXPOSURE]->(tls:Exposure {id: 'x_tls', name: 'Weak TLS'}),
       (m1)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_model', name: 'No review'}),
       (m1)-[:HAS_RISK]->(:AnalyzedRisk {riskId: 'r_1', refId: 'CS-1', eventText: 'a request is replayed', status: 'open', treatment: 'mitigate', rev: 0}),
       (control:Control {id: 'k_waf', name: 'WAF'})-[:HAS_COUNTERMEASURE]->(cm:Countermeasure {id: 'cm_rule', name: 'Block rule'}),
       (m2)-[:ANALYZED_BY]->(two:Analysis {id: 'a_two', name: 'Threat report'}), (api)-[:ANALYZED_BY]->(two),
       (tls)-[:ANALYZED_BY]->(:Analysis {id: 'a_exposure', name: 'Finding review'}),
       (control)-[:ANALYZED_BY]->(:Analysis {id: 'a_control', name: 'Control review'}),
       (cm)-[:ANALYZED_BY]->(:Analysis {id: 'a_countermeasure', name: 'Rule review'})`,
  );
}

/** One target of each of the ten kinds. */
export const TEN_TARGETS = ['x_tls', 'r_1', 'c_api', 'f_sql', 'b_inner', 'd_shared', 'k_waf', 'cm_rule', 'a_two', 'm1'];

/** Runs the platform's own constraint and index bootstrap on the test database. Stop the service it returns. */
export async function bootstrapIndexes(driver: Driver, uri: string): Promise<DatabaseService> {
  const settings = {
    uri,
    username: '',
    password: '',
    name: undefined,
    maxConnectionPoolSize: 10,
    connectionAcquisitionTimeout: 30000,
    connectionTimeout: 5000,
    maxConnectionLifetime: 3600000,
    maxTransactionRetryTime: 30000,
    encrypted: false,
    trustSelfSignedCerts: false,
    enableMetrics: false,
    enableLogging: false,
    healthCheckInterval: 60000,
    enableDebug: false,
  };
  const database = new DatabaseService({ get: (key: string) => (key === 'database' ? settings : undefined) } as unknown as ConfigService);
  await database.ensureInitialized();
  await new EnsureConstraintsService(database).onApplicationBootstrap();
  await new EnsureIndexesService(database, { whenBootstrapped: async () => {} } as any).onApplicationBootstrap();
  // A populating index is ignored by the planner.
  if (TEST_ENGINE === 'neo4j') await run(driver, 'CALL db.awaitIndexes(60)');
  return database;
}
