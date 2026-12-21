/**
 * DtFileOpaModule — link fields declared in the module's data, `data/<name>/link-fields.json`, served through
 * `getAttributeContributions`. A module without the file declares nothing.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { DtFileOpaModule } from '../dt-file-opa-module';

const MODULE_NAME = 'test-module';
const stubLogger = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

const LINK = {
  target: 'dataItemHolder',
  label: 'Copy',
  properties: { dtx_example_kind: { type: 'string', title: 'Kind', oneOf: [{ const: 'none', title: 'None' }] } },
  columns: ['dtx_example_kind'],
  shortLabels: { dtx_example_kind: { none: 'None' } },
  gapHolderTypes: ['STORE'],
  weakestFirst: { dtx_example_kind: ['none'] },
  judged: ['dtx_example_kind'],
  noFinding: { dtx_example_kind: ['none'] },
};

let root: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-contrib-'));
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** A module tree with `module.json` and, when given, `link-fields.json` holding `content` as written. */
function moduleWith(content?: string): DtFileOpaModule {
  const dataDir = fs.mkdtempSync(path.join(root, 'mod-'));
  fs.mkdirSync(path.join(dataDir, MODULE_NAME), { recursive: true });
  fs.writeFileSync(path.join(dataDir, MODULE_NAME, 'module.json'), JSON.stringify({ name: MODULE_NAME, description: 'd', version: '1.0.0' }));
  if (content !== undefined) fs.writeFileSync(path.join(dataDir, MODULE_NAME, 'link-fields.json'), content);
  return new DtFileOpaModule(dataDir, MODULE_NAME, {} as any, stubLogger as any);
}

describe('DtFileOpaModule link fields from its data', () => {
  it('declares nothing without the file', async () => {
    expect(await moduleWith().getAttributeContributions()).toBeNull();
  });

  it('serves the file as an answer with no class contributions', async () => {
    const answer = await moduleWith(JSON.stringify({ prefix: 'example', linkContributions: [LINK] })).getAttributeContributions();
    expect(answer).toEqual({ prefix: 'example', contributions: [], linkContributions: [LINK] });
  });

  it('reads the file at each call, so a changed file is served after a reload', async () => {
    const mod = moduleWith(JSON.stringify({ prefix: 'example', linkContributions: [LINK] }));
    const file = path.join((mod as any).moduleDataDir, MODULE_NAME, 'link-fields.json');
    fs.writeFileSync(file, JSON.stringify({ prefix: 'other', linkContributions: [LINK] }));
    expect((await mod.getAttributeContributions())?.prefix).toBe('other');
  });

  it.each([
    ['text that does not parse', '{'],
    ['a list', '[]'],
    ['null', 'null'],
    ['a member besides prefix and linkContributions', JSON.stringify({ prefix: 'example', linkContributions: [LINK], contributions: [] })],
    ['no prefix', JSON.stringify({ linkContributions: [LINK] })],
    ['no linkContributions', JSON.stringify({ prefix: 'example' })],
  ])('throws for %s, so the registry logs it and the module contributes nothing', async (_name, content) => {
    await expect(moduleWith(content).getAttributeContributions()).rejects.toThrow(/link-fields\.json/);
  });

  it('throws for a file that cannot be read, naming the error code, never taking it for an absent file', async () => {
    const mod = moduleWith();
    fs.mkdirSync(path.join((mod as any).moduleDataDir, MODULE_NAME, 'link-fields.json'));
    await expect(mod.getAttributeContributions()).rejects.toThrow(/link-fields\.json cannot be read \(EISDIR\)/);
  });

  it('says a file that does not parse does not parse', async () => {
    await expect(moduleWith('{').getAttributeContributions()).rejects.toThrow(/link-fields\.json does not parse/);
  });

  it('never reads outside the module directory', async () => {
    const mod = moduleWith();
    (mod as any).moduleName = '../escape';
    await expect(mod.getAttributeContributions()).rejects.toThrow(/Path traversal/);
  });
});
