import { recordedAtKey } from '@dethernety/dt-module';
import type { HeldInput } from '@dethernety/dt-module';
import type { LinkFieldContribution } from '../../../module-management-services/attribute-contributions';
import {
  judgedDeclarations,
  judgedDeclarationsHash,
  judgedEdgeKeys,
  judgedHoldingValues,
  judgedNoFinding,
} from '../held-judged';

const KIND = 'dtx_copy_kind';
const KEY_TYPE = 'dtx_copy_key_type';
const NOTE = 'dtx_copy_note';
const LEVEL = 'dtx_copy_level';
const OTHER = 'dtx_other_mode';

const enumOf = (...values: string[]) => ({ type: 'string', title: 'T', oneOf: values.map((value) => ({ const: value, title: value })) });

/** Prefix `copy`: two contributions, one with a judged key and a dependent; prefix `other`: nothing judged. */
function fields(): LinkFieldContribution[] {
  return [
    {
      prefix: 'copy',
      contribution: {
        target: 'dataItemHolder',
        label: 'Copy',
        properties: { [KIND]: enumOf('none', 'storage', 'not_stored'), [KEY_TYPE]: enumOf('weak', 'strong'), [NOTE]: { type: 'string', title: 'N', maxLength: 10 } },
        columns: [KIND],
        shortLabels: { [KIND]: { none: 'None', storage: 'Storage', not_stored: 'Not stored' } },
        gapHolderTypes: ['STORE'],
        weakestFirst: { [KIND]: ['none', 'storage', 'not_stored'], [KEY_TYPE]: ['weak', 'strong'] },
        showWhen: { [KEY_TYPE]: { key: KIND, equals: ['storage'] } },
        judged: [KIND, KEY_TYPE],
        noFinding: { [KIND]: ['not_stored'] },
      },
    },
    {
      prefix: 'copy',
      contribution: {
        target: 'dataItemHolder',
        label: 'Level',
        properties: { [LEVEL]: enumOf('low', 'high') },
        columns: [LEVEL],
        shortLabels: { [LEVEL]: { low: 'Low', high: 'High' } },
        gapHolderTypes: ['STORE'],
        weakestFirst: { [LEVEL]: ['low', 'high'] },
        judged: [LEVEL],
      },
    },
    {
      prefix: 'other',
      contribution: {
        target: 'dataItemHolder',
        label: 'Other',
        properties: { [OTHER]: enumOf('off', 'on') },
        columns: [OTHER],
        shortLabels: { [OTHER]: { off: 'Off', on: 'On' } },
        gapHolderTypes: ['STORE'],
        weakestFirst: { [OTHER]: ['off', 'on'] },
      },
    },
  ] as LinkFieldContribution[];
}

const holdingOf = (values: Record<string, unknown>): HeldInput['holding'] => values as HeldInput['holding'];

describe('judgedDeclarations', () => {
  it('keeps only contributions with judged keys, each key with its name, answers and no-finding answers', () => {
    const decls = judgedDeclarations(fields());
    expect(decls.map((d) => [d.prefix, d.fields.map((f) => [f.key, f.name, f.values, f.noFinding])])).toEqual([
      ['copy', [[KIND, 'kind', ['none', 'storage', 'not_stored'], ['not_stored']], [KEY_TYPE, 'key_type', ['weak', 'strong'], []]]],
      ['copy', [[LEVEL, 'level', ['low', 'high'], []]]],
    ]);
  });

  it('gives the full keys a write re-evaluates for', () => {
    expect([...judgedEdgeKeys(fields())].sort()).toEqual([KEY_TYPE, KIND, LEVEL].sort());
    expect([...judgedEdgeKeys([])]).toEqual([]);
  });
});

describe('judgedDeclarationsHash', () => {
  const hash = (change: (f: LinkFieldContribution[]) => void = () => undefined) => {
    const f = fields();
    change(f);
    return judgedDeclarationsHash(judgedDeclarations(f));
  };

  it('is "-" with nothing judged, and 16 hex characters otherwise', () => {
    expect(judgedDeclarationsHash([])).toBe('-');
    expect(hash()).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is the same for the same declarations, and for a change nothing judged reads', () => {
    expect(hash()).toBe(hash());
    expect(hash((f) => ((f[0].contribution.properties[NOTE] as any).title = 'Changed'))).toBe(hash());
    expect(hash((f) => ((f[2].contribution as any).judged = undefined))).toBe(hash());
    expect(hash((f) => (f[0].contribution.label = 'Renamed'))).toBe(hash());
    // The display order of a key's answers decides nothing: only its order of weakness does.
    expect(hash((f) => (f[1].contribution.properties[LEVEL] = enumOf('high', 'low')))).toBe(hash());
  });

  it.each([
    ['a no-finding answer', (f: LinkFieldContribution[]) => ((f[0].contribution as any).noFinding = { [KIND]: ['none'] })],
    ['no no-finding answers', (f: LinkFieldContribution[]) => delete (f[0].contribution as any).noFinding],
    ['the order of weakness', (f: LinkFieldContribution[]) => (f[0].contribution.weakestFirst[KIND] = ['storage', 'none', 'not_stored'])],
    [
      'an answer',
      (f: LinkFieldContribution[]) => {
        f[1].contribution.properties[LEVEL] = enumOf('low', 'mid', 'high');
        f[1].contribution.weakestFirst[LEVEL] = ['low', 'mid', 'high'];
      },
    ],
    ['a show rule', (f: LinkFieldContribution[]) => (f[0].contribution.showWhen![KEY_TYPE] = { key: KIND, equals: ['storage', 'none'] })],
    ['a key no longer judged', (f: LinkFieldContribution[]) => ((f[0].contribution as any).judged = [KIND])],
    ['a key newly judged', (f: LinkFieldContribution[]) => ((f[2].contribution as any).judged = [OTHER])],
  ])('changes with %s', (_name, change) => {
    expect(hash(change)).not.toBe(hash());
  });
});

describe('judgedHoldingValues', () => {
  // The result has no prototype; the held input spreads it, as this does.
  const values = (edges: Record<string, unknown>[]) => ({ ...judgedHoldingValues(edges, judgedDeclarations(fields())) });

  it('builds its result with no prototype, so no prefix reaches one', () => {
    expect(Object.getPrototypeOf(judgedHoldingValues([{}], judgedDeclarations(fields())))).toBeNull();
  });

  it('gives every judged key of every prefix, unrecorded where nothing is recorded, and a hidden one null', () => {
    expect(values([{}])).toStrictEqual({ copy: { kind: 'unrecorded', key_type: null, level: 'unrecorded' } });
  });

  it('gives a recorded answer, and its dependent once its rule is met', () => {
    expect(values([{ [KIND]: 'storage', [KEY_TYPE]: 'strong', [LEVEL]: 'high' }])).toStrictEqual({
      copy: { kind: 'storage', key_type: 'strong', level: 'high' },
    });
  });

  it('gives null for a dependent whose rule is not met, whatever is stored', () => {
    expect(values([{ [KIND]: 'none', [KEY_TYPE]: 'strong' }]).copy.key_type).toBeNull();
  });

  it('reads a stored value that is not a declared answer, or not a string, as unrecorded', () => {
    expect(values([{ [KIND]: 'legacy', [LEVEL]: 3 }]).copy).toEqual({ kind: 'unrecorded', key_type: null, level: 'unrecorded' });
  });

  it('reads parallel edges weakest first by the declared order, not by time', () => {
    const edges = [
      { [KIND]: 'storage', [recordedAtKey(KIND)]: '2026-12-02T00:00:00Z' },
      { [KIND]: 'none', [recordedAtKey(KIND)]: '2026-12-01T00:00:00Z' },
    ];
    expect(values(edges).copy.kind).toBe('none');
  });

  it('never gives a key that is not judged', () => {
    expect(values([{ [NOTE]: 'x', [OTHER]: 'on' }])).toStrictEqual({ copy: { kind: 'unrecorded', key_type: null, level: 'unrecorded' } });
  });
});

describe('judgedNoFinding', () => {
  const decls = judgedDeclarations(fields());

  it('is true when a judged value is one of its no-finding answers', () => {
    expect(judgedNoFinding(holdingOf({ copy: { kind: 'not_stored', key_type: null, level: 'unrecorded' } }), decls)).toBe(true);
  });

  it('is false for any other value, unrecorded, null or a missing prefix', () => {
    expect(judgedNoFinding(holdingOf({ copy: { kind: 'storage', key_type: 'weak', level: 'low' } }), decls)).toBe(false);
    expect(judgedNoFinding(holdingOf({ copy: { kind: 'unrecorded', key_type: null, level: 'unrecorded' } }), decls)).toBe(false);
    expect(judgedNoFinding(holdingOf({ copy: { kind: null } }), decls)).toBe(false);
    expect(judgedNoFinding(holdingOf({}), decls)).toBe(false);
  });
});
