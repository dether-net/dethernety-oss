import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ModuleManagementService } from '../module-management.service';
import { EmbeddingService } from '../../services/embedding.service';
import { ClassReconciler } from '../class-reconciler.service';
import { ClassIdentityEventLog } from '../class-identity-event-log.service';

// An install records on the Module node whether the module declares judged link fields, from the source the registry
// gives it: held evaluation holds every unit back while a module so marked is not loaded as the graph records it.

describe('ModuleManagementService.upsertModule — the judged fields mark', () => {
  async function buildService() {
    const eventLog = new ClassIdentityEventLog();
    jest.spyOn((eventLog as any).logger, 'warn').mockImplementation(() => {});
    const reconciler = {
      hasIncidentInstances: async () => false,
      orphanClass: async () => undefined,
      reviveClass: async () => undefined,
    } as unknown as ClassReconciler;
    const mod: TestingModule = await Test.createTestingModule({
      providers: [
        ModuleManagementService,
        { provide: ConfigService, useValue: { get: () => undefined } },
        { provide: EmbeddingService, useValue: { getModel: () => 'embeddinggemma', getDimensions: () => 768, isEnabled: () => false } },
        { provide: 'NEO4J_DRIVER', useValue: { session: () => ({ close: async () => {}, run: async () => ({ records: [] }) }) } },
        { provide: ClassReconciler, useValue: reconciler },
        { provide: ClassIdentityEventLog, useValue: eventLog },
      ],
    }).compile();
    const svc = mod.get(ModuleManagementService);
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => {});
    jest.spyOn((svc as any).logger, 'debug').mockImplementation(() => {});
    return svc;
  }

  const metadata = { name: 'judging-module', version: '1.0.0' } as any;

  /** The node properties the install wrote on the Module node. */
  async function markOf(source?: (name: string) => boolean): Promise<unknown> {
    const svc = await buildService();
    if (source) svc.setJudgedFieldsSource(source);
    const calls: { cypher: string; params: any }[] = [];
    const tx = {
      run: async (cypher: string, params: any) => {
        calls.push({ cypher, params });
        if (/MERGE \(p:Module \{name: \$name\}\)/.test(cypher)) {
          return { records: [{ get: (k: string) => (k === 'moduleId' ? 'module-1' : 'judging-module') }] };
        }
        return { records: [] };
      },
    };
    await svc.upsertModule(tx as any, metadata, { skipValidation: true });
    const merge = calls.find((c) => /MERGE \(p:Module \{name: \$name\}\)/.test(c.cypher))!;
    return merge.params.nodeProperties.declaresJudgedFields;
  }

  it('records true for a module the source says declares judged fields, asking by the module\'s name', async () => {
    const source = jest.fn((name: string) => name === 'judging-module');
    expect(await markOf(source)).toBe(true);
    expect(source).toHaveBeenCalledWith('judging-module');
  });

  it('records false for a module that does not, and when no source is set', async () => {
    expect(await markOf(() => false)).toBe(false);
    expect(await markOf()).toBe(false);
  });

  it('leaves the mark as it was when the answer is unknown (the module\'s hook failed)', async () => {
    expect(await markOf(() => undefined)).toBeUndefined();
  });
});

describe('ModuleManagementService.updateAllModules — the judged fields mark in the skip gate', () => {
  /** A service whose one module is unchanged and authoritatively installed, with the given mark on its node. */
  async function gate(mark: unknown, answer: boolean | undefined) {
    const installRow = {
      get: (k: string) =>
        (({ name: 'm1', contentHash: 'sha256:x', lastInstallStatus: 'authoritative', embeddingProfile: 'off', declaresJudgedFields: mark }) as Record<string, unknown>)[k],
    };
    const driver = {
      session: () => ({
        executeRead: jest.fn(async (cb: any) => cb({ run: async (cypher: string) => ({ records: cypher.includes('HAS_CLASS') ? [] : [installRow] }) })),
        executeWrite: jest.fn(async (cb: any) => cb({ run: jest.fn(async () => ({ records: [] })) })),
        close: jest.fn(async () => {}),
      }),
    };
    const mod: TestingModule = await Test.createTestingModule({
      providers: [
        ModuleManagementService,
        { provide: ConfigService, useValue: { get: () => undefined } },
        {
          provide: EmbeddingService,
          useValue: { isEnabled: () => false, whenStartupChecked: async () => undefined, getModel: () => 'm', getDimensions: () => 3 },
        },
        { provide: 'NEO4J_DRIVER', useValue: driver },
        { provide: ClassReconciler, useValue: { hasIncidentInstances: async () => false } },
        { provide: ClassIdentityEventLog, useValue: new ClassIdentityEventLog() },
      ],
    }).compile();
    const svc = mod.get(ModuleManagementService);
    for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn((svc as any).logger, level).mockImplementation(() => undefined);
    jest.spyOn(svc as any, 'resolveVectors').mockResolvedValue(null);
    jest.spyOn(svc as any, 'deleteOldModules').mockResolvedValue(undefined);
    const upsert = jest.spyOn(svc as any, 'upsertModule').mockResolvedValue({ moduleId: 'id', moduleName: 'm1', classesProcessed: 0, duration: 0 });
    svc.setJudgedFieldsSource(() => answer);
    await svc.updateAllModules(new Map([['m1', { getMetadata: async () => ({ name: 'm1', contentHash: 'sha256:x' }) } as any]]));
    return upsert;
  }

  it.each([
    ['declares judged fields its node does not record', null, true],
    ['declares judged fields its node records as false', false, true],
    ['no longer declares the judged fields its node records', true, false],
  ])('reinstalls an unchanged module that %s', async (_name, mark, answer) => {
    expect(await gate(mark, answer)).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['its node records what it declares', true, true],
    ['it declares none and its node records none', null, false],
    ['its answer is unknown', true, undefined],
    ['its answer is unknown and its node records none', null, undefined],
  ])('skips an unchanged module when %s', async (_name, mark, answer) => {
    expect(await gate(mark, answer)).not.toHaveBeenCalled();
  });
});
