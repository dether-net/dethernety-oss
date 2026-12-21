import { Integer } from 'neo4j-driver';
import {
  HOLDERS_NAMING_ITEM_CYPHER,
  HOLDER_CYPHER,
  HolderInSeveralModelsError,
  ITEM_CLASSES_CYPHER,
  JUDGED_MODULES_CYPHER,
  ORPHANED_HELD_CYPHER,
  OTHER_HOLDER_ANCESTORS_CYPHER,
  deleteObsoleteHeldCypher,
  flipHeldStaleCypher,
  heldFindingsCypher,
  markHeldCypher,
  readHolderState,
  removeOrphanedHeldCypher,
} from '../held-cypher';
import { CONTEXT_FINDING_CYPHER } from '../../held-findings-resolver.service';

/** The holder's state as the statements answer it: a scripted transaction, one answer per statement. */

const toRecord = (row: Record<string, unknown>) => ({ get: (key: string) => row[key] });

interface Script {
  holder?: Record<string, unknown> | null;
  holdings?: Record<string, unknown>[];
  classes?: Record<string, unknown>[];
  ancestors?: Record<string, unknown>[];
  findings?: Record<string, unknown>[];
  judgedModules?: Record<string, unknown>[];
}

function scripted(script: Script) {
  const ran: string[] = [];
  const tx = {
    run: jest.fn(async (query: string) => {
      ran.push(query);
      const rows = (): Record<string, unknown>[] => {
        if (query === HOLDER_CYPHER) return script.holder === null ? [] : [script.holder ?? { isBoundary: false, componentType: 'STORE', modelIds: ['m-1'] }];
        if (query.includes('collect(properties(r)) AS edges')) return script.holdings ?? [];
        if (query === ITEM_CLASSES_CYPHER) return script.classes ?? [];
        if (query === OTHER_HOLDER_ANCESTORS_CYPHER) return script.ancestors ?? [];
        if (query.includes('AS parents')) return script.findings ?? [];
        if (query === JUDGED_MODULES_CYPHER) return script.judgedModules ?? [];
        throw new Error(`unscripted statement: ${query}`);
      };
      return { records: rows().map(toRecord) };
    }),
  };
  return { tx: tx as any, ran };
}

const holding = (itemId: string) => ({ itemId, edges: [{}], sensitivity: null, isCredential: null, regulatoryFlags: null, secrecyPeriod: null, secretUntil: null });

describe('readHolderState', () => {
  it('answers null for a holder that does not exist, or whose tree does not reach the model', async () => {
    expect(await readHolderState(scripted({ holder: null }).tx, 'm-1', 'h-1')).toBeNull();
    expect(await readHolderState(scripted({ holder: { isBoundary: false, componentType: 'STORE', modelIds: [] } }).tx, 'm-1', 'h-1')).toBeNull();
    expect(await readHolderState(scripted({ holder: { isBoundary: false, componentType: 'STORE', modelIds: ['m-2'] } }).tx, 'm-1', 'h-1')).toBeNull();
    expect(await readHolderState(scripted({ holder: { isBoundary: false, componentType: 'STORE', modelIds: null } }).tx, 'm-1', 'h-1')).toBeNull();
  });

  it('reads, in the same transaction, the modules marked as declaring judged fields, by name, a nameless row left out', async () => {
    const { tx, ran } = scripted({
      judgedModules: [
        { name: 'zeta', version: '2.0.0' },
        { name: null, version: '1.0.0' },
        { name: 'alpha', version: null },
      ],
    });
    const state = await readHolderState(tx, 'm-1', 'h-1');
    expect(state!.judgedModules).toEqual([
      { name: 'alpha', version: null },
      { name: 'zeta', version: '2.0.0' },
    ]);
    expect(ran).toContain(JUDGED_MODULES_CYPHER);
  });

  it('refuses a holder whose tree reaches the model and another one', async () => {
    const { tx, ran } = scripted({ holder: { isBoundary: false, componentType: 'STORE', modelIds: ['m-1', 'm-2'] } });
    await expect(readHolderState(tx, 'm-1', 'h-1')).rejects.toThrow(HolderInSeveralModelsError);
    expect(ran).toEqual([HOLDER_CYPHER]);
  });

  it('merges the answers of an item bound twice to one class', async () => {
    const state = await readHolderState(
      scripted({
        holdings: [holding('d-1')],
        classes: [
          { itemId: 'd-1', classId: 'pii', policyHash: 'p1', moduleRows: [{ name: 'm', version: '1.0.0' }], orphaned: false, props: { a: 1 } },
          { itemId: 'd-1', classId: 'pii', policyHash: 'p1', moduleRows: [{ name: 'm', version: '1.0.0' }], orphaned: false, props: { b: 2 } },
        ],
      }).tx,
      'm-1',
      'h-1',
    );
    expect(state!.holdings[0].classes).toEqual([{ classId: 'pii', policyHash: 'p1', modules: ['m'], moduleVersion: '1.0.0', orphaned: false, props: { a: 1, b: 2 } }]);
  });

  it('skips a boundary\'s pair when the boundary is above another holder of the item, and asks only for a boundary', async () => {
    const script: Script = {
      holder: { isBoundary: true, componentType: null, modelIds: ['m-1'] },
      holdings: [holding('d-1'), holding('d-2')],
      ancestors: [
        { itemId: 'd-1', ancestorIds: ['zone', 'h-1', 'root'] },
        { itemId: 'd-2', ancestorIds: ['zone', 'root'] },
      ],
    };
    const state = await readHolderState(scripted(script).tx, 'm-1', 'h-1');
    expect(state!.label).toBe('SecurityBoundary');
    expect(state!.holdings.map((h) => [h.itemId, h.skipped])).toEqual([
      ['d-1', true],
      ['d-2', false],
    ]);
    const component = scripted({ ...script, holder: { isBoundary: false, componentType: 'STORE', modelIds: ['m-1'] } });
    const asComponent = await readHolderState(component.tx, 'm-1', 'h-1');
    expect(asComponent!.holdings.every((h) => !h.skipped)).toBe(true);
    expect(component.ran).not.toContain(OTHER_HOLDER_ANCESTORS_CYPHER);
  });

  it('acts, in each held write, only on a finding with this holder as its only element, locked before it counts them', () => {
    for (const label of ['Component', 'SecurityBoundary'] as const) {
      for (const statement of [markHeldCypher(label), deleteObsoleteHeldCypher(label), flipHeldStaleCypher(label), removeOrphanedHeldCypher(label)]) {
        expect(statement).toContain('OPTIONAL MATCH (parent)-[:HAS_EXPOSURE]->(e)');
        expect(statement).toContain('WHERE parents = 1');
        // The finding's lock comes before its elements are counted, so no edge committed in between escapes the count.
        const lock = statement.indexOf('SET e._lock = true REMOVE e._lock');
        expect(lock).toBeGreaterThan(-1);
        expect(lock).toBeLessThan(statement.indexOf('count(DISTINCT parent)'));
      }
    }
    // The marking groups by the item list it writes, not by the row it came in.
    expect(markHeldCypher('Component')).toContain('WITH e, row.aboutDataIds AS aboutDataIds');
  });

  describe('a held finding\'s items, as relations', () => {
    const lines = (statement: string) => statement.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));

    it('are written as AFFECTS_DATA with their count, the old ones unlinked and the old list property removed', () => {
      const mark = lines(markHeldCypher('Component'));
      const at = (line: string) => {
        const i = mark.indexOf(line);
        expect([line, i >= 0]).toEqual([line, true]);
        return i;
      };
      const set = at('SET e.heldData = true, e.aboutDataCount = size(aboutDataIds)');
      const remove = at('REMOVE e.aboutDataIds');
      const unlink = at('WHERE NOT gone.id IN aboutDataIds');
      at('OPTIONAL MATCH (e)-[old:AFFECTS_DATA]->(gone:Data)');
      const merge = at('MERGE (e)-[:AFFECTS_DATA]->(d)');
      expect(set < remove && remove < unlink && unlink < merge).toBe(true);
      expect(mark).toContain('MATCH (d:Data {id: iid})');
      expect(mark.some((l) => l.includes('e.aboutDataIds ='))).toBe(false);
    });

    it('are read from the relations once the parents are counted, with the count of items written for', async () => {
      const read = heldFindingsCypher('Component');
      expect(read).toContain('OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)');
      expect(read.indexOf('count(DISTINCT parent) AS parents')).toBeLessThan(read.indexOf('[:AFFECTS_DATA]'));
      expect(read).toContain('collect(DISTINCT d.id) AS aboutDataIds');
      expect(read).toContain('e.aboutDataCount AS aboutDataCount');
      const state = await readHolderState(
        scripted({
          findings: [
            { id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-1'], aboutDataCount: Integer.fromNumber(2), flaggable: true, parents: 1 },
            { id: 'e-2', name: 'B', classId: 'pii', aboutDataIds: ['d-1'], aboutDataCount: null, flaggable: true, parents: 1 },
          ],
        }).tx,
        'm-1',
        'h-1',
      );
      expect(state!.findings.map((f) => f.aboutDataCount)).toEqual([2, null]);
    });

    it('find the holders naming an item from the item, walked up to the model', () => {
      const [first, ...rest] = lines(HOLDERS_NAMING_ITEM_CYPHER);
      expect(first).toBe('MATCH (:Data {id: $itemId})<-[:AFFECTS_DATA]-(e:Exposure)<-[:HAS_EXPOSURE]-(h)');
      expect(rest).toContain('MATCH (h)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(:Model {id: $modelId})');
      expect(HOLDERS_NAMING_ITEM_CYPHER).not.toContain('aboutDataIds');
    });

    it('decide which findings are orphaned: no class, or every item gone and none of its class left at the holder', () => {
      // One condition, on counts, in both statements: the read that picks them and the removal that checks again.
      const condition = 'WHERE classes = 0 OR (coalesce(e.aboutDataCount, 0) > 0 AND related = 0 AND bound = 0)';
      const remove = removeOrphanedHeldCypher('SecurityBoundary');
      for (const statement of [ORPHANED_HELD_CYPHER, remove]) {
        const body = lines(statement);
        expect(body).toContain(condition);
        expect(body).toContain('OPTIONAL MATCH (e)-[:IS_EXPOSURE_OF]->(k)');
        expect(body).toContain('OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)');
        // An item of the finding's class still at the holder: the evaluation decides, so the finding is kept.
        expect(body).toContain('OPTIONAL MATCH (h)-[:HANDLES]->(b:Data)-[:IS_INSTANCE_OF]->(bk)');
        expect(body).toContain('WHERE bk.id IN classIds');
        // No pattern used as a predicate: counts only.
        expect(body.filter((l) => /^(WHERE|AND|OR)\b/.test(l) && /\)-\[:/.test(l))).toEqual([]);
      }
      expect(ORPHANED_HELD_CYPHER).toContain("coalesce(e.heldData, false) AND (e.createdBy = 'SYSTEM' OR e.createdBy IS NULL)");
      expect(remove).toContain('e.id IN $ids');
      expect(remove).toContain('DETACH DELETE e');
      expect(remove.indexOf('WHERE parents = 1')).toBeLessThan(remove.indexOf(condition));
    });

    it('leave alone a holder whose tree reaches more than one model, as every held write does', () => {
      const body = lines(ORPHANED_HELD_CYPHER);
      expect(body).toContain('MATCH (h)-[:BELONGS_TO*0..50]->(:SecurityBoundary)<-[:CONTAINS]-(m:Model)');
      expect(body).toContain('WITH h, ids, count(DISTINCT m) AS models');
      expect(body).toContain('WHERE models = 1');
    });

    it('give a finding\'s evaluation context its items from the relations', () => {
      expect(CONTEXT_FINDING_CYPHER).toContain('OPTIONAL MATCH (e)-[:AFFECTS_DATA]->(d:Data)');
      expect(CONTEXT_FINDING_CYPHER).toContain('collect(DISTINCT d.id) AS about');
      expect(CONTEXT_FINDING_CYPHER).not.toContain('aboutDataIds');
    });
  });

  it('keeps a held finding another element shares apart from the holder\'s own', async () => {
    const state = await readHolderState(
      scripted({
        findings: [
          { id: 'e-1', name: 'Own', classId: 'pii', aboutDataIds: ['d-1'], flaggable: true, parents: 1 },
          { id: 'e-2', name: 'Shared', classId: 'pii', aboutDataIds: ['d-1'], flaggable: true, parents: Integer.fromNumber(2) },
        ],
      }).tx,
      'm-1',
      'h-1',
    );
    expect(state!.findings.map((f) => f.id)).toEqual(['e-1']);
    expect(state!.sharedFindings).toEqual([{ classId: 'pii', name: 'Shared' }]);
  });
});
