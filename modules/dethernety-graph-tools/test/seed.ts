// Seeds a model, in the shape the unit tests' fake driver reads, into a real test database, as the platform stores
// one: (:Model)-[:CONTAINS]->(:SecurityBoundary), BELONGS_TO for nesting and membership, (:Component)-[:FLOWS]->
// (:DataFlow)-[:FLOWS]->(:Component), HANDLES to :Data, IS_INSTANCE_OF to classes with the Hidden Edge facts on the
// relationship, REPRESENTS_MODEL to the represented :Model, HAS_EXPOSURE to :Exposure. Batched with UNWIND, so the
// read-cap models seed in a few statements.
import type { Driver } from 'neo4j-driver';
import type { FakeModel } from '../__tests__/fake-driver';
import { TEST_ENGINE } from './memgraph-container';

const INDEXED = ['Model', 'SecurityBoundary', 'Component', 'DataFlow', 'Data', 'ComponentClass', 'DataFlowClass'];

/** The id indexes the platform creates at startup, so the plans the read gets are the platform's. */
export async function ensureIndexes(driver: Driver): Promise<void> {
  for (const label of INDEXED) {
    const session = driver.session();
    try {
      await session.run(
        TEST_ENGINE === 'neo4j' ? `CREATE INDEX idx_${label}_id IF NOT EXISTS FOR (n:${label}) ON (n.id)` : `CREATE INDEX ON :${label}(id)`,
      );
    } catch (err) {
      // Memgraph has no IF NOT EXISTS: an existing index is the state wanted.
      if (!/already exists|equivalent/i.test(String((err as Error).message))) throw err;
    } finally {
      await session.close();
    }
  }
  // Neo4j builds an index in the background; the plans and the seeding want it online.
  if (TEST_ENGINE === 'neo4j') await runCypher(driver, 'CALL db.awaitIndexes(300)');
}

export async function runCypher(driver: Driver, cypher: string, params: Record<string, unknown> = {}) {
  const session = driver.session();
  try {
    return await session.run(cypher, params);
  } finally {
    await session.close();
  }
}

const BATCH = 1000;

async function batched(driver: Driver, cypher: string, rows: unknown[], params: Record<string, unknown> = {}) {
  for (let i = 0; i < rows.length; i += BATCH) await runCypher(driver, cypher, { ...params, rows: rows.slice(i, i + BATCH) });
}

/**
 * Seed `m`, a model in the unit tests' shape: every flow endpoint is one of its components. Fixtures of other shapes
 * (endpoints that are not components, links into other models) are seeded statement by statement in read.e2e.spec.ts.
 */
export async function seedModel(driver: Driver, m: FakeModel): Promise<void> {
  await runCypher(driver, 'MERGE (:Model {id: $id})', { id: m.id });
  await batched(driver, 'UNWIND $rows AS r CREATE (b:SecurityBoundary {id: r.id}) SET b.name = r.name', m.boundaries.map((b) => ({ id: b.id, name: b.name ?? null })));
  await batched(driver, 'UNWIND $rows AS id MATCH (m:Model {id: $model}), (b:SecurityBoundary {id: id}) CREATE (m)-[:CONTAINS]->(b)', m.roots, { model: m.id });
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (b:SecurityBoundary {id: r[0]}), (p:SecurityBoundary {id: r[1]}) CREATE (b)-[:BELONGS_TO]->(p)',
    m.boundaries.flatMap((b) => (b.parents ?? []).map((p) => [b.id, p])),
  );
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (b:SecurityBoundary {id: r[0]}) MERGE (rm:Model {id: r[1]}) CREATE (b)-[:REPRESENTS_MODEL]->(rm)',
    m.boundaries.flatMap((b) => (b.represented ?? []).map((x) => [b.id, x])),
  );
  await batched(
    driver,
    'UNWIND $rows AS r CREATE (c:Component {id: r.id}) SET c.name = r.name, c.type = r.type, c.crownJewel = r.crownJewel',
    m.components.map((c) => ({ id: c.id, name: c.name ?? null, type: c.type ?? null, crownJewel: c.crownJewel ?? null })),
  );
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (c:Component {id: r[0]}), (p:SecurityBoundary {id: r[1]}) CREATE (c)-[:BELONGS_TO]->(p)',
    m.components.flatMap((c) => c.parents.map((p) => [c.id, p])),
  );
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (c:Component {id: r[0]}) MERGE (k:ComponentClass {id: r[1]}) SET k.name = r[2] CREATE (c)-[:IS_INSTANCE_OF]->(k)',
    m.components.flatMap((c) => (c.classes ?? []).map(([id, name]) => [c.id, id, name])),
  );
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (c:Component {id: r[0]}) MERGE (rm:Model {id: r[1]}) CREATE (c)-[:REPRESENTS_MODEL]->(rm)',
    m.components.flatMap((c) => (c.represented ?? []).map((x) => [c.id, x])),
  );
  await batched(
    driver,
    "UNWIND $rows AS r MATCH (c:Component {id: r[0]}) UNWIND range(1, toInteger(r[1])) AS i CREATE (c)-[:HAS_EXPOSURE]->(:Exposure {id: r[0] + '-x' + toString(i)})",
    m.components.filter((c) => (c.exposures ?? 0) > 0).map((c) => [c.id, c.exposures]),
  );
  await batched(driver, 'UNWIND $rows AS r CREATE (f:DataFlow {id: r.id}) SET f.name = r.name', m.flows.map((f) => ({ id: f.id, name: f.name ?? null })));
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (c:Component {id: r[1]}), (f:DataFlow {id: r[0]}) CREATE (c)-[:FLOWS]->(f)',
    m.flows.flatMap((f) => f.sources.map((x) => [f.id, x])),
  );
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (f:DataFlow {id: r[0]}), (c:Component {id: r[1]}) CREATE (f)-[:FLOWS]->(c)',
    m.flows.flatMap((f) => f.targets.map((x) => [f.id, x])),
  );
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (f:DataFlow {id: r[0]}) MERGE (d:Data {id: r[1]}) SET d.sensitivity = r[2] CREATE (f)-[:HANDLES]->(d)',
    m.flows.flatMap((f) => (f.data ?? []).map(([id, s]) => [f.id, id, s])),
  );
  await batched(
    driver,
    'UNWIND $rows AS r MATCH (f:DataFlow {id: r.flow}) MERGE (k:DataFlowClass {id: r.id}) SET k.category = r.category ' +
      'CREATE (f)-[i:IS_INSTANCE_OF]->(k) SET i.hidden_edge_kind = r.kind, i.tier = r.tier, i.granted_privilege = r.priv, ' +
      'i.proposed_by = r.by, i.technique_ids = r.techniques, i.source_exposure_ids = r.sources',
    m.flows.flatMap((f) =>
      (f.classes ?? []).map(([id, category, kind, tier, priv, by, techniques, sources]) => ({ flow: f.id, id, category, kind, tier, priv, by, techniques, sources })),
    ),
  );
}
