// The seeded model the unit tests query, and helpers to call the module the way the platform does.
import { Logger } from '@nestjs/common';
import { vi } from 'vitest';
import DethernetyGraphToolsModule from '../src/DethernetyGraphToolsModule';
import { Deadline } from '../src/bounds';
import type { QueryName } from '../src/contract';
import { fakeDriver, FakeModel, heClass } from './fake-driver';

export const MODEL = 'model-shop';

/**
 * internet ⊃ user; dmz ⊃ gw; core ⊃ app, orphan, and vault ⊃ db, secrets; partner (a stand-in for another model)
 * ⊃ partner-api.
 *
 * user → gw → app (two parallel flows) → db; gw ⇢ secrets (a Hidden Edge flow); app → partner-api → db.
 * db and secrets are crown jewels; secrets has no exposures; orphan is unconnected and unclassified.
 */
export function shopModel(): FakeModel {
  return {
    id: MODEL,
    roots: ['internet', 'dmz', 'core', 'partner'],
    boundaries: [
      { id: 'internet', name: 'Internet' },
      { id: 'dmz', name: 'DMZ' },
      { id: 'core', name: 'Core' },
      { id: 'vault', name: 'Vault', parents: ['core'] },
      { id: 'partner', name: 'Partner', represented: ['model-partner'] },
    ],
    components: [
      { id: 'user', name: 'User', type: 'EXTERNAL_ENTITY', parents: ['internet'], classes: [['cls-user', 'User']] },
      { id: 'gw', name: 'Gateway', type: 'PROCESS', parents: ['dmz'], classes: [['cls-gw', 'API Gateway']] },
      { id: 'app', name: 'App', type: 'PROCESS', parents: ['core'], classes: [['cls-app', 'Web App']] },
      { id: 'db', name: 'Orders DB', type: 'STORE', crownJewel: true, parents: ['vault'], classes: [['cls-db', 'Database']], exposures: 2 },
      { id: 'secrets', name: 'Secrets', type: 'STORE', crownJewel: true, parents: ['vault'], classes: [['cls-kv', 'Key Vault']] },
      { id: 'partner-api', name: 'Partner API', type: 'PROCESS', parents: ['partner'], classes: [['cls-app', 'Web App']] },
      { id: 'orphan', name: 'Orphan', type: 'PROCESS', parents: ['core'] },
    ],
    flows: [
      { id: 'f-1', name: 'browse', sources: ['user'], targets: ['gw'], data: [['d-1', 'RESTRICTED']] },
      { id: 'f-2', name: 'forward', sources: ['gw'], targets: ['app'] },
      { id: 'f-3', name: 'forward again', sources: ['gw'], targets: ['app'], data: [['d-2', 'INTERNAL']] },
      { id: 'f-4', name: 'write order', sources: ['app'], targets: ['db'], data: [['d-1', 'RESTRICTED']] },
      { id: 'he-1', name: 'escape to vault', sources: ['gw'], targets: ['secrets'], classes: [heClass('cls-he', { kind: 'host-escape', tier: 'likely', techniques: ['T1611'], sources: ['x-1'] })] },
      { id: 'f-5', name: 'call partner', sources: ['app'], targets: ['partner-api'] },
      { id: 'f-6', name: 'partner write', sources: ['partner-api'], targets: ['db'] },
    ],
  };
}

export function quietLogger() {
  return { log: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), verbose: vi.fn() } as unknown as Logger & Record<string, ReturnType<typeof vi.fn>>;
}

/** Imports through vite, so the tests and the module share one instance of dt-core. */
export const viteImport = (s: string) => import(/* @vite-ignore */ s);

export function moduleOver(model: FakeModel = shopModel(), hook?: Parameters<typeof fakeDriver>[1]) {
  const driver = fakeDriver(model, hook);
  const logger = quietLogger();
  const mod = new DethernetyGraphToolsModule(driver, logger, viteImport);
  mod.getResolvers({ databaseName: 'memgraph' } as never);
  return { mod, driver, logger };
}

/** A call as the platform makes it: `args` is the JSON string the client sent. */
export async function call(
  mod: DethernetyGraphToolsModule,
  query: QueryName,
  args: object,
  opts: { modelId?: unknown; caller?: string; deadline?: Deadline } = {},
): Promise<any> {
  const text = await mod.answer(query, 'modelId' in opts ? opts.modelId : MODEL, JSON.stringify(args), opts.caller, opts.deadline);
  return JSON.parse(text);
}

// ── Models for the answer size ──

export const ESCAPED = '"\\'.repeat(128); // 256 code units, 512 once escaped
export const longId = (prefix: string, i: number, len = 120) => `${prefix}-${i}-`.padEnd(len, 'x');

/** Hidden Edge flows in the model but on no route, between two side components: they weigh on the fixed part only. */
export function sideHiddenFlows(m: FakeModel, n: number, id: (i: number) => string, facts = { kind: 'host-escape', tier: 'likely' }) {
  m.components.push({ id: id(-1), type: 'PROCESS', parents: ['zone'] }, { id: id(-2), type: 'PROCESS', parents: ['zone'] });
  for (let i = 0; i < n; i++) m.flows.push({ id: id(i), sources: [id(-1)], targets: [id(-2)], classes: [heClass('cls-he', facts)] });
}

/** Origin → `depth` layers of `width` components, each pair of neighbouring layers joined by `parallel` flows. */
export function layered(width: number, depth: number, parallel: number): FakeModel {
  const m: FakeModel = { id: MODEL, roots: ['zone', 'inner'], boundaries: [{ id: 'zone', name: ESCAPED }, { id: 'inner', name: ESCAPED }], components: [], flows: [] };
  const node = (l: number, i: number) => longId(`n${l}`, i);
  m.components.push({ id: 'origin', name: ESCAPED, type: 'EXTERNAL_ENTITY', parents: ['zone'] });
  for (let l = 0; l < depth; l++) {
    for (let i = 0; i < width; i++) m.components.push({ id: node(l, i), name: ESCAPED, type: 'PROCESS', crownJewel: l === depth - 1, parents: [l % 2 ? 'inner' : 'zone'] });
  }
  let f = 0;
  const join = (a: string, b: string) => {
    for (let p = 0; p < parallel; p++) m.flows.push({ id: longId('f', f++), name: ESCAPED, sources: [a], targets: [b], data: [['d', 'RESTRICTED']] });
  };
  for (let i = 0; i < width; i++) join('origin', node(0, i));
  for (let l = 1; l < depth; l++) for (let i = 0; i < width; i++) for (let j = 0; j < width; j++) join(node(l - 1, i), node(l, j));
  return m;
}

/**
 * Maximal ids and names: 2000 Hidden Edge flows with 128-character ids and 32-character facts, whose slim list alone
 * stays just under 1 MiB, and over 200 components with maximal names, whose element entries a `reach` with
 * `limit: 200` lists. Together the fixed part passes the cap.
 */
export function maximalModel(): FakeModel {
  const m = layered(15, 14, 1);
  sideHiddenFlows(m, 2000, (i) => longId('he', i, 128), { kind: 'k'.repeat(32), tier: 't'.repeat(32) });
  return m;
}

/** A clock the test moves. */
export function manualClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms), set: (ms: number) => (t = ms) };
}
