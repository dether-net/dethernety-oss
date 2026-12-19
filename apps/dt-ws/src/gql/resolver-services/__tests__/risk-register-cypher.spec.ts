import { RISK_ANCHOR_LABELS } from '@dethernety/dt-module';
import { aggregationKeyViolations } from '@dethernety/dt-module/cypher-lint';
import * as statements from '../shared/risk-register/cypher';
import { anchorLinkStatement, anchorRoutes, sweepOrphanRisksStatement } from '../shared/risk-register/cypher';

/** The register's statements: anchors proven inside the risk's model, and every statement lint-clean on Neo4j. */

const ROOT = '-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(m)';

describe('anchor link statements', () => {
  it('exist for every anchor label, and for no other', () => {
    for (const label of RISK_ANCHOR_LABELS) expect(() => anchorLinkStatement(label)).not.toThrow();
    for (const bad of ['Control', 'Component) DETACH DELETE (x', '', 'component']) {
      expect(() => anchorLinkStatement(bad)).toThrow(/not an anchor label/);
    }
  });

  it('each label carries its routes, every one ending at the bound model', () => {
    expect(anchorRoutes('SecurityBoundary')).toEqual([`(a)${ROOT}`]);
    expect(anchorRoutes('Component')).toEqual([`(a)-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`]);
    expect(anchorRoutes('DataFlow')).toEqual([`(a)-[:FLOWS]-(:Component)-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`]);
    expect(anchorRoutes('Data')).toEqual([
      '(a)<-[:CONTAINS]-(m)',
      `(a)<-[:HANDLES]-(:SecurityBoundary)${ROOT}`,
      `(a)<-[:HANDLES]-(:Component)-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`,
      `(a)<-[:HANDLES]-(:DataFlow)-[:FLOWS]-(:Component)-[:BELONGS_TO]->(:SecurityBoundary)${ROOT}`,
    ]);
    const exposure = anchorRoutes('Exposure');
    expect(exposure).toHaveLength(8);
    expect(exposure[0]).toBe('(a)<-[:HAS_EXPOSURE]-(m)');
    for (const kind of ['SecurityBoundary', 'Component', 'DataFlow', 'Data']) {
      expect(exposure.some((r) => r.startsWith(`(a)<-[:HAS_EXPOSURE]-(:${kind})`))).toBe(true);
    }
    for (const label of ['SecurityBoundary', 'Component', 'DataFlow', 'Data', 'Exposure']) {
      for (const route of anchorRoutes(label)) expect(route.endsWith('(m)')).toBe(true);
    }
  });

  it('match the anchor by label and id, count each route in its own stage, and link only when one is found', () => {
    const data = anchorLinkStatement('Data');
    expect(data).toContain('MATCH (m:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})');
    expect(data).toContain('MATCH (a:Data {id: anchorId})');
    for (let i = 0; i < 4; i++) expect(data).toContain(`OPTIONAL MATCH p${i} = `);
    expect(data).toContain('WITH m, r, a, n0, n1, n2, count(p3) AS n3');
    expect(data).toContain('WITH r, a WHERE n0 + n1 + n2 + n3 > 0');
    expect(data).toContain('MERGE (r)-[e:EVIDENCED_BY {evidenceKey: $evidenceKey}]->(a)');
    expect(data).toContain('ON CREATE SET e += $props');
    expect(anchorLinkStatement('Exposure')).toContain('count(p7) AS n7');
  });

  it('a Model anchor is only the risk’s own model', () => {
    const model = anchorLinkStatement('Model');
    expect(model).toContain('WITH m, r, anchorId WHERE m.id = anchorId');
    expect(model).toContain('->(m)');
    expect(model).not.toContain('MATCH (a:Model');
  });
});

describe('every register statement', () => {
  const all = [
    ...Object.values(statements).filter((v): v is string => typeof v === 'string'),
    statements.guardedWriteStatement(true),
    statements.guardedWriteStatement(false),
    sweepOrphanRisksStatement(true),
    sweepOrphanRisksStatement(false),
    ...RISK_ANCHOR_LABELS.map((label) => anchorLinkStatement(label)),
  ];

  it('has no aggregating column reading a variable its clause does not project', () => {
    expect(all.length).toBeGreaterThan(15);
    for (const cypher of all) expect(aggregationKeyViolations(cypher)).toEqual([]);
  });

  it('starts every mutation from the risk through its model', () => {
    for (const cypher of [statements.LOCK_RISK, statements.UNLINK, statements.DELETE_RISK, statements.guardedWriteStatement(false)]) {
      expect(cypher).toMatch(/MATCH \((m)?:Model\)-\[:HAS_RISK\]->\(r:AnalyzedRisk \{riskId: \$riskId\}\)/);
    }
  });

  it('the two cross-model statements differ only in where they start, and cap the risks before expanding evidence', () => {
    const byModels = statements.RISK_REGISTER_ALL_BY_MODELS;
    const all = statements.RISK_REGISTER_ALL;
    expect(byModels).toContain('UNWIND $modelIds AS modelId\nMATCH (m:Model {id: modelId})-[:HAS_RISK]->(r:AnalyzedRisk)');
    expect(all).not.toContain('$modelIds');
    const rest = (cypher: string) => cypher.slice(cypher.indexOf('WITH m, r ORDER BY'));
    expect(rest(byModels)).toBe(rest(all));
    expect(all.indexOf('LIMIT $limit')).toBeLessThan(all.indexOf('OPTIONAL MATCH (r)-[e:EVIDENCED_BY]->(a)'));
    // Only what the summary counts crosses the wire, never a module's values.
    expect(all).not.toContain('properties(e)');
  });

  it('the per-model read brings each edge’s anchor role and id, and an exposure’s disposition', () => {
    for (const part of ["anchor: CASE WHEN a:Model THEN 'model'", 'anchorId: a.id', 'dispositionKind:', 'dispositionedBy:', 'dispositionedAt:']) {
      expect(statements.READ_REGISTER).toContain(part);
    }
  });

  it('native reads find the element by id under each element label, and the exposure by its own index', () => {
    const element = statements.READ_NATIVE_ELEMENT.split('\nUNION ALL\n');
    expect(element).toEqual(
      ['SecurityBoundary', 'Component', 'DataFlow', 'Data'].map(
        (label) => `MATCH (n:${label} {id: $elementId}) RETURN '${label}' AS label, n.name AS name`,
      ),
    );
    expect(statements.READ_NATIVE_EXPOSURE).toContain('MATCH (x:Exposure {id: $exposureId})<-[:HAS_EXPOSURE]-(o)');
    expect(statements.READ_NATIVE_EXPOSURE).toContain('WHERE o.id = $elementId');
    // The owner's labels come back whole; the label is picked in TypeScript, not in the engine's label order.
    expect(statements.READ_NATIVE_EXPOSURE).toContain('labels(o) AS elementLabels');
    expect(statements.READ_NATIVE_EXPOSURE).not.toContain('[0]');
    expect(statements.EXPOSURE_OWNER_LABELS).toEqual(['Model', 'SecurityBoundary', 'Component', 'DataFlow', 'Data']);
  });

  it('the evidence-key cap counts the distinct keys of the risk other than the one being linked', () => {
    expect(statements.COUNT_OTHER_KEYS).toContain('MATCH (:Model)-[:HAS_RISK]->(r:AnalyzedRisk {riskId: $riskId})');
    expect(statements.COUNT_OTHER_KEYS).toContain('WHERE e.evidenceKey <> $evidenceKey');
    expect(statements.COUNT_OTHER_KEYS).toContain('count(DISTINCT e.evidenceKey) AS keys');
  });

  it('the sweep matches the same set in both modes and deletes only on apply', () => {
    expect(sweepOrphanRisksStatement(false)).not.toContain('DELETE');
    expect(sweepOrphanRisksStatement(true).replace('DETACH DELETE r', '')).toBe(sweepOrphanRisksStatement(false));
  });
});
