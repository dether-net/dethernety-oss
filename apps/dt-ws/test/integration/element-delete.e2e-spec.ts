// dt-core's element deletes, through the production schema on the engine the suites run against: deleting an element
// deletes the exposures and analyses that hang off it, and a component's delete, which takes the data flows into and
// out of it, deletes theirs too. Nothing is left with no element to hang off.
//
// dt-core is ESM-only and this Jest config cannot import it, so the documents are read from its source.

import { graphql, GraphQLSchema } from 'graphql';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { buildProductionSchema, MEMGRAPH_CONTEXT } from './production-schema';
import { dtCoreOperation } from './dt-core-source';

jest.setTimeout(120_000);

const DELETE_COMPONENT = dtCoreOperation('dt-component/dt-component-gql.ts', 'DELETE_COMPONENT');
const DELETE_DATA_FLOW = dtCoreOperation('dt-dataflow/dt-dataflow-gql.ts', 'DELETE_DATA_FLOW');
const DELETE_BOUNDARY = dtCoreOperation('dt-boundary/dt-boundary-gql.ts', 'DELETE_BOUNDARY');
const DELETE_DATA_ITEM = dtCoreOperation('dt-dataitem/dt-dataitem-gql.ts', 'DELETE_DATA_ITEM');

describe('element deletes take what hangs off the element — live test database (e2e)', () => {
  let mg: MemgraphHandle;
  let schema: GraphQLSchema;

  beforeAll(async () => {
    mg = await startMemgraph();
    schema = await buildProductionSchema('noauth', mg.driver);
  }, 120_000);

  afterAll(async () => {
    if (mg) await mg.stop();
  });

  /**
   * Model m1, boundary b1 (exposure x_b1), components c1, c2 and c3 in b0. Flows f_in (c2 → c1) and f_out (c1 → c3)
   * touch c1; f_other (c2 → c3) does not. Each element has an exposure and an analysis of its own; data item d1 too.
   * The exposures are SYSTEM and USER alike.
   */
  beforeEach(async () => {
    await clearGraph(mg.driver);
    await cypher(`
      CREATE (m:Model {id: 'm1', name: 'Shop'})
      CREATE (m)-[:CONTAINS]->(b0:SecurityBoundary {id: 'b0', name: 'root'})
      CREATE (b1:SecurityBoundary {id: 'b1', name: 'DMZ'})-[:BELONGS_TO]->(b0)
      CREATE (c1:Component {id: 'c1', name: 'API'})-[:BELONGS_TO]->(b0)
      CREATE (c2:Component {id: 'c2', name: 'Web'})-[:BELONGS_TO]->(b0)
      CREATE (c3:Component {id: 'c3', name: 'DB'})-[:BELONGS_TO]->(b0)
      CREATE (c2)-[:FLOWS]->(f_in:DataFlow {id: 'f_in', name: 'in'})-[:FLOWS]->(c1)
      CREATE (c1)-[:FLOWS]->(f_out:DataFlow {id: 'f_out', name: 'out'})-[:FLOWS]->(c3)
      CREATE (c2)-[:FLOWS]->(f_other:DataFlow {id: 'f_other', name: 'other'})-[:FLOWS]->(c3)
      CREATE (m)-[:CONTAINS]->(d1:Data {id: 'd1', name: 'Cards'})
      WITH b1, c1, c2, c3, f_in, f_out, f_other, d1
      UNWIND [['b1', b1], ['c1', c1], ['c2', c2], ['c3', c3], ['f_in', f_in], ['f_out', f_out], ['f_other', f_other], ['d1', d1]] AS pair
      WITH pair[0] AS id, pair[1] AS element
      CREATE (element)-[:HAS_EXPOSURE]->(:Exposure {id: 'x_' + id, name: 'finding', createdBy: CASE WHEN id = 'f_in' THEN 'USER' ELSE 'SYSTEM' END})
      CREATE (element)-[:ANALYZED_BY]->(:Analysis {id: 'a_' + id, name: 'analysis'})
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

  const idsOf = async (label: string): Promise<string[]> =>
    (await cypher(`MATCH (n:${label}) RETURN n.id AS id ORDER BY id`)).map((r) => r.id);

  /** Exposures and analyses with no element left to hang off. */
  const orphans = async (): Promise<string[]> =>
    (
      await cypher(`
        MATCH (n) WHERE (n:Exposure AND NOT ()-[:HAS_EXPOSURE]->(n)) OR (n:Analysis AND NOT ()-[:ANALYZED_BY]->(n))
        RETURN n.id AS id ORDER BY id`)
    ).map((r) => r.id);

  it("a component's delete takes its flows, and the exposures and analyses of the component and of those flows", async () => {
    await gql(DELETE_COMPONENT, { componentId: 'c1' });
    expect(await idsOf('Component')).toEqual(['c2', 'c3']);
    expect(await idsOf('DataFlow')).toEqual(['f_other']);
    expect(await idsOf('Exposure')).toEqual(['x_b1', 'x_c2', 'x_c3', 'x_d1', 'x_f_other']);
    expect(await idsOf('Analysis')).toEqual(['a_b1', 'a_c2', 'a_c3', 'a_d1', 'a_f_other']);
    expect(await orphans()).toEqual([]);
  });

  it.each([
    ['a data flow', DELETE_DATA_FLOW, { dataFlowId: 'f_other' }, 'f_other'],
    ['a boundary', DELETE_BOUNDARY, { boundaryId: 'b1' }, 'b1'],
    ['a data item', DELETE_DATA_ITEM, { dataId: 'd1' }, 'd1'],
  ])("%s's delete takes its own exposure and analysis, and nothing else", async (_name, document, variables, id) => {
    const exposures = await idsOf('Exposure');
    const analyses = await idsOf('Analysis');
    await gql(document, variables);
    expect(await idsOf('Exposure')).toEqual(exposures.filter((x) => x !== `x_${id}`));
    expect(await idsOf('Analysis')).toEqual(analyses.filter((x) => x !== `a_${id}`));
    expect(await orphans()).toEqual([]);
  });
});
