import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ModuleRegistryService } from '../module-registry.service';
import { ModuleManagementService } from '../module-management.service';
import { DatabaseService } from '../../../database/database.service';
import { TemplateCacheService } from '../../services/template-cache.service';
import { EmbeddingService } from '../../services/embedding.service';
import { ClassReconciler } from '../class-reconciler.service';
import { ClassIdentityEventLog } from '../class-identity-event-log.service';

/**
 * A module file that is on disk but fails every load attempt at start keeps its Module node: the start-up install
 * deletes the nodes of modules no longer on disk, and a module that only failed to load this time is not one of them.
 * A module the allow-list refuses still counts as removed.
 */

const roots: string[] = [];

function moduleSource(name: string, failing = false): string {
  return `
    exports.default = class {
      constructor() { ${failing ? "throw new Error('cannot start');" : ''} }
      async getMetadata() { return { name: ${JSON.stringify(name)}, version: '1.0.0' }; }
    };
  `;
}

function makeRoot(modules: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dtws-load-failure-'));
  roots.push(root);
  for (const [name, source] of Object.entries(modules)) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    const file = `${name.replace(/(^|-)([a-z])/g, (_m, _d, c: string) => c.toUpperCase())}Module.js`;
    fs.writeFileSync(path.join(dir, file), source);
  }
  return root;
}

afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe('ModuleRegistryService — a module that fails to load at start', () => {
  async function registry(root: string, gql: Record<string, unknown> = {}) {
    const management = {
      updateAllModules: jest.fn().mockResolvedValue(undefined),
      enableCatchUp: jest.fn(),
      setJudgedFieldsSource: jest.fn(),
    };
    const config = {
      get: jest.fn((key: string) =>
        key === 'gql'
          ? {
              customModulesPath: root,
              allowedModules: ['*'],
              enableModuleSecurityValidation: false,
              enableModuleHotReload: false,
              moduleLoadTimeout: 5000,
              ...gql,
            }
          : key === 'database.name'
            ? 'neo4j'
            : undefined,
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ModuleRegistryService,
        { provide: 'NEO4J_DRIVER', useValue: {} },
        { provide: ConfigService, useValue: config },
        { provide: ModuleManagementService, useValue: management },
        { provide: DatabaseService, useValue: {} },
        { provide: TemplateCacheService, useValue: { clear: jest.fn() } },
      ],
    }).compile();
    const service = moduleRef.get(ModuleRegistryService);
    for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn((service as any).logger, level).mockImplementation(() => undefined);
    // Load attempts are retried with a backoff; one attempt is enough here.
    const load = (service as any).loadModuleWithRetry.bind(service);
    jest.spyOn(service as any, 'loadModuleWithRetry').mockImplementation((file: unknown) => load(file, { maxRetries: 1 }));
    return { service, management };
  }

  it('asks the install to keep the modules it did not load when a module file failed to load', async () => {
    const { service, management } = await registry(makeRoot({ 'good-a': moduleSource('good-a'), 'broken-b': moduleSource('broken-b', true) }));
    await service.onModuleInit();
    const [modules, options] = management.updateAllModules.mock.calls[0];
    expect([...modules.keys()]).toEqual(['good-a']);
    expect(options).toMatchObject({ modulesNotLoaded: ['broken-b/BrokenBModule.js'] });
  });

  it('does not ask it when every module file loaded', async () => {
    const { service, management } = await registry(makeRoot({ 'good-a': moduleSource('good-a') }));
    await service.onModuleInit();
    expect(management.updateAllModules.mock.calls[0][1]?.modulesNotLoaded).toBeUndefined();
  });

  it('counts a module the allow-list refuses as removed, not as a failure', async () => {
    const { service, management } = await registry(makeRoot({ 'good-a': moduleSource('good-a'), 'refused-b': moduleSource('refused-b') }), {
      enableModuleSecurityValidation: true,
      allowedModules: ['good-a'],
    });
    await service.onModuleInit();
    const [modules, options] = management.updateAllModules.mock.calls[0];
    expect([...modules.keys()]).toEqual(['good-a']);
    expect(options?.modulesNotLoaded).toBeUndefined();
  });
});

describe('ModuleManagementService.updateAllModules — modules not loaded this start', () => {
  async function management() {
    const writeTx = { run: jest.fn(async () => ({ records: [] })) };
    const driver = {
      session: () => ({
        executeRead: jest.fn(async (cb: any) => cb({ run: async () => ({ records: [] }) })),
        executeWrite: jest.fn(async (cb: any) => cb(writeTx)),
        close: jest.fn(async () => {}),
      }),
    };
    const embedding: Partial<EmbeddingService> = {
      isEnabled: jest.fn(() => false),
      whenStartupChecked: jest.fn(async () => undefined),
      getDimensions: jest.fn(() => 3),
      getModel: jest.fn(() => 'm'),
    };
    const mod: TestingModule = await Test.createTestingModule({
      providers: [
        ModuleManagementService,
        { provide: ConfigService, useValue: { get: jest.fn(() => undefined) } },
        { provide: EmbeddingService, useValue: embedding },
        { provide: 'NEO4J_DRIVER', useValue: driver },
        { provide: ClassReconciler, useValue: { hasIncidentInstances: async () => false } },
        { provide: ClassIdentityEventLog, useValue: new ClassIdentityEventLog() },
      ],
    }).compile();
    const svc = mod.get(ModuleManagementService);
    for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn((svc as any).logger, level).mockImplementation(() => undefined);
    jest.spyOn(svc as any, 'resolveVectors').mockResolvedValue(null);
    jest.spyOn(svc as any, 'upsertModule').mockResolvedValue({ moduleId: 'id', moduleName: 'good-a', classesProcessed: 0, duration: 0 });
    const deleteOldModules = jest.spyOn(svc as any, 'deleteOldModules').mockResolvedValue(undefined);
    return { svc, deleteOldModules, warn: (svc as any).logger.warn as jest.Mock };
  }
  const modules = new Map([['good-a', { getMetadata: async () => ({ name: 'good-a', version: '1.0.0' }) } as any]]);

  it('deletes no module node when a module file failed to load, and warns once, naming the files', async () => {
    const { svc, deleteOldModules, warn } = await management();
    await svc.updateAllModules(modules, { modulesNotLoaded: ['broken-b/BrokenBModule.js'] });
    expect(deleteOldModules).not.toHaveBeenCalled();
    const warned = warn.mock.calls.filter((c) => String(c[0]).includes('failed to load'));
    expect(warned).toHaveLength(1);
    expect(warned[0][1]).toMatchObject({ failed: ['broken-b/BrokenBModule.js'] });
  });

  it('deletes as before when the list of files that failed is empty', async () => {
    const { svc, deleteOldModules } = await management();
    await svc.updateAllModules(modules, { modulesNotLoaded: [] });
    expect(deleteOldModules).toHaveBeenCalledTimes(1);
  });

  it('deletes the nodes of modules it was not given otherwise, as before', async () => {
    const { svc, deleteOldModules } = await management();
    await svc.updateAllModules(modules);
    expect(deleteOldModules).toHaveBeenCalledTimes(1);
    expect(deleteOldModules.mock.calls[0][1]).toEqual(['good-a']);
  });
});
