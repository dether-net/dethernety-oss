// The issue list against a real database (Memgraph or Neo4j, DT_TEST_ENGINE): its order, its cap with several links per
// issue, and the plans of the service's statements on the indexes the platform creates.
//
// DT_TEST_ISSUE_LIST_TIMING=1 also times the list with 2,000 issues of 10 links each and prints the time and the size
// of the answer.

import neo4j, { Driver } from 'neo4j-driver';
import { DatabaseService } from '../../src/database/database.service';
import * as cypher from '../../src/gql/resolver-services/shared/issues/cypher';
import { IssueStore } from '../../src/gql/resolver-services/shared/issues/store';
import { startMemgraph, clearGraph, MemgraphHandle } from './memgraph-container';
import { IssueHarness, bootstrapIndexes, issueHarness, seedTargets } from './issue-harness';
import { quietLogger, run } from './risk-register-harness';
import { TEST_ENGINE } from './test-engine';

jest.setTimeout(300_000);

let mg: MemgraphHandle;
let driver: Driver;
let database: DatabaseService;
let h: IssueHarness;

beforeAll(async () => {
  quietLogger();
  mg = await startMemgraph();
  driver = mg.driver;
  database = await bootstrapIndexes(driver, mg.uri);
}, 180_000);

afterAll(async () => {
  jest.restoreAllMocks();
  await database?.onModuleDestroy();
  await mg?.stop();
});

beforeEach(async () => {
  await clearGraph(driver);
  await seedTargets(driver);
  h = issueHarness(driver);
});

describe('the list', () => {
  const ids: string[] = [];

  beforeEach(async () => {
    ids.length = 0;
    // Every issue reaches m1 through several links, so its row would repeat if it were not taken once.
    for (let i = 0; i < 4; i++) ids.push(await h.create({ name: `issue ${i}`, targetIds: ['c_api', 'c_db', 'x_tls', 'd_shared'] }));
    await h.mutate('issueSetStatus', { id: ids[3], expectedRev: 0, status: 'closed', closeReason: 'fixed' });
    for (const [i, id] of ids.entries()) {
      await run(driver, 'MATCH (i:Issue {id: $id}) SET i.updatedAt = $at', { id, at: `2026-12-0${i + 1}T00:00:00.000Z` });
    }
  });

  it.each([['every model', undefined], ['one model', 'm1']])('%s: unfinished first, then the last changed, each issue once with all its links', async (_name, modelId) => {
    const { issues, truncated, limit } = await h.list(modelId);
    expect(issues.map((i) => i.id)).toEqual([ids[2], ids[1], ids[0], ids[3]]);
    expect(issues.map((i) => i.links.length)).toEqual([4, 4, 4, 4]);
    expect({ truncated, limit }).toEqual({ truncated: false, limit: 2000 });
  });

  it.each([['every model', null], ['one model', 'm1']])('%s: capped by issues, not by their links, and by links in all, never within an issue', async (_name, modelId) => {
    const read = async (listLimit: number, listLinkLimit?: number) => {
      const session = driver.session();
      try {
        return await new IssueStore({ listLimit, listLinkLimit }).list(session as any, modelId);
      } finally {
        await session.close();
      }
    };
    const capped = await read(3);
    expect(capped.issues.map((i) => i.id)).toEqual([ids[2], ids[1], ids[0]]);
    expect(capped.issues.map((i) => i.links.length)).toEqual([4, 4, 4]);
    expect(capped).toMatchObject({ truncated: true, limit: 3 });
    expect((await read(4)).truncated).toBe(false);
    // Four links on each of the four issues: 15 hold three whole issues, 16 all of them.
    const short = await read(4, 15);
    expect(short.issues.map((i) => [i.id, i.links.length])).toEqual([ids[2], ids[1], ids[0]].map((id) => [id, 4]));
    expect(short).toMatchObject({ truncated: true, limit: 4 });
    expect(await read(4, 16)).toMatchObject({ issues: { length: 4 }, truncated: false });
  });

  it('an unknown model has none', async () => {
    expect((await h.list('nope')).issues).toEqual([]);
  });
});

/** The operators of a plan with their details: Neo4j's summary plan, or Memgraph's QUERY PLAN rows. */
async function planOf(statement: string, params: Record<string, unknown>): Promise<string[]> {
  const session = driver.session();
  try {
    const result = await session.run(`EXPLAIN ${statement}`, params);
    if (TEST_ENGINE === 'memgraph') return result.records.map((r) => String(r.get('QUERY PLAN')));
    const lines: string[] = [];
    const walk = (plan: any): void => {
      if (!plan) return;
      lines.push(`${plan.operatorType} ${String(plan.arguments?.Details ?? '')}`);
      for (const child of plan.children ?? []) walk(child);
    };
    walk(result.summary.plan);
    return lines;
  } finally {
    await session.close();
  }
}

describe('the plans', () => {
  const byIndex = TEST_ENGINE === 'memgraph' ? /ScanAllByLabelPropert/ : /IndexSeek|IndexScan/;
  const scan = TEST_ENGINE === 'memgraph' ? /ScanAll(ByLabel)? \(/ : /AllNodesScan|NodeByLabelScan/;
  const stamp = { actor: 'a', iso: 'now' };
  const limit = neo4j.int(2001);
  const kinds = Object.entries(cypher.TARGET_LABELS);

  const STATEMENTS: [string, string, Record<string, unknown>, string[]][] = [
    ['LIST_ISSUES', cypher.LIST_ISSUES, { limit }, ['Issue']],
    ['LIST_MODEL_ISSUES', cypher.LIST_MODEL_ISSUES, { modelId: 'm1', limit }, ['Model']],
    ['READ_ISSUES', cypher.READ_ISSUES, { ids: ['i'] }, ['Issue']],
    ['READ_ENTRIES', cypher.READ_ENTRIES, { id: 'i', limit }, ['Issue']],
    ['READ_DUPLICATES', cypher.READ_DUPLICATES, { id: 'i' }, ['Issue']],
    ['FIND_TARGETS', cypher.FIND_TARGETS, { ids: ['a'] }, kinds.map(([, { label }]) => label)],
    ['LOCK_MODELS', cypher.LOCK_MODELS, { ids: ['a'] }, ['Model']],
    ['LOCK_ISSUES', cypher.LOCK_ISSUES, { ids: ['a'] }, ['Issue']],
    ['CREATE_ISSUE', cypher.CREATE_ISSUE, { id: 'i', classId: 'ic', fields: {}, ...stamp }, ['IssueClass']],
    ['READ_FIELDS', cypher.READ_FIELDS, { ids: ['i'] }, ['Issue']],
    ['WRITE_FIELDS', cypher.WRITE_FIELDS, { ids: ['i'], fields: {}, ...stamp }, ['Issue']],
    ['TOUCH', cypher.TOUCH, { id: 'i', ...stamp }, ['Issue']],
    ['READ_SURVIVORS', cypher.READ_SURVIVORS, { ids: ['i'] }, ['Issue']],
    ['REMOVE_DUPLICATE_OF', cypher.REMOVE_DUPLICATE_OF, { ids: ['i'] }, ['Issue']],
    ['ADD_DUPLICATE_OF', cypher.ADD_DUPLICATE_OF, { ids: ['i'], survivorId: 's' }, ['Issue']],
    ['READ_ISSUE_LINKS', cypher.READ_ISSUE_LINKS, { ids: ['i'] }, ['Issue']],
    ['COPY_LINKS', cypher.COPY_LINKS, { id: 'i', copies: [] }, ['Issue', 'IssueLink']],
    ['COPY_LINK_TARGETS', cypher.COPY_LINK_TARGETS, { copies: [] }, ['IssueLink']],
    ['READ_MODEL_ISSUES', cypher.READ_MODEL_ISSUES, { modelId: 'm1' }, ['Model']],
    ['READ_ISSUES_IN_NO_OTHER_MODEL', cypher.READ_ISSUES_IN_NO_OTHER_MODEL, { modelId: 'm1' }, ['Model']],
    ['READ_LIVE_TARGETS', cypher.READ_LIVE_TARGETS, { ids: ['i'] }, ['Issue']],
    ['READ_ISSUE_MODELS', cypher.READ_ISSUE_MODELS, { ids: ['i'] }, ['Issue']],
    ['COUNT_CLASS_ISSUE_PARTS', cypher.COUNT_CLASS_ISSUE_PARTS, { classId: 'ic' }, ['IssueClass']],
    ['DELETE_ISSUE_ENTRIES', cypher.DELETE_ISSUE_ENTRIES, { ids: ['i'] }, ['Issue']],
    ['DELETE_ISSUE_LINKS', cypher.DELETE_ISSUE_LINKS, { ids: ['i'] }, ['Issue']],
    ['DELETE_ISSUES', cypher.DELETE_ISSUES, { ids: ['i'] }, ['Issue']],
    ['READ_TARGET_IDS', cypher.READ_TARGET_IDS, { id: 'i' }, ['Issue']],
    ['LINK_MODELS', cypher.LINK_MODELS, { pairs: [] }, ['IssueLink', 'Model']],
    ['READ_LINK', cypher.READ_LINK, { id: 'i', linkId: 'l' }, ['IssueLink|Issue']],
    ['DELETE_LINK', cypher.DELETE_LINK, { id: 'i', linkId: 'l' }, ['IssueLink|Issue']],
    ['ADD_ENTRIES', cypher.ADD_ENTRIES, { rows: [] }, ['Issue']],
    ['COUNT_NOTES', cypher.COUNT_NOTES, { id: 'i' }, ['Issue']],
    ['READ_OWN_NOTE', cypher.READ_OWN_NOTE, { id: 'i', entryId: 'e', actor: 'a' }, ['IssueEntry|Issue']],
    ['UPDATE_OWN_NOTE', cypher.UPDATE_OWN_NOTE, { id: 'i', entryId: 'e', text: 't', ...stamp }, ['IssueEntry|Issue']],
    ['DELETE_OWN_NOTE', cypher.DELETE_OWN_NOTE, { id: 'i', entryId: 'e', actor: 'a' }, ['IssueEntry|Issue']],
    ...kinds.flatMap(([kind, { label }]): [string, string, Record<string, unknown>, string[]][] => {
      const owners = cypher.targetOwnersStatement(kind);
      const models = cypher.targetModelsStatement(kind);
      return [
        [`links to a ${kind}`, cypher.createLinksStatement(kind), { id: 'i', links: [] }, ['Issue', label]],
        ...(owners ? [[`owners of a ${kind}`, owners, { ids: ['a'] }, [label]] as [string, string, Record<string, unknown>, string[]]] : []),
        ...(models ? [[`models of a ${kind}`, models, { ids: ['a'] }, [label]] as [string, string, Record<string, unknown>, string[]]] : []),
      ];
    }),
  ];

  it.each(STATEMENTS)('%s starts from its indexes and scans no label', async (_name, statement, params, labels) => {
    const plan = await planOf(statement, params);
    const seeks = plan.filter((line) => byIndex.test(line));
    const missing = labels.filter((label) => !seeks.some((line) => new RegExp(`:(${label})\\b`).test(line)));
    expect({ missing, scans: plan.filter((line) => scan.test(line)), plan }).toEqual({ missing: [], scans: [], plan });
  });

  it('READ_CLASS_ISSUES starts from the class or from the instances it is given', async () => {
    const plan = await planOf(cypher.READ_CLASS_ISSUES, { classId: 'ic', instances: [neo4j.int(1)] });
    // Bottom up: the operators that read nodes to start from.
    const starts = plan.filter((line) => (TEST_ENGINE === 'memgraph' ? /ScanAll/ : /Seek|Scan/).test(line));
    const direct = TEST_ENGINE === 'memgraph' ? /ScanAllById|ScanAllByLabelPropert.*:IssueClass\b/ : /NodeByIdSeek|Index.*:IssueClass\b/;
    expect({ plan, starts: starts.length, others: starts.filter((line) => !direct.test(line)) }).toEqual({ plan, starts: 1, others: [] });
  });

  it.each([
    ['every model', cypher.LIST_ISSUES, { limit }],
    ['one model', cypher.LIST_MODEL_ISSUES, { modelId: 'm1', limit }],
  ])('%s: the issues are capped before their links are counted', async (_name, statement, params) => {
    const plan = await planOf(statement, params);
    const capAt = plan.findIndex((line) => (TEST_ENGINE === 'memgraph' ? /^\s*\*?\s*Limit\b/ : /^(Limit|Top|PartialTop)\b/).test(line));
    const expandAt = plan.findIndex((line) => line.includes('HAS_LINK'));
    // Top down: what runs on the capped rows is listed above the cap.
    expect({ plan, ok: capAt >= 0 && expandAt >= 0 && expandAt < capAt }).toMatchObject({ ok: true });
  });
});

(process.env.DT_TEST_ISSUE_LIST_TIMING ? describe : describe.skip)('the time of the list', () => {
  const ISSUES = 2000;
  const LINKS = 10;

  it(`${ISSUES} issues of ${LINKS} links each`, async () => {
    // 200 exposures on as many components of m1; each issue links to ten of them and carries two notes and typical texts.
    await run(
      driver,
      `MATCH (b:SecurityBoundary {id: 'b_inner'}) UNWIND range(0, 199) AS n
       CREATE (b)<-[:BELONGS_TO]-(:Component {id: 'pc' + toString(n), name: 'Component ' + toString(n)})
              -[:HAS_EXPOSURE]->(:Exposure {id: 'px' + toString(n), name: 'Exposure ' + toString(n), dispositionKind: CASE WHEN n % 4 = 0 THEN 'RISK_ACCEPTED' ELSE null END})`,
    );
    for (let from = 0; from < ISSUES; from += 200) {
      await run(
        driver,
        `MATCH (c:IssueClass {id: 'ic'}), (m:Model {id: 'm1'})
         UNWIND range($from, $from + 199) AS n
         CREATE (i:Issue {id: 'pi' + toString(n), name: 'Issue number ' + toString(n), description: $description, severity: 'high', status: 'open',
                          owner: 'Ann', attributes: '{"cveId":"CVE-2026-1234","cvssScore":7.5}', className: 'Vulnerability', rev: 0,
                          createdBy: 'a', createdAt: '2026-12-01T00:00:00.000Z', updatedBy: 'a', updatedAt: '2026-12-01T00:00:00.000Z'}),
                (i)-[:IS_INSTANCE_OF]->(c),
                (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'pe' + toString(n), kind: 'created'}),
                (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'pn' + toString(n), kind: 'note'}),
                (i)-[:HAS_ENTRY]->(:IssueEntry {id: 'pm' + toString(n), kind: 'note'})
         WITH i, m, n
         UNWIND range(0, $links - 1) AS k
         MATCH (x:Exposure {id: 'px' + toString((n * 7 + k) % 200)})
         CREATE (i)-[:HAS_LINK]->(l:IssueLink {id: 'pl' + toString(n) + '-' + toString(k), kind: 'exposure', targetId: x.id, name: x.name,
                  parentKind: 'component', parentId: 'pc', parentName: 'Component', linkedBy: 'a', linkedAt: '2026-12-01T00:00:00.000Z'})-[:LINKS_TO]->(x),
                (l)-[:IN_MODEL]->(m)`,
        { from: neo4j.int(from), links: neo4j.int(LINKS), description: 'd'.repeat(300) },
      );
    }
    for (const [name, modelId] of [['every model', undefined], ['one model', 'm1']] as const) {
      const times: number[] = [];
      let size = 0;
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        const answer = await h.list(modelId);
        times.push(Math.round(performance.now() - start));
        expect(answer.issues).toHaveLength(ISSUES);
        expect(answer.issues.every((issue) => issue.links.length === LINKS && issue.noteCount === 2)).toBe(true);
        size = Buffer.byteLength(JSON.stringify(answer));
      }
      process.stdout.write(`[issue list] ${TEST_ENGINE}, ${name}: ${times.join(', ')} ms; ${(size / 1e6).toFixed(1)} MB as JSON\n`);
    }
  });
});
