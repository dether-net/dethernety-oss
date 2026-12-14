// The shared model read against a real engine: each fixture is seeded as the platform stores a model, read through
// dt-core's declared Cypher, and checked against a RouteGraph, read gaps and fingerprint input written by hand from the
// seed. The fold's rules are unit-tested over a fake; this suite shows the engine returns the rows those rules expect.
// Runs on Memgraph, and on Neo4j with DT_TEST_ENGINE=neo4j.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Driver } from 'neo4j-driver';
import { readRouteGraph } from '@dethernety/dt-core/graph-read';
import { routeFingerprintInput } from '@dethernety/dt-core/graph-routes';
import { clearGraph, startMemgraph, type MemgraphHandle } from './memgraph-container';
import { ensureIndexes, runCypher } from './seed';
// The threat report, the read's other user, from its own sources in this repository.
import { routeGraphOf } from '../../dethernety-threat-report/src/route-graph';
import { reportModule } from '../../dethernety-threat-report/test/report-module';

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

/** The read as the module runs it: one read transaction, the declared Cypher only. */
async function read(modelId: string) {
  const session = driver.session({ defaultAccessMode: 'READ' });
  try {
    return await session.executeRead((tx) =>
      readRouteGraph(async (cypher, params) => (await tx.run(cypher, params)).records.map((r) => r.toObject()), modelId),
    );
  } finally {
    await session.close();
  }
}

// A fixture: nodes as [label, props], then relationships as [fromId, type, toId, props?], matched by id. Seeding them
// one statement each lets a test reorder the seed.
type Node = [string, Record<string, unknown>];
type Rel = [string, string, string, Record<string, unknown>?];

async function seed(nodes: Node[], rels: Rel[], order: (xs: unknown[]) => unknown[] = (xs) => xs) {
  for (const [label, props] of order(nodes) as Node[]) await runCypher(driver, `CREATE (n:${label}) SET n = $props`, { props });
  for (const [from, type, to, props] of order(rels) as Rel[]) {
    await runCypher(driver, `MATCH (a {id: $from}), (b {id: $to}) CREATE (a)-[r:${type}]->(b) SET r = $props`, { from, to, props: props ?? {} });
  }
}

/** A fixed shuffle, so a failure reproduces. */
function shuffled(xs: unknown[]): unknown[] {
  const out = [...xs];
  let s = 7;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const component = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: '',
  type: null,
  classId: null,
  className: null,
  crownJewel: false,
  boundaryId: null,
  representedModelId: null,
  underStandIn: false,
  ...over,
});
const boundary = (id: string, name: string, parentBoundaryId: string | null = null, representedModelId: string | null = null) => ({
  id,
  name,
  parentBoundaryId,
  representedModelId,
});
const flow = (id: string, sourceId: string, targetId: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id.toUpperCase(),
  sourceId,
  targetId,
  sensitivities: [],
  hiddenEdge: null,
  ...over,
});
const facts = (over: Record<string, unknown> = {}) => ({
  kind: null,
  tier: null,
  grantedPrivilege: null,
  proposedBy: null,
  techniqueIds: [],
  sourceExposureIds: [],
  ...over,
});

describe('model shape', () => {
  it('an unknown model reads as null', async () => {
    expect(await read('none')).toBeNull();
  });

  it('an empty model', async () => {
    await seed([['Model', { id: 'empty' }]], []);
    const r = (await read('empty'))!;
    expect(r.graph).toEqual({ components: [], boundaries: [], flows: [], readGaps: { droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0, multiParent: [] } });
    expect(routeFingerprintInput(r.graph)).toBe('["g",0,0,0,0]');
  });

  it('boundaries without components', async () => {
    await seed(
      [
        ['Model', { id: 'bare' }],
        ['SecurityBoundary', { id: 'z', name: 'Zone' }],
        ['SecurityBoundary', { id: 'z2', name: 'Inner' }],
      ],
      [
        ['bare', 'CONTAINS', 'z'],
        ['z2', 'BELONGS_TO', 'z'],
      ],
    );
    const r = (await read('bare'))!;
    expect(r.graph.boundaries).toEqual([boundary('z', 'Zone'), boundary('z2', 'Inner', 'z')]);
    expect(r.graph.components).toEqual([]);
    expect(routeFingerprintInput(r.graph)).toBe(['["b","z",null,null]', '["b","z2","z",null]', '["g",0,0,0,0]'].join('\n'));
  });
});

describe('boundary hierarchy', () => {
  // r1 and r2 are roots. d has in-model parents at two depths (r1 at level 0, mid at level 1). c1 and c2 form a
  // BELONGS_TO cycle hanging off r1. d > e > e2 nests three levels, with a component at the bottom.
  const nodes: Node[] = [
    ['Model', { id: 'h' }],
    ...['r1', 'r2', 'mid', 'd', 'e', 'e2', 'c1', 'c2'].map((id): Node => ['SecurityBoundary', { id, name: id.toUpperCase() }]),
    ['Component', { id: 'k', name: 'Deep', type: 'PROCESS' }],
  ];
  const rels: Rel[] = [
    ['h', 'CONTAINS', 'r1'],
    ['h', 'CONTAINS', 'r2'],
    ['mid', 'BELONGS_TO', 'r2'],
    ['d', 'BELONGS_TO', 'r1'],
    ['d', 'BELONGS_TO', 'mid'],
    ['e', 'BELONGS_TO', 'd'],
    ['e2', 'BELONGS_TO', 'e'],
    ['c1', 'BELONGS_TO', 'r1'],
    ['c2', 'BELONGS_TO', 'c1'],
    ['c1', 'BELONGS_TO', 'c2'],
    ['k', 'BELONGS_TO', 'e2'],
  ];

  it('parents at two depths, a cycle, and nesting three deep', async () => {
    await seed(nodes, rels);
    const { graph } = (await read('h'))!;
    expect(graph.boundaries).toEqual([
      boundary('c1', 'C1', 'r1'),
      boundary('c2', 'C2', 'c1'),
      boundary('d', 'D', 'r1'),
      boundary('e', 'E', 'd'),
      boundary('e2', 'E2', 'e'),
      boundary('mid', 'MID', 'r2'),
      boundary('r1', 'R1'),
      boundary('r2', 'R2'),
    ]);
    expect(graph.components).toEqual([component('k', { name: 'Deep', type: 'process', boundaryId: 'e2' })]);
    expect(graph.readGaps).toEqual({ droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0, multiParent: ['c1', 'd'] });
  });

  it('a chain of 53 boundaries: read to level 50, one boundary counted past it, and what lies below dropped', async () => {
    const id = (i: number) => `b${String(i).padStart(2, '0')}`;
    await seed(
      [
        ['Model', { id: 'deep' }],
        ...Array.from({ length: 54 }, (_, i): Node => ['SecurityBoundary', { id: id(i), name: id(i) }]),
        ['Component', { id: 'at50', name: 'At 50' }],
        ['Component', { id: 'at51', name: 'At 51' }],
        ['DataFlow', { id: 'down', name: 'Down' }],
      ],
      [
        ['deep', 'CONTAINS', 'b00'],
        ...Array.from({ length: 53 }, (_, i): Rel => [id(i + 1), 'BELONGS_TO', id(i)]),
        ['at50', 'BELONGS_TO', 'b50'],
        ['at51', 'BELONGS_TO', 'b51'],
        ['at50', 'FLOWS', 'down'],
        ['down', 'FLOWS', 'at51'],
      ],
    );
    const { graph } = (await read('deep'))!;
    expect(graph.boundaries.map((b) => b.id)).toEqual(Array.from({ length: 51 }, (_, i) => id(i)));
    expect(graph.components).toEqual([component('at50', { name: 'At 50', boundaryId: 'b50' })]);
    // The flow is found from at50; its other end sits in a cut boundary, so it is dropped and counted.
    expect(graph.flows).toEqual([]);
    expect(graph.readGaps).toEqual({ droppedFlows: 1, droppedElements: 0, boundaryDepthCut: 1, multiParent: [] });
  });
});

describe('membership, stand-ins, classes, flows, Hidden Edge flows and values', () => {
  const nodes: Node[] = [
    ['Model', { id: 'm' }],
    ['Model', { id: 'o' }],
    ['Model', { id: 'rep' }],
    ['Model', { id: 'rep2' }],
    ['SecurityBoundary', { id: 'z', name: 'Zone Z' }],
    ['SecurityBoundary', { id: 'y', name: 'Zone Y' }],
    ['SecurityBoundary', { id: 's', name: 'Stand-in' }],
    ['SecurityBoundary', { id: 's1', name: 'Inside' }],
    ['SecurityBoundary', { id: 'q', name: 'Queue zone' }],
    ['SecurityBoundary', { id: 'ob', name: 'Other' }],
    ['Component', { id: 'a', name: 'Shopper', type: 'External_Entity' }],
    ['Component', { id: 'b', name: 'Web', type: 'PROCESS' }],
    ['Component', { id: 'c', name: 'API', type: 'process' }],
    ['Component', { id: 'sa', name: 'Partner', type: 'EXTERNAL_ENTITY' }],
    ['Component', { id: 'u', name: 'Vault', type: 'STORE', crownJewel: true }],
    ['Component', { id: 'v', name: 'Ledger', type: 'STORE', crownJewel: false }],
    // Code-unit order puts Q before a; locale order would not.
    ['Component', { id: 'Q', name: 'Queue', type: 'PROCESS' }],
    ['Component', { id: 'w', name: 'Elsewhere' }],
    ['Component', { id: 'bad id!', name: 'Bad' }],
    ['ComponentClass', { id: 'k1', name: 'Web Server' }],
    ['ComponentClass', { id: 'k2', name: 'Gateway' }],
    ['DataFlowClass', { id: 'he-a', category: 'Hidden Edge' }],
    ['DataFlowClass', { id: 'he-b', category: 'Hidden Edge' }],
    ['DataFlowClass', { id: 'he-c', category: 'Hidden Edge' }],
    ['DataFlowClass', { id: 'he-d', category: 'Hidden Edge' }],
    ['DataFlowClass', { id: 'kf', category: 'Declared' }],
    ['Data', { id: 'd1', sensitivity: 'RESTRICTED' }],
    ['Data', { id: 'd1b', sensitivity: 'RESTRICTED' }],
    ['Data', { id: 'dp', sensitivity: 'PUBLIC' }],
    ['Data', { id: 'dn' }],
    ['Data', { id: 'dx', sensitivity: 'SECRET' }],
    ['Exposure', { id: 'x1' }],
    ['Exposure', { id: 'x2' }],
    ...['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'h1', 'h2', 'h3', 'h4', 'h5'].map((id): Node => ['DataFlow', { id, name: id.toUpperCase() }]),
  ];
  const flows = (pairs: [string, string][]): Rel[] => pairs.map(([from, to]) => [from, 'FLOWS', to]);
  const rels: Rel[] = [
    ['m', 'CONTAINS', 'z'],
    ['m', 'CONTAINS', 'y'],
    ['m', 'CONTAINS', 's'],
    ['o', 'CONTAINS', 'ob'],
    ['s1', 'BELONGS_TO', 's'],
    ['s', 'REPRESENTS_MODEL', 'rep'],
    // A boundary with a parent here and one in another model.
    ['q', 'BELONGS_TO', 'z'],
    ['q', 'BELONGS_TO', 'ob'],
    ['a', 'BELONGS_TO', 'z'],
    // Two in-model boundaries.
    ['b', 'BELONGS_TO', 'z'],
    ['b', 'BELONGS_TO', 'y'],
    ['b', 'IS_INSTANCE_OF', 'k1'],
    // One parent here, one in another model; two classes.
    ['c', 'BELONGS_TO', 'z'],
    ['c', 'BELONGS_TO', 'ob'],
    ['c', 'IS_INSTANCE_OF', 'k2'],
    ['c', 'IS_INSTANCE_OF', 'k1'],
    // A stand-in component, with no class.
    ['sa', 'BELONGS_TO', 'z'],
    ['sa', 'REPRESENTS_MODEL', 'rep2'],
    ['u', 'BELONGS_TO', 's1'],
    ['u', 'HAS_EXPOSURE', 'x1'],
    ['u', 'HAS_EXPOSURE', 'x2'],
    ['v', 'BELONGS_TO', 'y'],
    ['Q', 'BELONGS_TO', 'q'],
    ['w', 'BELONGS_TO', 'ob'],
    ['bad id!', 'BELONGS_TO', 'z'],
    // A normal flow, found from both ends, and a parallel one.
    ...flows([['a', 'f1'], ['f1', 'b'], ['a', 'f2'], ['f2', 'b']]),
    ['f1', 'HANDLES', 'd1'],
    ['f1', 'HANDLES', 'd1b'],
    ['f2', 'HANDLES', 'd1'],
    ['f2', 'HANDLES', 'dp'],
    ['f2', 'HANDLES', 'dn'],
    ['f2', 'HANDLES', 'dx'],
    // A duplicate FLOWS relationship.
    ...flows([['b', 'f3'], ['b', 'f3'], ['f3', 'c']]),
    // Two sources; two targets; no source; no target.
    ...flows([['a', 'f4'], ['b', 'f4'], ['f4', 'c'], ['a', 'f5'], ['f5', 'b'], ['f5', 'c'], ['f6', 'b'], ['a', 'f7']]),
    // A target in another model; a non-component endpoint; a self-loop.
    ...flows([['c', 'f8'], ['f8', 'w'], ['a', 'f9'], ['f9', 'z'], ['a', 'f10'], ['f10', 'a']]),
    // Hidden Edge flows.
    ...flows([['a', 'h1'], ['h1', 'u'], ['b', 'h2'], ['h2', 'u'], ['c', 'h3'], ['h3', 'v'], ['a', 'h4'], ['h4', 'v'], ['b', 'h5'], ['h5', 'v']]),
    [
      'h1',
      'IS_INSTANCE_OF',
      'he-a',
      {
        hidden_edge_kind: 'lateral-movement',
        tier: 'confirmed',
        granted_privilege: 'admin',
        proposed_by: 'rule',
        technique_ids: ['T1021', 'T1021.001', 'bad', 'T1021'],
        source_exposure_ids: ['x1', 'e 2'],
      },
    ],
    ['h2', 'IS_INSTANCE_OF', 'he-b'],
    ['h3', 'IS_INSTANCE_OF', 'kf', { hidden_edge_kind: 'lateral-movement' }],
    ['h4', 'IS_INSTANCE_OF', 'he-c', { hidden_edge_kind: 'privilege-escalation' }],
    ['h4', 'IS_INSTANCE_OF', 'kf'],
    ['h5', 'IS_INSTANCE_OF', 'he-d', { hidden_edge_kind: 'Not OK', tier: 'x'.repeat(33), granted_privilege: 'ok' }],
  ];

  const expected = {
    components: [
      component('Q', { name: 'Queue', type: 'process', boundaryId: 'q' }),
      component('a', { name: 'Shopper', type: 'external_entity', boundaryId: 'z' }),
      component('b', { name: 'Web', type: 'process', classId: 'k1', className: 'Web Server', boundaryId: 'y' }),
      component('c', { name: 'API', type: 'process', classId: 'k1', className: 'Web Server', boundaryId: 'z' }),
      component('sa', { name: 'Partner', type: 'external_entity', boundaryId: 'z', representedModelId: 'rep2' }),
      component('u', { name: 'Vault', type: 'store', crownJewel: true, boundaryId: 's1', underStandIn: true }),
      component('v', { name: 'Ledger', type: 'store', boundaryId: 'y' }),
    ],
    boundaries: [
      boundary('q', 'Queue zone', 'z'),
      boundary('s', 'Stand-in', null, 'rep'),
      boundary('s1', 'Inside', 's'),
      boundary('y', 'Zone Y'),
      boundary('z', 'Zone Z'),
    ],
    flows: [
      flow('f1', 'a', 'b', { sensitivities: ['RESTRICTED'] }),
      flow('f2', 'a', 'b', { sensitivities: ['PUBLIC', 'RESTRICTED', 'UNCLASSIFIED'] }),
      flow('f3', 'b', 'c'),
      flow('h1', 'a', 'u', {
        hiddenEdge: facts({
          kind: 'lateral-movement',
          tier: 'confirmed',
          grantedPrivilege: 'admin',
          proposedBy: 'rule',
          techniqueIds: ['T1021', 'T1021.001'],
          sourceExposureIds: ['x1'],
        }),
      }),
      flow('h2', 'b', 'u', { hiddenEdge: facts() }),
      flow('h3', 'c', 'v'),
      flow('h4', 'a', 'v', { hiddenEdge: facts({ kind: 'privilege-escalation' }) }),
      flow('h5', 'b', 'v', { hiddenEdge: facts({ grantedPrivilege: 'ok' }) }),
    ],
    // f4 to f10 dropped; the component with a bad id dropped.
    readGaps: { droppedFlows: 7, droppedElements: 1, boundaryDepthCut: 0, multiParent: ['b'] },
  };

  it('reads to the graph written from the seed', async () => {
    await seed(nodes, rels);
    const r = (await read('m'))!;
    expect(r.graph).toEqual(expected);
    expect([...r.jewelExposureCounts]).toEqual([['u', 2]]);
  });

  it('reads the same graph whatever order the seed was written in', async () => {
    await seed(nodes, rels, shuffled);
    const r = (await read('m'))!;
    expect(r.graph).toEqual(expected);
  });

  // The report keeps the read's fold in its snapshot, and its frontend adapts the snapshot back to the engine's input.
  // The read is shared, so this checks the adapter and the snapshot's round trip, not a second copy of the read.
  it("the report's snapshot, through the report's adapter, is the same graph", async () => {
    await seed([...nodes, ['Analysis', { id: 'an' }]], rels);
    const report = reportModule(driver) as unknown as { runAnalysis: (...a: unknown[]) => Promise<unknown> };
    await report.runAnalysis('an', 'x', 'm', {});
    const raw = (await runCypher(driver, `MATCH (a:Analysis {id: 'an'}) RETURN a.threatReportDoc AS doc`)).records[0].get('doc');
    expect(routeGraphOf(JSON.parse(raw).modelGraph)).toEqual(expected);
  });
});
