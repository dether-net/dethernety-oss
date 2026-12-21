// Integration coverage for ProtectionFactsService and the finding fields that name data, on a real graph.
//
// The service runs directly against the test database with a real driver; the production schema (no-auth variant)
// reads the Exposure fields. The graph is seeded with Cypher. The whole suite runs on Memgraph in the integration job
// and on Neo4j in the neo4j-leg workflow. The checks before the transaction and the order of statements are covered
// without a database in src/gql/resolver-services/__tests__/protection-facts.service.spec.ts.
//
// Coverage:
//   - a data item's secrecy: set, cleared (the property absent, read through keys(d)), the other field removed, the
//     year stored as an integer; an item in two models and one in none, each writing nothing;
//   - Exposure.aboutData (null ids, a dangling id, a nested selection) and Exposure.ofClassId (a finding with no class
//     edge keeps its row, top level and nested; one bound twice answers its smallest class id).

import { ConfigService } from '@nestjs/config';
import { graphql, GraphQLSchema } from 'graphql';
import neo4j from 'neo4j-driver';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { buildProductionSchema, MEMGRAPH_CONTEXT } from './production-schema';
import { ProtectionFactsService } from '../../src/gql/resolver-services/protection-facts.service';
import type { HeldEvaluationPort } from '../../src/gql/resolver-services/held-evaluation.port';

jest.setTimeout(120_000);

const configService = {
  get: (key: string) => (key === 'database.name' ? 'memgraph' : key === 'gql' ? { enableNoauth: false } : undefined),
} as unknown as ConfigService;
const authorizationService: any = {
  extractAuthContext: (ctx: any) => ({ user: ctx?.user }),
  checkAuthorization: async () => ({ allowed: true }),
};
const auth = { user: { id: 'u-1', email: 'u@example.com', roles: [], permissions: [] } } as any;

/** What each write asked of the held-data evaluation after it committed. */
const asked: string[] = [];
const port: HeldEvaluationPort = {
  reevaluatePairs: async (modelId) => void asked.push(`pairs ${modelId}`),
  reconcileModel: async (modelId) => void asked.push(`model ${modelId}`),
};

async function cypher(driver: any, query: string, params: Record<string, unknown> = {}): Promise<any[]> {
  const session = driver.session();
  try {
    const result = await session.run(query, params);
    return result.records.map((record: any) => record.toObject());
  } finally {
    await session.close();
  }
}

// d1 is in m1, d2 in m1 and m2, do in no model. c1 is in m1's tree, for the findings on it.
const SEED = `
CREATE (m1:Model {id: 'm1', name: 'Shop'}), (m2:Model {id: 'm2', name: 'Other'})
CREATE (m1)-[:CONTAINS]->(:SecurityBoundary {id: 'root', name: 'Shop'})<-[:BELONGS_TO]-(:Component {id: 'c1', name: 'API', type: 'PROCESS'})
CREATE (d1:Data {id: 'd1', name: 'Cards'}), (d2:Data {id: 'd2', name: 'Shared'}), (:Data {id: 'do', name: 'Loose'})
CREATE (m1)-[:CONTAINS]->(d1), (m1)-[:CONTAINS]->(d2), (m2)-[:CONTAINS]->(d2)`;

describe('protection facts (e2e)', () => {
  let mg: MemgraphHandle;
  let svc: ProtectionFactsService;
  let schema: GraphQLSchema;

  const gql = async (source: string) => {
    const result = await graphql({ schema, source, contextValue: { ...MEMGRAPH_CONTEXT } });
    if (result.errors) throw new Error(result.errors.map(String).join('; '));
    return result.data as any;
  };
  const props = async (label: string, id: string) =>
    (await cypher(mg.driver, `MATCH (n:${label} {id: $id}) RETURN properties(n) AS p, keys(n) AS keys`, { id }))[0];
  beforeAll(async () => {
    mg = await startMemgraph();
    svc = new ProtectionFactsService(mg.driver, configService, authorizationService, port);
    schema = await buildProductionSchema('noauth', mg.driver);
  });

  afterAll(async () => {
    await mg?.stop();
  });

  beforeEach(async () => {
    asked.length = 0;
    await clearGraph(mg.driver);
    await cypher(mg.driver, SEED);
  });

  describe("a data item's secrecy", () => {
    it('sets a period, then a year that removes it, stored as an integer, and reconciles the model each time', async () => {
      expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'up_to_5y' }, auth)).toMatchObject({ success: true });
      expect((await props('Data', 'd1')).p).toMatchObject({ secrecyPeriod: 'up_to_5y' });

      expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secretUntil: 2040 }, auth)).toMatchObject({ success: true });
      const after = await props('Data', 'd1');
      expect(after.keys).not.toContain('secrecyPeriod');
      expect(neo4j.isInt(after.p.secretUntil)).toBe(true);
      expect(neo4j.integer.toNumber(after.p.secretUntil)).toBe(2040);
      expect(asked).toEqual(['model m1', 'model m1']);
    });

    it('clears a field with a null, leaving the property absent', async () => {
      await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: 'not_secret' }, auth);
      expect(await svc.setDataProtectionFacts({ dataItemId: 'd1', secrecyPeriod: null }, auth)).toMatchObject({ success: true });
      expect((await props('Data', 'd1')).keys).not.toContain('secrecyPeriod');
    });

    it.each([
      ['an item in two models', 'd2', 'INVALID_INPUT'],
      ['an item in no model', 'do', 'NOT_FOUND'],
      ['an unknown item', 'nope', 'NOT_FOUND'],
    ])('refuses %s, writing nothing', async (_name, dataItemId, code) => {
      const result = await svc.setDataProtectionFacts({ dataItemId, secrecyPeriod: 'up_to_1y' }, auth);
      expect(result).toMatchObject({ success: false, errorCode: code });
      const rows = await cypher(mg.driver, `MATCH (d:Data) WHERE d.secrecyPeriod IS NOT NULL RETURN count(d) AS n`);
      expect(neo4j.integer.toNumber(rows[0].n)).toBe(0);
      expect(asked).toEqual([]);
    });
  });

  describe('the finding fields that name data and class', () => {
    beforeEach(async () => {
      await cypher(
        mg.driver,
        `MATCH (c1:Component {id: 'c1'}), (d1:Data {id: 'd1'})
         CREATE (ka:ComponentClass {id: 'k-a'}), (kb:ComponentClass {id: 'k-b'})
         CREATE (c1)-[:HAS_EXPOSURE]->(:Exposure {id: 'x-user', name: 'Hand-written', createdBy: 'USER'})
         CREATE (c1)-[:HAS_EXPOSURE]->(twice:Exposure {id: 'x-twice', name: 'Bound twice', createdBy: 'SYSTEM', heldData: true, aboutDataCount: 2})
         CREATE (twice)-[:IS_EXPOSURE_OF]->(kb), (twice)-[:IS_EXPOSURE_OF]->(ka)
         CREATE (twice)-[:AFFECTS_DATA]->(d1)`,
      );
    });

    it('keeps a finding with no class edge in a top-level list that selects ofClassId, with null', async () => {
      const data = await gql(`{ exposures(where: { id: { in: ["x-user", "x-twice"] } }) { id ofClassId } }`);
      const byId = Object.fromEntries(data.exposures.map((e: any) => [e.id, e.ofClassId]));
      expect(byId).toEqual({ 'x-user': null, 'x-twice': 'k-a' });
    });

    it('keeps it in a nested list too', async () => {
      const data = await gql(`{ components(where: { id: { eq: "c1" } }) { exposures { id ofClassId } } }`);
      const ids = data.components[0].exposures.map((e: any) => e.id).sort();
      expect(ids).toEqual(['x-twice', 'x-user']);
    });

    it('resolves aboutData to the related items, with a nested selection, and to none for a finding with no relation', async () => {
      const data = await gql(`{ exposures(where: { id: { in: ["x-user", "x-twice"] } }) { id aboutData { id model { id } } } }`);
      const byId = Object.fromEntries(data.exposures.map((e: any) => [e.id, e]));
      expect(byId['x-twice'].aboutData).toEqual([{ id: 'd1', model: [{ id: 'm1' }] }]);
      expect(byId['x-user'].aboutData).toEqual([]);
    });

    it('finds the held findings about an item through the relation, as dt-core asks for them', async () => {
      const about = (id: string) =>
        gql(`{ exposures(where: { heldData: { eq: true }, aboutData: { some: { id: { eq: "${id}" } } } }) { id } }`);
      expect((await about('d1')).exposures.map((e: any) => e.id)).toEqual(['x-twice']);
      expect((await about('gone')).exposures).toEqual([]);
    });
  });
});
