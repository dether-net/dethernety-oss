import { mergeHeldResults } from '../held-merge';
import {
  edgeEntryFor,
  heldEntryRevision,
  heldEvaluatorPart,
  heldNamesHash,
  heldStampEntry,
  isHeldEntryCurrent,
  pairEntryFor,
  parseHeldStampEntry,
  stampedByNewerRevision,
} from '../held-stamp';
import { heldFindingsToFlag, heldFindingsToFlagOnFailure, planHolder, unitIsStale, PlannedUnit } from '../held-plan';
import { clearHeldStampsCypher, writeHeldStampsCypher } from '../held-cypher';
import type { HolderState } from '../held-cypher';
import { compareIds, sameIds } from '../held-ids';
import { judgedDeclarations } from '../held-judged';
import { POLICY_STAMP_SEPARATOR } from '../../shared/policy-stamp';

const T = (value: string, justification?: string) => ({
  label: 'MitreAttackTechnique',
  property: 'attack_id',
  value,
  ...(justification ? { attributes: { justification } } : {}),
});

describe('mergeHeldResults', () => {
  it('gives one finding per name, from the highest score, ties to the smallest item id', () => {
    const merged = mergeHeldResults([
      { itemId: 'd-2', exposures: [{ name: 'A', type: 't', category: 'c', score: 5, description: 'from d-2' }] },
      { itemId: 'd-1', exposures: [{ name: 'A', type: 't', category: 'c', score: 5, description: 'from d-1' }] },
      { itemId: 'd-3', exposures: [{ name: 'A', type: 't', category: 'c', score: 7, description: 'from d-3' }] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].exposure.description).toBe('from d-3');
    expect(merged[0].aboutDataIds).toEqual(['d-1', 'd-2', 'd-3']);
    const tie = mergeHeldResults([
      { itemId: 'd-2', exposures: [{ name: 'A', type: 't', category: 'c', score: 5, description: 'from d-2' }] },
      { itemId: 'd-1', exposures: [{ name: 'A', type: 't', category: 'c', score: 5, description: 'from d-1' }] },
    ]);
    expect(tie[0].exposure.description).toBe('from d-1');
  });

  it('ranks a missing score below any number', () => {
    const merged = mergeHeldResults([
      { itemId: 'd-1', exposures: [{ name: 'A', type: 't', category: 'c', description: 'no score' }] },
      { itemId: 'd-2', exposures: [{ name: 'A', type: 't', category: 'c', score: 0, description: 'zero' }] },
    ]);
    expect(merged[0].exposure.description).toBe('zero');
  });

  it('joins the techniques, one per reference, a justified one over a bare one', () => {
    const merged = mergeHeldResults([
      { itemId: 'd-1', exposures: [{ name: 'A', type: 't', category: 'c', exploitedBy: [T('T1213'), T('T1005')] }] },
      { itemId: 'd-2', exposures: [{ name: 'A', type: 't', category: 'c', exploitedBy: [T('T1213', 'read through the store'), T('T1530')] }] },
    ]);
    expect(merged[0].exposure.exploitedBy).toEqual([T('T1213', 'read through the store'), T('T1005'), T('T1530')]);
  });

  it('drops a finding without a name, sorts by name, and does not depend on order', () => {
    const results = [
      { itemId: 'd-1', exposures: [{ name: 'B', type: 't', category: 'c' }, { name: '', type: 't', category: 'c' }] },
      { itemId: 'd-2', exposures: [{ name: 'A', type: 't', category: 'c' }] },
    ];
    const merged = mergeHeldResults(results);
    expect(merged.map((m) => m.exposure.name)).toEqual(['A', 'B']);
    expect(mergeHeldResults([...results].reverse())).toEqual(merged);
  });

  it('keeps the question key of the definition it keeps, the highest scored', () => {
    const merged = mergeHeldResults([
      { itemId: 'd-1', exposures: [{ name: 'A', type: 't', category: 'c', score: 3, questionKey: 'dtx_general_low' }] },
      { itemId: 'd-2', exposures: [{ name: 'A', type: 't', category: 'c', score: 7, questionKey: 'dtx_general_high' }] },
    ]);
    expect(merged[0].exposure.questionKey).toBe('dtx_general_high');
  });
});

describe('held stamps', () => {
  const sep = POLICY_STAMP_SEPARATOR;
  it('write and read an entry of four parts, the last a hash of the stored names whatever their order', () => {
    expect(heldStampEntry('cls', 'p', 'h', 'n')).toBe(`cls${sep}p${sep}h${sep}n`);
    expect(heldStampEntry('cls', null, 'h', 'n')).toBe(`cls${sep}${sep}h${sep}n`);
    expect(parseHeldStampEntry(`cls${sep}p${sep}h${sep}n`)).toEqual({ classId: 'cls', policyHash: 'p', inputHash: 'h', namesHash: 'n' });
    for (const bad of ['cls', `cls${sep}p${sep}h`, `cls${sep}p${sep}h${sep}`, `${sep}p${sep}h${sep}n`, 7]) expect(parseHeldStampEntry(bad)).toBeNull();
    expect(heldNamesHash(['B', 'A'])).toBe(heldNamesHash(['A', 'B', 'A']));
    expect(heldNamesHash(['A'])).not.toBe(heldNamesHash(['A2']));
    expect(heldNamesHash([])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('find a class\'s entry among others, and a pair\'s only when every edge agrees', () => {
    const a = heldStampEntry('cls-a', 'p', 'h', heldNamesHash(['A']));
    const b = heldStampEntry('cls-b', 'q', 'k', heldNamesHash([]));
    expect(edgeEntryFor([b, a], 'cls-a')?.inputHash).toBe('h');
    expect(pairEntryFor([[a, b], [a]], 'cls-a')?.namesHash).toBe(heldNamesHash(['A']));
    expect(pairEntryFor([[a], [b]], 'cls-a')).toBeNull();
    expect(pairEntryFor([[a], [heldStampEntry('cls-a', 'p', 'other', heldNamesHash(['A']))]], 'cls-a')).toBeNull();
    expect(pairEntryFor([[a], [heldStampEntry('cls-a', 'p', 'h', heldNamesHash(['B']))]], 'cls-a')).toBeNull();
    expect(pairEntryFor([], 'cls-a')).toBeNull();
  });

  it('name their evaluator as the policy, the loaded module version, the judged declarations and the revision, or nothing when any is in doubt', () => {
    expect(heldEvaluatorPart('p', '2.0.0', '2.0.0', '0123456789abcdef', 3)).toBe('p@2.0.0@0123456789abcdef@3');
    expect(heldEvaluatorPart('p', '2.0.0', '2.0.0', '-', 3)).toBe('p@2.0.0@-@3');
    // An instance still on another version than the graph records (a rolling deployment) vouches for nothing.
    expect(heldEvaluatorPart('p', '1.0.0', '2.0.0', '-', 3)).toBeNull();
    expect(heldEvaluatorPart('p', undefined, '2.0.0', '-', 3)).toBeNull();
    expect(heldEvaluatorPart('p', '2.0.0', null, '-', 3)).toBeNull();
    expect(heldEvaluatorPart(null, '2.0.0', '2.0.0', '-', 3)).toBeNull();
    expect(heldEvaluatorPart('p', `2${POLICY_STAMP_SEPARATOR}0`, `2${POLICY_STAMP_SEPARATOR}0`, '-', 3)).toBeNull();
    // Another revision of the platform's held evaluation, or other judged declarations, is another evaluator.
    expect(heldEvaluatorPart('p', '2.0.0', '2.0.0', '-', 4)).not.toBe(heldEvaluatorPart('p', '2.0.0', '2.0.0', '-', 3));
    expect(heldEvaluatorPart('p', '2.0.0', '2.0.0', 'aa', 3)).not.toBe(heldEvaluatorPart('p', '2.0.0', '2.0.0', 'bb', 3));
  });

  it('read the revision last, so an entry of the earlier three-part form still names its revision', () => {
    expect(heldEntryRevision(parseHeldStampEntry(heldStampEntry('pii', 'p@1.0.0@2', 'h', 'n'))!)).toBe(2);
    const four = heldStampEntry('pii', heldEvaluatorPart('p', '1.0.0', '1.0.0', '0123456789abcdef', 3), 'h', 'n');
    expect(heldEntryRevision(parseHeldStampEntry(four)!)).toBe(3);
    // An instance on revision 2 sees a revision-3 entry as newer, and leaves the unit to it.
    expect(stampedByNewerRevision([{ edgeStamps: [[four]] }], 'pii', 2)).toBe(true);
  });

  it('name the revision that wrote them, and say when a newer revision stamped a class', () => {
    const at = (revision: number) => heldStampEntry('pii', heldEvaluatorPart('p', '1.0.0', '1.0.0', '-', revision), 'h', heldNamesHash([]));
    expect(heldEntryRevision(parseHeldStampEntry(at(7))!)).toBe(7);
    expect(heldEntryRevision(parseHeldStampEntry(heldStampEntry('pii', 'p', 'h', 'n'))!)).toBeNull();
    expect(heldEntryRevision(parseHeldStampEntry(heldStampEntry('pii', null, 'h', 'n'))!)).toBeNull();
    expect(heldEntryRevision(parseHeldStampEntry(heldStampEntry('pii', 'p@1.0.0@x', 'h', 'n'))!)).toBeNull();
    // An earlier-format part (the policy hash alone) names no revision, even when it is all digits.
    expect(heldEntryRevision(parseHeldStampEntry(heldStampEntry('pii', '12345', 'h', 'n'))!)).toBeNull();
    const pairs = (...edges: unknown[][]) => [{ edgeStamps: edges }];
    expect(stampedByNewerRevision(pairs([at(2)]), 'pii', 1)).toBe(true);
    expect(stampedByNewerRevision(pairs([at(1)], [at(0)]), 'pii', 1)).toBe(false);
    // Any edge of any pair counts; another class's entry does not.
    expect(stampedByNewerRevision([...pairs([at(1)]), ...pairs([at(1)], [at(3)])], 'pii', 1)).toBe(true);
    expect(stampedByNewerRevision(pairs([heldStampEntry('other', heldEvaluatorPart('p', '1.0.0', '1.0.0', '-', 9), 'h', 'n')]), 'pii', 1)).toBe(false);
  });

  it('are current only for the named policy and the same input', () => {
    const entry = parseHeldStampEntry(heldStampEntry('cls', 'p', 'h', 'n'));
    expect(isHeldEntryCurrent(entry, 'p', 'h')).toBe(true);
    expect(isHeldEntryCurrent(entry, 'q', 'h')).toBe(false);
    expect(isHeldEntryCurrent(entry, 'p', 'x')).toBe(false);
    expect(isHeldEntryCurrent(entry, null, 'h')).toBe(false);
    // An entry written without a nameable policy keeps its input hash but is never current.
    expect(isHeldEntryCurrent(parseHeldStampEntry(heldStampEntry('cls', null, 'h', 'n')), '', 'h')).toBe(false);
  });

  it('are written and cleared from the locked holder outward, keeping other classes\' entries', () => {
    for (const q of [writeHeldStampsCypher('Component'), clearHeldStampsCypher('SecurityBoundary')]) {
      expect(q).toMatch(/MATCH \(h:(Component|SecurityBoundary) \{id: \$holderId\}\)/);
      expect(q).toContain('WHERE NOT x STARTS WITH $classPrefix');
      expect(q).not.toMatch(/\)<-\[/);
    }
    expect(clearHeldStampsCypher('Component')).toContain('NOT d.id IN $keepItemIds');
    // The label is interpolated: anything but a holder label is refused.
    expect(() => writeHeldStampsCypher('Data) DETACH DELETE (x' as any)).toThrow(/not a holder label/);
    expect(() => clearHeldStampsCypher('Data' as any)).toThrow(/not a holder label/);
  });
});

const state = (over: Partial<HolderState> = {}): HolderState => ({
  judgedModules: [],
  holderId: 'h-1',
  label: 'Component',
  isBoundary: false,
  componentType: 'STORE',
  holdings: [
    {
      itemId: 'd-2',
      edges: [{ dtx_copy_kind: 'none' }],
      fields: { sensitivity: 'CONFIDENTIAL' },
      classes: [{ classId: 'pii', policyHash: 'p1', modules: ['general'], moduleVersion: '1.0.0', orphaned: false, props: { contains_pii: true } }],
      skipped: false,
    },
    {
      itemId: 'd-1',
      edges: [{}],
      fields: {},
      classes: [
        { classId: 'pii', policyHash: 'p1', modules: ['general'], moduleVersion: '1.0.0', orphaned: false, props: {} },
        { classId: 'logs', policyHash: 'p2', modules: ['general'], moduleVersion: '1.0.0', orphaned: false, props: {} },
      ],
      skipped: false,
    },
  ],
  findings: [],
  sharedFindings: [],
  ...over,
});
/** One judged field: what a pair's holding reads. */
const judged = judgedDeclarations([
  {
    prefix: 'copy',
    contribution: {
      target: 'dataItemHolder',
      label: 'Copy',
      properties: { dtx_copy_kind: { type: 'string', title: 'Kind', oneOf: ['none', 'storage'].map((v) => ({ const: v, title: v })) } },
      columns: ['dtx_copy_kind'],
      shortLabels: { dtx_copy_kind: { none: 'None', storage: 'Storage' } },
      gapHolderTypes: ['STORE'],
      weakestFirst: { dtx_copy_kind: ['none', 'storage'] },
      judged: ['dtx_copy_kind'],
    },
  },
]);

describe('planHolder', () => {
  it('builds one unit per data class, its pairs sorted, with the holder\'s type and each copy\'s judged values', () => {
    const plan = planHolder(state(), judged);
    expect(plan.units.map((u) => [u.classId, u.pairs.map((p) => p.itemId)])).toEqual([
      ['logs', ['d-1']],
      ['pii', ['d-1', 'd-2']],
    ]);
    expect(plan.lockItemIds).toEqual(['d-1', 'd-2']);
    expect(plan.units[1].pairs[1].input.holder).toEqual({ type: 'STORE' });
    expect(plan.units[1].pairs.map((p) => p.input.holding.copy)).toEqual([{ kind: 'unrecorded' }, { kind: 'none' }]);
  });

  it('leaves out a skipped boundary pair, an item whose class no module holds, and every pair of an uncovered holder', () => {
    const s = state();
    s.holdings[0].skipped = true;
    s.holdings[1].classes[1].modules = [];
    expect(planHolder(s, judged).units.map((u) => [u.classId, u.pairs.map((p) => p.itemId)])).toEqual([['pii', ['d-1']]]);
    expect(planHolder(state({ componentType: 'NOTHING' }), judged).units).toEqual([]);
  });

  it('plans a class its module dropped as an orphaned unit, with its pairs, never as one with no pair', () => {
    const s = state();
    s.holdings[1].classes[1] = { ...s.holdings[1].classes[1], modules: [], orphaned: true };
    const logs = planHolder(s, judged).units.find((u) => u.classId === 'logs')!;
    expect(logs).toMatchObject({ orphaned: true, modules: [] });
    expect(logs.pairs.map((p) => p.itemId)).toEqual(['d-1']);
    expect(planHolder(s, judged).fingerprint).not.toBe(planHolder(state(), judged).fingerprint);
  });

  it('keeps a shared held finding out of the unit\'s findings, and its name in the unit\'s shared names', () => {
    const plan = planHolder(state({ sharedFindings: [{ classId: 'pii', name: 'Shared' }, { classId: 'pii', name: 'Shared' }] }), judged);
    const pii = plan.units.find((u) => u.classId === 'pii')!;
    expect(pii.sharedNames).toEqual(['Shared']);
    expect(pii.findings).toEqual([]);
    expect(plan.fingerprint).not.toBe(planHolder(state(), judged).fingerprint);
  });

  it('keeps a class with held findings and no pair as a unit, so its findings go', () => {
    const plan = planHolder(state({ holdings: [], findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-1'], aboutDataCount: 1, flaggable: false }] }), judged);
    expect(plan.units).toHaveLength(1);
    expect(plan.units[0]).toMatchObject({ classId: 'pii', pairs: [] });
  });

  it('gives the same fingerprint for the same state and another when anything it would write from changes', () => {
    const base = planHolder(state(), judged).fingerprint;
    expect(planHolder(state(), judged).fingerprint).toBe(base);
    const changed = state();
    changed.holdings[0].edges = [{ dtx_copy_kind: 'storage' }];
    expect(planHolder(changed, judged).fingerprint).not.toBe(base);
    const joined = state();
    joined.holdings.push({ itemId: 'd-3', edges: [{}], fields: {}, classes: [{ classId: 'pii', policyHash: 'p1', modules: ['general'], moduleVersion: '1.0.0', orphaned: false, props: {} }], skipped: false });
    expect(planHolder(joined, judged).fingerprint).not.toBe(base);
    expect(planHolder(state({ findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: [], aboutDataCount: 0, flaggable: true }] }), judged).fingerprint).not.toBe(base);
    // The module version the graph records is part of what the stamps would name.
    const bumped = state();
    for (const holding of bumped.holdings) holding.classes = holding.classes.map((c) => ({ ...c, moduleVersion: '2.0.0' }));
    expect(planHolder(bumped, judged).fingerprint).not.toBe(base);
    // The modules that decide the judged gate: an install between the plan and the write is seen by the re-read.
    const marked = planHolder(state({ judgedModules: [{ name: 'gen', version: '1.0.0' }] }), judged).fingerprint;
    expect(marked).not.toBe(base);
    expect(planHolder(state({ judgedModules: [{ name: 'gen', version: '1.1.0' }] }), judged).fingerprint).not.toBe(marked);
  });
});

const unit = (over: Partial<PlannedUnit> = {}): PlannedUnit => {
  const plan = planHolder(state(), judged);
  return { ...plan.units.find((u) => u.classId === 'pii')!, ...over };
};
/** The unit with each pair stamped as written for the given stored finding names about its item. */
const stamped = (u: PlannedUnit, names: Record<string, string[]>, policyHash: string | null = 'p1'): PlannedUnit => ({
  ...u,
  pairs: u.pairs.map((p) => ({ ...p, edgeStamps: [[heldStampEntry('pii', policyHash, p.hash, heldNamesHash(names[p.itemId] ?? []))]] })),
});

describe('unitIsStale', () => {
  it('is current when every pair carries the current entry and the findings are the ones stored', () => {
    const u = stamped(unit({ findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: false }] }), { 'd-2': ['A'] });
    expect(unitIsStale(u, 'p1')).toBe(false);
  });

  it('is stale on a missing entry, an old policy, an old input, an unnameable policy', () => {
    expect(unitIsStale(unit(), 'p1')).toBe(true);
    expect(unitIsStale(stamped(unit(), {}), 'p2')).toBe(true);
    const u = stamped(unit(), {});
    u.pairs[0].edgeStamps = [[heldStampEntry('pii', 'p1', 'old', heldNamesHash([]))]];
    expect(unitIsStale(u, 'p1')).toBe(true);
    expect(unitIsStale(stamped(unit(), {}, null), null)).toBe(true);
  });

  it('is stale once a stored finding was renamed, and current again once the stamp names what is stored', () => {
    const renamed = unit({ findings: [{ id: 'e-1', name: 'A renamed', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: false }] });
    expect(unitIsStale(stamped(renamed, { 'd-2': ['A'] }), 'p1')).toBe(true);
    expect(unitIsStale(stamped(renamed, { 'd-2': ['A renamed'] }), 'p1')).toBe(false);
  });

  it('is current when a returned name was never stored, and the stamp names only what was', () => {
    // The rules returned A and an unstorable name; only A was stored, and only A is named in the stamp.
    const u = unit({ findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount: 1, flaggable: false }] });
    expect(unitIsStale(stamped(u, { 'd-2': ['A'] }), 'p1')).toBe(false);
  });

  it('is stale when a finding was deleted, or names an item no longer in the unit, or has no pair left', () => {
    expect(unitIsStale(stamped(unit(), { 'd-2': ['A'] }), 'p1')).toBe(true);
    expect(unitIsStale(stamped(unit({ findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-9'], aboutDataCount: 1, flaggable: false }] }), {}), 'p1')).toBe(true);
    expect(unitIsStale(unit({ pairs: [], findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: [], aboutDataCount: 0, flaggable: false }] }), 'p1')).toBe(true);
    expect(unitIsStale(unit({ pairs: [], findings: [] }), 'p1')).toBe(false);
  });

  it('is stale when a finding is related to fewer items than it was written for (an item was deleted), or has no count', () => {
    const about = (aboutDataIds: string[], aboutDataCount: number | null) =>
      stamped(unit({ findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds, aboutDataCount, flaggable: false }] }), { 'd-2': ['A'] });
    expect(unitIsStale(about(['d-2'], 1), 'p1')).toBe(false);
    // Written for two items; one was deleted with its relation, so only the count remembers it.
    expect(unitIsStale(about(['d-2'], 2), 'p1')).toBe(true);
    // Written before the relation: no count, so it is evaluated again and rewritten with one.
    expect(unitIsStale(about(['d-2'], null), 'p1')).toBe(true);
  });
});

describe('the items a held write locks', () => {
  it('are the items held now and those the holder\'s held findings relate to, sorted', () => {
    const plan = planHolder(
      state({ findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-0', 'd-2'], aboutDataCount: 2, flaggable: false }] }),
      judged,
    );
    expect(plan.lockItemIds).toEqual(['d-0', 'd-1', 'd-2']);
  });

  it('carry the item count in the fingerprint', () => {
    const withCount = (aboutDataCount: number | null) =>
      planHolder(state({ findings: [{ id: 'e-1', name: 'A', classId: 'pii', aboutDataIds: ['d-2'], aboutDataCount, flaggable: false }] }), judged).fingerprint;
    expect(withCount(1)).not.toBe(withCount(2));
    expect(withCount(1)).not.toBe(withCount(null));
  });
});

describe('which held findings are flagged for review', () => {
  /** A finding related to `about` and written for `count` items (by default as many as are related). */
  const finding = (about: string[], flaggable = true, count: number | null = about.length) => ({
    id: 'e-1',
    name: 'A',
    classId: 'pii',
    aboutDataIds: about,
    aboutDataCount: count,
    flaggable,
  });

  it('flags a finding that lost an item to a deletion, though its related items are the ones written now', () => {
    // Written for d-1 and d-2; d-1 was deleted with its relation, and the rules now return it about d-2 alone.
    const lost = stamped(unit({ findings: [finding(['d-2'], true, 2)] }), { 'd-2': ['A'] });
    expect(heldFindingsToFlag(lost, new Map([['A', ['d-2']]]))).toEqual(['e-1']);
    // Not evaluated: still told.
    expect(heldFindingsToFlagOnFailure(lost)).toEqual(['e-1']);
    // A finding with no count, written before the relation, is not flagged for that alone.
    const legacy = stamped(unit({ findings: [finding(['d-2'], true, null)] }), { 'd-2': ['A'] });
    expect(heldFindingsToFlag(legacy, new Map([['A', ['d-2']]]))).toEqual([]);
    expect(heldFindingsToFlagOnFailure(legacy)).toEqual([]);
  });

  it('flags a finding whose items changed, or whose item\'s input changed, or whose item had no entry', () => {
    const current = stamped(unit({ findings: [finding(['d-2'])] }), { 'd-2': ['A'] });
    expect(heldFindingsToFlag(current, new Map([['A', ['d-2']]]))).toEqual([]);
    expect(heldFindingsToFlag(current, new Map([['A', ['d-1', 'd-2']]]))).toEqual(['e-1']);
    const oldInput = stamped(unit({ findings: [finding(['d-2'])] }), { 'd-2': ['A'] });
    oldInput.pairs[1].edgeStamps = [[heldStampEntry('pii', 'p1', 'old', heldNamesHash(['A']))]];
    expect(heldFindingsToFlag(oldInput, new Map([['A', ['d-2']]]))).toEqual(['e-1']);
    expect(heldFindingsToFlag(unit({ findings: [finding(['d-2'])] }), new Map([['A', ['d-2']]]))).toEqual(['e-1']);
  });

  it('never flags a finding without a disposition to flag, or one the rules no longer return', () => {
    const u = stamped(unit({ findings: [finding(['d-2'], false)] }), { 'd-2': ['A'] });
    expect(heldFindingsToFlag(u, new Map([['A', ['d-1']]]))).toEqual([]);
    expect(heldFindingsToFlag(stamped(unit({ findings: [finding(['d-2'])] }), {}), new Map())).toEqual([]);
  });

  it('on a failed evaluation, flags a finding whose items\' inputs changed or that names an item gone', () => {
    const current = stamped(unit({ findings: [finding(['d-2'])] }), { 'd-2': ['A'] });
    expect(heldFindingsToFlagOnFailure(current)).toEqual([]);
    const changed = stamped(unit({ findings: [finding(['d-2'])] }), { 'd-2': ['A'] });
    changed.pairs[1].edgeStamps = [[heldStampEntry('pii', 'p1', 'old', heldNamesHash(['A']))]];
    expect(heldFindingsToFlagOnFailure(changed)).toEqual(['e-1']);
    expect(heldFindingsToFlagOnFailure(stamped(unit({ findings: [finding(['d-9'])] }), {}))).toEqual(['e-1']);
    expect(heldFindingsToFlagOnFailure(stamped(unit({ findings: [finding(['d-9'], false)] }), {}))).toEqual([]);
  });
});

describe('ids', () => {
  it('sort in code-unit order, and compare as lists with null apart from empty', () => {
    expect(['b', 'B', 'a', 'á'].sort(compareIds)).toEqual(['B', 'a', 'b', 'á']);
    expect(sameIds(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameIds(['a'], ['a', 'b'])).toBe(false);
    expect(sameIds(null, [])).toBe(false);
    expect(sameIds(null, null)).toBe(true);
  });
});
