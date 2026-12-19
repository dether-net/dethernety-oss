// The risk register's resolvers against a real database, for the register's integration suites: the real
// RiskRegisterResolverService on a real driver, with stand-ins for configuration, authorization and the module
// registry. The registry serves the generic example judge (kind `ex`, origin `sample`) while `judgeLoaded` is true,
// and nothing once a test unloads it.

import type { Driver } from 'neo4j-driver';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import {
  EXAMPLE_RISK_JUDGE_NAME,
  EXAMPLE_RISK_KIND,
  EXAMPLE_RISK_ORIGIN,
  exampleRiskEvidenceModule,
} from '@dethernety/dt-module/testing/risk-evidence';
import { RiskRegisterResolverService } from '../../src/gql/resolver-services/risk-register-resolver.service';

export const ACTOR = 'alice@example.com';
export const CTX = { user: { sub: ACTOR } };

export const RISK = {
  causeText: 'the service accepts unauthenticated internal calls',
  eventText: 'an attacker with a foothold replays a request',
  impactText: 'duplicate side effects downstream',
  origin: 'manual',
};

/** Evidence of the example kind on the given anchors. */
export const evidence = (
  evidenceKey = 'ex:item-1',
  anchors: Array<{ label: string; id: string }> = [{ label: 'Component', id: 'c_api' }],
  values: Record<string, unknown> = { weight: 3 },
) => ({ evidenceKey, label: 'Item 1', evidenceSentence: 'The item grounds the risk.', anchors, ...values });

export class FakeRiskRegistry {
  judgeLoaded = true;
  getRiskEvidenceJudge(kind: string) {
    return this.judgeLoaded && kind === EXAMPLE_RISK_KIND
      ? { moduleName: EXAMPLE_RISK_JUDGE_NAME, module: exampleRiskEvidenceModule }
      : null;
  }
  getRiskOrigins(): Map<string, string> {
    return this.judgeLoaded ? new Map([[EXAMPLE_RISK_ORIGIN, EXAMPLE_RISK_JUDGE_NAME]]) : new Map();
  }
}

type Resolver = (parent: unknown, args: Record<string, unknown>, context: unknown) => Promise<unknown>;

export interface RegisterHarness {
  registry: FakeRiskRegistry;
  service: RiskRegisterResolverService;
  mutate: (name: string, args: Record<string, unknown>, context?: unknown) => Promise<unknown>;
  readRegister: (modelId?: string) => Promise<any[]>;
  createRisk: (input?: Record<string, unknown>, modelId?: string) => Promise<string>;
}

export function registerHarness(driver: Driver): RegisterHarness {
  const config = {
    get: (key: string) => (key === 'gql' ? { enableNoauth: false } : undefined),
  } as unknown as ConfigService;
  const authorization: any = {
    extractAuthContext: (context: any) => ({ user: context?.user, token: context?.token }),
    checkAuthorization: async () => ({ allowed: true }),
  };
  const registry = new FakeRiskRegistry();
  const service = new RiskRegisterResolverService(driver, config, authorization, registry as any);
  const resolvers = service.getResolvers() as { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> };
  const mutate = (name: string, args: Record<string, unknown>, context: unknown = CTX) => resolvers.Mutation[name](null, args, context);
  const readRegister = async (modelId = 'm1') => JSON.parse((await resolvers.Query.riskRegister(null, { modelId }, CTX)) as string);
  const createRisk = async (input: Record<string, unknown> = RISK, modelId = 'm1') => {
    const id = (await mutate('riskRegisterCreate', { modelId, input })) as string | null;
    if (!id) throw new Error('create answered null');
    return id;
  };
  return { registry, service, mutate, readRegister, createRisk };
}

/** The `extensions.code` of a refusal, or `answered` when the call did not throw. */
export async function refusalCode(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return 'answered';
  } catch (error) {
    return String((error as { extensions?: { code?: string } }).extensions?.code ?? (error as Error).message);
  }
}

export async function run(driver: Driver, cypher: string, params: Record<string, unknown> = {}): Promise<Record<string, any>[]> {
  const session = driver.session();
  try {
    return (await session.run(cypher, params)).records.map((r) => r.toObject());
  } finally {
    await session.close();
  }
}

export const num = (v: unknown): number =>
  typeof v === 'object' && v !== null && 'toNumber' in v ? (v as { toNumber(): number }).toNumber() : Number(v);

/** Silences the resolver's logger (warnings on refused answers, errors on lost races). */
export function quietLogger(): void {
  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
}
