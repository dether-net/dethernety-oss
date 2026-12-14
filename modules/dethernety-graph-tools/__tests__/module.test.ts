// The module end to end over a fake driver: the real shared read, the engine and the assembly. Every answer is checked
// by the contract's own client validation against the request as sent.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateAnswer } from '@dethernety/dt-core/graph-routes';
import { describe, expect, it } from 'vitest';
import DethernetyGraphToolsModule from '../src/DethernetyGraphToolsModule';
import { Deadline } from '../src/bounds';
import { MODULE_VERSION } from '../src/contract';
import type { QueryName } from '../src/contract';
import { call, manualClock, MODEL, moduleOver, quietLogger, shopModel, viteImport } from './fixtures';
import { fakeDriver } from './fake-driver';

const REACH = { contract: 1, origins: { kind: 'external' } };
const ROUTES = { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } };
const CHOKE = { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } };

function valid(query: QueryName, args: object, answer: unknown) {
  return validateAnswer(query, answer, { modelId: MODEL, args: JSON.parse(JSON.stringify(args)) });
}

describe('answers', () => {
  it('reach: forward from the externals, with the jewels, valid', async () => {
    const { mod } = moduleOver();
    const a = await call(mod, 'reach', REACH);
    expect(valid('reach', REACH, a)).toMatchObject({ kind: 'ok' });
    expect(a.origins).toEqual(['user']);
    expect(a.reached.items.map((x: any) => [x.elementId, x.hops, x.basis])).toEqual([
      ['gw', 1, 'flows'],
      ['app', 2, 'flows'],
      ['secrets', 2, 'inferred'],
      ['db', 3, 'flows'],
      ['partner-api', 3, 'flows'],
    ]);
    expect(a.jewels.byOutcome).toEqual({ route: 2, beyond_max_hops: 0, no_route: 0 });
    expect(a.jewels.items.map((j: any) => [j.elementId, j.shortest.hopCount, j.shortest.basis])).toEqual([
      ['secrets', 2, 'inferred'],
      ['db', 3, 'flows'],
    ]);
    expect(a.elements.secrets.flags).toEqual(['jewelWithoutExposures']);
    expect(a.elements.orphan.flags).toEqual(['unclassified']);
    expect(a.hiddenEdgeFlows['he-1']).toMatchObject({ kind: 'host-escape', tier: 'likely', techniqueIds: ['T1611'], sourceExposureIds: ['x-1'] });
    expect(a.gaps.unconnected).toEqual({ items: ['orphan'], total: 1 });
    expect(a.applied).toEqual({ origins: { kind: 'external' }, direction: 'forward', maxHops: null, limit: 50 });
    expect(a.cutBySize).toBe(false);
  });

  it('reach: backward lists no jewels, and entry is forward only', async () => {
    const { mod } = moduleOver();
    const back = { contract: 1, origins: { kind: 'nodes', ids: ['db'] }, direction: 'backward' };
    const a = await call(mod, 'reach', back);
    expect(valid('reach', back, a)).toMatchObject({ kind: 'ok' });
    expect(a.jewels).toEqual({ items: [], total: 0, byOutcome: { route: 0, beyond_max_hops: 0, no_route: 0 } });
    expect(a.reached.items.map((x: any) => x.elementId)).toEqual(['app', 'partner-api', 'gw', 'user']);
    const entryBack = await call(mod, 'reach', { contract: 1, origins: { kind: 'entry' }, direction: 'backward' });
    expect(entryBack.refusal).toEqual({ code: 'bad_argument', detail: 'origins' });
  });

  it('routes: the k shortest per target, with parallel edges listed in the fixed order, valid', async () => {
    const { mod } = moduleOver();
    const a = await call(mod, 'routes', ROUTES);
    expect(valid('routes', ROUTES, a)).toMatchObject({ kind: 'ok' });
    const db = a.perTarget.find((t: any) => t.targetId === 'db');
    expect(db.routes.map((r: any) => r.hops.map((h: any) => h.elementId))).toEqual([
      ['user', 'gw', 'app', 'db'],
      ['user', 'gw', 'app', 'partner-api', 'db'],
    ]);
    expect(db.routes[0].hops[2].via).toEqual({ basis: 'flow', edgeIds: ['f-2', 'f-3'], edgeCount: 2 });
    expect(db.routes[1].passesThroughStandIn).toBe(true);
    expect(db.bounds).toEqual({ maxHops: 6, shown: 2, total: 2, ceilingHit: false, cutBySize: false });
    const secrets = a.perTarget.find((t: any) => t.targetId === 'secrets');
    expect(secrets).toMatchObject({ outcome: 'route', reachableOverFlows: false });
    // restsOn: only what a listed route rests on.
    expect(a.restsOn.elementIds).not.toContain('orphan');
    expect(a.restsOn.boundaryIds.length).toBeGreaterThan(0);
  });

  it('chokePoints: every route to db passes gw and app; the Hidden Edge flow goes around none of the declared ones', async () => {
    const { mod } = moduleOver();
    const a = await call(mod, 'chokePoints', CHOKE);
    expect(valid('chokePoints', CHOKE, a)).toMatchObject({ kind: 'ok' });
    const db = a.perTarget.find((t: any) => t.targetId === 'db');
    expect(db.chokePoints).toEqual({ items: ['gw', 'app'], total: 2 });
    const secrets = a.perTarget.find((t: any) => t.targetId === 'secrets');
    expect(secrets).toMatchObject({ outcome: 'route', outcomeOverFlows: 'no_route', overFlowsOnly: null });
    expect(a.applied).toEqual({ origins: { kind: 'external' }, targets: { kind: 'jewels' }, maxHops: null });
  });

  it('a target that is also an origin, and an empty spec, are answered, not refused', async () => {
    const { mod } = moduleOver();
    const same = { contract: 1, origins: { kind: 'nodes', ids: ['gw'] }, targets: { kind: 'nodes', ids: ['gw', 'db'] } };
    const r = await call(mod, 'routes', same);
    expect(valid('routes', same, r)).toMatchObject({ kind: 'ok' });
    expect(r.perTarget.find((t: any) => t.targetId === 'gw')).toMatchObject({ targetIsOrigin: true, shortestHops: 0 });
    const m = shopModel();
    m.components = m.components.filter((c) => c.type !== 'EXTERNAL_ENTITY');
    const empty = await call(moduleOver(m).mod, 'chokePoints', CHOKE);
    expect(valid('chokePoints', CHOKE, empty)).toMatchObject({ kind: 'ok' });
    expect(empty.resolved).toEqual({ origins: 0, targets: 2 });
    expect(empty.gaps.noOrigins).toBe(true);
  });

  it('repeated ids are applied once each, in the order first given', async () => {
    const { mod } = moduleOver();
    const args = { contract: 1, origins: { kind: 'nodes', ids: ['gw', 'user', 'gw'] }, targets: { kind: 'nodes', ids: ['db'] } };
    const a = await call(mod, 'routes', args);
    expect(a.applied.origins).toEqual({ kind: 'nodes', ids: ['gw', 'user'] });
    expect(valid('routes', args, a)).toMatchObject({ kind: 'ok' });
  });

  it('graphToolsInfo answers the contract and the version and opens no session', () => {
    const { mod, driver } = moduleOver();
    const info = (mod.getResolvers({ databaseName: 'memgraph' } as never) as any).Query.graphToolsInfo();
    expect(JSON.parse(info)).toEqual({ contract: 1, moduleVersion: MODULE_VERSION });
    expect(driver.sessions).toEqual([]);
  });

  it('reads in one read session and read transaction, on the platform database, and closes it', async () => {
    const { mod, driver } = moduleOver();
    await call(mod, 'reach', REACH);
    expect(driver.sessions).toEqual([{ database: 'memgraph', defaultAccessMode: 'READ' }]);
    expect(driver.reads).toHaveLength(1);
    expect(driver.closed).toBe(1);
  });
});

describe('refusals', () => {
  it('model_not_found for a malformed or unknown model id', async () => {
    const { mod, driver } = moduleOver();
    for (const modelId of ['', 'x'.repeat(129), 42, undefined]) {
      expect((await call(mod, 'reach', REACH, { modelId })).refusal).toEqual({ code: 'model_not_found' });
    }
    expect(driver.sessions).toEqual([]);
    expect((await call(mod, 'reach', REACH, { modelId: 'model-none' })).refusal).toEqual({ code: 'model_not_found' });
  });

  it('unknown_element names at most five of the ids, and a set over its cap is bad_argument', async () => {
    const { mod } = moduleOver();
    const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'gw'];
    const a = await call(mod, 'routes', { contract: 1, origins: { kind: 'nodes', ids }, targets: { kind: 'jewels' } });
    expect(a.refusal).toEqual({ code: 'unknown_element', detail: 'origins', ids: ['a1', 'a2', 'a3', 'a4', 'a5'] });
    const m = shopModel();
    for (let i = 0; i < 11; i++) m.components.push({ id: `j-${i}`, type: 'STORE', crownJewel: true, parents: ['vault'] });
    const over = await call(moduleOver(m).mod, 'routes', ROUTES);
    expect(over.refusal).toEqual({ code: 'bad_argument', detail: 'targets' });
  });

  it('a refusal carries no result fields', async () => {
    const { mod } = moduleOver();
    const a = await call(mod, 'reach', { contract: 1, origins: { kind: 'nodes', ids: ['nope'] } });
    expect(Object.keys(a).sort()).toEqual(['contract', 'moduleVersion', 'refusal']);
  });

  it('model_too_large names the read over its cap', async () => {
    const m = shopModel();
    for (let i = 0; i < 5001; i++) m.components.push({ id: `c-${i}`, type: 'PROCESS', parents: ['core'] });
    const a = await call(moduleOver(m).mod, 'reach', REACH);
    expect(a.refusal).toEqual({ code: 'model_too_large', detail: 'components' });
  });

  it('busy: one call in flight per caller; the slot is freed after a refusal inside the guard and after a fault', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let hold = true;
    let fail = false;
    const { mod } = moduleOver(shopModel(), async (read) => {
      if (fail) throw new Error('boom');
      if (hold && read === 'modelExists') await held;
    });
    const first = call(mod, 'reach', REACH, { caller: 'user:a' });
    await new Promise((r) => setImmediate(r));
    expect((await call(mod, 'reach', REACH, { caller: 'user:a' })).refusal).toEqual({ code: 'busy' });
    hold = false;
    // Another caller has its own slot.
    expect((await call(mod, 'reach', REACH, { caller: 'user:b' })).refusal).toBeUndefined();
    release();
    expect((await first).refusal).toBeUndefined();
    // A refusal raised inside the guard frees the slot.
    expect((await call(mod, 'reach', { contract: 1, origins: { kind: 'nodes', ids: ['nope'] } }, { caller: 'user:a' })).refusal.code).toBe('unknown_element');
    // So does a fault.
    fail = true;
    await expect(call(mod, 'reach', REACH, { caller: 'user:a' })).rejects.toThrow('graph-tools: the query failed');
    fail = false;
    expect((await call(mod, 'reach', REACH, { caller: 'user:a' })).refusal).toBeUndefined();
  });

  it('the resolver keys the busy slot by the JWT subject, or anonymous', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { mod } = moduleOver(shopModel(), async (read) => {
      if (read === 'modelExists') await held;
    });
    const q = (mod.getResolvers({ databaseName: 'memgraph' } as never) as any).Query;
    const args = { modelId: MODEL, args: JSON.stringify(REACH) };
    const first = q.graphReach(null, args, { user: { sub: 's-1' } });
    await new Promise((r) => setImmediate(r));
    expect(JSON.parse(await q.graphRoutes(null, { modelId: MODEL, args: JSON.stringify(ROUTES) }, { user: { sub: 's-1' } })).refusal).toEqual({ code: 'busy' });
    const anon = q.graphReach(null, args, {});
    await new Promise((r) => setImmediate(r));
    expect(JSON.parse(await q.graphReach(null, args, undefined)).refusal).toEqual({ code: 'busy' });
    release();
    await Promise.all([first, anon]);
  });
});

describe('the deadline', () => {
  it('passed during the read refuses every query as deadline', async () => {
    for (const [query, args] of [['reach', REACH], ['routes', ROUTES], ['chokePoints', CHOKE]] as const) {
      const clock = manualClock();
      const { mod } = moduleOver(shopModel(), (read) => {
        if (read === 'components') clock.advance(30_000);
      });
      const a = await call(mod, query, args, { deadline: new Deadline(25_000, clock.now) });
      expect(a.refusal, query).toEqual({ code: 'deadline' });
    }
  });

  it('a Neo4j transaction timeout during the read is the deadline', async () => {
    const { mod } = moduleOver(shopModel(), (read) => {
      if (read === 'flows') throw Object.assign(new Error('timed out'), { code: 'Neo.ClientError.Transaction.TransactionTimedOutClientConfiguration' });
    });
    expect((await call(mod, 'routes', ROUTES)).refusal).toEqual({ code: 'deadline' });
  });

  it('a Memgraph transaction timeout during the read is the deadline, not a fault', async () => {
    const { mod } = moduleOver(shopModel(), (read) => {
      if (read === 'flows') {
        throw Object.assign(new Error('Transaction was asked to abort because of transaction timeout.'), { code: 'Memgraph.TransientError.MemgraphError.MemgraphError' });
      }
    });
    expect((await call(mod, 'routes', ROUTES)).refusal).toEqual({ code: 'deadline' });
  });

  it('any other Memgraph error during the read is a fault', async () => {
    const { mod } = moduleOver(shopModel(), (read) => {
      if (read === 'flows') throw Object.assign(new Error('Write conflict.'), { code: 'Memgraph.TransientError.MemgraphError.MemgraphError' });
    });
    await expect(mod.answer('routes', MODEL, JSON.stringify(ROUTES))).rejects.toThrow('graph-tools: the query failed');
  });

  it('the read transaction gets what is left of the deadline as its timeout', async () => {
    const clock = manualClock();
    const { mod, driver } = moduleOver();
    const deadline = new Deadline(25_000, clock.now);
    clock.advance(5_000);
    await call(mod, 'reach', REACH, { deadline });
    expect(driver.reads[0]).toEqual({ timeout: 20_000 });
  });

  it('passed during the read, even in its last read: every query is refused', async () => {
    for (const [query, args] of [['reach', REACH], ['routes', ROUTES], ['chokePoints', CHOKE]] as const) {
      const clock = manualClock();
      const hook = (read: string) => {
        if (read === 'jewelExposures') clock.advance(30_000);
      };
      const a = await call(moduleOver(shopModel(), hook).mod, query, args, { deadline: new Deadline(25_000, clock.now) });
      expect(a.refusal, query).toEqual({ code: 'deadline' });
    }
  });

  it('passed after the read: reach is refused; routes and chokePoints answer not_computed targets, valid', async () => {
    // jewelExposures is the last read, and the read looks at the clock once more after it. The clock passes the
    // deadline at the look after that one: the read is complete, and the computation has not started.
    const afterTheRead = () => {
      let t = 1_000_000;
      let looks = -1;
      const now = () => {
        if (looks > 0 && --looks === 0) t += 30_000;
        return t;
      };
      const hook = (read: string) => {
        if (read === 'jewelExposures') looks = 2;
      };
      return { deadline: new Deadline(25_000, now), hook };
    };
    {
      const { deadline, hook } = afterTheRead();
      const reach = await call(moduleOver(shopModel(), hook).mod, 'reach', REACH, { deadline });
      expect(reach.refusal).toEqual({ code: 'deadline' });
    }
    for (const [query, args] of [['routes', ROUTES], ['chokePoints', CHOKE]] as const) {
      const { deadline, hook } = afterTheRead();
      const a = await call(moduleOver(shopModel(), hook).mod, query, args, { deadline });
      expect(valid(query, args, a), query).toMatchObject({ kind: 'ok' });
      expect(a.perTarget.map((t: any) => t.outcome)).toEqual(['not_computed', 'not_computed']);
    }
  });

  it('passed between targets: the targets before it are computed, the rest not_computed', async () => {
    const clock = manualClock();
    const deadline = new Deadline(25_000, clock.now);
    const { mod } = moduleOver();
    // The first target runs; the clock passes the deadline while the module yields before the second.
    const realSetImmediate = setImmediate;
    let turns = 0;
    (globalThis as any).setImmediate = (fn: () => void) => {
      if (++turns === 2) clock.advance(30_000);
      return realSetImmediate(fn);
    };
    try {
      const a = await call(mod, 'routes', ROUTES, { deadline });
      expect(valid('routes', ROUTES, a)).toMatchObject({ kind: 'ok' });
      expect(a.perTarget.map((t: any) => [t.targetId, t.outcome])).toEqual([
        ['db', 'route'],
        ['secrets', 'not_computed'],
      ]);
    } finally {
      (globalThis as any).setImmediate = realSetImmediate;
    }
  });
});

describe('faults, logs and thrown messages', () => {
  const MARKER = 'zz-marker-7f3a';

  it('a fault in the read or the engine is thrown generically and logged by name only, never with ids or values', async () => {
    const m = shopModel();
    m.components.push({ id: MARKER, name: MARKER, type: 'PROCESS', parents: ['core'] });
    // A read fault: the flows read throws with the marker in its message.
    {
      const { mod, logger } = moduleOver(m, (read) => {
        if (read === 'flows') throw new TypeError(`bad row ${MARKER}`);
      });
      const err = await call(mod, 'reach', REACH).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toBe('graph-tools: the query failed');
      expect(err.message.toLowerCase()).not.toContain('timeout');
      const logged = JSON.stringify([logger.error.mock.calls, logger.debug.mock.calls, logger.log.mock.calls, logger.warn.mock.calls]);
      expect(logged).toContain('TypeError');
      expect(logged).not.toContain(MARKER);
    }
    // An engine fault: the routes engine is replaced by one that throws with the marker in its message.
    const driver = fakeDriver(m);
    const logger = quietLogger();
    const broken = async (s: string) => {
      const lib = (await viteImport(s)) as Record<string, unknown>;
      if (!s.endsWith('graph-routes')) return lib;
      return {
        ...lib,
        reach: () => {
          throw new RangeError(`engine ${MARKER}`);
        },
      };
    };
    const mod = new DethernetyGraphToolsModule(driver, logger, broken);
    mod.getResolvers({ databaseName: 'memgraph' } as never);
    const err = await call(mod, 'reach', REACH).catch((e: Error) => e);
    expect(err.message).toBe('graph-tools: the query failed');
    const logged = JSON.stringify((logger as any).error.mock.calls);
    expect(logged).toContain('RangeError');
    expect(logged).not.toContain(MARKER);
  });

  it('an engine fault is a fault, never not_computed', async () => {
    const broken = async (s: string) => {
      const lib = (await viteImport(s)) as Record<string, unknown>;
      if (!s.endsWith('graph-routes')) return lib;
      return {
        ...lib,
        routesForTarget: () => {
          throw new Error('fault');
        },
      };
    };
    const mod = new DethernetyGraphToolsModule(fakeDriver(shopModel()), quietLogger(), broken);
    mod.getResolvers({ databaseName: 'memgraph' } as never);
    await expect(call(mod, 'routes', ROUTES)).rejects.toThrow('graph-tools: the query failed');
  });
});

describe('loading', () => {
  it('the load probe fails closed: no metadata and no schema without the engine', async () => {
    const missing = async () => {
      throw new Error('Cannot find module');
    };
    const mod = new DethernetyGraphToolsModule(fakeDriver(shopModel()), quietLogger(), missing);
    await expect(mod.getMetadata()).rejects.toThrow();
    await expect(mod.getSchemaExtension()).rejects.toThrow();
    const partial = async (s: string) => ({ ...((await viteImport(s)) as object), readRouteGraph: undefined });
    const mod2 = new DethernetyGraphToolsModule(fakeDriver(shopModel()), quietLogger(), partial);
    await expect(mod2.getMetadata()).rejects.toThrow('graph-tools: the platform has no graph engine');
  });

  it('with the engine, the metadata and the four fields', async () => {
    const { mod } = moduleOver();
    expect(await mod.getMetadata()).toMatchObject({ name: 'dethernety-graph-tools', version: MODULE_VERSION });
    const sdl = await mod.getSchemaExtension();
    for (const f of ['graphReach(modelId: ID!, args: String!): String', 'graphRoutes(modelId: ID!, args: String!): String', 'graphChokePoints(modelId: ID!, args: String!): String', 'graphToolsInfo: String']) {
      expect(sdl).toContain(f);
    }
  });

  it('the version is the manifest’s and the package’s', () => {
    const root = join(__dirname, '..');
    expect(JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version).toBe(MODULE_VERSION);
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version).toBe(MODULE_VERSION);
  });
});
