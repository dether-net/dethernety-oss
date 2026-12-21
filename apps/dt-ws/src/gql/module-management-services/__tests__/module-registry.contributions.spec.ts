import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DtRemoteModule } from '@dethernety/dt-module';
import { DatabaseService } from '../../../database/database.service';
import { TemplateCacheService } from '../../services/template-cache.service';
import { ModuleRegistryService } from '../module-registry.service';
import { ModuleManagementService } from '../module-management.service';

/**
 * The registry collects every loaded module's attribute contributions after the modules load, keeps the ones that
 * pass validation, collects again on a reload and clears the template cache. The contributors are fake modules
 * written to a temp folder; each answers what the test puts in `globalThis.__contributions[<module>]`.
 */

const roots: string[] = [];

/** A module folder whose hook answers from the global table, or does what `hook` says. */
function moduleSource(name: string, hook = `return globalThis.__contributions[${JSON.stringify(name)}];`): string {
  return `
    exports.default = class {
      async getMetadata() { return { name: ${JSON.stringify(name)}, version: '1.0.0' }; }
      ${hook === '' ? '' : `async getAttributeContributions() { ${hook} }`}
    };
  `;
}

function makeRoot(modules: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dtws-contributions-'));
  roots.push(root);
  for (const [name, source] of Object.entries(modules)) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    const file = `${name.replace(/(^|-)([a-z])/g, (_m, _d, c: string) => c.toUpperCase())}Module.js`;
    fs.writeFileSync(path.join(dir, file), source);
  }
  return root;
}

function answer(prefix: string, label = 'Example'): any {
  const key = `dtx_${prefix}_a`;
  return {
    prefix,
    contributions: [
      {
        classTypes: ['dataFlow'],
        properties: { [key]: { type: 'string', title: 'A' } },
        category: { type: 'Category', label, elements: [{ type: 'Control', scope: `#/properties/${key}` }] },
      },
    ],
  };
}

const templateCache = { clear: jest.fn() };
const moduleManagement = {
  updateAllModules: jest.fn().mockResolvedValue(undefined),
  getModuleInfoById: jest.fn(),
  resetSingleModule: jest.fn().mockResolvedValue(undefined),
};

async function makeService(root: string, opts: { hotReload?: boolean; timeout?: number } = {}) {
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'gql') {
        return {
          customModulesPath: root,
          allowedModules: ['*'],
          enableModuleSecurityValidation: false,
          enableModuleHotReload: opts.hotReload ?? true,
          moduleLoadTimeout: opts.timeout ?? 5000,
        };
      }
      if (key === 'database.name') return 'neo4j';
      return undefined;
    }),
  };
  const moduleRef = await Test.createTestingModule({
    providers: [
      ModuleRegistryService,
      { provide: 'NEO4J_DRIVER', useValue: {} },
      { provide: ConfigService, useValue: config },
      { provide: ModuleManagementService, useValue: moduleManagement },
      { provide: DatabaseService, useValue: {} },
      { provide: TemplateCacheService, useValue: templateCache },
    ],
  }).compile();
  const service = moduleRef.get(ModuleRegistryService);
  const logger = (service as any).logger;
  for (const level of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn(logger, level).mockImplementation(() => undefined);
  return { service, warn: logger.warn as jest.Mock };
}

const prefixes = (service: ModuleRegistryService) => service.getAttributeContributions().map((c) => c.prefix);
const healthy = (service: ModuleRegistryService, name: string) => (service as any).customModules.get(name)?.isHealthy === true;
const warned = (warn: jest.Mock, text: string) => warn.mock.calls.some((call) => JSON.stringify(call).includes(text));

beforeEach(() => {
  (globalThis as any).__contributions = {};
  jest.clearAllMocks();
});

afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  delete (globalThis as any).__contributions;
});

describe('ModuleRegistryService — attribute contributions', () => {
  it('collects a module\'s contributions after loading, and leaves a module without the hook alone', async () => {
    (globalThis as any).__contributions['contrib-a'] = answer('example');
    const root = makeRoot({ 'contrib-a': moduleSource('contrib-a'), 'plain-b': moduleSource('plain-b', '') });
    const { service } = await makeService(root);
    expect(service.getAttributeContributions()).toEqual([]);
    await service.loadModules();
    expect(service.getAttributeContributions()).toEqual([answer('example')]);
    expect(healthy(service, 'plain-b')).toBe(true);
  });

  it('takes a null answer as no contributions, without a warning, beside a module that contributes', async () => {
    (globalThis as any).__contributions['contrib-a'] = answer('example');
    const root = makeRoot({ 'contrib-a': moduleSource('contrib-a'), 'none-b': moduleSource('none-b', 'return null;') });
    const { service, warn } = await makeService(root);
    await service.loadModules();
    expect(prefixes(service)).toEqual(['example']);
    expect(healthy(service, 'none-b')).toBe(true);
    const contributionWarnings = warn.mock.calls.filter((call) => call[0] === 'Attribute contributions rejected');
    expect(contributionWarnings.filter((call) => JSON.stringify(call).includes('none-b'))).toEqual([]);
  });

  describe('judged link fields', () => {
    /** A link-only answer with one judged enum field, valid on its own. */
    const judgedAnswer = (prefix: string, judged = true): any => ({
      prefix,
      contributions: [],
      linkContributions: [
        {
          target: 'dataItemHolder',
          label: 'Copy',
          properties: { [`dtx_${prefix}_kind`]: { type: 'string', title: 'Kind', oneOf: [{ const: 'none', title: 'None' }] } },
          columns: [`dtx_${prefix}_kind`],
          shortLabels: { [`dtx_${prefix}_kind`]: { none: 'None' } },
          gapHolderTypes: ['STORE'],
          weakestFirst: { [`dtx_${prefix}_kind`]: ['none'] },
          ...(judged ? { judged: [`dtx_${prefix}_kind`] } : {}),
        },
      ],
    });

    it('says which modules declare judged fields and whether their answers were accepted', async () => {
      (globalThis as any).__contributions['judge-a'] = judgedAnswer('judgea');
      (globalThis as any).__contributions['plain-b'] = judgedAnswer('plainb', false);
      const { service } = await makeService(makeRoot({ 'judge-a': moduleSource('judge-a'), 'plain-b': moduleSource('plain-b'), 'none-c': moduleSource('none-c', '') }));
      await service.loadModules();
      expect([service.declaresJudgedFields('judge-a'), service.declaresJudgedFields('plain-b'), service.declaresJudgedFields('none-c')]).toEqual([true, false, false]);
      expect([service.contributionAccepted('judge-a'), service.contributionAccepted('plain-b'), service.contributionAccepted('none-c')]).toEqual([true, true, false]);
    });

    it('still marks a module whose answer is rejected, and does not accept it', async () => {
      const answer = judgedAnswer('judgea');
      answer.linkContributions[0].extra = 1;
      (globalThis as any).__contributions['judge-a'] = answer;
      const { service } = await makeService(makeRoot({ 'judge-a': moduleSource('judge-a') }));
      await service.loadModules();
      expect(service.declaresJudgedFields('judge-a')).toBe(true);
      expect(service.contributionAccepted('judge-a')).toBe(false);
    });

    it('accepts neither of two modules that claim one prefix, and marks both', async () => {
      (globalThis as any).__contributions['judge-a'] = judgedAnswer('shared');
      (globalThis as any).__contributions['judge-b'] = judgedAnswer('shared');
      const { service } = await makeService(makeRoot({ 'judge-a': moduleSource('judge-a'), 'judge-b': moduleSource('judge-b') }));
      await service.loadModules();
      expect([service.contributionAccepted('judge-a'), service.contributionAccepted('judge-b')]).toEqual([false, false]);
      expect([service.declaresJudgedFields('judge-a'), service.declaresJudgedFields('judge-b')]).toEqual([true, true]);
    });

    it('does not know whether a module declares judged fields when its hook threw, did not answer in time, or answered what is not plain data', async () => {
      (globalThis as any).__contributions['odd-c'] = { prefix: 'oddc', contributions: [], linkContributions: [], x: () => 1 };
      const { service } = await makeService(
        makeRoot({
          'throws-a': moduleSource('throws-a', "throw new Error('no answer');"),
          'late-b': moduleSource('late-b', 'await new Promise((r) => setTimeout(r, 1000)); return null;'),
          'odd-c': moduleSource('odd-c'),
          'null-d': moduleSource('null-d', 'return null;'),
        }),
        { timeout: 300 },
      );
      await service.loadModules();
      expect(['throws-a', 'late-b', 'odd-c', 'null-d'].map((name) => service.declaresJudgedFields(name))).toEqual([undefined, undefined, undefined, false]);
    });

    it('knows again once a reload reads the answer', async () => {
      (globalThis as any).__contributions['judge-a'] = judgedAnswer('judgea');
      const { service } = await makeService(makeRoot({ 'judge-a': moduleSource('judge-a', "if (globalThis.__failNext) throw new Error('x'); return globalThis.__contributions['judge-a'];") }));
      (globalThis as any).__failNext = true;
      await service.loadModules();
      expect(service.declaresJudgedFields('judge-a')).toBeUndefined();
      (globalThis as any).__failNext = false;
      await service.reloadModule('judge-a');
      expect(service.declaresJudgedFields('judge-a')).toBe(true);
      delete (globalThis as any).__failNext;
    });

    it('gives the install a source, before it loads the modules, that answers for each module as it declares', async () => {
      (globalThis as any).__contributions['judge-a'] = judgedAnswer('judgea');
      (globalThis as any).__contributions['plain-b'] = judgedAnswer('plainb', false);
      const { service } = await makeService(makeRoot({ 'judge-a': moduleSource('judge-a'), 'plain-b': moduleSource('plain-b') }));
      const source = jest.fn();
      (service as any).moduleManagementService = { ...moduleManagement, setJudgedFieldsSource: source, enableCatchUp: jest.fn() };
      const load = service.loadModules.bind(service);
      jest.spyOn(service, 'loadModules').mockImplementation(async () => {
        expect(source).toHaveBeenCalledTimes(1);
        await load();
      });
      await service.onModuleInit();
      const given = source.mock.calls[0][0] as (name: string) => boolean | undefined;
      expect([given('judge-a'), given('plain-b')]).toEqual([true, false]);
    });
  });

  it('keeps what it collected when the module changes its answer later', async () => {
    const given = answer('example');
    (globalThis as any).__contributions['contrib-a'] = given;
    const { service } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a') }));
    await service.loadModules();
    given.contributions[0].category.label = 'Changed';
    expect(service.getAttributeContributions()[0].contributions[0].category.label).toBe('Example');
  });

  it('rejects a module whose answer fails validation, logs it, and keeps the module loaded and healthy', async () => {
    (globalThis as any).__contributions['contrib-a'] = { ...answer('example'), prefix: 'Bad' };
    (globalThis as any).__contributions['contrib-b'] = answer('other');
    const { service, warn } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a'), 'contrib-b': moduleSource('contrib-b') }));
    await service.loadModules();
    expect(prefixes(service)).toEqual(['other']);
    expect(healthy(service, 'contrib-a')).toBe(true);
    expect(warned(warn, 'contrib-a')).toBe(true);
  });

  it('rejects an answer past the value budget when the hook returns, and keeps the module loaded and healthy', async () => {
    // Four shared references per level: small in memory, billions of values to walk without the budget.
    let value: any = 'x';
    for (let i = 0; i < 16; i++) value = [value, value, value, value];
    const big = answer('example');
    big.contributions[0].properties.dtx_example_a.examples = value;
    (globalThis as any).__contributions['contrib-a'] = big;
    (globalThis as any).__contributions['contrib-b'] = answer('other');
    const { service, warn } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a'), 'contrib-b': moduleSource('contrib-b') }));
    await service.loadModules();
    expect(prefixes(service)).toEqual(['other']);
    expect(healthy(service, 'contrib-a')).toBe(true);
    expect(warned(warn, '10000 values')).toBe(true);
  });

  it('rejects a module whose hook throws, and keeps it loaded and healthy', async () => {
    const { service, warn } = await makeService(makeRoot({ 'throws-a': moduleSource('throws-a', "throw new Error('no answer');") }));
    await service.loadModules();
    expect(service.getAttributeContributions()).toEqual([]);
    expect(healthy(service, 'throws-a')).toBe(true);
    expect(warned(warn, 'throws-a')).toBe(true);
  });

  it('rejects a module whose hook does not answer in time, and a late answer installs nothing', async () => {
    (globalThis as any).__contributions['late-a'] = answer('late');
    const late = `return new Promise((resolve) => setTimeout(() => resolve(globalThis.__contributions['late-a']), 1200));`;
    const { service, warn } = await makeService(makeRoot({ 'late-a': moduleSource('late-a', late) }), { timeout: 400 });
    await service.loadModules();
    expect(service.getAttributeContributions()).toEqual([]);
    expect(healthy(service, 'late-a')).toBe(true);
    expect(warned(warn, 'late-a')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1400));
    expect(service.getAttributeContributions()).toEqual([]);
  });

  it('rejects both modules that claim one prefix', async () => {
    (globalThis as any).__contributions['contrib-a'] = answer('example');
    (globalThis as any).__contributions['contrib-b'] = answer('example', 'Other label');
    const { service, warn } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a'), 'contrib-b': moduleSource('contrib-b') }));
    await service.loadModules();
    expect(service.getAttributeContributions()).toEqual([]);
    expect(warned(warn, 'contrib-a') && warned(warn, 'contrib-b')).toBe(true);
  });

  describe('on reload', () => {
    it('collects the reloaded module\'s answer again and clears the whole template cache once', async () => {
      (globalThis as any).__contributions['contrib-a'] = answer('example');
      const { service } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a') }));
      await service.loadModules();
      (globalThis as any).__contributions['contrib-a'] = answer('example', 'Reloaded');
      expect(await service.reloadModule('contrib-a')).not.toBeNull();
      expect(service.getAttributeContributions()[0].contributions[0].category.label).toBe('Reloaded');
      expect(templateCache.clear).toHaveBeenCalledTimes(1);
    });

    it('validates the whole set again: a clash a reload brings rejects both, and one it ends accepts both', async () => {
      (globalThis as any).__contributions['contrib-a'] = answer('example');
      (globalThis as any).__contributions['contrib-b'] = answer('other');
      const { service } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a'), 'contrib-b': moduleSource('contrib-b') }));
      await service.loadModules();
      (globalThis as any).__contributions['contrib-b'] = answer('example');
      await service.reloadModule('contrib-b');
      expect(service.getAttributeContributions()).toEqual([]);
      (globalThis as any).__contributions['contrib-b'] = answer('other');
      await service.reloadModule('contrib-b');
      expect(prefixes(service)).toEqual(['example', 'other']);
    });

    it('drops the module\'s contributions when it no longer offers any', async () => {
      (globalThis as any).__contributions['contrib-a'] = answer('example');
      const { service } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a') }));
      await service.loadModules();
      (globalThis as any).__contributions['contrib-a'] = 'not an answer';
      await service.reloadModule('contrib-a');
      expect(service.getAttributeContributions()).toEqual([]);
      expect(templateCache.clear).toHaveBeenCalledTimes(1);
    });

    it('changes nothing when the reload fails, or hot reload is off', async () => {
      (globalThis as any).__contributions['contrib-a'] = answer('example');
      const root = makeRoot({ 'contrib-a': moduleSource('contrib-a') });
      const { service } = await makeService(root);
      await service.loadModules();
      expect(await service.reloadModule('missing-module')).toBeNull();
      expect(prefixes(service)).toEqual(['example']);
      expect(templateCache.clear).not.toHaveBeenCalled();

      const off = await makeService(root, { hotReload: false });
      await off.service.loadModules();
      (globalThis as any).__contributions['contrib-a'] = answer('other');
      expect(await off.service.reloadModule('contrib-a')).toBeNull();
      expect(prefixes(off.service)).toEqual(['example']);
      expect(templateCache.clear).not.toHaveBeenCalled();
    });

    it('goes through the same path when a module is reset', async () => {
      (globalThis as any).__contributions['contrib-a'] = answer('example');
      const { service } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a') }));
      await service.loadModules();
      moduleManagement.getModuleInfoById.mockResolvedValue({ name: 'contrib-a' });
      (globalThis as any).__contributions['contrib-a'] = answer('other');
      expect(await service.resetModuleById('module-id')).toBe(true);
      expect(prefixes(service)).toEqual(['other']);
      expect(templateCache.clear).toHaveBeenCalledTimes(1);
    });
  });

  it('serves the accepted link contributions with the guide sentence, and recomputes them on a reload', async () => {
    const withLink = (prefix: string, label: string) => {
      const key = `dtx_${prefix}_level`;
      return {
        ...answer(prefix),
        linkContributions: [
          {
            target: 'dataItemHolder',
            label,
            properties: { [key]: { type: 'string', title: 'Level', oneOf: [{ const: 'low', title: 'Low' }, { const: 'high', title: 'High' }] } },
            columns: [key],
            shortLabels: { [key]: { low: 'Low', high: 'High' } },
            gapHolderTypes: ['STORE'],
            weakestFirst: { [key]: ['low', 'high'] },
            guide: [{ option_name: key, option_description: 'Read it.' }],
          },
        ],
      };
    };
    (globalThis as any).__contributions['contrib-a'] = withLink('other', 'Other link');
    (globalThis as any).__contributions['contrib-b'] = withLink('example', 'Example link');
    (globalThis as any).__contributions['contrib-c'] = { ...withLink('broken', 'Broken'), linkContributions: [{ target: 'dataFlow' }] };
    const { service } = await makeService(
      makeRoot({ 'contrib-a': moduleSource('contrib-a'), 'contrib-b': moduleSource('contrib-b'), 'contrib-c': moduleSource('contrib-c') }),
    );
    await service.loadModules();
    const served = service.getLinkFieldContributions();
    expect(served.map((s) => [s.prefix, s.contribution.label])).toEqual([
      ['example', 'Example link'],
      ['other', 'Other link'],
    ]);
    expect((served[0].contribution.guide as any[])[0].option_description).toMatch(/^Read it\. ./);
    expect(Object.isFrozen(served[0].contribution)).toBe(true);

    (globalThis as any).__contributions['contrib-b'] = withLink('example', 'Reloaded link');
    await service.reloadModule('contrib-b');
    expect(service.getLinkFieldContributions().map((s) => s.contribution.label)).toEqual(['Reloaded link', 'Other link']);
  });

  it('serves the holding fields of accepted answers, and the new ones after a reload', async () => {
    const withHolding = (prefix: string, title: string) => {
      const level = `dtx_${prefix}_level`;
      const until = `dtx_${prefix}_until`;
      return {
        prefix,
        contributions: [
          {
            classTypes: ['data'],
            holdingFields: true,
            properties: { [until]: { type: 'integer', title, minimum: 2000, maximum: 2100 } },
            category: { type: 'Category', label: 'Example holding', elements: [{ type: 'Control', scope: `#/properties/${until}` }] },
          },
        ],
        linkContributions: [
          {
            target: 'dataItemHolder',
            label: 'Example link',
            properties: { [level]: { type: 'string', title: 'Level', oneOf: [{ const: 'low', title: 'Low' }] } },
            columns: [level],
            shortLabels: { [level]: { low: 'Low' } },
            gapHolderTypes: ['STORE'],
            weakestFirst: { [level]: ['low'] },
          },
        ],
      };
    };
    (globalThis as any).__contributions['contrib-a'] = withHolding('example', 'Secret until');
    const { service } = await makeService(makeRoot({ 'contrib-a': moduleSource('contrib-a') }));
    await service.loadModules();
    expect(service.getLinkItemFields()).toEqual([
      { prefix: 'example', key: 'dtx_example_until', schema: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 }, label: 'Example holding' },
    ]);

    (globalThis as any).__contributions['contrib-a'] = withHolding('example', 'Kept until');
    await service.reloadModule('contrib-a');
    expect(service.getLinkItemFields().map((f) => (f.schema as any).title)).toEqual(['Kept until']);
  });

  it('is not offered by a remote module, which does not forward the hook', () => {
    expect('getAttributeContributions' in DtRemoteModule.prototype).toBe(false);
  });
});
