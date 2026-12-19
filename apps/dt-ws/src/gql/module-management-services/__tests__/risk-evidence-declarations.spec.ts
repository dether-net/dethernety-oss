import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DatabaseService } from '../../../database/database.service';
import { TemplateCacheService } from '../../services/template-cache.service';
import { ModuleManagementService } from '../module-management.service';
import { ModuleRegistryService } from '../module-registry.service';
import {
  RiskEvidenceAnswer,
  collectRiskEvidenceAnswer,
  validateRiskEvidenceDeclarations,
} from '../risk-evidence-declarations';

/** The loaded modules' risk evidence declarations, validated together, and the registry that keeps them. */

const answer = (keyKinds: string[], origins: string[] = []): RiskEvidenceAnswer => ({
  hasDeclaration: true,
  hasValidator: true,
  declaration: { keyKinds, origins },
});

const validate = (entries: Record<string, RiskEvidenceAnswer>) => validateRiskEvidenceDeclarations(new Map(Object.entries(entries)));

describe('validateRiskEvidenceDeclarations', () => {
  it('accepts disjoint declarations, exact case', () => {
    const { kinds, origins, rejected } = validate({ a: answer(['ex', 'Ex-2'], ['sample']), b: answer(['other']) });
    expect(rejected).toEqual([]);
    expect([...kinds]).toEqual([
      ['ex', 'a'],
      ['Ex-2', 'a'],
      ['other', 'b'],
    ]);
    expect([...origins]).toEqual([['sample', 'a']]);
  });

  it('refuses every module of an overlap, case-insensitively, whatever the load order', () => {
    for (const order of [
      ['a', 'b'],
      ['b', 'a'],
    ]) {
      const entries: Record<string, RiskEvidenceAnswer> = {};
      for (const name of order) entries[name] = name === 'a' ? answer(['ex', 'mine']) : answer(['EX']);
      entries.c = answer(['third']);
      const { kinds, rejected } = validate(entries);
      expect(rejected.map((r) => r.moduleName)).toEqual(['a', 'b']);
      expect(rejected[0].reason).toMatch(/kind "ex" is declared by another module too/);
      expect([...kinds]).toEqual([['third', 'c']]);
    }
  });

  it('refuses an origin overlap the same way, and leaves a kind equal to an origin alone', () => {
    const { rejected, kinds } = validate({ a: answer(['ka'], ['shared']), b: answer(['kb'], ['Shared']), c: answer(['shared']) });
    expect(rejected.map((r) => r.moduleName)).toEqual(['a', 'b']);
    expect(kinds.get('shared')).toBe('c');
  });

  it('refuses the reserved words and a bad declaration', () => {
    const { rejected } = validate({
      a: answer(['element']),
      b: answer(['ok'], ['Manual']),
      c: { hasDeclaration: true, hasValidator: true, declaration: { keyKinds: [] , origins: [] } },
      d: { hasDeclaration: true, hasValidator: true, declaration: 'ex' },
    });
    expect(rejected.map((r) => [r.moduleName, r.reason])).toEqual([
      ['a', expect.stringMatching(/platform's own/)],
      ['b', expect.stringMatching(/platform's own/)],
      ['c', expect.stringMatching(/1 to 32/)],
      ['d', expect.stringMatching(/plain object/)],
    ]);
  });

  it("refuses a module named like the platform's source", () => {
    expect(validate({ Platform: answer(['ex']) }).rejected[0].reason).toMatch(/platform's own source/);
  });

  it('refuses one member without the other, and ignores a module with neither', () => {
    const { rejected } = validate({
      a: { hasDeclaration: true, hasValidator: false },
      b: { hasDeclaration: false, hasValidator: true },
      c: { hasDeclaration: false, hasValidator: false },
    });
    expect(rejected.map((r) => r.moduleName)).toEqual(['a', 'b']);
    expect(rejected[0].reason).toMatch(/only one of/);
  });

  it('refuses a failed answer', () => {
    expect(validate({ a: { hasDeclaration: true, hasValidator: true, failure: 'the declaration failed: boom' } }).rejected).toEqual([
      { moduleName: 'a', reason: 'the declaration failed: boom' },
    ]);
  });
});

describe('collectRiskEvidenceAnswer', () => {
  it('reads a synchronous declaration as a copy', () => {
    const declaration = { keyKinds: ['ex'], origins: [] };
    const read = collectRiskEvidenceAnswer({ getRiskEvidenceDeclaration: () => declaration, validateRiskEvidence: () => ({}) });
    expect(read).toEqual({ hasDeclaration: true, hasValidator: true, declaration });
    expect(read.declaration).not.toBe(declaration);
  });

  it('refuses a throw and an asynchronous answer', async () => {
    expect(
      collectRiskEvidenceAnswer({
        getRiskEvidenceDeclaration: () => {
          throw new Error('boom');
        },
        validateRiskEvidence: () => ({}),
      }).failure,
    ).toBe('the declaration failed: boom');
    const multiLine = collectRiskEvidenceAnswer({
      getRiskEvidenceDeclaration: () => {
        throw new Error(`line one\nline two\u0007${'x'.repeat(400)}`);
      },
      validateRiskEvidence: () => ({}),
    }).failure!;
    expect(multiLine.startsWith('the declaration failed: line one line two x')).toBe(true);
    expect(multiLine).toHaveLength('the declaration failed: '.length + 300);
    expect(
      collectRiskEvidenceAnswer({
        getRiskEvidenceDeclaration: () => {
          throw Object.create(null);
        },
        validateRiskEvidence: () => ({}),
      }).failure,
    ).toBe('the declaration failed: no message');
    expect(
      collectRiskEvidenceAnswer({ getRiskEvidenceDeclaration: () => Promise.reject(new Error('later')), validateRiskEvidence: () => ({}) }).failure,
    ).toMatch(/asynchronously/);
    await new Promise((resolve) => setImmediate(resolve));
  });

  it('reads nothing from a module with one member', () => {
    const getRiskEvidenceDeclaration = jest.fn();
    expect(collectRiskEvidenceAnswer({ getRiskEvidenceDeclaration })).toEqual({ hasDeclaration: true, hasValidator: false });
    expect(getRiskEvidenceDeclaration).not.toHaveBeenCalled();
  });
});

describe('the registry', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
    delete (globalThis as any).__riskKinds;
  });

  function moduleSource(name: string): string {
    return `
      exports.default = class {
        async getMetadata() { return { name: ${JSON.stringify(name)}, version: '1.0.0' }; }
        getRiskEvidenceDeclaration() { return globalThis.__riskKinds[${JSON.stringify(name)}]; }
        validateRiskEvidence() { return {}; }
      };
    `;
  }

  async function makeService(modules: string[]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dtws-risk-evidence-'));
    roots.push(root);
    for (const name of modules) {
      const dir = path.join(root, name);
      fs.mkdirSync(dir, { recursive: true });
      const file = `${name.replace(/(^|-)([a-z])/g, (_m, _d, c: string) => c.toUpperCase())}Module.js`;
      fs.writeFileSync(path.join(dir, file), moduleSource(name));
    }
    const config = {
      get: jest.fn((key: string) =>
        key === 'gql'
          ? { customModulesPath: root, allowedModules: ['*'], enableModuleSecurityValidation: false, enableModuleHotReload: true, moduleLoadTimeout: 5000 }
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
        {
          provide: ModuleManagementService,
          useValue: { updateAllModules: jest.fn().mockResolvedValue(undefined), getModuleInfoById: jest.fn(), resetSingleModule: jest.fn() },
        },
        { provide: DatabaseService, useValue: {} },
        { provide: TemplateCacheService, useValue: { clear: jest.fn() } },
      ],
    }).compile();
    const service = moduleRef.get(ModuleRegistryService);
    const logger = (service as any).logger;
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose']) jest.spyOn(logger, level).mockImplementation(() => undefined);
    await service.loadModules();
    return { service, logger };
  }

  it('serves the accepted judges and origins, and recomputes them after a reload', async () => {
    (globalThis as any).__riskKinds = { 'judge-one': { keyKinds: ['ex'], origins: ['sample'] }, 'judge-two': { keyKinds: ['EX'], origins: [] } };
    const { service, logger } = await makeService(['judge-one', 'judge-two']);
    // The overlap refuses both.
    expect(service.getRiskEvidenceJudge('ex')).toBeNull();
    expect(service.getRiskOrigins().size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith('Risk evidence declaration rejected', expect.objectContaining({ moduleName: 'judge-one' }));

    // judge-two stops claiming the kind: after its reload, judge-one judges it.
    (globalThis as any).__riskKinds['judge-two'] = { keyKinds: ['two'], origins: [] };
    await service.reloadModule('judge-two');
    expect(service.getRiskEvidenceJudge('ex')?.moduleName).toBe('judge-one');
    expect(service.getRiskEvidenceJudge('two')?.moduleName).toBe('judge-two');
    expect(service.getRiskEvidenceJudge('EX')).toBeNull();
    expect([...service.getRiskOrigins()]).toEqual([['sample', 'judge-one']]);

    // An unhealthy module judges nothing and adds no origin.
    (service as any).customModules.get('judge-one').isHealthy = false;
    expect(service.getRiskEvidenceJudge('ex')).toBeNull();
    expect(service.getRiskOrigins().size).toBe(0);
  });
});
