import type { HolderState } from '../held/held-cypher';

// The holder's state is what each test sets: the statements stay real, the read that builds the state is stubbed.
// A state, none (the holder is not in the model), or an error the read throws.
const states: Array<HolderState | null | Error> = [];
let lastState: HolderState | null | Error = null;
jest.mock('../held/held-cypher', () => {
  const actual = jest.requireActual('../held/held-cypher');
  return {
    ...actual,
    readHolderState: jest.fn(async () => {
      if (states.length > 0) lastState = states.shift()!;
      if (lastState instanceof Error) throw lastState;
      return lastState === null ? null : JSON.parse(JSON.stringify(lastState));
    }),
  };
});

import { HeldBackError, HeldEvaluationService, HELD_WRITE_ATTEMPTS } from '../held-evaluation.service';
import { HolderInSeveralModelsError } from '../held/held-cypher';
import { heldEvaluatorPart, heldNamesHash, heldStampEntry, parseHeldStampEntry } from '../held/held-stamp';
import { HELD_EVALUATION_REVISION } from '@dethernety/dt-module';
import { planHolder } from '../held/held-plan';
import { judgedDeclarations, judgedDeclarationsHash } from '../held/held-judged';
import { AsyncLocalStorage } from 'async_hooks';
import { SetInstantiationAttributesService } from '../set-instantiation-attributes.service';

const toRecord = (row: Record<string, unknown>) => ({ get: (key: string) => row[key] });

/** The evaluator part a current entry carries: policy p1, the loaded module at 1.0.0 (as the graph has it). */
const CURRENT = heldEvaluatorPart('p1', '1.0.0', '1.0.0', '-', HELD_EVALUATION_REVISION)!;

const STORE: HolderState = {
  holderId: 'h-1',
  label: 'Component',
  isBoundary: false,
  componentType: 'STORE',
  holdings: [
    { itemId: 'd-2', edges: [{}], fields: { sensitivity: 'CONFIDENTIAL' }, classes: [{ classId: 'pii', policyHash: 'p1', modules: ['data-mod'], moduleVersion: '1.0.0', orphaned: false, props: {} }], skipped: false },
    { itemId: 'd-1', edges: [{}], fields: {}, classes: [{ classId: 'pii', policyHash: 'p1', modules: ['data-mod'], moduleVersion: '1.0.0', orphaned: false, props: {} }], skipped: false },
  ],
  findings: [],
  sharedFindings: [],
  judgedModules: [],
};

/** What the fake registry serves about link fields: the loaded contributions, rejected modules, change listeners. */
interface LinkState {
  fields: any[];
  rejected: Set<string>;
}

interface Fixture {
  service: HeldEvaluationService;
  statements: Array<{ query: string; params: any }>;
  module: any;
  setInstantiation: any;
  writes: { count: number };
  answers: Map<string, (params: any) => unknown[]>;
}

function fixture(
  module: any = { getHeldExposures: jest.fn(async () => []) },
  registry: Record<string, any> = { 'data-mod': module },
  links: LinkState = { fields: [], rejected: new Set() },
): Fixture {
  const statements: Array<{ query: string; params: any }> = [];
  const answers = new Map<string, (params: any) => unknown[]>();
  const tx = {
    run: jest.fn(async (query: string, params: any) => {
      statements.push({ query, params });
      for (const [needle, answer] of answers) if (query.includes(needle)) return { records: answer(params).map((r) => toRecord(r as any)) };
      if (query.includes('AS deleted')) return { records: [toRecord({ deleted: 0 })] };
      if (query.includes('AS flipped')) return { records: [toRecord({ flipped: params.ids.length })] };
      return { records: [] };
    }),
  };
  const writes = { count: 0 };
  const session = {
    executeRead: async (work: any) => work(tx),
    executeWrite: async (work: any) => {
      writes.count++;
      return work(tx);
    },
    close: async () => undefined,
  };
  const setInstantiation = {
    registerHeldEvaluation: jest.fn(),
    outsideExclusive: jest.fn((fn: () => unknown) => fn()),
    runExclusive: jest.fn(async (_id: string, _type: string, op: () => Promise<unknown>) => op()),
    upsertExposuresInTx: jest.fn(async (_tx: unknown, req: any) => ({ instantiated: req.exposures.map((e: any) => e.name), unresolved: [], staleFlipped: 0 })),
    policyHashToStamp: jest.fn(async (_m: unknown, _c: string, stored: string | null) => stored),
    setAttributes: jest.fn(async () => ({ success: true })),
  };
  const service = new HeldEvaluationService(
    { session: () => session },
    { get: () => 'neo4j' } as any,
    {
      getModuleByName: (name: string) => registry[name],
      getLoadedModuleVersion: (name: string) => (registry[name] ? '1.0.0' : undefined),
      getLinkFieldContributions: () => links.fields,
      contributionAccepted: (name: string) => !links.rejected.has(name),
    } as any,
    setInstantiation as any,
    { onModulesInstalled: jest.fn() } as any,
  );
  for (const level of ['log', 'debug', 'warn', 'error'] as const) jest.spyOn((service as any).logger, level).mockImplementation(() => {});
  return { service, statements, module, setInstantiation, writes, answers };
}

const written = (f: Fixture) => f.statements.map((s) => s.query);
const firstLine = (q: string) => q.trim().split('\n')[0].trim();

beforeEach(() => {
  states.length = 0;
  lastState = null;
});

describe('HeldEvaluationService — one holder', () => {
  it('locks the holder\'s items in ascending order, then the holder, then re-reads, before any write', async () => {
    const f = fixture({ getHeldExposures: jest.fn(async () => [{ name: 'A', type: 't', category: 'c' }]) });
    states.push(STORE);
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    const queries = written(f);
    const lockItems = queries.findIndex((q) => q.includes('UNWIND $itemIds AS iid') && q.includes('_lock'));
    const lockHolder = queries.findIndex((q) => q.includes('MATCH (h:Component {id: $holderId})') && q.includes('_lock'));
    expect(lockItems).toBeGreaterThanOrEqual(0);
    expect(f.statements[lockItems].params.itemIds).toEqual(['d-1', 'd-2']);
    expect(lockHolder).toBe(lockItems + 1);
    // Every write comes after both locks: the marks, the delete, the stamps.
    for (const needle of ['heldData = true', 'DETACH DELETE', 'dethernety_held_stamp = [']) {
      const at = queries.findIndex((q) => q.includes(needle));
      expect([needle, at > lockHolder]).toEqual([needle, true]);
    }
    expect(f.setInstantiation.runExclusive).toHaveBeenCalledWith('h-1', 'held', expect.any(Function));
  });

  it('asks the data class\'s own module once per item, merges, marks, deletes the rest, and stamps the stored names', async () => {
    const getHeldExposures = jest.fn(async (input: any) =>
      input.item.sensitivity === 'confidential' ? [{ name: 'A', type: 't', category: 'c', score: 5 }] : [],
    );
    const f = fixture({ getHeldExposures });
    states.push(STORE);
    const result = await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-2' }]);
    expect(getHeldExposures).toHaveBeenCalledTimes(2);
    expect(getHeldExposures.mock.calls.every((c: any[]) => c[1] === 'pii')).toBe(true);
    expect(f.setInstantiation.upsertExposuresInTx).toHaveBeenCalledWith(expect.anything(), {
      componentId: 'h-1',
      classId: 'pii',
      exposures: [expect.objectContaining({ name: 'A' })],
    });
    const mark = f.statements.find((s) => s.query.includes('heldData = true'))!;
    expect(mark.params).toMatchObject({ holderId: 'h-1', classId: 'pii', rows: [{ name: 'A', aboutDataIds: ['d-2'] }] });
    expect(f.statements.find((s) => s.query.includes('DETACH DELETE'))!.params).toMatchObject({ classId: 'pii', names: ['A'] });
    const stamps = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params;
    const entries = stamps.entries.map((e: any) => [e.itemId, parseHeldStampEntry(e.entry)]);
    expect(entries.map(([id, e]: any) => [id, e.classId, e.policyHash, e.namesHash])).toEqual([
      ['d-1', 'pii', CURRENT, heldNamesHash([])],
      ['d-2', 'pii', CURRENT, heldNamesHash(['A'])],
    ]);
    expect(f.statements.find((s) => s.query.includes('NOT d.id IN $keepItemIds'))!.params.keepItemIds).toEqual(['d-1', 'd-2']);
    expect(result).toEqual({ pairsEvaluated: 2, findingsWritten: 1, findingsDeleted: 0 });
  });

  it('treats a module without held rules as rules that return nothing, and stamps', async () => {
    const f = fixture({ getExposures: jest.fn() });
    states.push(STORE);
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(f.setInstantiation.upsertExposuresInTx).not.toHaveBeenCalled();
    expect(f.statements.find((s) => s.query.includes('DETACH DELETE'))!.params.names).toEqual([]);
    expect(f.statements.some((s) => s.query.includes('dethernety_held_stamp = ['))).toBe(true);
  });

  it('does this for a module that needs a caller\'s token too, when it has no held rules', async () => {
    const f = fixture({ evaluatesWithCallerTokenOnly: () => true });
    states.push(STORE);
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(f.statements.some((s) => s.query.includes('dethernety_held_stamp = ['))).toBe(true);
  });

  it('skips, writing and stamping nothing, a module that is not loaded or that evaluates only with a caller\'s token', async () => {
    for (const registry of [{}, { 'data-mod': { getHeldExposures: jest.fn(), evaluatesWithCallerTokenOnly: () => true } }]) {
      const f = fixture(undefined, registry);
      states.push(STORE);
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      for (const needle of ['heldData = true', 'DETACH DELETE', 'dethernety_held_stamp']) {
        expect([needle, f.statements.some((s) => s.query.includes(needle))]).toEqual([needle, false]);
      }
      if ((registry as any)['data-mod']) expect((registry as any)['data-mod'].getHeldExposures).not.toHaveBeenCalled();
    }
  });

  it('writes nothing for a unit whose evaluation failed, and flags a finding whose input changed', async () => {
    const f = fixture({ getHeldExposures: jest.fn(async () => { throw new Error('halted'); }) });
    // d-2's entry was written for another input than it has now.
    const changed: HolderState = JSON.parse(JSON.stringify(STORE));
    changed.holdings[0].edges = [{ dethernety_held_stamp: [heldStampEntry('pii', 'p1', 'an-older-input', heldNamesHash(['A']))] }];
    states.push({ ...changed, findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: true }] });
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-2' }]);
    expect(f.setInstantiation.upsertExposuresInTx).not.toHaveBeenCalled();
    expect(f.statements.some((s) => s.query.includes('DETACH DELETE') || s.query.includes('dethernety_held_stamp'))).toBe(false);
    expect(f.statements.find((s) => s.query.includes('dispositionStale = true'))!.params.ids).toEqual(['e-1']);
  });

  it('flags, but never evaluates or deletes, the findings of a class two modules hold', async () => {
    const module = { getHeldExposures: jest.fn(async () => []) };
    const f = fixture(module, { 'data-mod': module, 'other-mod': module });
    const twice: HolderState = JSON.parse(JSON.stringify(STORE));
    for (const h of twice.holdings) h.classes[0].modules = ['data-mod', 'other-mod'];
    states.push({ ...twice, findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: true }] });
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-2' }]);
    expect(module.getHeldExposures).not.toHaveBeenCalled();
    expect(f.statements.some((s) => s.query.includes('DETACH DELETE') || s.query.includes('dethernety_held_stamp'))).toBe(false);
    // d-2 has no entry yet: its input counts as changed, so the disposition is flagged.
    expect(f.statements.find((s) => s.query.includes('dispositionStale = true'))!.params.ids).toEqual(['e-1']);
  });

  it('keeps the findings and entries of a class its module dropped', async () => {
    const f = fixture();
    const dropped: HolderState = JSON.parse(JSON.stringify(STORE));
    for (const h of dropped.holdings) h.classes[0] = { ...h.classes[0], modules: [], orphaned: true };
    states.push({ ...dropped, findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: false }] });
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-2' }]);
    expect(f.module.getHeldExposures).not.toHaveBeenCalled();
    expect(f.statements.some((s) => s.query.includes('DETACH DELETE') || s.query.includes('dethernety_held_stamp'))).toBe(false);
  });

  it('writes nothing, and does not try again, when the holder is gone by the time of the write', async () => {
    const f = fixture({ getHeldExposures: jest.fn(async () => [{ name: 'A', type: 't', category: 'c' }]) });
    states.push(STORE, null as any);
    expect(await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    expect(f.writes.count).toBe(1);
    expect(f.setInstantiation.upsertExposuresInTx).not.toHaveBeenCalled();
    // A holder that is gone is not a failure: nothing is reported as left for the reconcile.
    expect((f.service as any).logger.warn).not.toHaveBeenCalled();
  });

  it('evaluates and writes nothing on a holder in more than one model, and says so by its id alone', async () => {
    const f = fixture();
    states.push(new HolderInSeveralModelsError('holder h-1 is in more than one model'));
    expect(await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    expect(f.writes.count).toBe(0);
    expect(f.module.getHeldExposures).not.toHaveBeenCalled();
    expect((f.service as any).logger.warn).toHaveBeenCalledWith('A holder in more than one model is not evaluated', { holderId: 'h-1' });
    // Tried once: it is not a conflict to wait out.
    expect(f.setInstantiation.runExclusive).toHaveBeenCalledTimes(1);
  });

  it('never writes the name of a held finding another element shares, nor stamps it', async () => {
    const f = fixture({ getHeldExposures: jest.fn(async () => [{ name: 'Shared', type: 't', category: 'c' }, { name: 'Own', type: 't', category: 'c' }]) });
    states.push({ ...STORE, sharedFindings: [{ classId: 'pii', name: 'Shared' }] });
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(f.setInstantiation.upsertExposuresInTx.mock.calls[0][1].exposures.map((e: any) => e.name)).toEqual(['Own']);
    expect(f.statements.find((s) => s.query.includes('heldData = true'))!.params.rows.map((r: any) => r.name)).toEqual(['Own']);
    expect(f.statements.find((s) => s.query.includes('DETACH DELETE'))!.params.names).toEqual(['Own']);
    const stamps = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries;
    expect(stamps.map((e: any) => parseHeldStampEntry(e.entry)!.namesHash)).toEqual([heldNamesHash(['Own']), heldNamesHash(['Own'])]);
  });

  it('marks and names in the stamps only the findings the writer stored', async () => {
    const f = fixture({ getHeldExposures: jest.fn(async () => [{ name: 'A', type: 't', category: 'c' }, { name: 'B unstorable', type: 't', category: 'c' }]) });
    f.setInstantiation.upsertExposuresInTx.mockImplementation(async (_tx: unknown, req: any) => ({
      instantiated: req.exposures.map((e: any) => e.name).filter((n: string) => !n.includes('unstorable')),
      unresolved: [],
      staleFlipped: 0,
    }));
    states.push(STORE);
    const result = await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(f.statements.find((s) => s.query.includes('heldData = true'))!.params.rows.map((r: any) => r.name)).toEqual(['A']);
    const stamps = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries;
    expect(stamps.map((e: any) => parseHeldStampEntry(e.entry)!.namesHash)).toEqual([heldNamesHash(['A']), heldNamesHash(['A'])]);
    expect(result.findingsWritten).toBe(1);
  });

  it('removes a class\'s held findings when no pair is left, whatever module holds it', async () => {
    const f = fixture(undefined, {});
    states.push({ ...STORE, holdings: [], findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: false }] });
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-2' }]);
    expect(f.statements.find((s) => s.query.includes('DETACH DELETE'))!.params).toMatchObject({ classId: 'pii', names: [] });
    expect(f.statements.find((s) => s.query.includes('NOT d.id IN $keepItemIds'))!.params.keepItemIds).toEqual([]);
  });

  it('flags a dispositioned finding whose items changed, never one of another author', async () => {
    const f = fixture({ getHeldExposures: jest.fn(async () => [{ name: 'A', type: 't', category: 'c' }]) });
    states.push({ ...STORE, findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: true }] });
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-2' }]);
    const flip = f.statements.find((s) => s.query.includes('dispositionStale = true'))!;
    expect(flip.params.ids).toEqual(['e-1']);
    expect(flip.query).toContain("e.createdBy = 'SYSTEM' OR e.createdBy IS NULL");
  });

  it('plans again when the holder changed under the lock, and gives up after the last attempt with nothing written', async () => {
    const changed: HolderState = { ...STORE, holdings: [...STORE.holdings, { ...STORE.holdings[1], itemId: 'd-3' }] };
    const f = fixture({ getHeldExposures: jest.fn(async () => [{ name: 'A', type: 't', category: 'c' }]) });
    // Each attempt reads the state to plan, then again under the lock: always different.
    for (let i = 0; i < HELD_WRITE_ATTEMPTS; i++) states.push(STORE, changed);
    const result = await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(f.writes.count).toBe(HELD_WRITE_ATTEMPTS);
    expect(f.setInstantiation.upsertExposuresInTx).not.toHaveBeenCalled();
    expect(result).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });

    const g = fixture({ getHeldExposures: jest.fn(async () => []) });
    states.push(STORE, changed, changed, changed);
    await g.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(g.writes.count).toBe(2);
    expect(g.statements.some((s) => s.query.includes('dethernety_held_stamp = ['))).toBe(true);
  });

  it('evaluates nothing for a holder outside the model', async () => {
    const f = fixture();
    states.push(null as any);
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-9', dataItemId: 'd-1' }]);
    expect(f.writes.count).toBe(0);
  });

  it('evaluates each holder of the pairs once, in id order', async () => {
    const f = fixture();
    states.push(STORE);
    await f.service.reevaluatePairs('m-1', [
      { holderId: 'h-2', dataItemId: 'd-1' },
      { holderId: 'h-1', dataItemId: 'd-1' },
      { holderId: 'h-2', dataItemId: 'd-2' },
    ]);
    expect(f.setInstantiation.runExclusive.mock.calls.map((c: any[]) => c[0])).toEqual(['h-1', 'h-2']);
  });
});

describe('HeldEvaluationService — pairs that never have a held finding', () => {
  /** d-1 recorded as not secret, d-2's copy as not stored; anything else as in STORE. */
  const conventional = (d2Kind = 'not_stored'): HolderState => {
    const s: HolderState = JSON.parse(JSON.stringify(STORE));
    s.holdings.find((h) => h.itemId === 'd-1')!.fields = { secrecyPeriod: 'not_secret' };
    s.holdings.find((h) => h.itemId === 'd-2')!.edges = [{ dtx_copy_kind: d2Kind }];
    return s;
  };
  const fires = () => jest.fn(async (_input: any) => [{ name: 'A', type: 't', category: 'c', score: 5 }]);

  it('give no finding for a not-secret item or a copy with a no-finding answer, without calling the module, and are stamped', async () => {
    const getHeldExposures = fires();
    const f = fixture({ getHeldExposures }, undefined, linksOf());
    states.push(conventional());
    expect(await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 2, findingsWritten: 0, findingsDeleted: 0 });
    expect(getHeldExposures).not.toHaveBeenCalled();
    expect(f.statements.find((s) => s.query.includes('DETACH DELETE'))!.params).toMatchObject({ classId: 'pii', names: [] });
    const entries = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries;
    expect(entries.map((e: any) => [e.itemId, parseHeldStampEntry(e.entry)!.policyHash, parseHeldStampEntry(e.entry)!.namesHash])).toEqual([
      ['d-1', judgedPart(), heldNamesHash([])],
      ['d-2', judgedPart(), heldNamesHash([])],
    ]);
  });

  it('never reach a module that throws', async () => {
    const getHeldExposures = jest.fn(async () => {
      throw new Error('should not be called');
    });
    const f = fixture({ getHeldExposures }, undefined, linksOf());
    states.push(conventional());
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(getHeldExposures).not.toHaveBeenCalled();
    expect(f.statements.some((s) => s.query.includes('dethernety_held_stamp = ['))).toBe(true);
    expect((f.service as any).logger.warn).not.toHaveBeenCalled();
  });

  it('leave the other items of the unit to the module, and the finding names only those', async () => {
    const getHeldExposures = fires();
    const f = fixture({ getHeldExposures }, undefined, linksOf());
    states.push(conventional('none'));
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-2' }]);
    expect(getHeldExposures).toHaveBeenCalledTimes(1);
    expect(getHeldExposures.mock.calls[0][0].holding.copy).toEqual({ kind: 'none' });
    const mark = f.statements.find((s) => s.query.includes('heldData = true'))!;
    expect(mark.params.rows).toEqual([expect.objectContaining({ name: 'A', aboutDataIds: ['d-2'] })]);
  });

  it('take an existing finding off the item, deleting it or narrowing it to its other items, and flag a disposition as today', async () => {
    // Narrowed: A was about both items; d-1 is now not secret and d-2 still fires.
    const narrowed = fixture({ getHeldExposures: fires() }, undefined, linksOf());
    states.push({ ...conventional('none'), findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-1', 'd-2'], aboutDataCount: 2, flaggable: true }] });
    await narrowed.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(narrowed.statements.find((s) => s.query.includes('heldData = true'))!.params.rows).toEqual([expect.objectContaining({ name: 'A', aboutDataIds: ['d-2'] })]);
    expect(narrowed.statements.find((s) => s.query.includes('dispositionStale = true'))!.params.ids).toEqual(['e-1']);

    // Deleted: A was about d-1 only; d-1 is now not secret and d-2's copy is not stored.
    const deleted = fixture({ getHeldExposures: fires() }, undefined, linksOf());
    states.push({ ...conventional(), findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-1'], aboutDataCount: 1, flaggable: true }] });
    await deleted.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(deleted.statements.find((s) => s.query.includes('DETACH DELETE'))!.params).toMatchObject({ classId: 'pii', names: [] });
    expect(deleted.statements.some((s) => s.query.includes('heldData = true'))).toBe(false);
  });

  it('are current once stamped, so the next sweep evaluates nothing, and an entry of the earlier revision is not', async () => {
    const f = fixture({ getHeldExposures: fires() }, undefined, linksOf());
    states.push(conventional());
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    const entries = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries as Array<{ itemId: string; entry: string }>;
    const stamped = conventional();
    for (const h of stamped.holdings) {
      const entry = entries.find((e) => e.itemId === h.itemId)!.entry;
      h.edges = h.edges.map((e) => ({ ...e, dethernety_held_stamp: [entry] }));
    }
    states.push(stamped);
    expect(await (f.service as any).holderIsStale('m-1', 'h-1')).toBe(false);

    const earlier = conventional();
    const old = heldEvaluatorPart('p1', '1.0.0', '1.0.0', JUDGED_HASH, HELD_EVALUATION_REVISION - 1)!;
    for (const h of earlier.holdings) {
      const p = parseHeldStampEntry(entries.find((e) => e.itemId === h.itemId)!.entry)!;
      h.edges = h.edges.map((e) => ({ ...e, dethernety_held_stamp: [heldStampEntry('pii', old, p.inputHash, p.namesHash)] }));
    }
    states.push(earlier);
    expect(await (f.service as any).holderIsStale('m-1', 'h-1')).toBe(true);
    expect(HELD_EVALUATION_REVISION).toBe(3);
  });
});

describe('HeldEvaluationService — reconcile', () => {
  it('evaluates only a holder with an out-of-date unit, and nothing of the model\'s flows', async () => {
    const f = fixture();
    const plan = planHolder(STORE, []);
    const current: HolderState = JSON.parse(JSON.stringify(STORE));
    for (const holding of current.holdings) {
      const pair = plan.units[0].pairs.find((p) => p.itemId === holding.itemId)!;
      holding.edges = holding.edges.map((e) => ({ ...e, dethernety_held_stamp: [heldStampEntry('pii', CURRENT, pair.hash, heldNamesHash([]))] }));
    }
    f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
    f.answers.set('AS flowId', () => [{ flowId: 'f-1' }]);
    states.push(current);
    expect(await f.service.reconcileModel('m-1')).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    expect(f.writes.count).toBe(0);
    // Flow findings carry no item lists: reconcile reads no flow.
    expect(f.statements.some((s) => s.query.includes('AS flowId'))).toBe(false);

    const g = fixture();
    g.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
    states.push(STORE);
    expect((await g.service.reconcileModel('m-1')).pairsEvaluated).toBe(2);
  });

  it('flags on reconcile a disposition whose input changed in a unit it cannot evaluate', async () => {
    const f = fixture(undefined, {});
    f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
    states.push({ ...STORE, findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: true }] });
    await f.service.reconcileModel('m-1');
    expect(f.statements.find((s) => s.query.includes('dispositionStale = true'))!.params.ids).toEqual(['e-1']);

    // Already flagged: nothing left to do, so nothing is written.
    const g = fixture(undefined, {});
    g.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
    states.push({ ...STORE, findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: false }] });
    await g.service.reconcileModel('m-1');
    expect(g.writes.count).toBe(0);
  });

  it('sees a deleted held finding through its stamp\'s names', async () => {
    const f = fixture({ getHeldExposures: jest.fn(async () => [{ name: 'A', type: 't', category: 'c' }]) });
    const plan = planHolder(STORE, []);
    const deleted: HolderState = JSON.parse(JSON.stringify(STORE));
    for (const holding of deleted.holdings) {
      const pair = plan.units[0].pairs.find((p) => p.itemId === holding.itemId)!;
      holding.edges = holding.edges.map((e) => ({ ...e, dethernety_held_stamp: [heldStampEntry('pii', CURRENT, pair.hash, heldNamesHash(['A']))] }));
    }
    f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
    states.push(deleted);
    await f.service.reconcileModel('m-1');
    expect(f.setInstantiation.upsertExposuresInTx).toHaveBeenCalled();
  });

  it('locks, before the holder, the items it holds and those its held findings still relate to', async () => {
    const f = fixture();
    f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
    const related = { ...STORE, findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-0'], aboutDataCount: 1, flaggable: false }] };
    states.push(related, related);
    await f.service.reconcileModel('m-1');
    const lock = f.statements.findIndex((s) => Array.isArray(s.params?.itemIds));
    expect(f.statements[lock].params.itemIds).toEqual(['d-0', 'd-1', 'd-2']);
    const holderLock = f.statements.findIndex((s) => s.query.includes('{id: $holderId})') && s.query.includes('AS locked'));
    expect(holderLock).toBeGreaterThan(lock);
  });

  describe('the removal step', () => {
    const ORPHANS = [
      { holderId: 'h-1', isBoundary: false, ids: ['e-1'] },
      { holderId: 'b-1', isBoundary: true, ids: ['e-3', 'e-2'] },
    ];
    /** A fixture whose orphan read returns `rows`, and whose removal removes every id it is given. */
    const withOrphans = (rows: unknown[], ...args: Parameters<typeof fixture>) => {
      const f = fixture(...args);
      f.answers.set('AS isBoundary, ids', () => rows);
      f.answers.set('AS removed', (params) => [{ removed: params.ids.length }]);
      return f;
    };
    const removals = (f: Fixture) => f.statements.filter((s) => s.query.includes('AS removed'));

    it('removes each holder\'s orphaned held findings under its exclusion and its lock, holder by holder, sorted', async () => {
      const f = withOrphans(ORPHANS);
      expect(await f.service.reconcileModel('m-1')).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 3 });
      expect(f.statements.find((s) => s.query.includes('AS isBoundary, ids'))!.params).toEqual({ modelId: 'm-1' });
      expect(f.setInstantiation.runExclusive.mock.calls.map((c: any[]) => [c[0], c[1]])).toEqual([['b-1', 'held'], ['h-1', 'held']]);
      expect(removals(f).map((s) => s.params)).toEqual([{ holderId: 'b-1', ids: ['e-3', 'e-2'] }, { holderId: 'h-1', ids: ['e-1'] }]);
      expect(removals(f).map((s) => firstLine(s.query))).toEqual(['MATCH (h:SecurityBoundary {id: $holderId})-[:HAS_EXPOSURE]->(e:Exposure)', 'MATCH (h:Component {id: $holderId})-[:HAS_EXPOSURE]->(e:Exposure)']);
      // Each in its own write, the holder locked first.
      expect(f.writes.count).toBe(2);
      for (const removal of removals(f)) {
        const at = f.statements.indexOf(removal);
        expect(f.statements[at - 1].query).toContain(`{id: $holderId})`);
        expect(f.statements[at - 1].params).toEqual({ holderId: removal.params.holderId });
        expect(f.statements[at - 1].query).toContain('AS locked');
      }
    });

    it('runs with the judged gate closed and the data module not loaded, and evaluates nothing then', async () => {
      const getHeldExposures = jest.fn(async () => []);
      const f = withOrphans([ORPHANS[0]], { getHeldExposures }, {}, linksOf());
      f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
      states.push({ ...JSON.parse(JSON.stringify(STORE)), judgedModules: [{ name: 'gen', version: '1.0.0' }] });
      expect(await f.service.reconcileModel('m-1')).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 1 });
      expect(getHeldExposures).not.toHaveBeenCalled();
      // Before the holders are read.
      const orphanRead = f.statements.findIndex((s) => s.query.includes('AS isBoundary, ids'));
      const holderRead = f.statements.findIndex((s) => s.query.includes('RETURN DISTINCT h.id AS holderId'));
      expect(orphanRead).toBeGreaterThanOrEqual(0);
      expect(orphanRead).toBeLessThan(holderRead);
    });

    it('goes on with the next holder when one removal fails, and logs the count once', async () => {
      const f = withOrphans(ORPHANS);
      f.answers.set('AS removed', (params) => {
        if (params.holderId === 'b-1') throw new Error('conflict');
        return [{ removed: params.ids.length }];
      });
      expect((await f.service.reconcileModel('m-1')).findingsDeleted).toBe(1);
      const logged = ((f.service as any).logger.log as jest.Mock).mock.calls.filter((c) => String(c[0]).includes('orphaned'));
      expect(logged).toEqual([[expect.any(String), { modelId: 'm-1', removed: 1 }]]);
      const warned = ((f.service as any).logger.warn as jest.Mock).mock.calls.filter((c) => /orphaned/i.test(String(c[0])));
      expect(warned).toHaveLength(1);
      expect(warned[0][1]).toMatchObject({ holderId: 'b-1' });
    });

    it('logs a failed read of the orphaned findings and evaluates the holders all the same', async () => {
      const f = withOrphans([]);
      f.answers.set('AS isBoundary, ids', () => {
        throw new Error('engine said no');
      });
      f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
      states.push(STORE, STORE);
      expect((await f.service.reconcileModel('m-1')).pairsEvaluated).toBe(2);
      const warned = ((f.service as any).logger.warn as jest.Mock).mock.calls.filter((c) => /orphaned/i.test(String(c[0])));
      expect(warned).toHaveLength(1);
      expect(warned[0][1]).toMatchObject({ modelId: 'm-1' });
    });

    it('writes and logs nothing when no held finding is orphaned', async () => {
      const f = withOrphans([]);
      await f.service.reconcileModel('m-1');
      expect(f.writes.count).toBe(0);
      expect(((f.service as any).logger.log as jest.Mock).mock.calls.filter((c) => String(c[0]).includes('orphaned'))).toHaveLength(0);
    });

    it('stops before the next holder once the service is stopping', async () => {
      const f = withOrphans(ORPHANS);
      f.setInstantiation.runExclusive.mockImplementation(async (_id: string, _type: string, op: () => Promise<unknown>) => {
        const result = await op();
        (f.service as any).stopping = true;
        return result;
      });
      await f.service.reconcileModel('m-1');
      expect(removals(f)).toHaveLength(1);
    });
  });
});

describe('HeldEvaluationService — the evaluator', () => {
  it('leaves a unit alone, evaluating and writing nothing, when the loaded module is on another version than the graph records', async () => {
    const f = fixture();
    (f.service as any).moduleRegistry.getLoadedModuleVersion = () => '0.9.0';
    states.push(STORE);
    expect(await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    expect(f.module.getHeldExposures).not.toHaveBeenCalled();
    expect(f.statements.some((s) => s.query.includes('dethernety_held_stamp = [') || s.query.includes('AS deleted'))).toBe(false);
  });

  it('leaves a unit alone, evaluating and writing nothing, once a newer held-evaluation revision has stamped it', async () => {
    const newer = heldEvaluatorPart('p1', '1.0.0', '1.0.0', '-', HELD_EVALUATION_REVISION + 1)!;
    const stamped: HolderState = JSON.parse(JSON.stringify(STORE));
    const d1 = stamped.holdings.find((h) => h.itemId === 'd-1')!;
    d1.edges = d1.edges.map((e) => ({ ...e, dethernety_held_stamp: [heldStampEntry('pii', newer, 'h', heldNamesHash([]))] }));
    const f = fixture();
    states.push(stamped);
    expect(await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    expect(f.module.getHeldExposures).not.toHaveBeenCalled();
    expect(f.statements.some((s) => s.query.includes('dethernety_held_stamp = [') || s.query.includes('AS deleted'))).toBe(false);

    // The same revision, or an older one, is evaluated as before.
    const g = fixture();
    const same: HolderState = JSON.parse(JSON.stringify(stamped));
    same.holdings.find((h) => h.itemId === 'd-1')!.edges[0].dethernety_held_stamp = [heldStampEntry('pii', CURRENT, 'h', heldNamesHash([]))];
    states.push(same);
    expect((await g.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).pairsEvaluated).toBe(2);
  });

  it('stamps nothing current when the graph records no version for the module, or the loaded module reports none', async () => {
    const f = fixture();
    const unversioned: HolderState = JSON.parse(JSON.stringify(STORE));
    for (const holding of unversioned.holdings) holding.classes = holding.classes.map((c) => ({ ...c, moduleVersion: null }));
    states.push(unversioned);
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    const entries = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries;
    expect(entries.map((e: any) => parseHeldStampEntry(e.entry)!.policyHash)).toEqual(['', '']);

    const g = fixture();
    (g.service as any).moduleRegistry.getLoadedModuleVersion = () => undefined;
    states.push(STORE);
    await g.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    const unnamed = g.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries;
    expect(unnamed.map((e: any) => parseHeldStampEntry(e.entry)!.policyHash)).toEqual(['', '']);
  });

  it('asks a class\'s policy once in a pass, however many holders hold its items', async () => {
    const f = fixture();
    f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }, { holderId: 'h-2' }]);
    states.push(STORE);
    await f.service.reconcileModel('m-1');
    expect(f.setInstantiation.policyHashToStamp).toHaveBeenCalledTimes(1);
    // The cache lives for one pass: the next reconcile asks again.
    await f.service.reconcileModel('m-1');
    expect(f.setInstantiation.policyHashToStamp).toHaveBeenCalledTimes(2);
  });

  it('re-evaluates a holder whose entries name a module version the graph and the loaded module have both left', async () => {
    const plan = planHolder(STORE, []);
    const stampedAt1: HolderState = JSON.parse(JSON.stringify(STORE));
    for (const holding of stampedAt1.holdings) {
      const pair = plan.units[0].pairs.find((p) => p.itemId === holding.itemId)!;
      holding.edges = holding.edges.map((e) => ({ ...e, dethernety_held_stamp: [heldStampEntry('pii', CURRENT, pair.hash, heldNamesHash([]))] }));
    }
    const at2: HolderState = JSON.parse(JSON.stringify(stampedAt1));
    for (const holding of at2.holdings) holding.classes = holding.classes.map((c) => ({ ...c, moduleVersion: '2.0.0' }));
    const f = fixture();
    (f.service as any).moduleRegistry.getLoadedModuleVersion = () => '2.0.0';
    f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }]);
    states.push(at2);
    expect((await f.service.reconcileModel('m-1')).pairsEvaluated).toBe(2);
    const entries = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries;
    const expected = heldEvaluatorPart('p1', '2.0.0', '2.0.0', '-', HELD_EVALUATION_REVISION);
    expect(entries.map((e: any) => parseHeldStampEntry(e.entry)!.policyHash)).toEqual([expected, expected]);
  });

  it('stops between holders on shutdown', async () => {
    const f = fixture();
    f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }, { holderId: 'h-2' }]);
    const stale = jest.spyOn(f.service as any, 'holderIsStale').mockImplementation(async () => {
      void f.service.onModuleDestroy();
      return false;
    });
    await f.service.reconcileModel('m-1');
    expect(stale).toHaveBeenCalledTimes(1);
  });

  it('gives a held finding\'s context: the items asked for still in the unit, sorted, with their stamped input hash', async () => {
    const f = fixture();
    const plan = planHolder(STORE, []);
    const pairOf = (itemId: string) => plan.units[0].pairs.find((p) => p.itemId === itemId)!;
    const state: HolderState = JSON.parse(JSON.stringify(STORE));
    const d2 = state.holdings.find((h) => h.itemId === 'd-2')!;
    d2.edges = d2.edges.map((e) => ({ ...e, dethernety_held_stamp: [heldStampEntry('pii', CURRENT, 'stamped-hash', heldNamesHash(['A']))] }));
    states.push(state);
    expect(await f.service.heldContextInputs('m-1', 'h-1', 'pii', ['d-9', 'd-2', 'd-1'])).toEqual([
      { dataItemId: 'd-1', input: pairOf('d-1').input, stampedHash: null },
      { dataItemId: 'd-2', input: pairOf('d-2').input, stampedHash: 'stamped-hash' },
    ]);
    states.push(state);
    expect((await f.service.heldContextInputs('m-1', 'h-1', 'pii', ['d-2']))!.map((i) => i.dataItemId)).toEqual(['d-2']);
    expect(await f.service.heldContextInputs('m-1', 'h-1', 'other-class', ['d-1'])).toEqual([]);
    states.push(null);
    expect(await f.service.heldContextInputs('m-1', 'h-1', 'pii', ['d-1'])).toBeNull();
    states.push(new HolderInSeveralModelsError('h-1'));
    expect(await f.service.heldContextInputs('m-1', 'h-1', 'pii', ['d-1'])).toBeNull();
    expect(f.writes.count).toBe(0);
  });

  it('runs a reconcile asked during one once more after it, and lets later calls join that queued run', async () => {
    const f = fixture();
    let release!: () => void;
    const first = new Promise<void>((resolve) => (release = resolve));
    let runs = 0;
    jest.spyOn(f.service as any, 'reconcileOnce').mockImplementation(async () => {
      runs++;
      if (runs === 1) await first;
      return { pairsEvaluated: runs, findingsWritten: 0, findingsDeleted: 0 };
    });
    const a = f.service.reconcileModel('m-1');
    const b = f.service.reconcileModel('m-1');
    const c = f.service.reconcileModel('m-1');
    expect(b).toBe(c);
    expect(runs).toBe(1);
    release();
    expect((await a).pairsEvaluated).toBe(1);
    expect((await b).pairsEvaluated).toBe(2);
    expect(runs).toBe(2);
    // Nothing in flight any more: the next call starts its own run.
    expect((await f.service.reconcileModel('m-1')).pairsEvaluated).toBe(3);
  });
});

describe('HeldEvaluationService — sweeps', () => {
  it('sweeps every model at start, and registers for later installs', async () => {
    const f = fixture();
    const listeners: Array<(names: string[]) => void> = [];
    (f.service as any).moduleManagement = { onModulesInstalled: (l: (names: string[]) => void) => listeners.push(l) };
    f.answers.set('MATCH (m:Model)', () => [{ modelId: 'm-2' }, { modelId: 'm-1' }]);
    const reconcile = jest.spyOn(f.service, 'reconcileModel').mockResolvedValue({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    f.service.onApplicationBootstrap();
    await (f.service as any).sweeping;
    expect(reconcile.mock.calls.map((c) => c[0])).toEqual(['m-1', 'm-2']);
    expect(listeners).toHaveLength(1);
  });

  it('sweeps every model after an install of a module with an afterInstall hook, which may write anywhere', async () => {
    const f = fixture(undefined, { hooked: { afterInstall: async () => undefined }, plain: {} });
    const listeners: Array<(names: string[]) => void> = [];
    (f.service as any).moduleManagement = { onModulesInstalled: (l: (names: string[]) => void) => listeners.push(l) };
    const sweep = jest.spyOn(f.service, 'requestSweep').mockResolvedValue();
    f.service.onApplicationBootstrap();
    listeners[0](['plain']);
    listeners[0](['plain', 'hooked']);
    expect(sweep.mock.calls.map((c) => c[0])).toEqual(['all', ['plain'], 'all']);
  });

  it('gives several resets of a module with a hook in a row at most two full sweeps, the queued one absorbing scoped ones', async () => {
    const f = fixture(undefined, { hooked: { afterInstall: async () => undefined }, plain: {} });
    const listeners: Array<(names: string[]) => void> = [];
    (f.service as any).moduleManagement = { onModulesInstalled: (l: (names: string[]) => void) => listeners.push(l) };
    let release!: () => void;
    const first = new Promise<void>((resolve) => (release = resolve));
    const scopes: unknown[] = [];
    jest.spyOn(f.service as any, 'sweep').mockImplementation(async (scope: any) => {
      scopes.push(scope === 'all' ? 'all' : [...scope].sort());
      if (scopes.length === 1) await first;
    });
    f.service.onApplicationBootstrap();
    listeners[0](['plain']);
    for (let i = 0; i < 5; i++) listeners[0](['hooked']);
    listeners[0](['plain']);
    release();
    await (f.service as any).sweeping;
    expect(scopes).toEqual(['all', 'all']);
  });

  it('after an install, sweeps only the models those modules\' data classes reach', async () => {
    const f = fixture();
    f.answers.set('(t:DataClass)<-[:IS_INSTANCE_OF]-(d:Data)', () => [{ modelId: 'm-3' }, { modelId: 'm-1' }]);
    const reconcile = jest.spyOn(f.service, 'reconcileModel').mockResolvedValue({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
    await f.service.requestSweep(['mod-a']);
    expect(reconcile.mock.calls.map((c) => c[0])).toEqual(['m-1', 'm-3']);
    expect(f.statements.some((s) => s.query.includes('MATCH (m:Model)\n'))).toBe(false);
    for (const s of f.statements.filter((x) => x.query.includes('UNWIND $moduleNames'))) expect(s.params.moduleNames).toEqual(['mod-a']);
  });

  it('coalesces the installs asked for while a sweep runs into one more sweep over their modules', async () => {
    const f = fixture();
    let release!: () => void;
    const first = new Promise<void>((resolve) => (release = resolve));
    const scopes: string[][] = [];
    jest.spyOn(f.service as any, 'sweep').mockImplementation(async (scope: any) => {
      scopes.push(scope === 'all' ? ['all'] : [...scope].sort());
      if (scopes.length === 1) await first;
    });
    const done = f.service.requestSweep(['a']);
    void f.service.requestSweep(['b']);
    void f.service.requestSweep(['c']);
    release();
    await done;
    expect(scopes).toEqual([['a'], ['b', 'c']]);
  });

  it('goes on past a model that fails, and stops between models on shutdown', async () => {
    const f = fixture();
    f.answers.set('MATCH (m:Model)', () => [{ modelId: 'm-1' }, { modelId: 'm-2' }, { modelId: 'm-3' }]);
    const seen: string[] = [];
    jest.spyOn(f.service, 'reconcileModel').mockImplementation(async (modelId: string) => {
      seen.push(modelId);
      if (modelId === 'm-1') throw new Error('down');
      if (modelId === 'm-2') void f.service.onModuleDestroy();
      return { pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 };
    });
    await f.service.requestSweep('all');
    expect(seen).toEqual(['m-1', 'm-2']);
  });
});


describe('HeldEvaluationService — elements', () => {
  it('re-evaluates a data item\'s holders and those whose findings still name it, in its model, and no flow', async () => {
    const f = fixture();
    f.answers.set('MATCH (:Data {id: $itemId})<-[:CONTAINS]-(m:Model)', () => [{ modelId: 'm-1' }]);
    f.answers.set('<-[:HANDLES]-(h)', () => [{ holderId: 'h-2' }]);
    f.answers.set('<-[:AFFECTS_DATA]-(e:Exposure)', () => [{ holderId: 'h-1' }, { holderId: 'h-2' }]);
    states.push(STORE);
    await f.service.reevaluateElement('d-1');
    expect(f.setInstantiation.runExclusive.mock.calls.map((c: any[]) => c[0])).toEqual(['h-1', 'h-2']);
    const itemReads = f.statements.filter((s) => /\$itemId(?!s)/.test(s.query) && s.query.includes('$modelId'));
    expect(itemReads.length).toBe(2);
    expect(itemReads.every((s) => s.params.modelId === 'm-1' && s.params.itemId === 'd-1')).toBe(true);
    // Nothing reads or writes a flow.
    expect(f.statements.some((s) => s.query.includes('DataFlow'))).toBe(false);
  });

  it('does nothing for an element that is no data item: no held input reads a holder\'s or a flow\'s answers', async () => {
    const f = fixture();
    await f.service.reevaluateElement('h-1');
    expect(f.statements).toHaveLength(1);
    expect(f.setInstantiation.runExclusive).not.toHaveBeenCalled();
    expect(f.writes.count).toBe(0);
  });

  it('registers itself with the save path', () => {
    const f = fixture();
    f.service.onModuleInit();
    expect(f.setInstantiation.registerHeldEvaluation).toHaveBeenCalledWith(f.service);
  });
});

/** One module, prefix `copy`, with one judged field whose `not_stored` answer means no finding. */
const JUDGED_FIELDS = [
  {
    prefix: 'copy',
    contribution: {
      target: 'dataItemHolder',
      label: 'Copy',
      properties: { dtx_copy_kind: { type: 'string', title: 'Kind', oneOf: ['none', 'storage', 'not_stored'].map((v) => ({ const: v, title: v })) } },
      columns: ['dtx_copy_kind'],
      shortLabels: { dtx_copy_kind: { none: 'None', storage: 'Storage', not_stored: 'Not stored' } },
      gapHolderTypes: ['STORE'],
      weakestFirst: { dtx_copy_kind: ['none', 'storage', 'not_stored'] },
      judged: ['dtx_copy_kind'],
      noFinding: { dtx_copy_kind: ['not_stored'] },
    },
  },
];
const JUDGED_HASH = judgedDeclarationsHash(judgedDeclarations(JUDGED_FIELDS as any));
/** The evaluator part a current entry carries with those declarations loaded. */
const judgedPart = () => heldEvaluatorPart('p1', '1.0.0', '1.0.0', JUDGED_HASH, HELD_EVALUATION_REVISION);
const linksOf = (fields: any[] = JUDGED_FIELDS, rejected: string[] = []): LinkState => ({ fields, rejected: new Set(rejected) });

describe('HeldEvaluationService — judged link fields', () => {
  it('passes each pair\'s judged values to the rules, and stamps the declarations hash into the evaluator part', async () => {
    const getHeldExposures = jest.fn(async () => []);
    const f = fixture({ getHeldExposures }, undefined, linksOf());
    const state: HolderState = JSON.parse(JSON.stringify(STORE));
    state.holdings[0].edges = [{ dtx_copy_kind: 'storage' }];
    states.push(state);
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    const inputs = (getHeldExposures.mock.calls as any[]).map((c) => c[0].holding.copy);
    expect(inputs).toEqual(expect.arrayContaining([{ kind: 'storage' }, { kind: 'unrecorded' }]));
    const stamps = f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params;
    const part = heldEvaluatorPart('p1', '1.0.0', '1.0.0', JUDGED_HASH, HELD_EVALUATION_REVISION);
    expect(stamps.entries.map((e: any) => parseHeldStampEntry(e.entry)!.policyHash)).toEqual([part, part]);
  });

  it('asks no rule about a pair whose judged value is a no-finding answer, and writes and stamps it like one with no finding', async () => {
    const getHeldExposures = jest.fn(async () => [{ name: 'A', type: 't', category: 'c' }]);
    const f = fixture({ getHeldExposures }, undefined, linksOf());
    const state: HolderState = JSON.parse(JSON.stringify(STORE));
    state.holdings[0].edges = [{ dtx_copy_kind: 'not_stored' }];
    states.push(state);
    await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
    expect(getHeldExposures).toHaveBeenCalledTimes(1);
    const mark = f.statements.find((s) => s.query.includes('heldData = true'))!;
    expect(mark.params.rows).toEqual([{ name: 'A', aboutDataIds: ['d-1'] }]);
    expect(f.statements.find((s) => s.query.includes('dethernety_held_stamp = ['))!.params.entries.map((e: any) => e.itemId)).toEqual(['d-1', 'd-2']);
  });

  it('finds a unit stamped under other judged declarations out of date, and one stamped under these current', async () => {
    const stampedUnder = (judgedHash: string) => {
      const plan = planHolder(STORE, judgedDeclarations(JUDGED_FIELDS as any));
      const state: HolderState = JSON.parse(JSON.stringify(STORE));
      const part = heldEvaluatorPart('p1', '1.0.0', '1.0.0', judgedHash, HELD_EVALUATION_REVISION);
      for (const holding of state.holdings) {
        const pair = plan.units[0].pairs.find((p) => p.itemId === holding.itemId)!;
        holding.edges = holding.edges.map((e) => ({ ...e, dethernety_held_stamp: [heldStampEntry('pii', part, pair.hash, heldNamesHash([]))] }));
      }
      return state;
    };
    const f = fixture(undefined, undefined, linksOf());
    states.push(stampedUnder(JUDGED_HASH));
    expect(await (f.service as any).holderIsStale('m-1', 'h-1')).toBe(false);
    states.push(stampedUnder('-'));
    expect(await (f.service as any).holderIsStale('m-1', 'h-1')).toBe(true);
  });

  describe('the gate', () => {
    /** The holder's state as its own read returns it, with these modules marked as declaring judged fields. */
    const withMarks = (rows: { name: string; version: string | null }[]): HolderState => ({ ...JSON.parse(JSON.stringify(STORE)), judgedModules: rows });
    const warnings = (f: Fixture) => ((f.service as any).logger.warn as jest.Mock).mock.calls.filter((c) => String(c[0]).includes('judged link fields'));

    it.each([
      ['not loaded', {}, [{ name: 'gen', version: '1.0.0' }], []],
      ['loaded on another version than the graph records', { gen: {} }, [{ name: 'gen', version: '2.0.0' }], []],
      ['loaded without a recorded version', { gen: {} }, [{ name: 'gen', version: null }], []],
      ['loaded with its contribution rejected', { gen: {} }, [{ name: 'gen', version: '1.0.0' }], ['gen']],
      // Two modules that claim one prefix are both rejected: both hold the units back.
      ['claiming a prefix another module claims too', { gen: {}, other: {} }, [{ name: 'gen', version: '1.0.0' }, { name: 'other', version: '1.0.0' }], ['gen', 'other']],
    ])('leaves every held unit as it is while a module that declares judged fields is %s, with one warning', async (_name, extra, rows, rejected) => {
      const getHeldExposures = jest.fn(async () => []);
      const module = { getHeldExposures };
      const f = fixture(module, { 'data-mod': module, ...extra } as any, linksOf(JUDGED_FIELDS, rejected as string[]));
      states.push(withMarks(rows as any));
      expect(await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
      expect(getHeldExposures).not.toHaveBeenCalled();
      expect(f.writes.count).toBe(0);
      expect(warnings(f)).toHaveLength(1);
      expect(JSON.stringify(warnings(f)[0])).toContain((rows as any[])[0].name);
      states.push(withMarks(rows as any));
      expect(await (f.service as any).holderIsStale('m-1', 'h-1')).toBe(false);
      // The evaluation context cannot be named while the gate is closed.
      states.push(withMarks(rows as any));
      await expect(f.service.heldContextInputs('m-1', 'h-1', 'pii', ['d-1'])).rejects.toBeInstanceOf(HeldBackError);
    });

    it('evaluates as usual when every marked module is loaded on the recorded version with its contribution accepted', async () => {
      const getHeldExposures = jest.fn(async () => []);
      const module = { getHeldExposures };
      const f = fixture(module, { 'data-mod': module, gen: {} }, linksOf());
      states.push(withMarks([{ name: 'gen', version: '1.0.0' }]));
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      expect(getHeldExposures).toHaveBeenCalledTimes(2);
      expect(warnings(f)).toHaveLength(0);
    });

    it('warns once while the same modules hold evaluation back, and again when they change', async () => {
      const f = fixture(undefined, undefined, linksOf());
      for (const rows of [[{ name: 'gen', version: '1.0.0' }], [{ name: 'gen', version: '1.0.0' }], [{ name: 'other', version: '1.0.0' }]]) {
        states.push(withMarks(rows));
        await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      }
      expect(warnings(f).map((c) => (c[1] as any).modules.map((m: { name: string }) => m.name))).toEqual([['gen'], ['other']]);
    });

    it('sweeps every model once when the gate opens after it was closed, and evaluates again', async () => {
      const getHeldExposures = jest.fn(async () => []);
      const module = { getHeldExposures };
      const f = fixture(module, { 'data-mod': module }, linksOf());
      const sweep = jest.spyOn(f.service, 'requestSweep').mockResolvedValue();
      states.push(withMarks([{ name: 'gen', version: '1.0.0' }]));
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      expect(sweep).not.toHaveBeenCalled();
      states.push(STORE);
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      expect(sweep.mock.calls).toEqual([['all']]);
      expect(getHeldExposures).toHaveBeenCalledTimes(2);
      states.push(STORE);
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      expect(sweep).toHaveBeenCalledTimes(1);
    });

    it('writes nothing when an install marks a module between its plan and its write: the re-read sees the mark', async () => {
      const getHeldExposures = jest.fn(async () => []);
      const module = { getHeldExposures };
      const f = fixture(module, { 'data-mod': module }, linksOf());
      // The plan's read has no mark; the write's re-read, and the next attempt's read, have one.
      states.push(STORE, withMarks([{ name: 'gen', version: '2.0.0' }]));
      expect(await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }])).toEqual({ pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 });
      expect(f.statements.some((s) => s.query.includes('dethernety_held_stamp = ['))).toBe(false);
      expect(warnings(f)).toHaveLength(1);
    });

    it('gives each module its reason, and warns again when a reason changes', async () => {
      const f = fixture(undefined, { 'data-mod': { getHeldExposures: jest.fn(async () => []) }, gen: {} }, linksOf(JUDGED_FIELDS, ['gen']));
      states.push(withMarks([{ name: 'absent', version: '1.0.0' }, { name: 'gen', version: '1.0.0' }]));
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      states.push(withMarks([{ name: 'absent', version: '1.0.0' }, { name: 'gen', version: null }]));
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      states.push(withMarks([{ name: 'gen', version: '2.0.0' }]));
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      expect(warnings(f).map((c) => (c[1] as any).modules)).toEqual([
        [
          { name: 'absent', reason: 'not loaded' },
          { name: 'gen', reason: 'contributions not accepted' },
        ],
        [
          { name: 'absent', reason: 'not loaded' },
          { name: 'gen', reason: 'no recorded version' },
        ],
        [{ name: 'gen', reason: 'another version' }],
      ]);
    });

    it('starts the opening sweep outside the holder\'s exclusion, so the sweep evaluates that holder and the next one', async () => {
      // The real exclusion: a call made from inside an operation that holds the element is refused.
      const exclusion = Object.assign(Object.create(SetInstantiationAttributesService.prototype), {
        exclusiveHeld: new AsyncLocalStorage(),
        concurrentOperations: new Map(),
        logger: { warn: () => undefined, debug: () => undefined, log: () => undefined },
        config: { operationTimeout: 60_000 },
      });
      const getHeldExposures = jest.fn(async () => []);
      const module = { getHeldExposures };
      const f = fixture(module, { 'data-mod': module }, linksOf());
      const exclusive = jest.fn((id: string, type: any, op: () => Promise<unknown>) => exclusion.runExclusive(id, type, op));
      f.setInstantiation.runExclusive = exclusive;
      f.setInstantiation.outsideExclusive = (fn: () => unknown) => exclusion.outsideExclusive(fn);
      f.answers.set('MATCH (m:Model)', () => [{ modelId: 'm-1' }]);
      f.answers.set('RETURN DISTINCT h.id AS holderId', () => [{ holderId: 'h-1' }, { holderId: 'h-2' }]);
      // Closed first; every later read (the opening one, then the sweep's) has no mark, and no stamp: both holders stale.
      states.push(withMarks([{ name: 'gen', version: '1.0.0' }]));
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      states.push(STORE);
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      await (f.service as any).sweeping;
      const failed = ((f.service as any).logger.warn as jest.Mock).mock.calls.filter((c) => String(c[0]).includes('could not be reconciled'));
      expect(failed).toEqual([]);
      expect(exclusive.mock.calls.map((c) => c[0])).toEqual(['h-1', 'h-1', 'h-1', 'h-2']);
    });
  });

  describe('an install', () => {
    const boot = (links: LinkState, registry: Record<string, any> = { 'data-mod': { getHeldExposures: jest.fn(async () => []) } }) => {
      const f = fixture(registry['data-mod'], registry, links);
      const listeners: Array<(names: string[]) => void> = [];
      (f.service as any).moduleManagement = { onModulesInstalled: (l: (names: string[]) => void) => listeners.push(l) };
      const sweep = jest.spyOn(f.service, 'requestSweep').mockResolvedValue();
      f.service.onApplicationBootstrap();
      sweep.mockClear();
      return { f, sweep, install: (names: string[]) => listeners[0](names) };
    };

    it('sweeps every model when it changed the judged declarations', () => {
      const links = linksOf([]);
      const { sweep, install } = boot(links);
      links.fields = JUDGED_FIELDS;
      install(['gen']);
      expect(sweep.mock.calls).toEqual([['all']]);
    });

    it('sweeps only its modules\' models when the judged declarations did not change', () => {
      const links = linksOf();
      const { sweep, install } = boot(links);
      links.fields = JSON.parse(JSON.stringify(JUDGED_FIELDS)).map((f: any) => ({ ...f, contribution: { ...f.contribution, label: 'Renamed' } }));
      install(['gen']);
      expect(sweep.mock.calls).toEqual([[['gen']]]);
    });

    it('sweeps every model while the gate is closed', async () => {
      const { f, sweep, install } = boot(linksOf());
      states.push({ ...JSON.parse(JSON.stringify(STORE)), judgedModules: [{ name: 'gen', version: '1.0.0' }] });
      await f.service.reevaluatePairs('m-1', [{ holderId: 'h-1', dataItemId: 'd-1' }]);
      install(['plain']);
      expect(sweep.mock.calls).toEqual([['all']]);
    });
  });
});
