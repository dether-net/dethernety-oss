import * as fs from 'fs';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { SetInstantiationAttributesService } from '../set-instantiation-attributes.service';
import { ModuleRegistryService } from '../../module-management-services/module-registry.service';
import { AuthorizationService } from '../../services/authorization.service';
import { MonitoringService } from '../../services/monitoring.service';
import { CONTRIBUTED_ATTRIBUTE_PREFIX, NO_POLICY_HASH } from '@dethernety/dt-module';
import { STALE_BINDINGS_CYPHER } from '../finding-reevaluation.service';
import {
  POLICY_STAMPS_PROPERTY,
  POLICY_STAMP_SEPARATOR,
  STAMP_POLICY_CYPHER,
  UNSTAMP_POLICY_CYPHER,
  isStampCurrent,
  policyStamp,
  stampCurrentCypher,
  stampCurrentParams,
  stampPolicyParams,
  unstampPolicyParams,
} from '../shared/policy-stamp';

// Every save records the class policy its findings were evaluated under, so a later policy change can find the
// elements evaluated under an older one.

const toRecord = (row: Record<string, unknown>) => ({ get: (key: string) => row[key] });

/**
 * The element the save writes to, kept in memory: the stamp statements are applied to it as their Cypher does (the
 * Cypher itself is pinned under "the stamp statement" below), and `writes` counts the statements that changed it.
 */
interface ElementState {
  properties: Record<string, unknown>;
  writes: number;
}

function makeService(firstStatement: Record<string, unknown>, element: ElementState = { properties: {}, writes: 0 }) {
  const service = new SetInstantiationAttributesService(
    { session: jest.fn() } as any,
    { get: jest.fn().mockReturnValue({}) } as unknown as ConfigService,
    { getModuleByName: jest.fn(() => ({})) } as unknown as ModuleRegistryService,
    { extractAuthContext: jest.fn() } as unknown as AuthorizationService,
    { recordOperation: jest.fn() } as unknown as MonitoringService,
  ) as any;
  const logger = service.logger;
  const logs = Object.fromEntries(
    (['log', 'debug', 'warn', 'error'] as const).map(level => [level, jest.spyOn(logger, level).mockImplementation(() => {})]),
  ) as Record<'log' | 'debug' | 'warn' | 'error', jest.SpyInstance>;

  const statements: Array<{ query: string; params: any }> = [];
  const held = () => (element.properties[POLICY_STAMPS_PROPERTY] as string[] | undefined) ?? [];
  const run = jest.fn(async (query: string, params: any) => {
    statements.push({ query, params });
    if (query === STAMP_POLICY_CYPHER) {
      element.properties[POLICY_STAMPS_PROPERTY] = [...held().filter(s => !s.startsWith(params.classPrefix)), params.stamp];
      element.writes++;
      return { records: [toRecord({ stamped: 1 })] };
    }
    if (query === UNSTAMP_POLICY_CYPHER) {
      if (!held().some(s => s.startsWith(params.classPrefix))) return { records: [toRecord({ unstamped: 0 })] };
      element.properties[POLICY_STAMPS_PROPERTY] = held().filter(s => !s.startsWith(params.classPrefix));
      element.writes++;
      return { records: [toRecord({ unstamped: 1 })] };
    }
    return { records: [toRecord({ valueChanged: false, changedKeys: [], ...firstStatement })] };
  });
  service.neo4jDriver.session = jest.fn(() => ({
    executeWrite: jest.fn(async (work: (t: unknown) => Promise<unknown>) => work({ run })),
    close: jest.fn(async () => {}),
  }));
  const evaluate = jest.spyOn(service, 'processControlCountermeasures').mockResolvedValue({ unresolved: [], staleFlipped: 0 });
  jest.spyOn(service, 'processComponentExposures').mockResolvedValue({ unresolved: [], staleFlipped: 0 });
  return { service, run, statements, evaluate, logs };
}

const CONTROL = { moduleName: 'mod-1', type: 'Control', policyHash: 'h1' };
const request = { componentId: 'ctl-1', classId: 'cc-1', attributes: {} };
const stamps = (statements: Array<{ query: string; params: any }>) => statements.filter(s => s.query === STAMP_POLICY_CYPHER);
const unstamps = (statements: Array<{ query: string; params: any }>) => statements.filter(s => s.query === UNSTAMP_POLICY_CYPHER);
/** An element holding `held` stamps, plus properties a stamp must never touch. */
const elementWith = (...held: string[]): ElementState => ({
  properties: {
    [POLICY_STAMPS_PROPERTY]: held,
    name: 'el',
    dispositionStale: true,
    dispositionKind: 'ACCEPTED',
    dispositionReason: 'Reviewed',
    dispositionedBy: 'auth0|prior',
    dispositionedAt: '2026-01-01T00:00:00.000Z',
  },
  writes: 0,
});

describe('setAttributes stamps the policy it evaluated', () => {
  it('reads the class hash in the attribute write, before the module evaluates', async () => {
    const { service, statements } = makeService(CONTROL);
    await service.setAttributes(request);
    const write = statements.findIndex((s) => s.query.includes('SET r += newAttrs'));
    expect(statements[write].query).toContain('t.policyHash AS policyHash');
    expect(statements.slice(0, write).some((s) => s.query.includes('policyHash'))).toBe(false);
  });

  it('stamps the binding with that hash once the findings are written', async () => {
    const { service, statements, run, evaluate } = makeService(CONTROL);

    const result = await service.setAttributes(request);

    expect(result.success).toBe(true);
    expect(stamps(statements).map(s => s.params)).toEqual([stampPolicyParams('ctl-1', 'cc-1', 'h1')]);
    const stampCall = run.mock.calls.findIndex(([query]) => query === STAMP_POLICY_CYPHER);
    expect(run.mock.invocationCallOrder[stampCall]).toBeGreaterThan(evaluate.mock.invocationCallOrder[0]);
  });

  it('stamps a component the same way', async () => {
    const { service, statements } = makeService({ moduleName: 'mod-1', type: 'Component', policyHash: 'h9' });
    await service.setAttributes({ ...request, componentId: 'comp-1' });
    expect(stamps(statements).map(s => s.params)).toEqual([stampPolicyParams('comp-1', 'cc-1', 'h9')]);
  });

  it('neither stamps nor unstamps an issue, which derives nothing', async () => {
    const element = elementWith(policyStamp('cc-1', 'h0'));
    const before = structuredClone(element.properties);
    const { service, statements } = makeService({ moduleName: 'mod-1', type: 'Issue', policyHash: 'h1' }, element);
    await service.setAttributes(request);
    expect(stamps(statements)).toHaveLength(0);
    expect(unstamps(statements)).toHaveLength(0);
    expect(element.properties).toEqual(before);
  });

  it('does not stamp when the class has no policy hash, and removes the older stamp instead', async () => {
    const element = elementWith(policyStamp('cc-1', 'h0'), policyStamp('cc-2', 'h7'));
    const { service, statements } = makeService({ ...CONTROL, policyHash: null }, element);
    await service.setAttributes(request);
    expect(stamps(statements)).toHaveLength(0);
    expect(unstamps(statements).map(s => s.params)).toEqual([unstampPolicyParams('ctl-1', 'cc-1')]);
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([policyStamp('cc-2', 'h7')]);
  });

  it('replaces an older stamp when there is a hash to stamp', async () => {
    const element = elementWith(policyStamp('cc-1', 'h0'));
    const { service, statements } = makeService(CONTROL, element);
    await service.setAttributes(request);
    expect(unstamps(statements)).toHaveLength(0);
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([policyStamp('cc-1', 'h1')]);
  });

  it('neither stamps nor unstamps when the findings write fails', async () => {
    const element = elementWith(policyStamp('cc-1', 'h0'));
    const { service, statements, evaluate } = makeService(CONTROL, element);
    evaluate.mockRejectedValue(new Error('policy halted'));

    const result = await service.setAttributes(request);

    expect(result.success).toBe(false);
    expect(stamps(statements)).toHaveLength(0);
    expect(unstamps(statements)).toHaveLength(0);
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([policyStamp('cc-1', 'h0')]);
  });

  it('an unstamp that fails leaves the save successful, and says so at warn', async () => {
    const { service, run, logs } = makeService({ ...CONTROL, policyHash: null }, elementWith(policyStamp('cc-1', 'h0')));
    const answer = run.getMockImplementation()!;
    run.mockImplementation(async (query: string, params: any) => {
      if (query === UNSTAMP_POLICY_CYPHER) throw new Error('conflict');
      return answer(query, params);
    });

    const result = await service.setAttributes(request);

    expect(result.success).toBe(true);
    expect(logs.warn).toHaveBeenCalledWith(
      'Could not record the policy the findings were evaluated under',
      expect.objectContaining({ componentId: 'ctl-1', classId: 'cc-1' }),
    );
  });

  it('a stamp that fails leaves the save successful, and says so at warn', async () => {
    const { service, run, logs } = makeService(CONTROL);
    const answer = run.getMockImplementation()!;
    run.mockImplementation(async (query: string, params: any) => {
      if (query === STAMP_POLICY_CYPHER) throw new Error('conflict');
      return answer(query, params);
    });

    const result = await service.setAttributes(request);

    expect(result.success).toBe(true);
    expect(logs.warn).toHaveBeenCalledWith(
      'Could not record the policy the findings were evaluated under',
      expect.objectContaining({ componentId: 'ctl-1', classId: 'cc-1' }),
    );
  });
});

describe('the stamp names only a policy the module evaluated', () => {
  const withModule = (module: Record<string, unknown>) => {
    const h = makeService(CONTROL);
    h.service.moduleRegistry.getModuleByName = jest.fn(() => module);
    return h;
  };

  it('stamps when the module evaluates with the stored hash', async () => {
    const getPolicyHash = jest.fn(async () => 'h1');
    const { service, statements } = withModule({ getPolicyHash });
    await service.setAttributes(request);
    expect(getPolicyHash).toHaveBeenCalledWith('cc-1');
    expect(stamps(statements)).toHaveLength(1);
  });

  it('leaves the binding unstamped when the module holds another policy (an instance not yet updated)', async () => {
    const { service, statements } = withModule({ getPolicyHash: async () => 'h0' });
    const result = await service.setAttributes(request);
    expect(result.success).toBe(true);
    expect(stamps(statements)).toHaveLength(0);
  });

  it('leaves it unstamped when the module cannot say, or fails to', async () => {
    for (const getPolicyHash of [async () => undefined, async () => { throw new Error('gone'); }]) {
      const { service, statements } = withModule({ getPolicyHash });
      await service.setAttributes(request);
      expect(stamps(statements)).toHaveLength(0);
    }
  });

  it('removes the older stamp in the window where a remote module serves another pin\'s entry', async () => {
    // The class node still holds the hash its earlier install wrote, and the element is stamped with it; the module
    // now evaluates at a pin whose hashes it cannot report yet. The save's findings follow that pin, so the older
    // stamp must go: left, it would vouch for findings evaluated under another policy.
    const element = elementWith(policyStamp('cc-1', 'h-old'));
    const h = makeService({ ...CONTROL, policyHash: 'h-old' }, element);
    const getPolicyHash = jest.fn(async () => undefined);
    h.service.moduleRegistry.getModuleByName = jest.fn(() => ({ getPolicyHash, evaluatesWithCallerTokenOnly: () => true }));

    const result = await h.service.setAttributes(request);

    expect(result.success).toBe(true);
    expect(getPolicyHash).toHaveBeenCalledWith('cc-1');
    expect(stamps(h.statements)).toHaveLength(0);
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([]);
  });

  it('keeps stamping a class with no policy at the empty-source hash, and never removes that stamp', async () => {
    const element = elementWith(policyStamp('cc-1', NO_POLICY_HASH));
    const h = makeService({ ...CONTROL, policyHash: NO_POLICY_HASH }, element);
    const module = { getPolicyHash: jest.fn(async () => NO_POLICY_HASH) };
    h.service.moduleRegistry.getModuleByName = jest.fn(() => module);

    expect(await h.service.policyHashToStamp(module, 'cc-1', NO_POLICY_HASH)).toBe(NO_POLICY_HASH);
    await h.service.setAttributes(request);

    expect(unstamps(h.statements)).toHaveLength(0);
    expect(stamps(h.statements).map(s => s.params.stamp)).toEqual([policyStamp('cc-1', NO_POLICY_HASH)]);
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([policyStamp('cc-1', NO_POLICY_HASH)]);
  });

  it('changes nothing else on the element when it removes a stamp', async () => {
    const element = elementWith(policyStamp('cc-1', 'h0'));
    const { [POLICY_STAMPS_PROPERTY]: _stamps, ...others } = structuredClone(element.properties);
    const { service } = makeService({ ...CONTROL, policyHash: null }, element);

    await service.setAttributes(request);

    const { [POLICY_STAMPS_PROPERTY]: after, ...othersAfter } = element.properties;
    expect(after).toEqual([]);
    expect(othersAfter).toEqual(others);
  });

  it('writes nothing to an element that holds no stamp for the class, as remote-module elements do today', async () => {
    for (const element of [elementWith(), elementWith(policyStamp('cc-2', 'h7')), { properties: { name: 'el' }, writes: 0 }]) {
      const before = structuredClone(element.properties);
      const h = makeService({ ...CONTROL, policyHash: null }, element);

      await h.service.setAttributes(request);

      expect(unstamps(h.statements)).toHaveLength(1);
      expect(element.writes).toBe(0);
      expect(element.properties).toEqual(before);
    }
  });

  it('takes a module with no hash of its own at the stored hash', async () => {
    const { service, statements } = withModule({});
    await service.setAttributes(request);
    expect(stamps(statements).map(s => s.params.stamp)).toEqual([policyStamp('cc-1', 'h1')]);
  });
});

describe('setAttributes quiet', () => {
  it('logs each save at the usual levels by default', async () => {
    const { service, logs, evaluate } = makeService(CONTROL);
    await service.setAttributes(request);
    expect(logs.log).toHaveBeenCalledWith('Instantiation attributes set successfully', expect.anything());
    expect(logs.log).toHaveBeenCalledWith('setInstantiationAttributes no-op (no value change)', expect.anything());

    evaluate.mockRejectedValue(new Error('policy halted'));
    await service.setAttributes(request);
    expect(logs.error).toHaveBeenCalledWith('Failed to set instantiation attributes', expect.anything());
  });

  it('moves those lines to debug', async () => {
    const { service, logs, evaluate } = makeService(CONTROL);
    await service.setAttributes(request, undefined, { quiet: true });
    evaluate.mockRejectedValue(new Error('policy halted'));
    await service.setAttributes(request, undefined, { quiet: true });

    expect(logs.log).not.toHaveBeenCalled();
    expect(logs.error).not.toHaveBeenCalled();
    expect(logs.debug).toHaveBeenCalledWith('Instantiation attributes set successfully', expect.anything());
    expect(logs.debug).toHaveBeenCalledWith('Failed to set instantiation attributes', expect.anything());
  });
});

describe('the stamp statement', () => {
  const cypher = STAMP_POLICY_CYPHER.replace(/\s+/g, ' ');

  it('is anchored at the element and gated on its binding to the class', () => {
    expect(cypher).toMatch(/^ MATCH \(c \{id: \$elementId\}\) WITH c MATCH \(c\)-\[:IS_INSTANCE_OF\]->\(t\) WHERE t\.id = \$classId SET /);
  });

  it("replaces only that class's stamp", () => {
    expect(cypher).toContain(
      `SET c.${POLICY_STAMPS_PROPERTY} = [s IN coalesce(c.${POLICY_STAMPS_PROPERTY}, []) WHERE NOT s STARTS WITH $classPrefix] + [$stamp]`,
    );
    expect(stampPolicyParams('e', 'cls', 'h')).toEqual({
      elementId: 'e',
      classId: 'cls',
      classPrefix: `cls${POLICY_STAMP_SEPARATOR}`,
      stamp: policyStamp('cls', 'h'),
    });
  });

  it("removes only that class's stamp, anchored at the element alone, and appends nothing", () => {
    const unstamp = UNSTAMP_POLICY_CYPHER.replace(/\s+/g, ' ');
    expect(unstamp).toMatch(/^ MATCH \(c \{id: \$elementId\}\) WHERE /);
    expect(unstamp).not.toContain('IS_INSTANCE_OF');
    expect(unstamp).toContain(
      `SET c.${POLICY_STAMPS_PROPERTY} = [s IN c.${POLICY_STAMPS_PROPERTY} WHERE NOT s STARTS WITH $classPrefix]`,
    );
    expect(unstamp).not.toContain('$stamp');
    expect(unstampPolicyParams('e', 'cls')).toEqual({ elementId: 'e', classPrefix: `cls${POLICY_STAMP_SEPARATOR}` });
  });

  it('writes only when the element holds a stamp for the class, and writes nothing but the stamps', () => {
    const unstamp = UNSTAMP_POLICY_CYPHER.replace(/\s+/g, ' ');
    expect(unstamp).toContain(`WHERE any(s IN coalesce(c.${POLICY_STAMPS_PROPERTY}, []) WHERE s STARTS WITH $classPrefix) SET`);
    expect(unstamp.match(/\bSET\b/g)).toHaveLength(1);
    expect(unstamp).not.toMatch(/\b(REMOVE|DELETE|MERGE|CREATE)\b/);
    expect(unstamp).not.toMatch(/disposition/i);
  });

  it('separates the class from the hash with a character no class id holds', () => {
    expect(POLICY_STAMP_SEPARATOR).toBe(String.fromCharCode(31));
    expect(policyStamp('cls', 'h')).toBe(`cls${String.fromCharCode(31)}h`);
  });
});

describe('the stamp stays internal', () => {
  it('is not in the GraphQL schema, so no query, selection or export can read it', () => {
    const schema = fs.readFileSync(path.join(__dirname, '../../../../schema/schema.graphql'), 'utf8');
    expect(schema).not.toContain(POLICY_STAMPS_PROPERTY);
    expect(schema).not.toContain('policyHash');
  });
});

// A save whose only changed answers are contributed fields (`dtx_` keys) leaves the class's findings alone when they
// were evaluated against the current class answers under the current policy: the element's stamp for the class is
// current. Any save that changes a class answer removes the stamp in its own write, so the stamp keeps that meaning
// even when the evaluation after it fails.

/** Statement 1's answer for one binding of the element to the class, apart from what the harness derives. */
interface BindingRow {
  valueChanged: boolean;
  changedKeys: string[];
  classKeysSame: boolean;
  stampCurrent?: boolean;
}

/**
 * The stamp harness, with statement 1 answering one record per binding in `rows`. Unless a row gives `stampCurrent`,
 * it is derived from the element as statement 1's Cypher derives it: the class has a hash and the element holds the
 * stamp of that hash for the class.
 */
function makeSaveHarness(
  state: { type: string; policyHash: string | null; rows: BindingRow[] },
  element: ElementState = { properties: {}, writes: 0 },
) {
  const h = makeService({}, element);
  const answer = h.run.getMockImplementation()!;
  h.run.mockImplementation(async (query: string, params: any) => {
    if (query.includes('SET r += newAttrs')) {
      h.statements.push({ query, params });
      const current = isStampCurrent(element.properties[POLICY_STAMPS_PROPERTY], params.classId, state.policyHash);
      return {
        records: state.rows.map(row =>
          toRecord({ moduleName: 'mod-1', type: state.type, policyHash: state.policyHash, stampCurrent: current, ...row }),
        ),
      };
    }
    return answer(query, params);
  });
  const exposures = h.service.processComponentExposures as jest.Mock;
  return { ...h, exposures, countermeasures: h.evaluate, state };
}

const DTX_ONLY: BindingRow = { valueChanged: true, changedKeys: ['dtx_example_level'], classKeysSame: true };
const CLASS_CHANGE: BindingRow = { valueChanged: true, changedKeys: ['name'], classKeysSame: false };
const MIXED: BindingRow = { valueChanged: true, changedKeys: ['dtx_example_level', 'name'], classKeysSame: false };
const NO_CHANGE: BindingRow = { valueChanged: false, changedKeys: [], classKeysSame: true };
const COMPONENT = (rows: BindingRow[], policyHash: string | null = 'h1') => ({ type: 'Component', policyHash, rows });
const flips = (statements: Array<{ query: string; params: any }>) => statements.filter(s => s.query.includes('dispositionStale = true'));
const saveTo = (service: any, attributes: Record<string, unknown>, componentId = 'comp-1') =>
  service.setAttributes({ componentId, classId: 'cc-1', attributes });

/** The element's state is untouched, no statement after statement 1 ran, and nothing was evaluated. */
function expectLeftAlone(h: ReturnType<typeof makeSaveHarness>, element: ElementState, before: Record<string, unknown>) {
  expect(flips(h.statements)).toHaveLength(0);
  expect(unstamps(h.statements)).toHaveLength(0);
  expect(stamps(h.statements)).toHaveLength(0);
  expect(h.exposures).not.toHaveBeenCalled();
  expect(h.countermeasures).not.toHaveBeenCalled();
  expect(element.properties).toEqual(before);
  expect(element.writes).toBe(0);
}

describe('a save that changes only contributed fields', () => {
  it('the re-evaluation sweep ({}) evaluates and stamps, even over a current stamp', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const h = makeSaveHarness(COMPONENT([NO_CHANGE]), element);
    const result = await saveTo(h.service, {});
    expect(result.success).toBe(true);
    expect(h.exposures).toHaveBeenCalledTimes(1);
    expect(stamps(h.statements)).toHaveLength(1);
    expect(flips(h.statements)).toHaveLength(0);
    expect(unstamps(h.statements)).toHaveLength(0);
  });

  it('a full-bag save that changes nothing evaluates and stamps', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const h = makeSaveHarness(COMPONENT([NO_CHANGE]), element);
    await saveTo(h.service, { name: 'web', dtx_example_level: 'high' });
    expect(h.exposures).toHaveBeenCalledTimes(1);
    expect(stamps(h.statements)).toHaveLength(1);
    expect(unstamps(h.statements)).toHaveLength(0);
  });

  it('over a current stamp: stores the value, flips nothing, evaluates nothing, and leaves the stamp', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const before = structuredClone(element.properties);
    const h = makeSaveHarness(COMPONENT([DTX_ONLY]), element);

    const result = await saveTo(h.service, { dtx_example_level: 'high' });

    expect(result).toMatchObject({ success: true, staleFlippedCount: 0 });
    expect(result.unresolvedReferences).toBeUndefined();
    expect(h.statements.filter(s => s.query.includes('SET r += newAttrs'))).toHaveLength(1);
    expectLeftAlone(h, element, before);
    expect(h.logs.debug).toHaveBeenCalledWith(
      'Only contributed fields changed and the findings are current; not re-evaluated',
      expect.objectContaining({ componentId: 'comp-1', classId: 'cc-1', changedAttributeKeys: ['dtx_example_level'] }),
    );
  });

  it('over a stale stamp, or none: flips nothing and removes no stamp, but evaluates and stamps', async () => {
    for (const element of [elementWith(policyStamp('cc-1', 'h0')), elementWith(), elementWith(policyStamp('cc-2', 'h1'))]) {
      const h = makeSaveHarness(COMPONENT([DTX_ONLY]), element);
      const result = await saveTo(h.service, { dtx_example_level: 'high' });
      expect(result.success).toBe(true);
      expect(flips(h.statements)).toHaveLength(0);
      expect(unstamps(h.statements)).toHaveLength(0);
      expect(h.exposures).toHaveBeenCalledTimes(1);
      expect(stamps(h.statements).map(s => s.params)).toEqual([stampPolicyParams('comp-1', 'cc-1', 'h1')]);
    }
  });

  it('evaluates when the class has no policy hash', async () => {
    const h = makeSaveHarness(COMPONENT([DTX_ONLY], null), elementWith(policyStamp('cc-1', 'h1')));
    await saveTo(h.service, { dtx_example_level: 'high' });
    expect(h.exposures).toHaveBeenCalledTimes(1);
  });

  it('a change of a contributed field and a class answer is a class change: flips, removes the stamp in the write, evaluates, stamps', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const h = makeSaveHarness(COMPONENT([MIXED]), element);

    const result = await saveTo(h.service, { dtx_example_level: 'high', name: 'api' });

    expect(result.success).toBe(true);
    expect(flips(h.statements)).toHaveLength(2);
    expect(unstamps(h.statements).map(s => s.params)).toEqual([unstampPolicyParams('comp-1', 'cc-1')]);
    expect(h.exposures).toHaveBeenCalledTimes(1);
    expect(stamps(h.statements)).toHaveLength(1);
    // The stamp goes in the write, before the evaluation; the new one after it.
    const order = (query: string) => h.run.mock.calls.findIndex(([q]) => q === query);
    expect(h.run.mock.invocationCallOrder[order(UNSTAMP_POLICY_CYPHER)]).toBeLessThan(h.exposures.mock.invocationCallOrder[0]);
    expect(h.run.mock.invocationCallOrder[order(STAMP_POLICY_CYPHER)]).toBeGreaterThan(h.exposures.mock.invocationCallOrder[0]);
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([policyStamp('cc-1', 'h1')]);
  });

  it('clearing a contributed field over a current stamp leaves the findings alone', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const before = structuredClone(element.properties);
    const h = makeSaveHarness(COMPONENT([DTX_ONLY]), element);
    expect((await saveTo(h.service, { dtx_example_level: null })).success).toBe(true);
    expectLeftAlone(h, element, before);
  });

  it('a contributed list entry over a current stamp leaves the findings alone', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const before = structuredClone(element.properties);
    const row = { valueChanged: true, changedKeys: ['dtx_example_algorithms[0]'], classKeysSame: true };
    const h = makeSaveHarness(COMPONENT([row]), element);
    expect((await saveTo(h.service, { 'dtx_example_algorithms[0]': 'rsa-2048' })).success).toBe(true);
    expectLeftAlone(h, element, before);
  });

  it('on a control, over a current stamp, leaves its countermeasures alone', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const before = structuredClone(element.properties);
    const h = makeSaveHarness({ type: 'Control', policyHash: 'h1', rows: [DTX_ONLY] }, element);
    expect((await saveTo(h.service, { dtx_example_level: 'high' }, 'ctl-1')).success).toBe(true);
    expectLeftAlone(h, element, before);
  });

  describe('with duplicate bindings to the class, every binding must qualify', () => {
    it('evaluates when only the second binding changes a class answer', async () => {
      const h = makeSaveHarness(COMPONENT([DTX_ONLY, MIXED]), elementWith(policyStamp('cc-1', 'h1')));
      await saveTo(h.service, { dtx_example_level: 'high', name: 'api' });
      expect(flips(h.statements)).toHaveLength(2);
      expect(unstamps(h.statements)).toHaveLength(1);
      expect(h.exposures).toHaveBeenCalledTimes(1);
    });

    it('evaluates when only the second binding differs on a class answer its comparison could not decide', async () => {
      const h = makeSaveHarness(COMPONENT([DTX_ONLY, { ...DTX_ONLY, classKeysSame: false }]), elementWith(policyStamp('cc-1', 'h1')));
      await saveTo(h.service, { dtx_example_level: 'high', tags: ['a'] });
      expect(unstamps(h.statements)).toHaveLength(1);
      expect(h.exposures).toHaveBeenCalledTimes(1);
    });

    it('evaluates when only the second binding sees a stale stamp', async () => {
      const h = makeSaveHarness(COMPONENT([{ ...DTX_ONLY, stampCurrent: true }, { ...DTX_ONLY, stampCurrent: false }]), elementWith());
      await saveTo(h.service, { dtx_example_level: 'high' });
      expect(unstamps(h.statements)).toHaveLength(0);
      expect(h.exposures).toHaveBeenCalledTimes(1);
    });

    it('evaluates when only the second binding reports a change', async () => {
      const h = makeSaveHarness(COMPONENT([NO_CHANGE, CLASS_CHANGE]), elementWith(policyStamp('cc-1', 'h1')));
      await saveTo(h.service, { name: 'api' });
      expect(flips(h.statements)).toHaveLength(2);
      expect(h.exposures).toHaveBeenCalledTimes(1);
    });
  });

  it('a class answer whose comparison gives null (a stored list holding null) is a class change', async () => {
    // Statement 1's `<>` leaves such a key out of changedKeys; classKeysSame counts it as changed.
    const h = makeSaveHarness(COMPONENT([{ ...DTX_ONLY, classKeysSame: false }]), elementWith(policyStamp('cc-1', 'h1')));
    await saveTo(h.service, { dtx_example_level: 'high', tags: ['a', 'b'] });
    expect(flips(h.statements)).toHaveLength(2);
    expect(unstamps(h.statements)).toHaveLength(1);
    expect(h.exposures).toHaveBeenCalledTimes(1);
  });

  it('keys that only look contributed are class answers', async () => {
    for (const key of ['DTX_example_x', 'Dtx_example_x', 'cfg.dtx_example_x', 'dethernety_x']) {
      const h = makeSaveHarness(COMPONENT([{ valueChanged: true, changedKeys: [key], classKeysSame: false }]), elementWith(policyStamp('cc-1', 'h1')));
      await saveTo(h.service, { [key]: 'v' });
      expect(flips(h.statements)).toHaveLength(2);
      expect(unstamps(h.statements)).toHaveLength(1);
      expect(h.exposures).toHaveBeenCalledTimes(1);
    }
  });

  it('after a class change whose evaluation failed, a contributed-only save evaluates', async () => {
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const h = makeSaveHarness(COMPONENT([CLASS_CHANGE]), element);
    h.exposures.mockRejectedValueOnce(new Error('policy halted'));

    expect((await saveTo(h.service, { name: 'api' })).success).toBe(false);
    // The write removed the stamp, and the failed evaluation wrote none: the sweep sees the binding as unstamped.
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([]);

    h.state.rows = [DTX_ONLY];
    expect((await saveTo(h.service, { dtx_example_level: 'high' })).success).toBe(true);
    expect(h.exposures).toHaveBeenCalledTimes(2);
    expect(element.properties[POLICY_STAMPS_PROPERTY]).toEqual([policyStamp('cc-1', 'h1')]);
  });

  it('fails as before when the module is not loaded', async () => {
    const h = makeSaveHarness(COMPONENT([DTX_ONLY]), elementWith(policyStamp('cc-1', 'h1')));
    h.service.moduleRegistry.getModuleByName = jest.fn(() => undefined);
    const result = await saveTo(h.service, { dtx_example_level: 'high' });
    expect(result).toMatchObject({ success: false, errorCode: 'MODULE_ERROR' });
  });

  it('the editor sends the whole bag: unchanged class answers and one contributed change leave the findings alone', async () => {
    // dt-ui sends every stored answer with its value, plus the edit; statement 1 finds only the contributed key changed.
    const element = elementWith(policyStamp('cc-1', 'h1'));
    const before = structuredClone(element.properties);
    const h = makeSaveHarness(COMPONENT([DTX_ONLY]), element);
    await saveTo(h.service, { name: 'web', port: '443', 'tags[0]': 'a', dtx_example_level: 'high' });
    expectLeftAlone(h, element, before);
  });

  it('the whole bag with null for a class answer that has no stored value evaluates', async () => {
    // Statement 1 counts a key absent from the stored answers as changed, even sent as null; classKeysSame holds,
    // both sides being null. The changed keys then hold a class answer, so the save evaluates.
    const row = { valueChanged: true, changedKeys: ['dtx_example_level', 'owner'], classKeysSame: true };
    const h = makeSaveHarness(COMPONENT([row]), elementWith(policyStamp('cc-1', 'h1')));
    await saveTo(h.service, { name: 'web', owner: null, dtx_example_level: 'high' });
    expect(flips(h.statements)).toHaveLength(2);
    expect(unstamps(h.statements)).toHaveLength(1);
    expect(h.exposures).toHaveBeenCalledTimes(1);
  });

  it('an issue is never unstamped, even when a class answer changes', async () => {
    const h = makeSaveHarness({ type: 'Issue', policyHash: 'h1', rows: [CLASS_CHANGE] }, elementWith());
    await saveTo(h.service, { name: 'api' });
    expect(unstamps(h.statements)).toHaveLength(0);
    expect(stamps(h.statements)).toHaveLength(0);
  });
});

describe('the save and the re-evaluation sweep share one test of a current stamp', () => {
  const statementOne = async () => {
    const h = makeSaveHarness(COMPONENT([DTX_ONLY]), elementWith());
    await saveTo(h.service, { dtx_example_level: 'high' });
    return h.statements.find(s => s.query.includes('SET r += newAttrs'))!;
  };

  it('both statements build it from the one fragment, over their own element and class', async () => {
    const save = await statementOne();
    expect(save.query.replace(/\s+/g, ' ')).toContain(`${stampCurrentCypher('c', 't')} AS stampCurrent`);
    expect(save.params).toMatchObject(stampCurrentParams());
    expect(STALE_BINDINGS_CYPHER.replace(/\s+/g, ' ')).toContain(`WHERE NOT ${stampCurrentCypher('e', 't')} AND`);
  });

  it.each([
    { name: 'current', stamps: [policyStamp('cc-1', 'h1')], policyHash: 'h1', current: true },
    { name: 'current among others', stamps: [policyStamp('cc-2', 'h7'), policyStamp('cc-1', 'h1')], policyHash: 'h1', current: true },
    { name: 'stale', stamps: [policyStamp('cc-1', 'h0')], policyHash: 'h1', current: false },
    { name: 'another class only', stamps: [policyStamp('cc-2', 'h1')], policyHash: 'h1', current: false },
    { name: 'no stamps property', stamps: undefined, policyHash: 'h1', current: false },
    { name: 'no class hash', stamps: [policyStamp('cc-1', 'h1')], policyHash: null, current: false },
  ])('$name: the save leaves the findings alone exactly when the stamp is current', async ({ stamps: held, policyHash, current }) => {
    expect(isStampCurrent(held, 'cc-1', policyHash)).toBe(current);
    const element: ElementState = { properties: held === undefined ? {} : { [POLICY_STAMPS_PROPERTY]: held }, writes: 0 };
    const h = makeSaveHarness(COMPONENT([DTX_ONLY], policyHash), element);
    await saveTo(h.service, { dtx_example_level: 'high' });
    expect(h.exposures).toHaveBeenCalledTimes(current ? 0 : 1);
  });
});

describe('statement 1 decides before it writes', () => {
  it('computes classKeysSame and stampCurrent before SET r += newAttrs, and returns them', async () => {
    const h = makeSaveHarness(COMPONENT([DTX_ONLY]), elementWith());
    await saveTo(h.service, { dtx_example_level: 'high' });
    const statement = h.statements.find(s => s.query.includes('SET r += newAttrs'))!;
    const query = statement.query.replace(/\s+/g, ' ');
    const set = query.indexOf('SET r += newAttrs');
    expect(query.indexOf('AS classKeysSame')).toBeGreaterThan(-1);
    expect(query.indexOf('AS classKeysSame')).toBeLessThan(set);
    expect(query.indexOf(`${stampCurrentCypher('c', 't')} AS stampCurrent`)).toBeLessThan(set);
    expect(query).toContain(
      'all(k IN keys(newAttrs) WHERE k STARTS WITH $contributedPrefix OR (priorAttrs[k] IS NULL AND newAttrs[k] IS NULL) ' +
        'OR coalesce(priorAttrs[k] = newAttrs[k], false) ) AS classKeysSame',
    );
    expect(query).toContain('classKeysSame AS classKeysSame, stampCurrent AS stampCurrent');
    expect(statement.params.contributedPrefix).toBe(CONTRIBUTED_ATTRIBUTE_PREFIX);
  });

  it('the stamp test is false, never null, for a class with no hash or an element with no stamps', () => {
    expect(stampCurrentCypher('c', 't')).toMatch(/^coalesce\(t\.policyHash IS NOT NULL AND .* IN coalesce\(c\.classPolicyStamps, \[\]\), false\)$/);
  });
});
