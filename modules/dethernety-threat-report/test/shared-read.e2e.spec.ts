// The report on dt-core's shared model read, against a real engine:
//   - a report run reads the model through the shared read, folds it by fixed rules and reports what it drops;
//   - a model over a read cap fails the run, and the previous report is kept;
//   - a malformed flow is dropped before zoning sees it, never resolved to an arbitrary end;
//   - the signatures the report's own statements gave before the shared read are the ones it gives now. The
//     pre-change statements are frozen here as that proof's oracle; the terms 2.6.0 adds are taken from the read.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Driver } from 'neo4j-driver';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { fingerprintOf, readStructure, scopeOf, structureSigs, type StructureSigs } from '../src/model-read';
import { reportModule } from './report-module';

// The structure and zoning statements as they were before the shared read, verbatim.
const LEGACY_STRUCTURE = `MATCH (m:Model {id: $modelId})
  OPTIONAL MATCH (m)-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(b:SecurityBoundary)
  WITH m, collect(DISTINCT b) AS bs
  OPTIONAL MATCH (m)-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(:SecurityBoundary)<-[:BELONGS_TO]-(c:Component)
  WITH m, bs, collect(DISTINCT c) AS cs
  OPTIONAL MATCH (m)-[:CONTAINS]->(d:Data)
  WITH m, bs, cs, collect(DISTINCT d) AS ds
  OPTIONAL MATCH (m)-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(:SecurityBoundary)<-[:BELONGS_TO]-(:Component)-[:FLOWS]-(df:DataFlow)
  WITH bs, cs, ds, collect(DISTINCT df) AS fs
  WITH [x IN bs | x.id] AS boundaryIds,
       [x IN cs | x.id] AS componentIds,
       [x IN ds | x.id] AS dataIds,
       [x IN ds | x.id + '|' + coalesce(x.sensitivity, '')] AS dataSigs,
       [x IN fs | x.id] AS dataFlowIds,
       bs + cs + ds + fs AS allEls
  UNWIND (CASE WHEN size(allEls) = 0 THEN [null] ELSE allEls END) AS el
  WITH boundaryIds, componentIds, dataIds, dataSigs, dataFlowIds, el WHERE el IS NOT NULL
  OPTIONAL MATCH (el)-[:HAS_EXPOSURE]->(ex:Exposure)
  OPTIONAL MATCH (el)-[:HANDLES]->(hd:Data)
  WITH boundaryIds, componentIds, dataIds, dataSigs, dataFlowIds,
       collect(DISTINCT ex.id + '|' + coalesce(ex.dispositionKind, '') + '|' + coalesce(toString(ex.dispositionStale), '')) AS exposureSigs,
       collect(DISTINCT el.id + '|' + hd.id) AS handlesSigs
  RETURN boundaryIds, componentIds, dataIds, dataSigs, dataFlowIds, exposureSigs, handlesSigs`;

const LEGACY_ZONING = `MATCH (m:Model {id: $modelId})
  OPTIONAL MATCH (m)-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(b:SecurityBoundary)
  OPTIONAL MATCH (b)-[:BELONGS_TO]->(bp:SecurityBoundary)
  WITH m, collect(DISTINCT { id: b.id, zone: coalesce(b.zone, ''), planes: coalesce(b.planes, []), domains: coalesce(b.domains, []), parent: coalesce(bp.id, '') }) AS bZoning
  OPTIONAL MATCH (m)-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(cb:SecurityBoundary)<-[:BELONGS_TO]-(c:Component)
  OPTIONAL MATCH (c)-[:IS_INSTANCE_OF]->(ccls)
  WITH m, bZoning, collect(DISTINCT c.id + '|' + coalesce(toString(c.crownJewel), '') + '<' + cb.id + '|' +
       CASE WHEN ccls IS NULL THEN '~' + coalesce(c.name, '') + '|' + coalesce(c.type, '') ELSE ccls.id END) AS cjSigs
  OPTIONAL MATCH (m)-[:CONTAINS]->(d:Data)
  WITH m, bZoning, cjSigs, collect(DISTINCT { id: d.id, flags: coalesce(d.regulatoryFlags, []) }) AS dRegs
  OPTIONAL MATCH (m)-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(bc:SecurityBoundary)-[co:CONDUIT]->(peer:SecurityBoundary)
  WITH m, bZoning, cjSigs, dRegs, collect(DISTINCT bc.id + '>' + peer.id + '|' + coalesce(co.justification, '')) AS conduitSigs
  OPTIONAL MATCH (m)-[:CONTAINS]->(:SecurityBoundary)<-[:BELONGS_TO*0..50]-(:SecurityBoundary)<-[:BELONGS_TO]-(:Component)-[:FLOWS]-(df:DataFlow)
  WITH bZoning, cjSigs, dRegs, conduitSigs, collect(DISTINCT df) AS fs
  UNWIND (CASE WHEN size(fs) = 0 THEN [null] ELSE fs END) AS df
  OPTIONAL MATCH (s:Component)-[:FLOWS]->(df)
  WITH bZoning, cjSigs, dRegs, conduitSigs, df, collect(DISTINCT s.id) AS srcIds
  OPTIONAL MATCH (df)-[:FLOWS]->(t:Component)
  WITH bZoning, cjSigs, dRegs, conduitSigs, df, srcIds, collect(DISTINCT t.id) AS tgtIds
  WITH bZoning, cjSigs, dRegs, conduitSigs,
       collect(CASE WHEN df IS NULL THEN NULL ELSE df.id + '|' + coalesce(head(srcIds), '') + '>' + coalesce(head(tgtIds), '') END) AS flowSigsRaw
  RETURN bZoning, cjSigs, dRegs, conduitSigs, [x IN flowSigsRaw WHERE x IS NOT NULL] AS flowSigs`;

// Every input the fingerprint folds in, each element with one class and every flow with one source and one target, so
// the frozen statements' head() picks are determined. No element declares who runs it, so the op key stays out.
const SEED = `
  CREATE (m:Model {id: 'm', name: 'Shop'})
  CREATE (:Analysis {id: 'an'})
  CREATE (edge:SecurityBoundary {id: 'edge', name: 'Edge', zone: 'DMZ', planes: ['DATA'], domains: ['shop']})
  CREATE (core:SecurityBoundary {id: 'core', name: 'Core', zone: 'INTERNAL'})
  CREATE (vault:SecurityBoundary {id: 'vault', name: 'Vault'})
  CREATE (m)-[:CONTAINS]->(edge)
  CREATE (core)-[:BELONGS_TO]->(edge)
  CREATE (vault)-[:BELONGS_TO]->(core)
  CREATE (edge)-[:CONDUIT {justification: 'checkout'}]->(core)
  CREATE (user:Component {id: 'user', name: 'Shopper', type: 'EXTERNAL_ENTITY'})
  CREATE (web:Component {id: 'web', name: 'Web', type: 'PROCESS'})
  CREATE (db:Component {id: 'db', name: 'Orders DB', type: 'STORE', crownJewel: true})
  CREATE (user)-[:BELONGS_TO]->(edge)
  CREATE (web)-[:BELONGS_TO]->(core)
  CREATE (db)-[:BELONGS_TO]->(vault)
  CREATE (kweb:ComponentClass {id: 'k-web', name: 'Web Server'})
  CREATE (web)-[:IS_INSTANCE_OF]->(kweb)
  CREATE (f1:DataFlow {id: 'f1', name: 'Browse'})
  CREATE (f2:DataFlow {id: 'f2', name: 'Store order'})
  CREATE (user)-[:FLOWS]->(f1)-[:FLOWS]->(web)
  CREATE (web)-[:FLOWS]->(f2)-[:FLOWS]->(db)
  CREATE (card:Data {id: 'card', name: 'Card', sensitivity: 'RESTRICTED', regulatoryFlags: ['PCI']})
  CREATE (note:Data {id: 'note', name: 'Note'})
  CREATE (m)-[:CONTAINS]->(card)
  CREATE (m)-[:CONTAINS]->(note)
  CREATE (f2)-[:HANDLES]->(card)
  CREATE (db)-[:HANDLES]->(card)
  CREATE (e1:Exposure {id: 'e1', name: 'SQLi', dispositionKind: 'AFFIRMED', dispositionStale: false})
  CREATE (e2:Exposure {id: 'e2', name: 'Open port'})
  CREATE (db)-[:HAS_EXPOSURE]->(e1)
  CREATE (edge)-[:HAS_EXPOSURE]->(e2)
`;

let mg: MemgraphHandle;
let driver: Driver;

const run = async (cypher: string, params: Record<string, unknown> = {}) => {
  const session = driver.session();
  try {
    return await session.run(cypher, params);
  } finally {
    await session.close();
  }
};

const storedDoc = async () => {
  const raw = (await run(`MATCH (a:Analysis {id: 'an'}) RETURN a.threatReportDoc AS doc`)).records[0].get('doc');
  return raw ? JSON.parse(raw) : null;
};

/** The terms 2.6.0 adds, as the report reads them: the pre-change statements have no oracle for them. */
async function addedTerms(report: any, modelId: string): Promise<Pick<StructureSigs, 'controlSigs' | 'exposureScoreSigs' | 'componentTypeSigs' | 'flowClassSigs' | 'representsSigs'>> {
  let s: StructureSigs | undefined;
  await report.inReadTransaction(async (r: any, gr: any) => {
    const rows = await gr.readGraphRows(r, modelId);
    s = structureSigs(rows, await readStructure(r, modelId, scopeOf(rows)));
  });
  const { controlSigs, exposureScoreSigs, componentTypeSigs, flowClassSigs, representsSigs } = s!;
  return { controlSigs, exposureScoreSigs, componentTypeSigs, flowClassSigs, representsSigs };
}

/** The fingerprint over the pre-change statements' signatures, with the terms 2.6.0 adds. */
async function legacyFingerprint(report: any, modelId: string): Promise<string> {
  const s = (await run(LEGACY_STRUCTURE, { modelId })).records[0];
  const z = (await run(LEGACY_ZONING, { modelId })).records[0];
  return fingerprintOf({
    ...(await addedTerms(report, modelId)),
    boundaryIds: s.get('boundaryIds'),
    componentIds: s.get('componentIds'),
    dataIds: s.get('dataIds'),
    dataSigs: s.get('dataSigs'),
    dataFlowIds: s.get('dataFlowIds'),
    exposureSigs: s.get('exposureSigs'),
    handlesSigs: s.get('handlesSigs'),
    bZoning: z.get('bZoning'),
    cjSigs: z.get('cjSigs'),
    dRegs: z.get('dRegs'),
    conduitSigs: z.get('conduitSigs'),
    flowEndpointSigs: z.get('flowSigs'),
    operationSigs: [],
  });
}

beforeAll(async () => {
  mg = await startMemgraph();
  driver = mg.driver;
}, 200_000);

afterAll(async () => {
  await mg?.stop();
});

beforeEach(async () => {
  await clearGraph(driver);
  await run(SEED);
});

describe('the report on the shared model read', () => {
  it('signs an unchanged model as the pre-change statements did, with the terms 2.6.0 adds', async () => {
    const report = reportModule(driver) as any;
    const legacy = await legacyFingerprint(report, 'm');
    expect((await report.computeStructure('m')).fingerprint).toBe(legacy);
    await report.runAnalysis('an', 'x', 'm', {});
    expect((await storedDoc()).fingerprint).toBe(legacy);
  });

  it('reads the model through the shared read, with its read gaps, in a report run', async () => {
    // a second parent for the vault, and a flow with two targets
    await run(`MATCH (v:SecurityBoundary {id: 'vault'}), (e:SecurityBoundary {id: 'edge'}) CREATE (v)-[:BELONGS_TO]->(e)`);
    await run(`MATCH (u:Component {id: 'user'}), (w:Component {id: 'web'}), (d:Component {id: 'db'})
               CREATE (u)-[:FLOWS]->(fan:DataFlow {id: 'fan', name: 'Fan'})
               CREATE (fan)-[:FLOWS]->(w) CREATE (fan)-[:FLOWS]->(d)`);
    const report = reportModule(driver) as any;
    await report.runAnalysis('an', 'x', 'm', {});
    const doc = await storedDoc();
    const g = doc.modelGraph;
    expect(g.components.map((c: any) => c.id)).toEqual(['db', 'user', 'web']);
    expect(g.flows.map((f: any) => f.id)).toEqual(['f1', 'f2']);
    expect(g.readGaps).toEqual({ droppedFlows: 1, droppedElements: 0, boundaryDepthCut: 0, multiParent: ['vault'] });
    // the vault keeps the parent at the shallowest level of the walk: the root, not the nested core
    expect(g.boundaries.find((b: any) => b.id === 'vault').parentBoundaryId).toBe('edge');
    expect(g.components.find((c: any) => c.id === 'user').type).toBe('external_entity');
    expect(g.flows.find((f: any) => f.id === 'f2').sensitivities).toEqual(['RESTRICTED']);
    // the dropped flow is still in the ledger; zoning ran over the graph without it
    expect(doc.ledger.map((e: any) => e.id)).toContain('fan');
    expect(Object.keys(doc.zoning.effectiveZones).sort()).toEqual(['core', 'edge', 'vault']);
    expect(JSON.stringify(doc.zoning)).not.toContain('"fan"');
    expect(doc.operation.state).toBe('resolved');
  });

  it('keeps every Hidden Edge fact, sub-technique ids included', async () => {
    await run(`MATCH (w:Component {id: 'web'}), (d:Component {id: 'db'})
               CREATE (w)-[:FLOWS]->(h:DataFlow {id: 'h1', name: 'Reused credential'})-[:FLOWS]->(d)
               CREATE (k:DataFlowClass {id: 'he-cred', name: 'Hidden Edge: Credential Reuse', category: 'Hidden Edge'})
               CREATE (h)-[:IS_INSTANCE_OF {hidden_edge_kind: 'credential-reuse', tier: 'high', granted_privilege: 'admin',
                 proposed_by: 'rule', technique_ids: ['T1078', 'T1021.001'], source_exposure_ids: ['e1']}]->(k)`);
    const report = reportModule(driver) as any;
    await report.runAnalysis('an', 'x', 'm', {});
    const h1 = (await storedDoc()).modelGraph.flows.find((f: any) => f.id === 'h1');
    expect(h1.hiddenEdge).toEqual({
      kind: 'credential-reuse', tier: 'high', grantedPrivilege: 'admin', proposedBy: 'rule',
      techniqueIds: ['T1078', 'T1021.001'], sourceExposureIds: ['e1'],
    });
    expect(h1.className).toBe('Hidden Edge: Credential Reuse');
  });

  it('fails a model over a read cap, naming it, and keeps the previous report', async () => {
    const report = reportModule(driver) as any;
    await report.runAnalysis('an', 'x', 'm', {});
    const before = await storedDoc();
    await run(`MATCH (core:SecurityBoundary {id: 'core'})
               UNWIND range(1, 5001) AS i
               CREATE (:Component {id: 'bulk-' + toString(i), name: 'Bulk'})-[:BELONGS_TO]->(core)`);
    await expect(report.runAnalysis('an', 'x', 'm', {})).rejects.toThrow('it has more components than the report reads');
    expect(await storedDoc()).toEqual(before);
    // and the stored report reads stale, never fresh, against the model it can no longer be generated from
    expect((await report.computeStructure('m')).fingerprint).toBe('model-too-large');
  });
});
