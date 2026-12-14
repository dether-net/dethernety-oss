// The module against a real engine: the seeded shop model answers exactly as the contract-1 golden files say; each
// read cap holds at the cap and refuses one over it, from a seeded model rather than a seam; the module only reads;
// and on Memgraph each UNWIND read plans an id-index lookup rather than a label scan.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Driver } from 'neo4j-driver';
import { GRAPH_READS, READ_CAPS, readRouteGraph } from '@dethernety/dt-core/graph-read';
import DethernetyGraphToolsModule from '../src/DethernetyGraphToolsModule';
import { isTransactionTimeout } from '../src/run';
import type { QueryName } from '../src/contract';
import { heClass, type FakeModel } from '../__tests__/fake-driver';
import { call, MODEL, quietLogger, shopModel, viteImport } from '../__tests__/fixtures';
import { clearGraph, startMemgraph, TEST_ENGINE, type MemgraphHandle } from './memgraph-container';
import { ensureIndexes, runCypher, seedModel } from './seed';

let mg: MemgraphHandle;
let driver: Driver;

beforeAll(async () => {
  mg = await startMemgraph();
  driver = mg.driver;
  await ensureIndexes(driver);
}, 200_000);

afterAll(async () => {
  await mg?.stop();
});

beforeEach(async () => {
  await clearGraph(driver);
});

/** The real driver, recording the access mode of each session and any call that is not a read transaction. */
function recordingDriver(d: Driver) {
  const modes: unknown[] = [];
  const other: string[] = [];
  const wrapped = {
    session(opts: Record<string, unknown> = {}) {
      modes.push(opts.defaultAccessMode);
      const s = d.session(opts) as unknown as Record<string, unknown>;
      return new Proxy(s, {
        get(target, key) {
          const v = target[key as string];
          if (typeof v !== 'function') return v;
          if (key !== 'executeRead' && key !== 'close') other.push(String(key));
          return (v as (...a: unknown[]) => unknown).bind(target);
        },
      });
    },
  };
  return { driver: wrapped, modes, other };
}

function moduleOn(d: unknown = driver) {
  return new DethernetyGraphToolsModule(d, quietLogger(), viteImport);
}

const counts = async () => {
  const r = await runCypher(driver, 'MATCH (n) OPTIONAL MATCH (n)-[r]->() RETURN count(DISTINCT n) AS n, count(r) AS r');
  return r.records[0].toObject();
};

const goldenFile = (name: string) => JSON.parse(readFileSync(path.join(__dirname, '../__tests__/__snapshots__/contract1', `${name}.json`), 'utf8'));

const GOLDEN: [string, QueryName, object][] = [
  ['reach', 'reach', { contract: 1, origins: { kind: 'external' }, maxHops: 2 }],
  ['reach-backward', 'reach', { contract: 1, origins: { kind: 'nodes', ids: ['db'] }, direction: 'backward' }],
  ['routes', 'routes', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, k: 3 }],
  ['chokePoints', 'chokePoints', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } }],
];

describe('the shop model, through the real read', () => {
  beforeEach(async () => {
    await seedModel(driver, shopModel());
  });

  for (const [name, query, args] of GOLDEN) {
    it(`${name} answers as its golden file`, async () => {
      expect(await call(moduleOn(), query, args)).toEqual(goldenFile(name));
    });
  }

  it('refusals on the wire, as their golden files', async () => {
    const mod = moduleOn();
    expect(await call(mod, 'reach', GOLDEN[0][2], { modelId: 'model-none' })).toEqual(goldenFile('refusal-model_not_found'));
    expect(await call(mod, 'reach', { contract: 1, origins: { kind: 'nodes', ids: ['gw', 'nope'] } })).toEqual(goldenFile('refusal-unknown_element'));
  });

  it('only reads: READ sessions, read transactions, nothing written', async () => {
    const before = await counts();
    const rec = recordingDriver(driver);
    const mod = moduleOn(rec.driver);
    for (const [, query, args] of GOLDEN) expect((await call(mod, query, args)).refusal).toBeUndefined();
    expect(rec.modes.length).toBe(GOLDEN.length);
    expect(new Set(rec.modes)).toEqual(new Set(['READ']));
    expect(rec.other).toEqual([]);
    expect(await counts()).toEqual(before);
  });
});

// ── The read caps, seeded ──

/** One zone holding an external entity, so `origins: external` resolves, plus what each cap needs. */
function base(): FakeModel {
  return { id: MODEL, roots: ['zone'], boundaries: [{ id: 'zone', name: 'Zone' }], components: [{ id: 'ext', type: 'EXTERNAL_ENTITY', parents: ['zone'] }], flows: [] };
}

const MODELS: Record<string, (n: number) => FakeModel> = {
  components: (n) => {
    const m = base();
    for (let i = 1; i < n; i++) m.components.push({ id: `c-${i}`, type: 'PROCESS', parents: ['zone'] });
    return m;
  },
  boundaries: (n) => {
    const m = base();
    for (let i = 1; i < n; i++) m.boundaries.push({ id: `b-${i}`, parents: ['zone'] });
    return m;
  },
  flows: (n) => {
    const m = base();
    m.components.push({ id: 'to', type: 'PROCESS', parents: ['zone'] });
    for (let i = 0; i < n; i++) m.flows.push({ id: `f-${i}`, sources: ['ext'], targets: ['to'] });
    return m;
  },
  hiddenEdgeFlows: (n) => {
    const m = base();
    m.components.push({ id: 'to', type: 'PROCESS', parents: ['zone'] });
    for (let i = 0; i < n; i++) m.flows.push({ id: `he-${i}`, sources: ['ext'], targets: ['to'], classes: [heClass('cls-he', { kind: 'host-escape' })] });
    return m;
  },
  // One row per crown jewel; the components cap is the same, so one over this cap is refused as components first.
  jewelExposures: (n) => {
    const m = base();
    m.components[0].crownJewel = true;
    for (let i = 1; i < n; i++) m.components.push({ id: `j-${i}`, type: 'STORE', crownJewel: true, parents: ['zone'], exposures: i === 1 ? 1 : 0 });
    return m;
  },
};

const REACH = { contract: 1, origins: { kind: 'external' } };

/** The shared read on its own, as the module runs it. */
async function readModel(modelId: string) {
  const session = driver.session({ defaultAccessMode: 'READ' });
  try {
    return await session.executeRead((tx) =>
      readRouteGraph(async (cypher, params) => (await tx.run(cypher, params)).records.map((r) => r.toObject()), modelId),
    );
  } finally {
    await session.close();
  }
}

describe('the read caps, seeded', () => {
  for (const read of Object.keys(READ_CAPS) as (keyof typeof READ_CAPS)[]) {
    it(`${read}: at the cap it answers`, async () => {
      await seedModel(driver, MODELS[read](READ_CAPS[read]));
      const answer = await call(moduleOn(), 'reach', REACH);
      expect(answer.refusal).toBeUndefined();
      expect(answer.fingerprint).toMatch(/^rg1:/);
    });

    // One over this cap is refused as components first, so the at-cap read is checked row by row instead.
    if (read === 'jewelExposures') {
      it('jewelExposures: at the cap every jewel is counted', async () => {
        await seedModel(driver, MODELS.jewelExposures(READ_CAPS.jewelExposures));
        const { jewelExposureCounts } = (await readModel(MODEL))!;
        expect(jewelExposureCounts.size).toBe(READ_CAPS.jewelExposures);
        expect(jewelExposureCounts.get('j-1')).toBe(1);
        expect(jewelExposureCounts.get('ext')).toBe(0);
      });
      continue;
    }
    it(`${read}: one over the cap is refused, naming the read`, async () => {
      await seedModel(driver, MODELS[read](READ_CAPS[read] + 1));
      expect((await call(moduleOn(), 'reach', REACH)).refusal).toEqual({ code: 'model_too_large', detail: read });
    });
  }
});

// ── The transaction timeout ──

describe('the transaction timeout, on this engine', () => {
  it('a read past its timeout is recognised as the deadline, not a fault', async () => {
    const session = driver.session({ defaultAccessMode: 'READ' });
    let caught: unknown;
    // An explicit transaction: executeRead would retry Memgraph's timeout, a transient error, for up to 30 s.
    const tx = session.beginTransaction({ timeout: 50 });
    try {
      await tx.run('UNWIND range(1, 50000000) AS i WITH i WHERE i % 7 = 99 RETURN count(i) AS n');
    } catch (err) {
      caught = err;
    } finally {
      await session.close();
    }
    expect(caught, 'the query finished inside its timeout').toBeDefined();
    expect(isTransactionTimeout(caught)).toBe(true);
  });
});

// ── The plans ──

describe.skipIf(TEST_ENGINE !== 'memgraph')('the plans, on Memgraph', () => {
  // Each UNWIND read starts from one id-index lookup on the label it names, and scans nothing else. Memgraph prints an
  // equality lookup and a range scan alike, so this pins the operator and the label, not the kind of lookup.
  const PLANS: Record<string, [Record<string, unknown>, string]> = {
    childBoundaries: [{ parentIds: ['zone'] }, 'SecurityBoundary'],
    boundaries: [{ boundaryIds: ['zone'] }, 'SecurityBoundary'],
    components: [{ boundaryIds: ['zone'] }, 'SecurityBoundary'],
    flows: [{ componentIds: ['ext'] }, 'Component'],
    jewelExposures: [{ jewelIds: ['ext'] }, 'Component'],
  };

  for (const [read, [params, label]] of Object.entries(PLANS)) {
    it(`${read} starts from an id lookup on ${label} and scans nothing else`, async () => {
      await seedModel(driver, MODELS.flows(3));
      const plan = (await runCypher(driver, `EXPLAIN ${GRAPH_READS[read as keyof typeof GRAPH_READS]}`, params)).records.map((r) => String(r.get(0)));
      const scans = plan.filter((line) => line.includes('ScanAll'));
      expect(scans).toHaveLength(1);
      expect(scans[0]).toMatch(new RegExp(`^\\s*\\* ScanAllByLabelProperties \\(\\w+ :${label} \\{id\\}\\)$`));
    });
  }
});
