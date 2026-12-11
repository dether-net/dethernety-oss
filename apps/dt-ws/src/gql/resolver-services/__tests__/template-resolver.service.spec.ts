import { TemplateResolverService } from '../template-resolver.service';
import { ConfigService } from '@nestjs/config';
import { AttributeContributions, REMOTE_MODULE_CALL_TIMEOUT_MS } from '@dethernety/dt-module';
import { ModuleRegistryService } from '../../module-management-services/module-registry.service';
import { AuthorizationService } from '../../services/authorization.service';
import { MonitoringService } from '../../services/monitoring.service';
import { TemplateCacheService } from '../../services/template-cache.service';

/**
 * Per-request token threading + caller-variant cache bypass for class template/guide.
 *
 * The field resolvers had a latent signature defect — `async ({ id, module }, context)`
 * bound graphql-js's `args` (position 2) to the param named `context`, so the real
 * GraphQLContext (position 3) was never captured and the caller token never reached the
 * module. The fix inserts `_args` so `context` captures position 3; the token then threads
 * (as an additive param) into moduleInstance.getClassTemplate/getClassGuide. A module that
 * declares isContentCallerVariant() bypasses the shared template cache entirely.
 *
 * These are the first tests of this service (previously zero coverage).
 */

type ModuleFixture = {
  getClassTemplate: jest.Mock;
  getClassGuide: jest.Mock;
  isContentCallerVariant?: () => boolean;
};

function makeService(
  moduleFixture?: ModuleFixture,
  gqlConfig: Record<string, unknown> = {},
  cache?: TemplateCacheService,
) {
  const fixture: ModuleFixture =
    moduleFixture ?? {
      getClassTemplate: jest.fn(async () => 'TPL'),
      getClassGuide: jest.fn(async () => 'GUIDE'),
    };

  const getModuleByName = jest.fn(() => fixture);
  // The accepted attribute contributions; none unless a test sets them.
  const getAttributeContributions = jest.fn((): readonly AttributeContributions[] => []);
  const moduleRegistry: any = { getModuleByName, getAttributeContributions };
  const configService: any = { get: jest.fn(() => gqlConfig) }; // GqlConfig — truthy
  const authorizationService: any = {
    // Mirror the real extractAuthContext: copy the raw bearer + user off the context.
    extractAuthContext: (c: any) => ({ user: c?.user, token: c?.token, sessionId: c?.sessionId }),
    checkAuthorization: jest.fn(async () => ({ allowed: true })),
  };
  const monitoringService: any = { recordOperation: jest.fn() };
  const templateCache: any = cache ?? { get: jest.fn(() => null), set: jest.fn() };
  const neo4jDriver: any = {};

  const service = new TemplateResolverService(
    neo4jDriver,
    moduleRegistry as ModuleRegistryService,
    configService as ConfigService,
    authorizationService as AuthorizationService,
    monitoringService as MonitoringService,
    templateCache as TemplateCacheService,
  );
  return { service, fixture, getModuleByName, getAttributeContributions, templateCache, monitoringService };
}

const MODULE = [{ name: 'mod-1' }];

describe('TemplateResolverService — per-request token threading', () => {
  it('field resolver forwards the position-3 context token into getClassTemplate (signature-fix guard)', async () => {
    // If the `_args` signature fix is reverted, `context` binds args ({}) and the token is
    // undefined — this assertion would then fail. That is the point of the test.
    const { service, fixture } = makeService();
    const resolvers = service.getResolvers();

    await resolvers.ComponentClass.template(
      { id: 'c1', module: MODULE },
      {}, // graphql-js args (position 2)
      { user: { sub: 'u' }, token: 'bearer-xyz' }, // real context (position 3)
    );

    expect(fixture.getClassTemplate).toHaveBeenCalledWith('c1', 'bearer-xyz');
  });

  it('field resolver forwards the token into getClassGuide', async () => {
    const { service, fixture } = makeService();
    const resolvers = service.getResolvers();

    await resolvers.ComponentClass.guide(
      { id: 'c1', module: MODULE },
      {},
      { user: { sub: 'u' }, token: 'bearer-xyz' },
    );

    expect(fixture.getClassGuide).toHaveBeenCalledWith('c1', 'bearer-xyz');
  });

  it('direct getClassTemplate/getClassGuide pass the token through to the module', async () => {
    const { service, fixture } = makeService();

    const tpl = await service.getClassTemplate('c1', MODULE, undefined, 'bearer-xyz');
    expect(fixture.getClassTemplate).toHaveBeenCalledWith('c1', 'bearer-xyz');
    expect(tpl.success).toBe(true);
    expect(tpl.content).toBe('TPL');

    const guide = await service.getClassGuide('c1', MODULE, undefined, 'bearer-xyz');
    expect(fixture.getClassGuide).toHaveBeenCalledWith('c1', 'bearer-xyz');
    expect(guide.success).toBe(true);
    expect(guide.content).toBe('GUIDE');
  });

  it('absence: token is undefined (dev/NOAUTH) and the module still answers', async () => {
    const { service, fixture } = makeService();

    const tpl = await service.getClassTemplate('c1', MODULE, undefined, undefined);
    expect(fixture.getClassTemplate).toHaveBeenCalledWith('c1', undefined);
    expect(tpl.success).toBe(true);
  });
});

describe('TemplateResolverService — caller-variance / caching', () => {
  it('a caller-independent module uses the shared cache (unchanged behavior)', async () => {
    const { service, templateCache } = makeService(); // no isContentCallerVariant

    await service.getClassTemplate('c1', MODULE, undefined, 'A');
    expect(templateCache.get).toHaveBeenCalledWith('template', 'mod-1', 'c1');
    expect(templateCache.set).toHaveBeenCalledWith('template', 'mod-1', 'TPL', 'c1');

    // A subsequent request served from cache reports source 'cache'.
    templateCache.get.mockReturnValueOnce('TPL');
    const cached = await service.getClassTemplate('c1', MODULE, undefined, 'A');
    expect(cached.source).toBe('cache');
    expect(cached.content).toBe('TPL');
  });

  it('a caller-variant module bypasses the cache entirely (no leak across callers)', async () => {
    const fixture: ModuleFixture = {
      getClassTemplate: jest.fn(async () => 'TPL'),
      getClassGuide: jest.fn(async () => 'GUIDE'),
      isContentCallerVariant: () => true,
    };
    const { service, templateCache } = makeService(fixture);

    await service.getClassTemplate('c1', MODULE, undefined, 'A');
    await service.getClassTemplate('c1', MODULE, undefined, 'B');

    // Neither read nor written — so user B can never be served user A's content.
    expect(templateCache.get).not.toHaveBeenCalled();
    expect(templateCache.set).not.toHaveBeenCalled();
    // The module is invoked on every call, with the current caller's token.
    expect(fixture.getClassTemplate).toHaveBeenCalledTimes(2);
    expect(fixture.getClassTemplate).toHaveBeenLastCalledWith('c1', 'B');
  });

  it('caller-variant bypass also applies to getClassGuide', async () => {
    const fixture: ModuleFixture = {
      getClassTemplate: jest.fn(async () => 'TPL'),
      getClassGuide: jest.fn(async () => 'GUIDE'),
      isContentCallerVariant: () => true,
    };
    const { service, templateCache } = makeService(fixture);

    await service.getClassGuide('c1', MODULE, undefined, 'A');

    expect(templateCache.get).not.toHaveBeenCalled();
    expect(templateCache.set).not.toHaveBeenCalled();
    expect(fixture.getClassGuide).toHaveBeenCalledWith('c1', 'A');
  });
});

describe('TemplateResolverService — operation timeout', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  /** A module call that answers `value` after `ms`. */
  const answersAfter = (ms: number, value: string) =>
    jest.fn(() => new Promise<string>((resolve) => setTimeout(() => resolve(value), ms)));
  /** A module call that never answers. */
  const neverAnswers = () => jest.fn(() => new Promise<string>(() => undefined));
  /** Whether the promise has settled yet. */
  const settled = (promise: Promise<unknown>) => {
    let done = false;
    void promise.then(() => (done = true));
    return () => done;
  };
  const errorLog = (service: unknown) =>
    jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);

  it('a module that answers with its fallback at the remote call timeout reaches the caller', async () => {
    const { service } = makeService({
      getClassTemplate: answersAfter(REMOTE_MODULE_CALL_TIMEOUT_MS, 'FALLBACK'),
      getClassGuide: answersAfter(REMOTE_MODULE_CALL_TIMEOUT_MS, 'FALLBACK-GUIDE'),
    });

    const template = service.getClassTemplate('c1', MODULE, undefined, 't');
    const guide = service.getClassGuide('c1', MODULE, undefined, 't');
    await jest.advanceTimersByTimeAsync(REMOTE_MODULE_CALL_TIMEOUT_MS);

    await expect(template).resolves.toMatchObject({ success: true, content: 'FALLBACK', source: 'module' });
    await expect(guide).resolves.toMatchObject({ success: true, content: 'FALLBACK-GUIDE', source: 'module' });
  });

  it('a module that never answers ends empty at the timeout, and the failure names the module', async () => {
    const { service, monitoringService } = makeService(
      { getClassTemplate: neverAnswers(), getClassGuide: neverAnswers() },
      { templateOperationTimeout: 30_000 },
    );
    const error = errorLog(service);

    const template = service.getClassTemplate('c1', MODULE, undefined, 't');
    const guide = service.getClassGuide('c2', MODULE, undefined, 't');
    const done = settled(template);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(done()).toBe(false);
    await jest.advanceTimersByTimeAsync(1);

    await expect(template).resolves.toMatchObject({ success: false, content: '' });
    await expect(guide).resolves.toMatchObject({ success: false, content: '' });
    expect(error).toHaveBeenCalledWith(
      'Failed to fetch class template',
      expect.objectContaining({ moduleName: 'mod-1', id: 'c1', timedOut: true }),
    );
    expect(error).toHaveBeenCalledWith(
      'Failed to fetch class guide',
      expect.objectContaining({ moduleName: 'mod-1', id: 'c2', timedOut: true }),
    );
    expect(monitoringService.recordOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        operationName: 'getClassTemplate',
        success: false,
        metadata: expect.objectContaining({ moduleName: 'mod-1', id: 'c1', timedOut: true }),
      }),
    );
  });

  it('clears its timer once the module answers', async () => {
    const { service } = makeService();

    await service.getClassTemplate('c1', MODULE, undefined, 't');
    await service.getClassGuide('c1', MODULE, undefined, 't');

    expect(jest.getTimerCount()).toBe(0);
  });

  it('a failure that is not a timeout says so', async () => {
    const { service } = makeService({
      getClassTemplate: jest.fn(async () => {
        throw new Error('module failed');
      }),
      getClassGuide: neverAnswers(),
    });
    const error = errorLog(service);

    await service.getClassTemplate('c1', MODULE, undefined, 't');

    expect(error).toHaveBeenCalledWith(
      'Failed to fetch class template',
      expect.objectContaining({ moduleName: 'mod-1', timedOut: false }),
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a module name that fails validation is left out of the failure log', async () => {
    const { service } = makeService();
    const error = errorLog(service);

    await service.getClassTemplate('c1', [{ name: 'm'.repeat(101) }], undefined, 't');

    expect(error).toHaveBeenCalledWith(
      'Failed to fetch class template',
      expect.objectContaining({ moduleName: undefined, id: 'c1' }),
    );
  });

  it('takes the timeout from the configuration', async () => {
    const { service } = makeService({ getClassTemplate: neverAnswers(), getClassGuide: neverAnswers() }, {
      templateOperationTimeout: 60_000,
    });
    errorLog(service);

    const done = settled(service.getClassTemplate('c1', MODULE, undefined, 't'));
    await jest.advanceTimersByTimeAsync(59_999);
    expect(done()).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(done()).toBe(true);
  });

  it('never times out before the remote call timeout plus its margin, whatever is configured', async () => {
    const floor = REMOTE_MODULE_CALL_TIMEOUT_MS + 5_000;
    const { service } = makeService({ getClassTemplate: neverAnswers(), getClassGuide: neverAnswers() }, {
      templateOperationTimeout: 5_000,
    });
    errorLog(service);

    const done = settled(service.getClassTemplate('c1', MODULE, undefined, 't'));
    await jest.advanceTimersByTimeAsync(floor - 1);
    expect(done()).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(done()).toBe(true);
  });
});

describe('TemplateResolverService — contributed attribute fields', () => {
  /** A class template and guide as a module serves them: one own field, in one own category. */
  const TEMPLATE = JSON.stringify({
    schema: { type: 'object', properties: { own: { type: 'string' } } },
    uischema: {
      type: 'Categorization',
      elements: [{ type: 'Category', label: 'Own', elements: [{ type: 'Control', scope: '#/properties/own' }] }],
    },
  });
  const GUIDE = JSON.stringify([{ option_name: 'own', option_description: 'Own field.' }]);

  /** One module's contributions: the field `dtx_<prefix>_a`, its category and guide entry, for the given types. */
  const contribution = (prefix: string, classTypes: string[]): AttributeContributions =>
    ({
      prefix,
      contributions: [
        {
          classTypes,
          properties: { [`dtx_${prefix}_a`]: { type: 'string', title: 'A' } },
          category: { type: 'Category', label: prefix, elements: [{ type: 'Control', scope: `#/properties/dtx_${prefix}_a` }] },
          guide: [{ option_name: `dtx_${prefix}_a`, option_description: 'A.', how_to_obtain: [] }],
        },
      ],
    }) as AttributeContributions;

  const module = (template = TEMPLATE, guide = GUIDE, callerVariant = false): ModuleFixture => ({
    getClassTemplate: jest.fn(async () => template),
    getClassGuide: jest.fn(async () => guide),
    ...(callerVariant ? { isContentCallerVariant: () => true } : {}),
  });

  const fields = (template: string) => Object.keys(JSON.parse(template).schema.properties);
  const categories = (template: string) => JSON.parse(template).uischema.elements.map((c: any) => c.label);
  const guideNames = (guide: string) => JSON.parse(guide).map((e: any) => e.option_name);

  const PARENT = { id: 'c1', module: MODULE };
  const CONTEXT = { user: { sub: 'u' }, token: 'tok' };
  const TYPES = [
    ['ComponentClass', 'component'],
    ['DataFlowClass', 'dataFlow'],
    ['SecurityBoundaryClass', 'securityBoundary'],
    ['ControlClass', 'control'],
    ['DataClass', 'data'],
  ] as const;

  describe.each(TYPES)('through the GraphQL field path of %s', (typeName, classType) => {
    it(`serves the fields contributed for ${classType}, and not those for another type`, async () => {
      const other = classType === 'component' ? 'control' : 'component';
      const { service, getAttributeContributions } = makeService(module());
      getAttributeContributions.mockReturnValue([contribution('example', [classType]), contribution('other', [other])]);
      const resolvers: any = service.getResolvers();

      const template = await resolvers[typeName].template(PARENT, {}, CONTEXT);
      expect(fields(template)).toEqual(['own', 'dtx_example_a']);
      expect(categories(template)).toEqual(['example', 'Own']);

      const guide = await resolvers[typeName].guide(PARENT, {}, CONTEXT);
      expect(guideNames(guide)).toEqual(['own', 'dtx_example_a']);
      const added = JSON.parse(guide)[1].option_description as string;
      expect(added.startsWith('A. ')).toBe(true);
    });
  });

  it('serves an issue class exactly as its module answers, even when every type has a contribution', async () => {
    const { service, getAttributeContributions } = makeService(module());
    getAttributeContributions.mockReturnValue([
      contribution('example', ['component', 'securityBoundary', 'dataFlow', 'data', 'control']),
    ]);
    const resolvers: any = service.getResolvers();

    expect(await resolvers.IssueClass.template(PARENT, {}, CONTEXT)).toBe(TEMPLATE);
  });

  it('adds contributions in prefix order: categories before the class\'s own, fields and guide entries after', async () => {
    const { service, getAttributeContributions } = makeService(module());
    getAttributeContributions.mockReturnValue([contribution('other', ['dataFlow']), contribution('example', ['dataFlow'])]);

    const template = (await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow')).content;
    expect(fields(template)).toEqual(['own', 'dtx_example_a', 'dtx_other_a']);
    expect(categories(template)).toEqual(['example', 'other', 'Own']);
    const guide = (await service.getClassGuide('c1', MODULE, undefined, 't', 'dataFlow')).content;
    expect(guideNames(guide)).toEqual(['own', 'dtx_example_a', 'dtx_other_a']);
  });

  describe('serves the module\'s exact bytes when nothing applies', () => {
    it('with no contributions', async () => {
      const { service } = makeService(module());
      expect((await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow')).content).toBe(TEMPLATE);
      expect((await service.getClassGuide('c1', MODULE, undefined, 't', 'dataFlow')).content).toBe(GUIDE);
    });

    it('for a template whose root is not a Categorization (a remote module\'s read-only fallback)', async () => {
      const fallback = JSON.stringify({ schema: { type: 'object', properties: {} }, uischema: { type: 'VerticalLayout', elements: [] } });
      const { service, getAttributeContributions } = makeService(module(fallback));
      getAttributeContributions.mockReturnValue([contribution('example', ['dataFlow'])]);
      expect((await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow')).content).toBe(fallback);
    });

    it('for text that does not parse', async () => {
      const { service, getAttributeContributions } = makeService(module('TPL', 'GUIDE'));
      getAttributeContributions.mockReturnValue([contribution('example', ['dataFlow'])]);
      expect((await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow')).content).toBe('TPL');
      expect((await service.getClassGuide('c1', MODULE, undefined, 't', 'dataFlow')).content).toBe('GUIDE');
    });

    it('for the legacy wrappers called without a class type', async () => {
      const { service, getAttributeContributions } = makeService(module());
      getAttributeContributions.mockReturnValue([contribution('example', ['dataFlow'])]);
      expect(await service.getClassTemplateLegacy('c1', MODULE, 't')).toBe(TEMPLATE);
      expect(await service.getClassGuideLegacy('c1', MODULE, 't')).toBe(GUIDE);
    });
  });

  it('merges through the legacy wrappers given a class type, and still passes the token to the module', async () => {
    const fixture = module();
    const { service, getAttributeContributions } = makeService(fixture);
    getAttributeContributions.mockReturnValue([contribution('example', ['data'])]);

    expect(fields(await service.getClassTemplateLegacy('c1', MODULE, 'tok', 'data'))).toEqual(['own', 'dtx_example_a']);
    expect(guideNames(await service.getClassGuideLegacy('c1', MODULE, 'tok', 'data'))).toEqual(['own', 'dtx_example_a']);
    expect(fixture.getClassTemplate).toHaveBeenCalledWith('c1', 'tok');
    expect(fixture.getClassGuide).toHaveBeenCalledWith('c1', 'tok');
  });

  it('caches the merged content, before any later call', async () => {
    const { service, getAttributeContributions, templateCache } = makeService(module());
    getAttributeContributions.mockReturnValue([contribution('example', ['dataFlow'])]);

    const served = (await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow')).content;
    expect(fields(served)).toEqual(['own', 'dtx_example_a']);
    expect(templateCache.set).toHaveBeenCalledWith('template', 'mod-1', served, 'c1');
  });

  describe('with the real template cache', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('serves from the cache, and serves the new contributions once the cache is cleared (as a module reload does)', async () => {
      const cache = new TemplateCacheService({ get: jest.fn(() => ({})) } as unknown as ConfigService);
      const fixture = module();
      const { service, getAttributeContributions } = makeService(fixture, {}, cache);
      getAttributeContributions.mockReturnValue([contribution('example', ['dataFlow'])]);

      const first = await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow');
      getAttributeContributions.mockReturnValue([contribution('other', ['dataFlow'])]);
      const second = await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow');
      expect(second).toMatchObject({ source: 'cache', content: first.content });
      expect(fixture.getClassTemplate).toHaveBeenCalledTimes(1);

      cache.clear();
      const third = await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow');
      expect(third.source).toBe('module');
      expect(fields(third.content)).toEqual(['own', 'dtx_other_a']);
    });
  });

  it('merges a caller-variant module\'s content on every call, and never caches it', async () => {
    const { service, getAttributeContributions, templateCache } = makeService(module(TEMPLATE, GUIDE, true));
    getAttributeContributions.mockReturnValue([contribution('example', ['dataFlow'])]);
    expect(fields((await service.getClassTemplate('c1', MODULE, undefined, 'A', 'dataFlow')).content)).toEqual(['own', 'dtx_example_a']);

    getAttributeContributions.mockReturnValue([contribution('other', ['dataFlow'])]);
    expect(fields((await service.getClassTemplate('c1', MODULE, undefined, 'B', 'dataFlow')).content)).toEqual(['own', 'dtx_other_a']);
    expect(templateCache.set).not.toHaveBeenCalled();
  });

  describe('a merge that throws', () => {
    /** A contribution whose field cannot be read: the merge throws when it copies it. */
    const throwing = (): AttributeContributions => {
      const broken = contribution('example', ['dataFlow']) as any;
      const properties = broken.contributions[0].properties;
      Object.defineProperty(properties, 'dtx_example_a', {
        enumerable: true,
        get: () => {
          throw new Error('unreadable');
        },
      });
      broken.contributions[0].guide = [
        Object.defineProperty({ option_name: 'dtx_example_a' }, 'option_description', {
          enumerable: true,
          get: () => {
            throw new Error('unreadable');
          },
        }),
      ];
      return broken;
    };

    it.each(['template', 'guide'] as const)('serves the %s unmerged, logs the error, and does not cache it', async (kind) => {
      const { service, getAttributeContributions, templateCache } = makeService(module());
      getAttributeContributions.mockReturnValue([throwing()]);
      const error = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);

      const result =
        kind === 'template'
          ? await service.getClassTemplate('c1', MODULE, undefined, 't', 'dataFlow')
          : await service.getClassGuide('c1', MODULE, undefined, 't', 'dataFlow');

      expect(result).toMatchObject({ success: true, source: 'module', content: kind === 'template' ? TEMPLATE : GUIDE });
      expect(error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ moduleName: 'mod-1', id: 'c1', classType: 'dataFlow', kind }),
      );
      expect(templateCache.set).not.toHaveBeenCalled();
    });
  });
});
