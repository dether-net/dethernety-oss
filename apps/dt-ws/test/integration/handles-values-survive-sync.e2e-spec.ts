// Values on a link survive a push of the same model, through the production schema on the engine the suites run
// against.
//
// A holder's link to a data item is a HANDLES edge, and an edge can carry values. `connect` compiles to a bare
// relationship CREATE, so the only way a write leaves an edge, and what it carries, alone is to send nothing for it.
// A whole-list replace (disconnect every edge, connect the list) makes a new edge for every link and drops whatever
// the old one carried. A delta from the links the push read when it started sends nothing for an unchanged link.
//
// The inputs are not written here. dt-core is ESM-only and this Jest config cannot import it, so its two update
// documents are read from its source, and the inputs come from the fixture dt-core's own suite asserts it sends
// (`update-link-baseline.test.ts`). A change to what dt-core sends fails that suite until the fixture changes, and a
// fixture change is re-run here against a graph.

import * as fs from 'fs';
import * as path from 'path';
import { graphql, GraphQLSchema } from 'graphql';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { buildProductionSchema, MEMGRAPH_CONTEXT } from './production-schema';
import { DT_CORE_SRC, dtCoreOperation } from './dt-core-source';

jest.setTimeout(120_000);

const UPDATE_COMPONENT = dtCoreOperation('dt-component/dt-component-gql.ts', 'UPDATE_COMPONENT');
const UPDATE_BOUNDARY = dtCoreOperation('dt-boundary/dt-boundary-gql.ts', 'UPDATE_BOUNDARY');

/** The inputs dt-core sends for c1 and b1: for a push of the model as it is, and for one with links changed. */
const FIXTURE = JSON.parse(
  fs.readFileSync(path.join(DT_CORE_SRC, 'dt-update/__tests__/fixtures/link-baseline-variables.json'), 'utf8'),
);

const KEY = 'dtx_example_level';
const RECORDED = `dethernety_recorded__${KEY}`;

interface HandlesEdge { holder: string; item: string; edge: number; value: string | null; recorded: string | null }

describe('link values survive a push of the same model — live test database (e2e)', () => {
  let mg: MemgraphHandle;
  let schema: GraphQLSchema;

  beforeAll(async () => {
    mg = await startMemgraph();
    schema = await buildProductionSchema('noauth', mg.driver);
  }, 120_000);

  afterAll(async () => {
    if (mg) await mg.stop();
  });

  beforeEach(async () => {
    await clearGraph(mg.driver);
    await cypher(`
      CREATE (m:Model {id: 'M1', name: 'Shop'})
      CREATE (root:SecurityBoundary {id: 'SB0', name: 'root'})
      CREATE (b1:SecurityBoundary {id: 'b1', name: 'DMZ'})
      CREATE (c1:Component {id: 'c1', name: 'API', type: 'PROCESS'})
      CREATE (d1:Data {id: 'd1', name: 'Cards'})
      CREATE (d2:Data {id: 'd2', name: 'Sessions'})
      CREATE (w1:Control {id: 'w1', name: 'WAF'})
      CREATE (m)-[:CONTAINS]->(d1)
      CREATE (m)-[:CONTAINS]->(d2)
      CREATE (b1)-[:BELONGS_TO]->(root)
      CREATE (c1)-[:BELONGS_TO]->(root)
      CREATE (w1)-[:SUPPORTS]->(c1)
      CREATE (c1)-[:HANDLES {${KEY}: 'high', ${RECORDED}: '2026-12-01T10:00:00.000Z'}]->(d1)
      CREATE (b1)-[:HANDLES {${KEY}: 'low', ${RECORDED}: '2026-12-01T11:00:00.000Z'}]->(d1)
    `);
  });

  async function cypher(statement: string): Promise<any[]> {
    const session = mg.driver.session({ database: 'memgraph' });
    try {
      return (await session.run(statement)).records.map((r) => r.toObject());
    } finally {
      await session.close();
    }
  }

  async function gql(source: string, variableValues: Record<string, unknown>): Promise<any> {
    const result = await graphql({ schema, source, variableValues, contextValue: MEMGRAPH_CONTEXT });
    expect(result.errors).toBeUndefined();
    return result.data;
  }

  const writeComponent = (input: unknown) => gql(UPDATE_COMPONENT, { componentId: 'c1', input });
  const writeBoundary = (input: unknown) => gql(UPDATE_BOUNDARY, { boundaryId: 'b1', input });

  /** Every HANDLES edge, with its identity and the value it carries, in a stable order. */
  async function handles(): Promise<HandlesEdge[]> {
    const rows = await cypher(`
      MATCH (h)-[r:HANDLES]->(d:Data)
      RETURN h.id AS holder, d.id AS item, id(r) AS edge, r.${KEY} AS value, r.${RECORDED} AS recorded
      ORDER BY holder, item, edge
    `);
    return rows.map((r) => ({ holder: r.holder, item: r.item, edge: Number(r.edge), value: r.value ?? null, recorded: r.recorded ?? null }));
  }

  /** The SUPPORTS edges, with their identity. */
  async function supports(): Promise<{ control: string; element: string; edge: number }[]> {
    const rows = await cypher(`
      MATCH (c:Control)-[s:SUPPORTS]->(e)
      RETURN c.id AS control, e.id AS element, id(s) AS edge
      ORDER BY control, element, edge
    `);
    return rows.map((r) => ({ control: r.control, element: r.element, edge: Number(r.edge) }));
  }

  it('a whole-list replace drops the value, and makes a new edge', async () => {
    const [before] = (await handles()).filter((e) => e.holder === 'c1');
    const [control] = await supports();

    await writeComponent({
      dataItems: { disconnect: {}, connect: [{ where: { node: { id: { in: ['d1'] } } } }] },
      controls: { disconnect: {}, connect: [{ where: { node: { id: { in: ['w1'] } } } }] },
    });

    const after = (await handles()).filter((e) => e.holder === 'c1');
    expect(after).toHaveLength(1);
    expect(after[0].value).toBeNull();
    expect(after[0].edge).not.toBe(before.edge);
    expect((await supports())[0].edge).not.toBe(control.edge);
  });

  it('a push of the same model, twice, leaves every edge and what it carries as it was', async () => {
    const edges = await handles();
    const controls = await supports();

    for (let push = 0; push < 2; push++) {
      await writeComponent(FIXTURE.unchanged.c1);
      await writeBoundary(FIXTURE.unchanged.b1);
      expect(await handles()).toEqual(edges);
      expect(await supports()).toEqual(controls);
    }
    expect(edges.map((e) => [e.holder, e.item, e.value])).toEqual([
      ['b1', 'd1', 'low'],
      ['c1', 'd1', 'high'],
    ]);
    expect(controls).toHaveLength(1);
  });

  it('a dropped link takes its edge and value; the other edges stay as they were', async () => {
    const before = await handles();

    await writeBoundary(FIXTURE.changed.b1);

    expect(await handles()).toEqual(before.filter((e) => e.holder !== 'b1'));
  });

  it('an added link is a new edge with no value; the holder\'s other edge keeps its value', async () => {
    const before = await handles();

    await writeComponent(FIXTURE.changed.c1);

    const after = await handles();
    expect(after.filter((e) => !(e.holder === 'c1' && e.item === 'd2'))).toEqual(before);
    const added = after.filter((e) => e.holder === 'c1' && e.item === 'd2');
    expect(added).toHaveLength(1);
    expect(added[0].value).toBeNull();
  });
});
