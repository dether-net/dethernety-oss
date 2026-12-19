import { readFileSync } from 'fs';
import path from 'path';
import neo4j from 'neo4j-driver';
import { READ_REGISTER, RISK_REGISTER_ALL } from '../shared/risk-register/cypher';
import { RiskJudges } from '../shared/risk-register/judge';
import { StoredEdge, canonicalEdges, plain, toEvidenceRows, toRiskRow, toSummaryRow } from '../shared/risk-register/rows';
import { RiskRegisterStore, RiskSession } from '../shared/risk-register/store';

/** The read projections: stored values pass through, nothing is invented. */

const edge = (props: Record<string, unknown>, anchor = 'element') => ({ props, anchor, anchorId: anchor === 'model' ? 'm1' : 'c1' });
/** The rows of a risk on model m1. */
const rowsOf = (edges: unknown) => toEvidenceRows(edges, 'm1');

describe('plain', () => {
  it('turns driver integers into numbers and temporal values into ISO strings', () => {
    expect(plain(neo4j.int(7))).toBe(7);
    expect(plain(neo4j.int('9007199254740993'))).toBe('9007199254740993');
    const at = new neo4j.types.DateTime(2026, 12, 18, 10, 0, 0, 0, 0);
    expect(plain(at)).toBe('2026-12-18T10:00:00Z');
    expect(plain({ a: [neo4j.int(1), { b: neo4j.int(2) }] })).toEqual({ a: [1, { b: 2 }] });
    expect(plain(undefined)).toBeNull();
  });
});

describe('toEvidenceRows', () => {
  it('one row per key from the most recently linked edge, ordered by key in code-unit order', () => {
    const rows = rowsOf([
      edge({ evidenceKey: 'ex:b', source: 'example-judge', label: 'old', linkedAt: '2026-01-01T00:00:00Z', weight: 1 }),
      edge({ evidenceKey: 'ex:b', source: 'example-judge', label: 'new', linkedAt: '2026-02-01T00:00:00Z', weight: 2 }, 'model'),
      edge({ evidenceKey: 'Ex:a', source: 'example-judge', label: 'upper', linkedAt: '2026-01-01T00:00:00Z' }),
      edge({ evidenceKey: 'ex:a', source: 'example-judge', label: 'lower', linkedAt: '2026-01-01T00:00:00Z' }),
    ]);
    expect(rows.map((r) => [r.evidenceKey, r.label])).toEqual([
      ['Ex:a', 'upper'],
      ['ex:a', 'lower'],
      ['ex:b', 'new'],
    ]);
    expect(rows[2].weight).toBe(2);
  });

  it('two edges of a key linked at the same instant: the same row whatever order they come in', () => {
    const a = edge({ evidenceKey: 'ex:1', linkedAt: 'T1', weight: 1 });
    const b = edge({ evidenceKey: 'ex:1', linkedAt: 'T1', weight: 2 });
    const first = rowsOf([a, b]);
    expect(rowsOf([b, a])).toEqual(first);
    expect(first).toHaveLength(1);
    expect(first[0].weight).toBe(1); // canonical JSON '…"weight":1…' sorts before '…"weight":2…'
  });

  it('carries the kind, and passes module values through flat and unchanged', () => {
    const [row] = rowsOf([
      edge({
        evidenceKey: 'ex:item-1',
        source: 'example-judge',
        label: 'L',
        evidenceSentence: 'S',
        linkedBy: 'alice',
        linkedAt: '2026-01-01T00:00:00Z',
        weight: neo4j.int(3),
        note: 'n',
        pinned: false,
      }),
    ]);
    expect(row).toEqual({
      evidenceKey: 'ex:item-1',
      kind: 'ex',
      source: 'example-judge',
      label: 'L',
      evidenceSentence: 'S',
      linkedBy: 'alice',
      linkedAt: '2026-01-01T00:00:00Z',
      weight: 3,
      note: 'n',
      pinned: false,
      anchorIds: ['c1'],
    });
  });

  it('an edge stored without a source reads source null, a key without a kind reads kind null', () => {
    const [row] = rowsOf([edge({ evidenceKey: '0b9c1f2e-1111:x1' })]);
    expect(row).toEqual({
      evidenceKey: '0b9c1f2e-1111:x1',
      kind: null,
      source: null,
      label: '',
      evidenceSentence: '',
      linkedBy: null,
      linkedAt: null,
      anchorIds: ['c1'],
    });
  });

  it('anchorIds: every non-model anchor of the key, deduplicated, in code-unit order', () => {
    const p = { evidenceKey: 'ex:1', source: 'example-judge', linkedAt: 'T' };
    const [row] = rowsOf([
      { props: p, anchor: 'element', anchorId: 'c2' },
      { props: p, anchor: 'model', anchorId: 'm1' },
      { props: p, anchor: 'exposure', anchorId: 'X1' },
      { props: p, anchor: 'element', anchorId: 'c2' },
      { props: p, anchor: 'element', anchorId: 'a1' },
    ]);
    expect(row.anchorIds).toEqual(['X1', 'a1', 'c2']);
  });

  it('a stored property named like a platform field never passes as a module value', () => {
    const [row] = rowsOf([
      edge({ evidenceKey: 'ex:1', source: 'example-judge', live: 'forged', anchorIds: 'forged', scoreAtLink: 9, kind: 'x', anchors: 'x', weight: 1 }),
    ]);
    expect(row).toEqual({
      evidenceKey: 'ex:1',
      kind: 'ex',
      source: 'example-judge',
      label: '',
      evidenceSentence: '',
      linkedBy: null,
      linkedAt: null,
      anchorIds: ['c1'],
      weight: 1,
    });
  });

  it('skips an edge that is not an object, and reads an edge without object properties as having none', () => {
    const good = edge({ evidenceKey: 'ex:1', source: 'example-judge', linkedAt: 'T' });
    const rows = rowsOf([null, undefined, 7, 'edge', good, { props: null, anchor: 'element', anchorId: 'c9' }]);
    expect(rows.map((r) => [r.evidenceKey, r.anchorIds])).toEqual([
      ['', ['c9']],
      ['ex:1', ['c1']],
    ]);
    expect(rowsOf(null)).toEqual([]);
  });
});

describe('the live state of platform-judged evidence', () => {
  const at = new neo4j.types.DateTime(2026, 12, 18, 10, 0, 0, 0, 0);
  const elementEdges = (anchors: string[], source: unknown = 'platform') =>
    anchors.map((anchor) => ({
      props: { evidenceKey: 'element:c1', source, label: 'Order service', evidenceSentence: '', linkedBy: 'alice', linkedAt: 'T' },
      anchor,
      anchorId: anchor === 'model' ? 'm1' : 'c1',
    }));
  const exposureProps = { evidenceKey: 'exposure:c1:x1', source: 'platform', label: 'Weak TLS', evidenceSentence: 'Weak TLS on Order service', linkedBy: 'alice', linkedAt: 'T', scoreAtLink: 7.5 };
  const exposureEdges = (disposition: Record<string, unknown> | null, withExposure = true) => [
    ...(withExposure ? [{ props: exposureProps, anchor: 'exposure', anchorId: 'x1', ...(disposition ?? {}) }] : []),
    { props: exposureProps, anchor: 'element', anchorId: 'c1' },
    { props: exposureProps, anchor: 'model', anchorId: 'm1' },
  ];

  it('element: present while an edge points at the element, gone once only the model edge is left', () => {
    const [present] = rowsOf(elementEdges(['element', 'model']));
    expect(present).toEqual({
      evidenceKey: 'element:c1',
      kind: 'element',
      source: 'platform',
      label: 'Order service',
      evidenceSentence: '',
      linkedBy: 'alice',
      linkedAt: 'T',
      anchorIds: ['c1'],
      live: { state: 'present', disposition: null },
    });
    const [gone] = rowsOf(elementEdges(['model']));
    expect(gone.live).toEqual({ state: 'gone', disposition: null });
    expect(gone.anchorIds).toEqual([]);
    expect('scoreAtLink' in gone).toBe(false);
  });

  it('exposure: present, gone, each non-affirmed kind dispositioned, AFFIRMED present with its disposition', () => {
    const [present] = rowsOf(exposureEdges(null));
    expect(present).toMatchObject({ scoreAtLink: 7.5, anchorIds: ['c1', 'x1'], live: { state: 'present', disposition: null } });

    const [gone] = rowsOf(exposureEdges(null, false));
    expect(gone.live).toEqual({ state: 'gone', disposition: null });
    expect(gone.scoreAtLink).toBe(7.5);

    for (const kind of ['NOT_APPLICABLE', 'FALSE_POSITIVE', 'COMPENSATING_CONTROL', 'RISK_ACCEPTED', 'WAIVED', 'SUPERSEDED']) {
      const [row] = rowsOf(exposureEdges({ dispositionKind: kind, dispositionedBy: 'bob', dispositionedAt: at }));
      expect(row.live).toEqual({ state: 'dispositioned', disposition: { kind, by: 'bob', at: '2026-12-18T10:00:00Z' } });
    }
    const [affirmed] = rowsOf(exposureEdges({ dispositionKind: 'AFFIRMED', dispositionedBy: 'bob', dispositionedAt: '2026-12-01T00:00:00.000Z' }));
    expect(affirmed.live).toEqual({ state: 'present', disposition: { kind: 'AFFIRMED', by: 'bob', at: '2026-12-01T00:00:00.000Z' } });
  });

  it('exposure on an element: gone once the element edge is gone, though the exposure edge stays', () => {
    const [row] = rowsOf(exposureEdges({ dispositionKind: 'WAIVED', dispositionedBy: 'bob', dispositionedAt: at }).filter((e) => e.anchor !== 'element'));
    expect(row.live).toEqual({ state: 'gone', disposition: null });
    expect(row.anchorIds).toEqual(['x1']);
  });

  it('exposure on the model: no element edge to need, present while the exposure edge stays', () => {
    const props = { ...exposureProps, evidenceKey: 'exposure:m1:x9' };
    const edges = [
      { props, anchor: 'exposure', anchorId: 'x9' },
      { props, anchor: 'model', anchorId: 'm1' },
    ];
    expect(rowsOf(edges)[0].live).toEqual({ state: 'present', disposition: null });
    // The same key read on a risk of another model names an element that is not its model: no element edge, gone.
    expect(toEvidenceRows(edges, 'm2')[0].live).toEqual({ state: 'gone', disposition: null });
  });

  it('a platform row under a key that does not parse as native is read as stored', () => {
    const [row] = rowsOf([{ props: { ...exposureProps, evidenceKey: 'exposure:c1:x1:extra' }, anchor: 'exposure', anchorId: 'x1' }]);
    expect(row.live).toBeUndefined();
    expect(row.kind).toBe('exposure');
  });

  it('an exposure linked without a score reads scoreAtLink null; an integer score reads as a number', () => {
    const { scoreAtLink: _s, ...noScore } = exposureProps;
    expect(rowsOf([{ props: noScore, anchor: 'exposure', anchorId: 'x1' }])[0].scoreAtLink).toBeNull();
    expect(rowsOf([{ props: { ...exposureProps, scoreAtLink: neo4j.int(8) }, anchor: 'exposure', anchorId: 'x1' }])[0].scoreAtLink).toBe(8);
  });

  it('only rows the platform stored are live: a native key with another source or none is read as stored', () => {
    for (const source of ['example-judge', null]) {
      const [row] = rowsOf(elementEdges(['element', 'model'], source));
      expect(row.live).toBeUndefined();
      expect(row.scoreAtLink).toBeUndefined();
    }
    const [moduleRow] = rowsOf([{ props: { evidenceKey: 'ex:1', source: 'platform' }, anchor: 'element', anchorId: 'c1' }]);
    expect(moduleRow.live).toBeUndefined();
  });
});

describe('toSummaryRow', () => {
  it('counts the rows per source, the rows without one, and the live states; the rows themselves are left out', () => {
    const edges = [
      { props: { evidenceKey: 'element:c1', source: 'platform', linkedAt: 'T' }, anchor: 'element' },
      { props: { evidenceKey: 'element:c1', source: 'platform', linkedAt: 'T' }, anchor: 'model' },
      { props: { evidenceKey: 'element:c2', source: 'platform', linkedAt: 'T' }, anchor: 'model' },
      { props: { evidenceKey: 'exposure:c1:x1', source: 'platform', linkedAt: 'T' }, anchor: 'exposure', dispositionKind: 'WAIVED' },
      { props: { evidenceKey: 'exposure:c1:x1', source: 'platform', linkedAt: 'T' }, anchor: 'element' },
      { props: { evidenceKey: 'exposure:c1:x2', source: 'platform', linkedAt: 'T' }, anchor: 'exposure', dispositionKind: 'AFFIRMED' },
      { props: { evidenceKey: 'exposure:c1:x2', source: 'platform', linkedAt: 'T' }, anchor: 'element' },
      // The exposure survives its element: gone.
      { props: { evidenceKey: 'exposure:c3:x3', source: 'platform', linkedAt: 'T' }, anchor: 'exposure' },
      { props: { evidenceKey: 'ex:1', source: 'example-judge', linkedAt: 'T' }, anchor: 'element' },
      { props: { evidenceKey: 'ex:2', source: 'example-judge', linkedAt: 'T' }, anchor: 'element' },
      { props: { evidenceKey: '0b9c:x1', source: null, linkedAt: 'T' }, anchor: 'element' },
      { props: { evidenceKey: 'odd:1', source: '__proto__', linkedAt: 'T' }, anchor: 'element' },
    ];
    const row = toSummaryRow('m1', 'Payments', { riskId: 'r1', rev: 0 }, edges);
    expect('evidence' in row).toBe(false);
    expect(row).toMatchObject({ riskId: 'r1', modelId: 'm1', modelName: 'Payments' });
    expect(row.evidenceSummary).toEqual({
      total: 9,
      bySource: { ['__proto__']: 1, 'example-judge': 2, platform: 5 },
      unknownSource: 1,
      live: { present: 2, gone: 2, dispositioned: 1 },
    });
    expect(Object.getPrototypeOf(row.evidenceSummary.bySource)).toBe(Object.prototype);
    expect(Object.keys(row.evidenceSummary.bySource)).toEqual(['__proto__', 'example-judge', 'platform']);
  });

  it('a risk with no evidence has an empty summary', () => {
    expect(toSummaryRow('m1', null, { riskId: 'r1' }, []).evidenceSummary).toEqual({
      total: 0,
      bySource: {},
      unknownSource: 0,
      live: { present: 0, gone: 0, dispositioned: 0 },
    });
  });
});

describe('toRiskRow', () => {
  it('passes stored values through with their documented defaults, and nothing invented', () => {
    const row = toRiskRow('m1', 'Payments', { riskId: 'r1', causeText: 'c', eventText: 'e', impactText: 'i', rev: neo4j.int(4) }, []);
    expect(row).toEqual({
      riskId: 'r1',
      modelId: 'm1',
      modelName: 'Payments',
      refId: null,
      causeText: 'c',
      eventText: 'e',
      impactText: 'i',
      origin: null,
      assessedLikelihood: null,
      assessedImpact: null,
      owner: null,
      reviewBy: null,
      notes: null,
      treatment: 'undecided',
      treatmentPlan: null,
      treatmentDue: null,
      treatmentSetBy: null,
      treatmentSetAt: null,
      status: 'open',
      createdBy: '',
      createdAt: '',
      updatedBy: '',
      updatedAt: '',
      rev: 4,
      evidence: [],
    });
  });

  it('keeps every stored field', () => {
    const stored = {
      riskId: 'r1',
      refId: 'DT-1',
      origin: 'sample',
      treatment: 'accept',
      status: 'closed',
      owner: 'o',
      createdBy: 'a',
      createdAt: '2026-01-01T00:00:00Z',
      rev: 0,
    };
    expect(toRiskRow('m1', null, stored, [])).toMatchObject({ ...stored, modelName: null });
  });
});

describe('canonicalEdges', () => {
  it('ignores the order of edges and of keys, and sees any changed value', () => {
    const a = { evidenceKey: 'ex:1', weight: 1, linkedAt: 'x' };
    const b = { weight: 2, evidenceKey: 'ex:1', linkedAt: 'y' };
    expect(canonicalEdges([a, b])).toBe(canonicalEdges([{ ...b }, { linkedAt: 'x', weight: 1, evidenceKey: 'ex:1' }]));
    expect(canonicalEdges([a])).not.toBe(canonicalEdges([{ ...a, weight: 1.5 }]));
    expect(canonicalEdges([{ n: neo4j.int(1) }])).toBe(canonicalEdges([{ n: 1 }]));
  });
});

/**
 * The read rows against the JSON fixtures the client parses (`@dethernety/dt-core`'s risk-register fixtures): risks
 * stored the way the platform writes them, read through the store and serialised as the resolver answers, give the
 * fixtures exactly. A field renamed, added or dropped on either side fails here.
 */
describe('the client contract fixtures', () => {
  const FIXTURES = path.resolve(__dirname, '../../../../../../packages/dt-core/src/dt-risk-register/__fixtures__');
  const fixture = (name: string) => JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8'));
  const readFixture = fixture('risk-register-read.json');
  const allFixture = fixture('risk-register-all.json');

  type Edge = StoredEdge & { props: Record<string, unknown> };
  const MODELS: Record<string, string> = { 'm-1': 'Shop', 'm-2': 'Billing' };

  /** A risk node as stored: a null field is not stored (`SET r += map` drops it), and rev is a driver Integer. */
  function storedRisk(riskId: string, legacy = false): Record<string, unknown> {
    const row = allFixture.risks.find((r: { riskId: string }) => r.riskId === riskId);
    const { evidenceSummary: _s, modelId: _m, modelName: _n, ...fields } = row;
    const stored: Record<string, unknown> = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null));
    stored.rev = neo4j.int(fields.rev);
    // A risk stored before treatments and statuses existed reads them as undecided and open.
    if (legacy) {
      delete stored.treatment;
      delete stored.status;
    }
    return stored;
  }

  /** The edges of one key, one per anchor, each with what the per-model read brings. */
  function keyEdges(props: Record<string, unknown>, anchors: [string, string][], disposition: Record<string, unknown> = {}): Edge[] {
    return anchors.map(([anchor, anchorId]) => ({
      props,
      anchor,
      anchorId,
      dispositionKind: anchor === 'exposure' ? (disposition.dispositionKind ?? null) : null,
      dispositionedBy: anchor === 'exposure' ? (disposition.dispositionedBy ?? null) : null,
      dispositionedAt: anchor === 'exposure' ? (disposition.dispositionedAt ?? null) : null,
    }));
  }
  /** A native edge's properties as the platform stores them: a missing score is not stored. */
  const native = (evidenceKey: string, label: string, evidenceSentence: string, linkedBy: string, linkedAt: string, score?: number) => ({
    evidenceKey,
    source: 'platform',
    label,
    evidenceSentence,
    linkedBy,
    linkedAt,
    ...(score === undefined ? {} : { scoreAtLink: score }),
  });

  const STORED: { modelId: string; risk: Record<string, unknown>; edges: Edge[] }[] = [
    {
      modelId: 'm-1',
      risk: storedRisk('r-1'),
      edges: [
        ...keyEdges(native('element:c-1', 'Order service', '', 'user-a', '2026-11-01T10:00:00.000Z'), [
          ['element', 'c-1'],
          ['model', 'm-1'],
        ]),
        ...keyEdges(
          {
            evidenceKey: 'ex:c-1:q',
            source: 'example-judge',
            label: 'Example finding',
            evidenceSentence: 'Example finding on Order service',
            linkedBy: 'user-b',
            linkedAt: '2026-11-01T11:00:00.000Z',
            severityAtLink: 'high',
            countAtLink: neo4j.int(3),
          },
          [
            ['element', 'c-1'],
            ['model', 'm-1'],
          ],
        ),
        ...keyEdges(
          native('exposure:c-1:x-1', 'weak_tls', 'weak_tls on Order service', 'user-a', '2026-11-01T10:00:00.000Z', 7.5),
          [
            ['exposure', 'x-1'],
            ['element', 'c-1'],
            ['model', 'm-1'],
          ],
          { dispositionKind: 'AFFIRMED', dispositionedBy: 'user-c', dispositionedAt: '2026-11-05T08:30:00.000Z' },
        ),
      ],
    },
    {
      modelId: 'm-1',
      risk: storedRisk('r-2'),
      edges: [
        // The element was deleted: only the model edge is left.
        ...keyEdges(native('element:c-2', 'Payment adapter', '', 'user-b', '2026-11-03T10:00:00.000Z'), [['model', 'm-1']]),
        ...keyEdges(
          native('exposure:c-1:x-3', 'verbose_errors', 'verbose_errors on Order service', 'user-b', '2026-11-03T10:05:00.000Z', 4.3),
          [
            ['exposure', 'x-3'],
            ['element', 'c-1'],
            ['model', 'm-1'],
          ],
          { dispositionKind: 'FALSE_POSITIVE', dispositionedBy: 'user-c', dispositionedAt: '2026-11-06T12:00:00.000Z' },
        ),
        // Linked without a score, then the element was deleted with its exposure.
        ...keyEdges(native('exposure:c-2:x-2', 'missing_nonce', 'missing_nonce on Payment adapter', 'user-b', '2026-11-03T10:00:00.000Z'), [
          ['model', 'm-1'],
        ]),
      ],
    },
    // A legacy edge holding nothing but its key.
    { modelId: 'm-1', risk: storedRisk('r-3', true), edges: keyEdges({ evidenceKey: 'ex:legacy' }, [['model', 'm-1']]) },
    { modelId: 'm-1', risk: storedRisk('r-4'), edges: [] },
    { modelId: 'm-2', risk: storedRisk('r-5'), edges: [] },
  ];

  const rec = (row: Record<string, unknown>) => ({ get: (k: string) => row[k] });
  /** READ_REGISTER's records: each risk of the model with every edge. */
  const registerRecords = (modelId: string) =>
    STORED.filter((s) => s.modelId === modelId).map((s) => rec({ modelId: s.modelId, modelName: MODELS[s.modelId], risk: s.risk, edges: s.edges }));
  /** RISK_REGISTER_ALL's records: each edge reduced to what that statement projects. */
  const allRecords = () =>
    STORED.map((s) =>
      rec({
        modelId: s.modelId,
        modelName: MODELS[s.modelId],
        risk: s.risk,
        edges: s.edges.map((e) => ({
          props: { evidenceKey: e.props.evidenceKey ?? null, source: e.props.source ?? null, linkedAt: e.props.linkedAt ?? null },
          anchor: e.anchor,
          dispositionKind: e.dispositionKind,
        })),
      }),
    );

  const session: RiskSession = {
    executeRead: (work) =>
      work({
        run: async (q, p) => {
          if (q === READ_REGISTER) return { records: registerRecords(String(p?.modelId)) };
          if (q === RISK_REGISTER_ALL) return { records: allRecords() };
          throw new Error('unexpected statement');
        },
      }),
    executeWrite: () => Promise.reject(new Error('no writes here')),
  };
  const judges: RiskJudges = { judgeOf: () => null, origins: () => new Map() };
  const storeOf = (allLimit?: number) => new RiskRegisterStore(judges, { warn: () => undefined }, { allLimit });
  /** As the resolver answers (a JSON string) and the client parses it. */
  const asSent = (value: unknown) => JSON.parse(JSON.stringify(value));

  it('riskRegister reads exactly risk-register-read.json', async () => {
    expect(asSent(await storeOf().read(session, 'm-1'))).toStrictEqual(readFixture);
  });

  it('riskRegisterAll reads exactly risk-register-all.json', async () => {
    expect(asSent(await storeOf().readAll(session, undefined))).toStrictEqual(allFixture);
  });

  it('a summary row is the full row without its evidence, plus the summary', () => {
    for (const { evidence: _e, ...fields } of readFixture) {
      const { evidenceSummary: _s, ...summaryFields } = allFixture.risks.find((r: { riskId: string }) => r.riskId === fields.riskId);
      expect(summaryFields).toStrictEqual(fields);
    }
  });

  it('past the limit: the first risks, and truncated', async () => {
    expect(asSent(await storeOf(4).readAll(session, undefined))).toStrictEqual({ risks: allFixture.risks.slice(0, 4), truncated: true, limit: 4 });
  });
});
