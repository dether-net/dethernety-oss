import { ForbiddenException, Logger } from '@nestjs/common';
import neo4j from 'neo4j-driver';
import { writeLockClause } from '@dethernety/dt-module';
import type { HeldEvaluationPort } from '../held-evaluation.port';
import {
  DATA_ITEM_MODELS,
  LOCK_DATA_ITEM,
  ProtectionFactsService,
  READ_DATA_ITEM_FACTS,
  WRITE_DATA_ITEM_FACTS,
} from '../protection-facts.service';
import { MAX_ID_LENGTH } from '../link-limits';

/**
 * The fact mutation without a database: the order of checks, the arguments read as left out, cleared or set, the
 * statements sent, and the re-evaluation after the commit. The same on a real graph:
 * test/integration/protection-facts.e2e-spec.ts.
 */

const auth = { user: { id: 'u-1' } } as any;
const collapsed = (cypher: string) => cypher.replace(/\s+/g, ' ');

function makeService({
  modelIds = ['m1'] as unknown[],
  writeRows = [{ id: 'x' }] as Record<string, unknown>[],
  stored = { period: null, until: null } as { period: unknown; until: unknown },
  allowed = true as boolean | ((modelId: string) => boolean),
  gql = {} as Record<string, unknown>,
  failPort = [] as (keyof HeldEvaluationPort)[],
} = {}) {
  const asked: { query: string; params: Record<string, any> }[] = [];
  const outcomes: string[] = [];
  const records = (rows: Record<string, unknown>[]) => ({ records: rows.map((r) => ({ get: (key: string) => r[key] })) });
  const tx = {
    run: jest.fn(async (query: string, params: Record<string, any>) => {
      asked.push({ query, params });
      if (query === DATA_ITEM_MODELS) return records([{ modelIds }]);
      if (query === LOCK_DATA_ITEM) return records(writeRows);
      if (query === READ_DATA_ITEM_FACTS) return records([stored]);
      if (query === WRITE_DATA_ITEM_FACTS) return records([{ id: params.id }]);
      return records([]);
    }),
  };
  const session = {
    executeRead: jest.fn(async (work: (t: unknown) => unknown) => work(tx)),
    executeWrite: jest.fn(async (work: (t: unknown) => unknown) => {
      const result = await work(tx);
      outcomes.push('committed');
      return result;
    }),
    close: jest.fn(),
  };
  const neo4jDriver: any = { session: jest.fn(() => session) };
  const configService: any = { get: jest.fn((key: string) => (key === 'gql' ? gql : 'memgraph')) };
  const allows = typeof allowed === 'function' ? allowed : () => allowed;
  const authorizationService: any = {
    checkAuthorization: jest.fn(async (_auth: unknown, op: { resourceId: string }) =>
      allows(op.resourceId) ? { allowed: true } : { allowed: false, reason: 'no' },
    ),
  };
  const called: string[] = [];
  const method = (name: keyof HeldEvaluationPort) =>
    jest.fn(async (...args: unknown[]) => {
      called.push(`${name}(${args.map((a) => JSON.stringify(a)).join(',')}) after ${outcomes.join('+') || 'nothing'}`);
      if (failPort.includes(name)) throw new Error('evaluation failed: hidden-detail');
    });
  const port: HeldEvaluationPort = {
    reevaluatePairs: method('reevaluatePairs'),
    reconcileModel: method('reconcileModel'),
  };
  const svc = new ProtectionFactsService(neo4jDriver, configService, authorizationService, port);
  return { svc, asked, neo4jDriver, authorizationService, called, session };
}

const ok = { success: true, errorCode: null, errorMessage: null };
const queries = (asked: { query: string }[]) => asked.map((a) => a.query);

let logs: jest.SpyInstance[];
beforeEach(() => {
  logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
});
afterEach(() => jest.restoreAllMocks());

describe('setDataProtectionFacts', () => {
  const set = (asked: { query: string; params: Record<string, any> }[]) => asked.find((a) => a.query === WRITE_DATA_ITEM_FACTS)?.params.set;

  it('sets a period, removes the year, and reconciles the model after the commit', async () => {
    const { svc, asked, called } = makeService();
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_5y' }, auth)).toEqual(ok);
    expect(queries(asked)).toEqual([DATA_ITEM_MODELS, LOCK_DATA_ITEM, READ_DATA_ITEM_FACTS, WRITE_DATA_ITEM_FACTS]);
    expect(asked[1].params).toEqual({ id: 'd1', modelId: 'm1' });
    expect(set(asked)).toEqual({ secrecyPeriod: 'up_to_5y', secretUntil: null });
    expect(called).toEqual(['reconcileModel("m1") after committed']);
  });

  it('sets a year as an integer and removes the period', async () => {
    const { svc, asked } = makeService();
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secretUntil: 2040 }, auth)).toEqual(ok);
    const written = set(asked);
    expect(written.secrecyPeriod).toBeNull();
    expect(neo4j.isInt(written.secretUntil)).toBe(true);
    expect(neo4j.integer.toNumber(written.secretUntil)).toBe(2040);
  });

  it.each([
    ['a null period clears only the period', { period: 'up_to_1y', until: null }, { secrecyPeriod: null }, { secrecyPeriod: null }],
    ['a null year clears only the year', { period: null, until: neo4j.int(2040) }, { secretUntil: null }, { secretUntil: null }],
    [
      'both null clear both',
      { period: 'up_to_1y', until: null },
      { secrecyPeriod: null, secretUntil: null },
      { secrecyPeriod: null, secretUntil: null },
    ],
    [
      'a period with a null year',
      { period: null, until: null },
      { secrecyPeriod: 'not_secret', secretUntil: null },
      { secrecyPeriod: 'not_secret', secretUntil: null },
    ],
  ])('%s', async (_name, stored, args, expected) => {
    const { svc, asked } = makeService({ stored });
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', ...args }, auth)).toEqual(ok);
    expect(set(asked)).toEqual(expected);
  });

  it.each([
    ['the same period again', { period: 'up_to_5y', until: null }, { secrecyPeriod: 'up_to_5y' }],
    ['a null over no value', { period: null, until: null }, { secrecyPeriod: null }],
    ['the same year, stored as an integer', { period: null, until: neo4j.int(2040) }, { secretUntil: 2040 }],
    ['a period and a null year, both already so', { period: 'up_to_1y', until: null }, { secrecyPeriod: 'up_to_1y', secretUntil: null }],
  ])('writes nothing and reconciles nothing for %s', async (_name, stored, args) => {
    const { svc, asked, called } = makeService({ stored });
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', ...args }, auth)).toEqual(ok);
    expect(queries(asked)).toEqual([DATA_ITEM_MODELS, LOCK_DATA_ITEM, READ_DATA_ITEM_FACTS]);
    expect(called).toEqual([]);
  });

  it('writes a year over a stored period, removing the period', async () => {
    const { svc, asked } = makeService({ stored: { period: 'up_to_1y', until: null } });
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secretUntil: 2040 }, auth)).toEqual(ok);
    expect(set(asked)).toMatchObject({ secrecyPeriod: null });
  });

  it.each([2000, 2100])('takes the year %i', async (year) => {
    const { svc } = makeService();
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secretUntil: year }, auth)).toEqual(ok);
  });

  it.each([
    ['a year below the range', { secretUntil: 1999 }, 'OUT_OF_RANGE'],
    ['a year above the range', { secretUntil: 2101 }, 'OUT_OF_RANGE'],
    ['a year that is not whole', { secretUntil: 2030.5 }, 'INVALID_INPUT'],
    ['both a period and a year', { secrecyPeriod: 'up_to_1y', secretUntil: 2030 }, 'INCONSISTENT_VALUE'],
    ['a period outside the platform values', { secrecyPeriod: 'forever' }, 'INVALID_INPUT'],
  ])('refuses %s, writing nothing and re-evaluating nothing', async (_name, args, code) => {
    const { svc, asked, called } = makeService();
    const result = await svc.setDataProtectionFacts({ dataItemId: 'd1', ...args }, auth);
    expect(result).toMatchObject({ success: false, errorCode: code });
    expect(queries(asked)).not.toContain(WRITE_DATA_ITEM_FACTS);
    expect(called).toEqual([]);
  });

  it('answers success and writes nothing when neither argument is given, after the lookup and the authorization', async () => {
    const { svc, asked, called, authorizationService } = makeService();
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1' }, auth)).toEqual(ok);
    expect(queries(asked)).toEqual([DATA_ITEM_MODELS]);
    expect(authorizationService.checkAuthorization).toHaveBeenCalled();
    expect(called).toEqual([]);
  });

  it('answers NOT_FOUND for an item in no model, before the authorization', async () => {
    const { svc, asked, authorizationService } = makeService({ modelIds: [] });
    const result = await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y' }, auth);
    expect(result).toMatchObject({ success: false, errorCode: 'NOT_FOUND' });
    expect(queries(asked)).toEqual([DATA_ITEM_MODELS]);
    expect(authorizationService.checkAuthorization).not.toHaveBeenCalled();
  });

  it('answers INVALID_INPUT for an item in two models, after authorizing both, writing nothing', async () => {
    const { svc, asked, authorizationService } = makeService({ modelIds: ['m1', 'm2'] });
    const result = await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y' }, auth);
    expect(result).toMatchObject({ success: false, errorCode: 'INVALID_INPUT' });
    expect(authorizationService.checkAuthorization.mock.calls.map((c: any[]) => c[1].resourceId)).toEqual(['m1', 'm2']);
    expect(queries(asked)).toEqual([DATA_ITEM_MODELS]);
  });

  it('throws for an item in two models when either is denied, so two models and a denial look alike', async () => {
    const { svc, asked } = makeService({ modelIds: ['m1', 'm2'], allowed: (modelId) => modelId !== 'm2' });
    await expect(svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y' }, auth)).rejects.toThrow(ForbiddenException);
    expect(queries(asked)).toEqual([DATA_ITEM_MODELS]);
  });

  it('refuses a value only after the authorization: a denial comes first', async () => {
    const denied = makeService({ allowed: false });
    await expect(denied.svc.setDataProtectionFacts({ dataItemId: 'd1', secretUntil: 1999 }, auth)).rejects.toThrow(ForbiddenException);
    const allowed = makeService();
    expect(await allowed.svc.setDataProtectionFacts({ dataItemId: 'd1', secretUntil: 1999 }, auth)).toMatchObject({ errorCode: 'OUT_OF_RANGE' });
    expect(allowed.authorizationService.checkAuthorization).toHaveBeenCalledTimes(1);
  });

  it('checks the id before the user: a bad id without a user answers INVALID_INPUT', async () => {
    const { svc } = makeService({ gql: { oidcJwksUri: 'https://jwks.invalid' } });
    expect(await svc.setDataProtectionFacts({ dataItemId: '', secrecyPeriod: 'up_to_1y' }, {} as any)).toMatchObject({
      errorCode: 'INVALID_INPUT',
    });
  });

  it('answers NOT_FOUND when the write finds the item no longer in that one model, re-evaluating nothing', async () => {
    const { svc, called } = makeService({ writeRows: [] });
    const result = await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y' }, auth);
    expect(result).toMatchObject({ success: false, errorCode: 'NOT_FOUND' });
    expect(called).toEqual([]);
  });

  it.each([
    ['over the cap', 'd'.repeat(MAX_ID_LENGTH + 1)],
    ['empty', ''],
    ['not text', 7],
  ])('refuses an id %s before anything else', async (_name, dataItemId) => {
    const { svc, neo4jDriver, authorizationService } = makeService();
    const result = await svc.setDataProtectionFacts({ dataItemId, secrecyPeriod: 'up_to_1y' }, auth);
    expect(result).toMatchObject({ success: false, errorCode: 'INVALID_INPUT' });
    expect(neo4jDriver.session).not.toHaveBeenCalled();
    expect(authorizationService.checkAuthorization).not.toHaveBeenCalled();
  });

  it('throws for a call without a user where one is required, before any session', async () => {
    const { svc, neo4jDriver } = makeService({ gql: { oidcJwksUri: 'https://jwks.invalid' } });
    await expect(svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y' }, {} as any)).rejects.toThrow();
    expect(neo4jDriver.session).not.toHaveBeenCalled();
  });

  it('asks for the item\'s model and throws on a denial, writing nothing', async () => {
    const { svc, asked, authorizationService } = makeService({ allowed: false });
    await expect(svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y' }, auth)).rejects.toThrow(ForbiddenException);
    expect(authorizationService.checkAuthorization).toHaveBeenCalledWith(auth, {
      operationType: 'mutation',
      operationName: 'setDataProtectionFacts',
      resourceType: 'Model',
      resourceId: 'm1',
    });
    expect(queries(asked)).toEqual([DATA_ITEM_MODELS]);
  });

  it('answers success when the reconcile fails, logging its error name and no detail', async () => {
    const { svc } = makeService({ failPort: ['reconcileModel'] });
    expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_1y' }, auth)).toEqual(ok);
    const warned = JSON.stringify(logs[1].mock.calls);
    expect(warned).toContain('m1');
    expect(warned).not.toContain('hidden-detail');
  });
});

describe('the statements', () => {
  it('find an item\'s models as one list', () => {
    expect(collapsed(DATA_ITEM_MODELS)).toContain('MATCH (m:Model)-[:CONTAINS]->(d)');
    expect(collapsed(DATA_ITEM_MODELS)).toContain('collect(DISTINCT m.id) AS modelIds');
  });

  it('lock only under exactly the one model the lookup found', () => {
    expect(collapsed(LOCK_DATA_ITEM)).toContain('WHERE modelIds = [$modelId]');
    expect(collapsed(LOCK_DATA_ITEM)).toContain(writeLockClause('d'));
  });
});
