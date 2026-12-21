import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DatabaseService } from '../../../database/database.service';
import { TemplateCacheService } from '../../services/template-cache.service';
import { ModuleRegistryService } from '../module-registry.service';
import { ModuleManagementService } from '../module-management.service';

/**
 * A module reads the platform's accepted link-field contributions from its resolver context: the list the registry
 * serves, read when the module calls, so a reload is seen, and frozen, so the module cannot change it.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dtws-module-link-fields-'));
fs.mkdirSync(path.join(root, 'reader-module'), { recursive: true });
fs.writeFileSync(
  path.join(root, 'reader-module', 'ReaderModule.js'),
  `
  exports.default = class {
    async getMetadata() { return { name: 'reader-module', version: '1.0.0' }; }
    async getSchemaExtension() { return 'extend type Query { reader_module: String }'; }
    async getResolvers(context) {
      globalThis.__linkFieldContexts = (globalThis.__linkFieldContexts || []).concat([context]);
      return { Query: { reader_module: () => 'ok' } };
    }
  };
`,
);

const config = {
  get: jest.fn((key: string) =>
    key === 'gql'
      ? { customModulesPath: root, allowedModules: ['*'], enableModuleSecurityValidation: false, enableModuleHotReload: false, moduleLoadTimeout: 30000 }
      : undefined,
  ),
};

describe('ModuleRegistryService — link-field contributions in the resolver context', () => {
  let service: ModuleRegistryService;
  let context: any;

  beforeEach(async () => {
    (globalThis as any).__linkFieldContexts = [];
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        ModuleRegistryService,
        { provide: 'NEO4J_DRIVER', useValue: { session: jest.fn() } },
        { provide: ConfigService, useValue: config },
        { provide: ModuleManagementService, useValue: { updateAllModules: jest.fn().mockResolvedValue(undefined), getModuleInfoById: jest.fn(), resetSingleModule: jest.fn() } },
        { provide: DatabaseService, useValue: { getEngineInfoStrict: jest.fn() } },
        { provide: TemplateCacheService, useValue: { clear: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(ModuleRegistryService);
    for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn((service as any).logger, level).mockImplementation(() => {});
    await service.loadModules();
    [context] = (globalThis as any).__linkFieldContexts;
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('hands over the list the registry serves, frozen', () => {
    expect(typeof context.linkFieldContributions).toBe('function');
    const served = context.linkFieldContributions();
    expect(served).toBe(service.getLinkFieldContributions());
    expect(Object.isFrozen(served)).toBe(true);
  });

  it('reads it when the module calls, so a reload is seen', () => {
    const reloaded = Object.freeze([Object.freeze({ prefix: 'general', contribution: Object.freeze({}) })]);
    jest.spyOn(service, 'getLinkFieldContributions').mockReturnValue(reloaded as any);
    expect(context.linkFieldContributions()).toBe(reloaded);
  });
});
