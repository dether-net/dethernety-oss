/**
 * Neo4j 5 refuses an aggregating column that reads a variable its clause does not project as a key
 * (`WITH bs + collect(x) AS els`); Memgraph runs it. The lint checks every Cypher string in the
 * module's sources and in its e2e suites, which copy the module's statements. The per-site test pins
 * the ledger's clauses: findings and controls are two reads, each collected in one WITH keyed by the element.
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  aggregationKeyViolations,
  aggregationKeyViolationsInFiles,
  cypherLintFiles,
  cypherProjections,
  cypherStringsInSource,
  formatAggregationKeyViolation,
} from '@dethernety/dt-module/cypher-lint';
import { REPORT_READS } from '../model-read';

const MODULE = path.resolve(__dirname, '../..');
const isUnitTest = (file: string) => /\.test\.ts$/.test(file) || file.includes(`${path.sep}__tests__${path.sep}`);
const files = [
  ...cypherLintFiles(path.join(MODULE, 'src')).filter((f) => f.endsWith('.ts') && !isUnitTest(f)),
  ...cypherLintFiles(path.join(MODULE, 'test')).filter((f) => f.endsWith('.ts')),
];

describe('Cypher aggregation keys — lint over the threat-report module', () => {
  it('reads the module source and its e2e copies (a lint that reads nothing passes everything)', () => {
    const strings = files.flatMap((f) => cypherStringsInSource(fs.readFileSync(f, 'utf8')));
    expect(strings.length).toBeGreaterThan(5);
    expect(files.map((f) => path.relative(MODULE, f))).toContain(path.join('test', 'compute-ledger.e2e.spec.ts'));
  });

  it('finds no aggregating column that reads a variable its clause does not project', () => {
    const found = aggregationKeyViolationsInFiles(files).map((v) => formatAggregationKeyViolation(v, MODULE));
    expect(found).toEqual([]);
  });
});

describe('Cypher aggregation keys — the ledger statements', () => {
  const { ledger, ledgerControls } = REPORT_READS;

  it('collects the findings and the controls in two reads, each in one WITH keyed by the element alone', () => {
    for (const [text, column, other] of [[ledger, 'exs', 'ctrl'], [ledgerControls, 'ctrls', 'ex']] as const) {
      const branches = text.split('UNION ALL');
      expect(branches).toHaveLength(4);
      for (const branch of branches) {
        const columns = cypherProjections(branch).map((p) => p.columns);
        expect(columns).toContainEqual(['el', expect.stringContaining(` AS ${column}`)]);
        // one OPTIONAL MATCH per read: exposures are never multiplied by controls before the DISTINCT
        expect(branch.match(/OPTIONAL MATCH/g)).toHaveLength(1);
        expect(branch).not.toMatch(new RegExp(`\\(${other}:`));
      }
      expect(aggregationKeyViolations(text)).toEqual([]);
    }
  });

  it('builds no map in the query and walks no variable-length path: the tuples are indexed in TS', () => {
    const MAP_PROJECTION = /collect\(\s*(DISTINCT\s+)?\{|\|\s*\{|RETURN[^\n]*\{/;
    // the check sees the old shape
    expect('RETURN collect({ id: el.id, findings: [t IN exs | { id: t[0] }] }) AS ledger').toMatch(MAP_PROJECTION);
    for (const text of [ledger, ledgerControls]) {
      expect(text).not.toMatch(MAP_PROJECTION);
      expect(text).not.toMatch(/\[:[A-Z_]+\*/);
    }
  });
});

describe('the report reads', () => {
  it('none walks a variable-length path; every model-wide list is keyed by the shared read ids or capped', () => {
    for (const [name, text] of Object.entries(REPORT_READS)) {
      expect(text, name).not.toMatch(/\[:[A-Z_]+\*/);
      expect(text, name).not.toMatch(/head\(/);
    }
    expect(REPORT_READS.dataNodes).toMatch(/LIMIT \d+/);
  });
});
