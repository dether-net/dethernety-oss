// The register's operations, pinned on the statements and parameters they send, through a recording fake session
// (the live specs under test/integration run them against both engines). Each guarded write locks its node before
// it reads what the write depends on; the module's hook runs before the write transaction, once per request.

import neo4j from 'neo4j-driver';
import { RISK_CAPS, RISK_ERROR_CODES, RISK_REFID_COLLISION_MESSAGE, writeLockClause } from '@dethernety/dt-module';
import { exampleRiskEvidenceModule } from '@dethernety/dt-module/testing/risk-evidence';
import { RiskRegisterError } from '../shared/risk-register/errors';
import { RiskJudges } from '../shared/risk-register/judge';
import { RiskRegisterStore, RiskSession } from '../shared/risk-register/store';
import {
  COUNT_OTHER_KEYS,
  CREATE_RISK,
  DELETE_KEY_EDGES,
  DELETE_RISK,
  LOCK_RISK,
  MINT_REFID_READ,
  READ_NATIVE_ELEMENT,
  READ_NATIVE_EXPOSURE,
  READ_REGISTER,
  READ_RISK_STATE,
  REFID_TAKEN,
  RISK_REGISTER_ALL,
  RISK_REGISTER_ALL_BY_MODELS,
  UNLINK,
} from '../shared/risk-register/cypher';

const LOCK_R = writeLockClause('r');
const LOCK_M = writeLockClause('m');
const ISO = '2026-10-22T10:00:00.000Z';
const RISK = { causeText: 'cause', eventText: 'event', impactText: 'impact', origin: 'manual' };
const EVIDENCE = { evidenceKey: 'ex:item-1', label: 'Item 1', anchors: [{ label: 'Component', id: 'c1' }], weight: 3 };
const STORED_EDGE = { evidenceKey: 'ex:item-1', source: 'example-judge', weight: 2, pinned: false, scale: 10, linkedAt: 'x' };

type Row = Record<string, unknown>;
const rec = (row: Row) => ({ get: (k: string) => row[k] });

interface FakeOptions {
  fail?: (q: string) => unknown;
  /** No risk on the pre-read. */
  noRisk?: boolean;
  /** The risk is gone when read behind the lock. */
  goneBehindLock?: boolean;
  /** The stored edges of the key, before the lock and behind it. */
  stored?: Row[];
  storedBehindLock?: Row[];
  /** How many anchors the link statement finds. */
  linked?: (ids: string[]) => number;
  refIdTaken?: number;
  /** executeWrite runs its work this many times (a driver retry). */
  writeRuns?: number;
  /** What the native reads find: rows of the element read, and of the exposure read. */
  nativeElement?: Row[];
  nativeExposure?: Row[];
  /** How many other keys the risk carries: what the evidence-key cap counts. */
  otherKeys?: number;
  /** What the cross-model reads return. */
  allRows?: Row[];
  /** The model's stored refId high-water marks, and its live risks' refIds, as the mint reads them. */
  marks?: unknown;
  mintRows?: Row[];
}

function fakeSession(opts: FakeOptions = {}) {
  const calls: { q: string; p: Record<string, unknown>; inWrite: boolean }[] = [];
  const events: string[] = [];
  let inWrite = false;
  let behindLock = false;
  const run = async (q: string, p: Record<string, unknown> = {}) => {
    calls.push({ q, p, inWrite });
    const failure = opts.fail?.(q);
    if (failure) throw failure;
    if (q === MINT_REFID_READ) return { records: [rec({ modelName: 'Payments', rows: opts.mintRows ?? [], marks: opts.marks ?? null })] };
    if (q === CREATE_RISK) return { records: [rec({ riskId: p.riskId })] };
    if (q === LOCK_RISK) {
      behindLock = true;
      return { records: opts.noRisk ? [] : [rec({ id: p.riskId })] };
    }
    if (q === READ_RISK_STATE) {
      const gone = opts.noRisk || (behindLock && opts.goneBehindLock);
      const rows = behindLock && opts.storedBehindLock ? opts.storedBehindLock : (opts.stored ?? []);
      // A row is an edge's properties, on EVIDENCE's anchor, unless it names its own ({ props, label, id }).
      const stored = rows.map((row) => ('props' in row ? row : { props: row, label: 'Component', id: 'c1' }));
      return { records: gone ? [] : [rec({ modelId: 'm1', origin: 'manual', treatment: 'undecided', stored })] };
    }
    if (q === READ_NATIVE_ELEMENT) return { records: (opts.nativeElement ?? [{ label: 'Component', name: 'Order service' }]).map(rec) };
    if (q === READ_NATIVE_EXPOSURE) {
      return { records: (opts.nativeExposure ?? [{ name: 'Weak TLS', score: 7.5, elementName: 'Order service', elementLabels: ['Component'] }]).map(rec) };
    }
    if (q === RISK_REGISTER_ALL || q === RISK_REGISTER_ALL_BY_MODELS) return { records: (opts.allRows ?? []).map(rec) };
    if (q === REFID_TAKEN) return { records: [rec({ n: neo4j.int(opts.refIdTaken ?? 0) })] };
    if (q === COUNT_OTHER_KEYS) return { records: [rec({ keys: neo4j.int(opts.otherKeys ?? 0) })] };
    if (q.includes('AS linked')) {
      const ids = p.ids as string[];
      return { records: [rec({ linked: neo4j.int(opts.linked ? opts.linked(ids) : ids.length) })] };
    }
    if (q === UNLINK) return { records: [rec({ removed: neo4j.int(1) })] };
    if (q === DELETE_RISK) return { records: [rec({ removed: neo4j.int(1) })] };
    if (q.includes('RETURN r.rev AS rev')) return { records: [rec({ rev: neo4j.int(1) })] };
    if (q === READ_REGISTER) return { records: [] };
    return { records: [] };
  };
  const session: RiskSession = {
    executeRead: async (work) => {
      events.push('read');
      return work({ run });
    },
    executeWrite: async (work) => {
      events.push('write');
      let result: any;
      for (let i = 0; i < (opts.writeRuns ?? 1); i++) {
        inWrite = true;
        behindLock = false;
        try {
          result = await work({ run });
        } finally {
          inWrite = false;
        }
      }
      return result;
    },
  };
  return { session, calls, events, statements: () => calls.map((c) => c.q) };
}

function makeStore(overrides: Partial<{ module: any; origins: Map<string, string>; allLimit: number }> = {}) {
  const hookCalls: unknown[] = [];
  const module = overrides.module ?? {
    ...exampleRiskEvidenceModule,
    validateRiskEvidence: (evidence: any, ctx: any) => {
      hookCalls.push({ evidence, ctx });
      return exampleRiskEvidenceModule.validateRiskEvidence(evidence, ctx);
    },
  };
  const judges: RiskJudges = {
    judgeOf: (kind) => (kind === 'ex' ? { moduleName: 'example-judge', module } : null),
    origins: () => overrides.origins ?? new Map([['sample', 'example-judge']]),
  };
  const warnings: unknown[] = [];
  const store = new RiskRegisterStore(judges, { warn: (m, meta) => warnings.push({ m, meta }) }, { newId: () => 'risk-1', allLimit: overrides.allLimit });
  return { store, hookCalls, warnings };
}

const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'none';
  } catch (e) {
    return e instanceof RiskRegisterError ? e.code : `other: ${String(e)}`;
  }
};

/** Every parameter value, nested ones included. */
function hasUndefined(value: unknown): boolean {
  if (value === undefined) return true;
  if (Array.isArray(value)) return value.some(hasUndefined);
  if (value && typeof value === 'object' && !neo4j.isInt(value)) return Object.values(value).some(hasUndefined);
  return false;
}

describe('create', () => {
  it('mints behind the model lock, creates, and links the seed evidence, in one write transaction', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await expect(store.create(fake.session, 'm1', { ...RISK, evidence: EVIDENCE }, 'alice', ISO)).resolves.toBe('risk-1');
    const [mint, create, link] = fake.calls;
    expect(mint.q).toBe(MINT_REFID_READ);
    expect(mint.q.indexOf(LOCK_M)).toBeLessThan(mint.q.indexOf('OPTIONAL MATCH (m)-[:HAS_RISK]'));
    expect(create.q).toBe(CREATE_RISK);
    expect(create.p).toMatchObject({ modelId: 'm1', riskId: 'risk-1', refId: 'DT-PAYMENTS-261022-1' });
    expect(create.p.fields).toEqual({ ...RISK, treatment: 'undecided' });
    expect(link.q).toContain('MATCH (a:Component {id: anchorId})');
    expect(link.p).toEqual({
      riskId: 'risk-1',
      ids: ['c1'],
      evidenceKey: 'ex:item-1',
      props: {
        evidenceKey: 'ex:item-1',
        source: 'example-judge',
        label: 'Item 1',
        evidenceSentence: '',
        // Whole numbers go as integers, so they are stored as integers, not floats.
        weight: neo4j.int(3),
        note: null,
        pinned: false,
        scale: neo4j.int(10),
        linkedBy: 'alice',
        linkedAt: ISO,
      },
    });
    expect(fake.calls.every((c) => c.inWrite)).toBe(true);
  });

  it('runs the hook before the write transaction, once, even when the driver retries the work', async () => {
    const { store, hookCalls } = makeStore();
    const fake = fakeSession({ writeRuns: 3 });
    await store.create(fake.session, 'm1', { ...RISK, evidence: EVIDENCE }, 'alice', ISO);
    expect(hookCalls).toHaveLength(1);
    expect(hookCalls[0]).toMatchObject({ ctx: { op: 'create', origin: 'manual', treatment: 'undecided', stored: null } });
  });

  it("stores the high-water mark with the risk, so a deleted risk's refId is not minted again", async () => {
    const { store } = makeStore();
    // The day's newest risk, DT-PAYMENTS-261022-3, was deleted: only -1 is live, and the mark holds -3.
    const fake = fakeSession({
      mintRows: [{ refId: 'DT-PAYMENTS-261022-1', createdAt: ISO }],
      marks: ['DT-PAYMENTS-261022-3', 'GRC-261022-2', 'DT-PAYMENTS-261021-9', 'DT-PAYMENTS-261020-5'],
    });
    await store.create(fake.session, 'm1', RISK, 'alice', ISO);
    const create = fake.calls[1];
    expect(create.q).toBe(CREATE_RISK);
    expect(create.p.refId).toBe('DT-PAYMENTS-261022-4');
    // The mark it supersedes and the mark of two days back go; another prefix's mark of the day, and yesterday's,
    // stay.
    expect(create.p.marks).toEqual(['GRC-261022-2', 'DT-PAYMENTS-261021-9', 'DT-PAYMENTS-261022-4']);
  });

  it('a model with no marks yet gets its first with its first risk', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await store.create(fake.session, 'm1', RISK, 'alice', ISO);
    expect(fake.calls[1].p).toMatchObject({ refId: 'DT-PAYMENTS-261022-1', marks: ['DT-PAYMENTS-261022-1'] });
  });

  it('stamps a named treatment other than undecided at birth', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await store.create(fake.session, 'm1', { ...RISK, treatment: 'mitigate' }, 'alice', ISO);
    expect(fake.calls[1].p.fields).toEqual({ ...RISK, treatment: 'mitigate', treatmentSetBy: 'alice', treatmentSetAt: ISO });
  });

  it('a model that does not exist answers null with nothing created', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    const run = fake.session.executeWrite;
    fake.session.executeWrite = (work) => run(async (tx) => work({ run: async (q, p) => (q === MINT_REFID_READ ? { records: [] } : tx.run(q, p)) }));
    await expect(store.create(fake.session, 'nope', RISK, 'alice', ISO)).resolves.toBeNull();
    expect(fake.statements()).not.toContain(CREATE_RISK);
    await expect(store.create(fakeSession().session, '', RISK, 'alice', ISO)).resolves.toBeNull();
  });

  it('a node deleted concurrently answers null; an anchor outside the model is refused', async () => {
    const { store } = makeStore();
    const gone = { code: 'Neo.ClientError.Statement.EntityNotFound' };
    await expect(store.create(fakeSession({ fail: (q) => (q === CREATE_RISK ? gone : null) }).session, 'm1', RISK, 'a', ISO)).resolves.toBeNull();
    const short = fakeSession({ linked: () => 0 });
    await expect(codeOf(store.create(short.session, 'm1', { ...RISK, evidence: EVIDENCE }, 'a', ISO))).resolves.toBe(RISK_ERROR_CODES.anchorNotFound);
    await expect(store.create(fakeSession({ linked: () => 0 }).session, 'm1', { ...RISK, evidence: EVIDENCE }, 'a', ISO)).rejects.toThrow(
      "riskRegisterCreate: 1 of 1 :Component anchor(s) not found in the risk's model",
    );
  });

  it("a module origin needs that module's evidence; the hook's own rules come back as refusals", async () => {
    const { store } = makeStore();
    await expect(codeOf(store.create(fakeSession().session, 'm1', { ...RISK, origin: 'sample' }, 'a', ISO))).resolves.toBe(RISK_ERROR_CODES.inputInvalid);
    await expect(
      codeOf(store.create(fakeSession().session, 'm1', { ...RISK, origin: 'sample', treatment: 'accept', evidence: EVIDENCE }, 'a', ISO)),
    ).resolves.toBe(RISK_ERROR_CODES.evidenceRefused);
    await expect(store.create(fakeSession().session, 'm1', { ...RISK, origin: 'sample', evidence: EVIDENCE }, 'a', ISO)).resolves.toBe('risk-1');
  });

  it('a module origin of no loaded module is an unknown origin', async () => {
    const { store } = makeStore({ origins: new Map() });
    await expect(store.create(fakeSession().session, 'm1', { ...RISK, origin: 'sample' }, 'a', ISO)).rejects.toThrow(/origin must be one of/);
  });
});

describe('link', () => {
  it('pre-reads, judges, then locks, reads again behind the lock, and links', async () => {
    const { store, hookCalls } = makeStore();
    const fake = fakeSession();
    await expect(store.link(fake.session, 'r-1', EVIDENCE, 'alice', ISO)).resolves.toBe(true);
    expect(fake.events).toEqual(['read', 'write']);
    expect(fake.statements()).toEqual([READ_RISK_STATE, LOCK_RISK, READ_RISK_STATE, COUNT_OTHER_KEYS, expect.stringContaining('AS linked')]);
    expect(LOCK_RISK).toContain(LOCK_R);
    expect(hookCalls).toHaveLength(1);
    expect(hookCalls[0]).toMatchObject({ ctx: { op: 'link', origin: 'manual', treatment: 'undecided', stored: null } });
  });

  it('a link past RISK_CAPS.evidenceKeys distinct keys is refused behind the lock, and nothing is linked', async () => {
    const { store } = makeStore();
    const full = fakeSession({ otherKeys: RISK_CAPS.evidenceKeys });
    let message = '';
    const code = await store.link(full.session, 'r-1', EVIDENCE, 'a', ISO).catch((e) => {
      message = e.message;
      return e.code;
    });
    expect(code).toBe(RISK_ERROR_CODES.inputInvalid);
    expect(message).toBe(`riskRegisterLink: a risk carries at most ${RISK_CAPS.evidenceKeys} pieces of evidence; unlink one first`);
    const count = full.calls.find((c) => c.q === COUNT_OTHER_KEYS)!;
    expect(count).toMatchObject({ p: { riskId: 'r-1', evidenceKey: 'ex:item-1' }, inWrite: true });
    expect(full.statements().indexOf(COUNT_OTHER_KEYS)).toBeGreaterThan(full.statements().indexOf(LOCK_RISK));
    expect(full.statements().some((q) => q.includes('AS linked'))).toBe(false);
    // One short of the cap links; native evidence is counted the same way.
    await expect(store.link(fakeSession({ otherKeys: RISK_CAPS.evidenceKeys - 1 }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(true);
    await expect(codeOf(store.link(fakeSession({ otherKeys: RISK_CAPS.evidenceKeys }).session, 'r-1', { evidenceKey: 'element:c1' }, 'a', ISO))).resolves.toBe(
      RISK_ERROR_CODES.inputInvalid,
    );
  });

  it('a relink replaces a carried key and is not counted against the cap', async () => {
    const { store } = makeStore();
    const fake = fakeSession({ stored: [STORED_EDGE], otherKeys: RISK_CAPS.evidenceKeys });
    await expect(store.relink(fake.session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(true);
    expect(fake.statements()).not.toContain(COUNT_OTHER_KEYS);
  });

  it('a risk out of scope answers false, before the hook or behind the lock', async () => {
    const { store, hookCalls } = makeStore();
    await expect(store.link(fakeSession({ noRisk: true }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(false);
    expect(hookCalls).toHaveLength(0);
    await expect(store.link(fakeSession({ goneBehindLock: true }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(false);
    await expect(store.link(fakeSession().session, '', EVIDENCE, 'a', ISO)).resolves.toBe(false);
  });

  it('a node gone answers false; a conflict the driver gave up on, and a missing anchor, are thrown', async () => {
    const { store } = makeStore();
    const gone = { code: 'Neo.ClientError.Statement.EntityNotFound' };
    const conflict = new Error('Cannot resolve conflicting transactions');
    await expect(store.link(fakeSession({ fail: (q) => (q === LOCK_RISK ? gone : null) }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(false);
    await expect(store.link(fakeSession({ fail: (q) => (q === LOCK_RISK ? conflict : null) }).session, 'r-1', EVIDENCE, 'a', ISO)).rejects.toBe(conflict);
    await expect(codeOf(store.link(fakeSession({ linked: () => 0 }).session, 'r-1', EVIDENCE, 'a', ISO))).resolves.toBe(RISK_ERROR_CODES.anchorNotFound);
  });

  it('links each anchor label in its own statement, the ids of a label deduplicated', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    const anchors = [
      { label: 'Component', id: 'c1' },
      { label: 'Model', id: 'm1' },
      { label: 'Component', id: 'c2' },
    ];
    await store.link(fake.session, 'r-1', { ...EVIDENCE, anchors }, 'a', ISO);
    const links = fake.calls.filter((c) => c.q.includes('AS linked'));
    expect(links.map((c) => c.p.ids)).toEqual([['c1', 'c2'], ['m1']]);
    expect(links[1].q).toContain('WHERE m.id = anchorId');
  });

  it('refuses evidence no loaded module judges before any read', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await expect(codeOf(store.link(fake.session, 'r-1', { ...EVIDENCE, evidenceKey: 'other:1' }, 'a', ISO))).resolves.toBe(
      RISK_ERROR_CODES.evidenceUnjudged,
    );
    expect(fake.calls).toHaveLength(0);
  });

  describe('a key the risk already carries', () => {
    const OTHER_ANCHOR = { props: STORED_EDGE, label: 'Component', id: 'c2' };
    const TWO_ANCHORS = { ...EVIDENCE, anchors: [{ label: 'Component', id: 'c1' }, { label: 'Component', id: 'c2' }] };

    it('on the same anchors: true, before the hook, with nothing written', async () => {
      const { store, hookCalls } = makeStore();
      const fake = fakeSession({ stored: [STORED_EDGE] });
      await expect(store.link(fake.session, 'r-1', { ...EVIDENCE, weight: 9 }, 'a', ISO)).resolves.toBe(true);
      expect(hookCalls).toHaveLength(0);
      expect(fake.events).toEqual(['read']);
    });

    it('on other anchors (one more, or another): refused before the hook, with nothing written', async () => {
      const { store, hookCalls } = makeStore();
      for (const [stored, evidence] of [
        [[STORED_EDGE], TWO_ANCHORS],
        [[OTHER_ANCHOR], EVIDENCE],
        [[STORED_EDGE, OTHER_ANCHOR], EVIDENCE],
      ] as const) {
        const fake = fakeSession({ stored: [...stored] });
        let message = '';
        await store.link(fake.session, 'r-1', evidence, 'a', ISO).catch((e) => {
          message = `${e.code} ${e.message}`;
        });
        expect(message).toBe('RISK_INPUT_INVALID riskRegisterLink: the risk already carries this evidence; relink it to change it');
        expect(fake.events).toEqual(['read']);
      }
      expect(hookCalls).toHaveLength(0);
    });

    it('linked concurrently after the pre-read: decided again behind the lock, and nothing linked', async () => {
      const { store } = makeStore();
      const same = fakeSession({ stored: [], storedBehindLock: [STORED_EDGE] });
      await expect(store.link(same.session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(true);
      expect(same.statements()).toEqual([READ_RISK_STATE, LOCK_RISK, READ_RISK_STATE]);
      const other = fakeSession({ stored: [], storedBehindLock: [OTHER_ANCHOR] });
      await expect(codeOf(store.link(other.session, 'r-1', EVIDENCE, 'a', ISO))).resolves.toBe(RISK_ERROR_CODES.inputInvalid);
      expect(other.statements()).toEqual([READ_RISK_STATE, LOCK_RISK, READ_RISK_STATE]);
    });
  });
});

describe('relink', () => {
  it('hands the hook only the scalar properties of a stored edge', async () => {
    const { store, hookCalls } = makeStore();
    const fake = fakeSession({ stored: [{ ...STORED_EDGE, list: ['a'], map: { b: 1 } }] });
    await expect(store.relink(fake.session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(true);
    expect((hookCalls[0] as any).ctx.stored).toEqual([STORED_EDGE]);
  });

  it('gives the hook the stored edges, compares them behind the lock, then replaces the edges', async () => {
    const { store, hookCalls } = makeStore();
    const fake = fakeSession({ stored: [STORED_EDGE] });
    await expect(store.relink(fake.session, 'r-1', EVIDENCE, 'alice', ISO)).resolves.toBe(true);
    expect(fake.statements()).toEqual([READ_RISK_STATE, LOCK_RISK, READ_RISK_STATE, DELETE_KEY_EDGES, expect.stringContaining('AS linked')]);
    expect(hookCalls[0]).toMatchObject({ ctx: { op: 'relink', stored: [STORED_EDGE] } });
  });

  it('answers false when the stored edges changed after the hook saw them', async () => {
    const { store } = makeStore();
    const fake = fakeSession({ stored: [STORED_EDGE], storedBehindLock: [{ ...STORED_EDGE, weight: 9 }] });
    await expect(store.relink(fake.session, 'r-1', EVIDENCE, 'alice', ISO)).resolves.toBe(false);
    expect(fake.statements()).not.toContain(DELETE_KEY_EDGES);
  });

  it('the same edges in another order are the same', async () => {
    const { store } = makeStore();
    const other = { ...STORED_EDGE, linkedAt: 'y' };
    const fake = fakeSession({ stored: [STORED_EDGE, other], storedBehindLock: [other, STORED_EDGE] });
    await expect(store.relink(fake.session, 'r-1', EVIDENCE, 'alice', ISO)).resolves.toBe(true);
  });

  it('never adds: a key the risk does not carry, or a risk out of scope, answers false', async () => {
    const { store } = makeStore();
    await expect(store.relink(fakeSession({ stored: [] }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(false);
    await expect(store.relink(fakeSession({ noRisk: true }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(false);
    await expect(store.relink(fakeSession({ stored: [STORED_EDGE], storedBehindLock: [] }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(false);
  });

  it('refuses when a stored edge has another source or none', async () => {
    const { store } = makeStore();
    for (const stored of [[{ ...STORED_EDGE, source: 'someone-else' }], [{ evidenceKey: 'ex:item-1' }]]) {
      await expect(codeOf(store.relink(fakeSession({ stored }).session, 'r-1', EVIDENCE, 'a', ISO))).resolves.toBe(RISK_ERROR_CODES.evidenceUnjudged);
    }
  });

  it("the hook's ctx.stored rule refuses a change it does not allow", async () => {
    const { store } = makeStore();
    const fake = fakeSession({ stored: [{ ...STORED_EDGE, pinned: true }] });
    await expect(codeOf(store.relink(fake.session, 'r-1', EVIDENCE, 'a', ISO))).resolves.toBe(RISK_ERROR_CODES.evidenceRefused);
  });

  it('a lost race answers false', async () => {
    const { store } = makeStore();
    const conflict = new Error('Cannot resolve conflicting transactions');
    await expect(store.relink(fakeSession({ stored: [STORED_EDGE], fail: (q) => (q === DELETE_KEY_EDGES ? conflict : null) }).session, 'r-1', EVIDENCE, 'a', ISO)).resolves.toBe(false);
  });
});

describe('update and setStatus', () => {
  it('locks the risk before the rev compare, and the model only for a refId edit', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await expect(store.update(fake.session, 'r-1', 0, { owner: 'bob' }, 'alice', ISO)).resolves.toBe(true);
    const write = fake.calls[0];
    expect(write.q.indexOf(LOCK_R)).toBeGreaterThan(-1);
    expect(write.q.indexOf(LOCK_R)).toBeLessThan(write.q.indexOf('r.rev = $expectedRev'));
    expect(write.q).not.toContain(LOCK_M);
    expect(write.p).toEqual({ riskId: 'r-1', expectedRev: neo4j.int(0), fields: { owner: 'bob' }, actor: 'alice', iso: ISO, uniqueRefId: null });

    const refFake = fakeSession();
    await store.update(refFake.session, 'r-1', 2, { refId: 'GRC-1' }, 'alice', ISO);
    expect(refFake.statements()[0]).toBe(REFID_TAKEN);
    expect(refFake.calls[1].q).toContain(LOCK_M);
    expect(refFake.calls[1].p.uniqueRefId).toBe('GRC-1');
  });

  it('stamps the treatment when the input names one', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await store.update(fake.session, 'r-1', 0, { treatment: 'undecided' }, 'alice', ISO);
    expect(fake.calls[0].p.fields).toEqual({ treatment: 'undecided', treatmentSetBy: 'alice', treatmentSetAt: ISO });
  });

  it('a refId another risk of the model holds is refused with the collision code and message', async () => {
    const { store } = makeStore();
    const promise = store.update(fakeSession({ refIdTaken: 1 }).session, 'r-1', 0, { refId: 'GRC-1' }, 'alice', ISO);
    await expect(promise).rejects.toMatchObject({ code: RISK_ERROR_CODES.refIdCollision, message: RISK_REFID_COLLISION_MESSAGE });
  });

  it('a stale rev, a lost race and a risk out of scope answer false', async () => {
    const { store } = makeStore();
    const noRow = fakeSession({ fail: () => null });
    noRow.session.executeWrite = async () => ({ records: [] }) as any;
    await expect(store.update(noRow.session, 'r-1', 0, { owner: 'x' }, 'a', ISO)).resolves.toBe(false);
    const conflict = new Error('SERIALIZATION error');
    await expect(store.setStatus(fakeSession({ fail: () => conflict }).session, 'r-1', 'closed', 0, 'a', ISO)).resolves.toBe(false);
    await expect(store.setStatus(fakeSession().session, '', 'closed', 0, 'a', ISO)).resolves.toBe(false);
    await expect(store.setStatus(fakeSession().session, 'r-1', 'closed', 1.5, 'a', ISO)).resolves.toBe(false);
  });

  it('setStatus writes the status through the guarded write', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await store.setStatus(fake.session, 'r-1', 'closed', 3, 'alice', ISO);
    expect(fake.calls[0].p).toMatchObject({ fields: { status: 'closed' }, expectedRev: neo4j.int(3) });
    await expect(codeOf(store.setStatus(fake.session, 'r-1', 'archived', 3, 'alice', ISO))).resolves.toBe(RISK_ERROR_CODES.inputInvalid);
  });
});

describe('unlink and delete', () => {
  it('lock the risk first, and a lost race answers false', async () => {
    const { store } = makeStore();
    expect(UNLINK.indexOf(LOCK_R)).toBeLessThan(UNLINK.indexOf('DELETE e'));
    expect(DELETE_RISK.indexOf(LOCK_R)).toBeLessThan(DELETE_RISK.indexOf('r.rev = $expectedRev'));
    await expect(store.unlink(fakeSession().session, 'r-1', 'ex:1')).resolves.toBe(true);
    await expect(store.delete(fakeSession().session, 'r-1', 0)).resolves.toBe(true);
    const conflict = new Error('Cannot resolve conflicting transactions');
    await expect(store.unlink(fakeSession({ fail: () => conflict }).session, 'r-1', 'ex:1')).resolves.toBe(false);
    await expect(store.delete(fakeSession({ fail: () => conflict }).session, 'r-1', 0)).resolves.toBe(false);
    await expect(store.unlink(fakeSession().session, '', 'ex:1')).resolves.toBe(false);
    await expect(store.delete(fakeSession().session, '', 0)).resolves.toBe(false);
  });

  it('never consult a module: they work with no judge loaded', async () => {
    const judges: RiskJudges = { judgeOf: () => null, origins: () => new Map() };
    const store = new RiskRegisterStore(judges, { warn: () => undefined });
    await expect(store.unlink(fakeSession().session, 'r-1', 'ex:1')).resolves.toBe(true);
    await expect(store.delete(fakeSession().session, 'r-1', 0)).resolves.toBe(true);
    await expect(store.read(fakeSession().session, 'm1')).resolves.toEqual([]);
    await expect(store.update(fakeSession().session, 'r-1', 0, { owner: 'x' }, 'a', ISO)).resolves.toBe(true);
  });
});

describe('read', () => {
  it('an empty model id reads [] without a session call', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await expect(store.read(fake.session, '')).resolves.toEqual([]);
    expect(fake.events).toEqual([]);
  });

  it('reads on a read transaction', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await store.read(fake.session, 'm1');
    expect(fake.events).toEqual(['read']);
    expect(fake.calls[0]).toMatchObject({ q: READ_REGISTER, p: { modelId: 'm1' } });
  });
});

describe('native evidence', () => {
  const linkCalls = (fake: ReturnType<typeof fakeSession>) => fake.calls.filter((c) => c.q.includes('AS linked'));
  const STAMP = { source: 'platform', linkedBy: 'alice', linkedAt: ISO };
  const noModule: RiskJudges = { judgeOf: () => null, origins: () => new Map() };

  it('element: read behind the lock, anchored on the element and the risk’s model, with no module consulted', async () => {
    const store = new RiskRegisterStore(noModule, { warn: () => undefined });
    const fake = fakeSession();
    await expect(store.link(fake.session, 'r-1', { evidenceKey: 'element:c1', source: 'platform' }, 'alice', ISO)).resolves.toBe(true);
    expect(fake.statements()).toEqual([
      READ_RISK_STATE,
      LOCK_RISK,
      READ_RISK_STATE,
      COUNT_OTHER_KEYS,
      READ_NATIVE_ELEMENT,
      expect.stringContaining('MATCH (a:Component {id: anchorId})'),
      expect.stringContaining('WHERE m.id = anchorId'),
    ]);
    const native = fake.calls.find((c) => c.q === READ_NATIVE_ELEMENT)!;
    expect(native).toMatchObject({ p: { elementId: 'c1' }, inWrite: true });
    const [element, model] = linkCalls(fake);
    expect(element.p).toEqual({
      riskId: 'r-1',
      ids: ['c1'],
      evidenceKey: 'element:c1',
      props: { evidenceKey: 'element:c1', ...STAMP, label: 'Order service', evidenceSentence: '' },
    });
    expect(model.p).toMatchObject({ ids: ['m1'], props: element.p.props });
  });

  it('element: the first label holding the id wins; none is RISK_ANCHOR_NOT_FOUND', async () => {
    const { store } = makeStore();
    const both = fakeSession({ nativeElement: [{ label: 'DataFlow', name: 'flow' }, { label: 'SecurityBoundary', name: 'zone' }] });
    await store.link(both.session, 'r-1', { evidenceKey: 'element:b1' }, 'alice', ISO);
    expect(linkCalls(both)[0].q).toContain('MATCH (a:SecurityBoundary {id: anchorId})');
    expect(linkCalls(both)[0].p.props).toMatchObject({ label: 'zone' });
    const none = fakeSession({ nativeElement: [] });
    let message = '';
    const code = await store.link(none.session, 'r-1', { evidenceKey: 'element:c9' }, 'alice', ISO).catch((e) => {
      message = e.message;
      return e.code;
    });
    expect(code).toBe(RISK_ERROR_CODES.anchorNotFound);
    expect(message).toBe("riskRegisterLink: the element of this evidence was not found in the risk's model");
    expect(linkCalls(none)).toHaveLength(0);
  });

  it('exposure: anchored on the exposure, its element and the model, with its name, sentence and score', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await expect(store.link(fake.session, 'r-1', { evidenceKey: 'exposure:c1:x1' }, 'alice', ISO)).resolves.toBe(true);
    expect(fake.calls.find((c) => c.q === READ_NATIVE_EXPOSURE)!.p).toEqual({ exposureId: 'x1', elementId: 'c1' });
    const links = linkCalls(fake);
    expect(links.map((c) => c.p.ids)).toEqual([['x1'], ['c1'], ['m1']]);
    expect(links[0].q).toContain('MATCH (a:Exposure {id: anchorId})');
    expect(links[0].p.props).toEqual({
      evidenceKey: 'exposure:c1:x1',
      ...STAMP,
      label: 'Weak TLS',
      evidenceSentence: 'Weak TLS on Order service',
      scoreAtLink: 7.5,
    });
  });

  it('exposure on the model: anchored on the exposure and the model once; no score reads null', async () => {
    const { store } = makeStore();
    const fake = fakeSession({ nativeExposure: [{ name: 'Open admin', score: null, elementName: 'Payments', elementLabels: ['Model'] }] });
    await store.link(fake.session, 'r-1', { evidenceKey: 'exposure:m1:x2' }, 'alice', ISO);
    const links = linkCalls(fake);
    expect(links.map((c) => c.p.ids)).toEqual([['x2'], ['m1']]);
    expect(links[0].p.props).toMatchObject({ evidenceSentence: 'Open admin on Payments', scoreAtLink: null });
    const integer = fakeSession({ nativeExposure: [{ name: 'n', score: neo4j.int(8), elementName: 'e', elementLabels: ['Component'] }] });
    await store.link(integer.session, 'r-1', { evidenceKey: 'exposure:c1:x1' }, 'alice', ISO);
    expect((linkCalls(integer)[0].p.props as Row).scoreAtLink).toEqual(neo4j.int(8));
  });

  it('not found and of another model are one refusal: the same code and the same message', async () => {
    const { store } = makeStore();
    const refusal = (opts: FakeOptions, evidenceKey: string) =>
      store.link(fakeSession(opts).session, 'r-1', { evidenceKey }, 'a', ISO).catch((e) => [e.code, e.message]);
    const element = [RISK_ERROR_CODES.anchorNotFound, "riskRegisterLink: the element of this evidence was not found in the risk's model"];
    expect(await refusal({ nativeElement: [] }, 'element:c9')).toEqual(element);
    expect(await refusal({ linked: (ids) => (ids.includes('c9') ? 0 : ids.length) }, 'element:c9')).toEqual(element);
    const exposure = [RISK_ERROR_CODES.anchorNotFound, "riskRegisterLink: the exposure of this evidence was not found in the risk's model"];
    expect(await refusal({ nativeExposure: [] }, 'exposure:c1:x9')).toEqual(exposure);
    expect(await refusal({ linked: (ids) => (ids.includes('x9') ? 0 : ids.length) }, 'exposure:c1:x9')).toEqual(exposure);
  });

  it("exposure: the owner's label is picked in a fixed order, whatever order the engine gives the labels", async () => {
    const { store } = makeStore();
    const fake = fakeSession({ nativeExposure: [{ name: 'n', score: 1, elementName: 'e', elementLabels: ['Extra', 'Data', 'Component'] }] });
    await store.link(fake.session, 'r-1', { evidenceKey: 'exposure:c1:x1' }, 'a', ISO);
    expect(linkCalls(fake)[1].q).toContain('MATCH (a:Component {id: anchorId})');
    // A row whose owner holds none of the labels is skipped; the next row that does is read.
    const second = fakeSession({
      nativeExposure: [
        { name: 'skip', score: 1, elementName: 'e', elementLabels: ['Control'] },
        { name: 'read', score: 1, elementName: 'e', elementLabels: ['DataFlow'] },
      ],
    });
    await store.link(second.session, 'r-1', { evidenceKey: 'exposure:f1:x1' }, 'a', ISO);
    expect(linkCalls(second)[0].p.props).toMatchObject({ label: 'read' });
    expect(linkCalls(second)[1].q).toContain('MATCH (a:DataFlow {id: anchorId})');
    await expect(
      codeOf(store.link(fakeSession({ nativeExposure: [{ name: 'n', score: 1, elementName: 'e', elementLabels: ['Control'] }] }).session, 'r-1', { evidenceKey: 'exposure:c1:x1' }, 'a', ISO)),
    ).resolves.toBe(RISK_ERROR_CODES.anchorNotFound);
  });

  it('exposure: not hanging off that element is RISK_ANCHOR_NOT_FOUND', async () => {
    const { store } = makeStore();
    await expect(codeOf(store.link(fakeSession({ nativeExposure: [] }).session, 'r-1', { evidenceKey: 'exposure:c2:x1' }, 'a', ISO))).resolves.toBe(
      RISK_ERROR_CODES.anchorNotFound,
    );
  });

  it('names read from the model are stored clean and clipped: control characters become spaces, caps hold', async () => {
    const { store } = makeStore();
    const long = `${'n'.repeat(199)}\u{1F600}tail`;
    const fake = fakeSession({ nativeExposure: [{ name: `bad\u0007name ${long}`, score: 1, elementName: 'e'.repeat(1200), elementLabels: ['Component'] }] });
    await store.link(fake.session, 'r-1', { evidenceKey: 'exposure:c1:x1' }, 'a', ISO);
    const props = linkCalls(fake)[0].p.props as Record<string, string>;
    expect(props.label.startsWith('bad name ')).toBe(true);
    expect(props.label.length).toBeLessThanOrEqual(200);
    expect(props.evidenceSentence.length).toBe(1000);
    const elementFake = fakeSession({ nativeElement: [{ label: 'Component', name: long }] });
    await store.link(elementFake.session, 'r-1', { evidenceKey: 'element:c1' }, 'a', ISO);
    // The clip at 200 falls inside the surrogate pair, which is dropped whole.
    expect((linkCalls(elementFake)[0].p.props as Row).label).toBe('n'.repeat(199));
  });

  it('a carried native key answers true with nothing written; no hook runs', async () => {
    const { store, hookCalls } = makeStore();
    const carried = { evidenceKey: 'element:c1', source: 'platform', label: 'Order service', linkedAt: 'x' };
    const fake = fakeSession({ stored: [{ props: carried, label: 'Model', id: 'm1' }] });
    await expect(store.link(fake.session, 'r-1', { evidenceKey: 'element:c1' }, 'a', ISO)).resolves.toBe(true);
    expect(fake.events).toEqual(['read']);
    const behind = fakeSession({ stored: [], storedBehindLock: [{ props: carried, label: 'Model', id: 'm1' }] });
    await expect(store.link(behind.session, 'r-1', { evidenceKey: 'element:c1' }, 'a', ISO)).resolves.toBe(true);
    expect(behind.statements()).toEqual([READ_RISK_STATE, LOCK_RISK, READ_RISK_STATE]);
    expect(hookCalls).toHaveLength(0);
  });

  it('create: the native read and links run after the create, on the same transaction', async () => {
    const { store, hookCalls } = makeStore();
    const fake = fakeSession();
    await expect(store.create(fake.session, 'm1', { ...RISK, origin: 'element', evidence: { evidenceKey: 'element:c1' } }, 'alice', ISO)).resolves.toBe('risk-1');
    expect(fake.statements()).toEqual([MINT_REFID_READ, CREATE_RISK, READ_NATIVE_ELEMENT, expect.stringContaining('AS linked'), expect.stringContaining('AS linked')]);
    expect(linkCalls(fake).map((c) => c.p.ids)).toEqual([['c1'], ['m1']]);
    expect(fake.calls.every((c) => c.inWrite)).toBe(true);
    expect(hookCalls).toHaveLength(0);
  });

  it("create: native evidence does not satisfy a module's origin", async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await expect(codeOf(store.create(fake.session, 'm1', { ...RISK, origin: 'sample', evidence: { evidenceKey: 'element:c1' } }, 'a', ISO))).resolves.toBe(
      RISK_ERROR_CODES.inputInvalid,
    );
    expect(fake.calls).toHaveLength(0);
  });

  it('relink: replaces the stored edges with what the model holds now', async () => {
    const { store } = makeStore();
    const stored = { props: { evidenceKey: 'element:c1', source: 'platform', label: 'Old name', linkedAt: 'x' }, label: 'Component', id: 'c1' };
    const fake = fakeSession({ stored: [stored], nativeElement: [{ label: 'Component', name: 'New name' }] });
    await expect(store.relink(fake.session, 'r-1', { evidenceKey: 'element:c1' }, 'alice', ISO)).resolves.toBe(true);
    expect(fake.statements()).toEqual([
      READ_RISK_STATE,
      LOCK_RISK,
      READ_RISK_STATE,
      DELETE_KEY_EDGES,
      READ_NATIVE_ELEMENT,
      expect.stringContaining('AS linked'),
      expect.stringContaining('AS linked'),
    ]);
    expect(linkCalls(fake)[0].p.props).toMatchObject({ label: 'New name', linkedAt: ISO });
  });

  it('relink: a stored edge of another source is unjudged; a key not carried answers false', async () => {
    const { store } = makeStore();
    const foreign = { props: { evidenceKey: 'element:c1', source: 'example-judge' }, label: 'Component', id: 'c1' };
    await expect(codeOf(store.relink(fakeSession({ stored: [foreign] }).session, 'r-1', { evidenceKey: 'element:c1' }, 'a', ISO))).resolves.toBe(
      RISK_ERROR_CODES.evidenceUnjudged,
    );
    await expect(store.relink(fakeSession({ stored: [] }).session, 'r-1', { evidenceKey: 'element:c1' }, 'a', ISO)).resolves.toBe(false);
  });
});

describe('readAll', () => {
  const allRow = (riskId: string) => ({ modelId: 'm1', modelName: 'Payments', risk: { riskId, rev: 0 }, edges: [] });

  it('without ids reads every model; with ids, the deduplicated ids; the limit goes as an integer, one over the cap', async () => {
    const { store } = makeStore();
    const fake = fakeSession({ allRows: [allRow('r1')] });
    await expect(store.readAll(fake.session, undefined)).resolves.toMatchObject({ truncated: false, limit: 2000, risks: [{ riskId: 'r1' }] });
    await store.readAll(fake.session, null);
    await store.readAll(fake.session, ['m1', 'm2', 'm1']);
    expect(fake.calls.map((c) => c.q)).toEqual([RISK_REGISTER_ALL, RISK_REGISTER_ALL, RISK_REGISTER_ALL_BY_MODELS]);
    expect(fake.calls[0].p).toEqual({ limit: neo4j.int(2001) });
    expect(fake.calls[2].p).toEqual({ limit: neo4j.int(2001), modelIds: ['m1', 'm2'] });
    expect(fake.events).toEqual(['read', 'read', 'read']);
  });

  it('an empty list reads nothing, without a query; more than 500 ids is refused', async () => {
    const { store } = makeStore();
    const fake = fakeSession();
    await expect(store.readAll(fake.session, [])).resolves.toEqual({ risks: [], truncated: false, limit: 2000 });
    expect(fake.events).toEqual([]);
    const many = Array.from({ length: 501 }, (_, i) => `m${i}`);
    await expect(codeOf(store.readAll(fake.session, many))).resolves.toBe(RISK_ERROR_CODES.inputInvalid);
    await expect(codeOf(store.readAll(fake.session, 'm1'))).resolves.toBe(RISK_ERROR_CODES.inputInvalid);
  });

  it('keeps the cap and says it truncated when the database returned more', async () => {
    const { store } = makeStore({ allLimit: 2 });
    const over = fakeSession({ allRows: [allRow('r1'), allRow('r2'), allRow('r3')] });
    const read = await store.readAll(over.session, undefined);
    expect(over.calls[0].p).toEqual({ limit: neo4j.int(3) });
    expect(read).toMatchObject({ truncated: true, limit: 2 });
    expect(read.risks.map((r) => r.riskId)).toEqual(['r1', 'r2']);
    const exact = await store.readAll(fakeSession({ allRows: [allRow('r1'), allRow('r2')] }).session, undefined);
    expect(exact).toMatchObject({ truncated: false });
    expect(exact.risks[0]).toMatchObject({ evidenceSummary: { total: 0 } });
  });
});

describe('parameters', () => {
  it('no parameter on any path holds undefined', async () => {
    const { store } = makeStore();
    const fake = fakeSession({ stored: [STORED_EDGE] });
    await store.create(fake.session, 'm1', { ...RISK, evidence: EVIDENCE }, 'a', ISO);
    await store.create(fake.session, 'm1', RISK, 'a', ISO);
    await store.link(fake.session, 'r-1', EVIDENCE, 'a', ISO);
    await store.relink(fake.session, 'r-1', EVIDENCE, 'a', ISO);
    await store.update(fake.session, 'r-1', 0, { refId: 'X', owner: null }, 'a', ISO);
    await store.setStatus(fake.session, 'r-1', 'open', 0, 'a', ISO);
    await store.unlink(fake.session, 'r-1', 'ex:1');
    await store.delete(fake.session, 'r-1', 0);
    await store.read(fake.session, 'm1');
    await store.readAll(fake.session, undefined);
    await store.readAll(fake.session, ['m1']);
    const nativeFake = fakeSession({ nativeExposure: [{ name: 'n', score: null, elementName: null, elementLabels: ['Model'] }] });
    await store.create(nativeFake.session, 'm1', { ...RISK, evidence: { evidenceKey: 'element:c1' } }, 'a', ISO);
    await store.link(nativeFake.session, 'r-1', { evidenceKey: 'exposure:m1:x1' }, 'a', ISO);
    fake.calls.push(...nativeFake.calls);
    expect(fake.calls.length).toBeGreaterThan(25);
    for (const call of fake.calls) expect({ q: call.q.slice(0, 60), undefined: hasUndefined(call.p) }).toMatchObject({ undefined: false });
  });
});
