import { readFileSync } from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import * as core from '@dethernety/dt-core/link-fields';
import * as local from '../link-fields';

/**
 * dt-module's link-field rules are a copy of dt-core's: dt-module is CommonJS and cannot load ESM-only dt-core at run
 * time. Both copies run on one table here and must answer the same, their types must be the same, and their two source
 * files must be equal byte for byte.
 */

/** True only when the two types are identical, not merely assignable to each other. */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

const LEVEL = 'dtx_example_level';
const MODE = 'dtx_example_mode';
const NOTE = 'dtx_example_note';

const contribution: local.LinkAttributeContribution = {
  target: 'dataItemHolder',
  label: 'Example',
  properties: {
    [LEVEL]: { type: 'string', title: 'Level', oneOf: [{ const: 'low', title: 'Low' }, { const: 'mid', title: 'Mid' }, { const: 'high', title: 'High' }] },
    [MODE]: { type: 'string', title: 'Mode', oneOf: [{ const: 'off', title: 'Off' }, { const: 'on', title: 'On' }] },
    [NOTE]: { type: 'string', title: 'Note', maxLength: 200 },
  },
  columns: [LEVEL, MODE],
  shortLabels: { [LEVEL]: { low: 'Low', mid: 'Mid', high: 'High' }, [MODE]: { off: 'Off', on: 'On' } },
  gapHolderTypes: ['STORE', 'BOUNDARY'],
  weakestFirst: { [LEVEL]: ['low', 'mid', 'high'], [MODE]: ['off', 'on'] },
  incompleteWhen: [
    { key: MODE, equals: ['off'], missing: NOTE, note: 'Say why it is off.' },
    { key: LEVEL, equals: ['low'], note: 'Low is not settled.' },
  ],
};

const at = (key: string, time: unknown) => ({ [local.recordedAtKey(key)]: time });

const EDGE_SETS: Record<string, unknown>[][] = [
  [],
  [{ [LEVEL]: 'mid', ...at(LEVEL, '2026-01-02T00:00:00Z') }, { [LEVEL]: 'mid', ...at(LEVEL, '2026-01-03T00:00:00Z') }],
  [{ [LEVEL]: 'high', ...at(LEVEL, '2026-01-05T00:00:00Z') }, { [LEVEL]: 'mid', ...at(LEVEL, '2026-01-01T00:00:00Z') }],
  [{ [LEVEL]: 'high', ...at(LEVEL, '2026-01-01T00:00:00Z') }, {}],
  [{ [LEVEL]: 'low', [MODE]: 'on' }, { [LEVEL]: 'high', [MODE]: 'off' }],
  [{ [NOTE]: 'older', ...at(NOTE, '2026-01-01T00:00:00Z') }, { [NOTE]: 'newer', ...at(NOTE, '2026-02-01T00:00:00Z') }],
  [{ [NOTE]: 'b', ...at(NOTE, '2026-01-01T00:00:00Z') }, { [NOTE]: 'a', ...at(NOTE, '2026-01-01T00:00:00Z') }],
  [{ [NOTE]: 'x', ...at(NOTE, '2026-01-01T00:00:00Z') }, { [NOTE]: 'y', ...at(NOTE, '2026-02-01T00:00:00Z') }, { [NOTE]: 'x', ...at(NOTE, '2026-03-01T00:00:00Z') }],
  [{ [NOTE]: 'a', ...at(NOTE, 99) }, { [NOTE]: 'b', ...at(NOTE, '2026-01-01T00:00:00Z') }],
  [{ [LEVEL]: 'legacy', ...at(LEVEL, '2026-02-01T00:00:00Z') }, { [LEVEL]: 'high', ...at(LEVEL, '2026-01-01T00:00:00Z') }],
  // A value outside the enum ranks weakest, before the listed ones; two of them go by time.
  [{ [LEVEL]: 'high', ...at(LEVEL, '2026-02-01T00:00:00Z') }, { [LEVEL]: 'rot13', ...at(LEVEL, '2026-01-01T00:00:00Z') }],
  [{ [LEVEL]: 'low' }, { [LEVEL]: 'rot13' }],
  [{ [LEVEL]: 'rot13', ...at(LEVEL, '2026-01-01T00:00:00Z') }, { [LEVEL]: 'legacy', ...at(LEVEL, '2026-02-01T00:00:00Z') }, { [LEVEL]: 'low' }],
  // A text that normalisation empties is missing.
  [{ [NOTE]: 'real', ...at(NOTE, '2026-01-01T00:00:00Z') }, { [NOTE]: String.fromCodePoint(0x200b), ...at(NOTE, '2026-02-01T00:00:00Z') }],
  [{ [LEVEL]: String.fromCodePoint(0x200b), [MODE]: 'off', [NOTE]: String.fromCodePoint(0xad) }],
  [{ dtx_gone_level: 'low', ...at('dtx_gone_level', '2026-02-01T00:00:00Z') }, { dtx_gone_level: 'high' }],
  [{ [NOTE]: 1 }, { [NOTE]: '1' }],
  [{ [LEVEL]: 'low', name: 'x', ...at(LEVEL, '2026-01-01T00:00:00Z') }, { [LEVEL]: 'mid', name: 'y' }],
  [{ [NOTE]: String.fromCodePoint(0x1f600) }, { [NOTE]: String.fromCodePoint(0xff21) }],
  [{ [NOTE]: 'real', ...at(NOTE, '2026-01-01T00:00:00Z') }, { [NOTE]: '   ', ...at(NOTE, '2026-02-01T00:00:00Z') }],
  [{ [NOTE]: '' }, { [NOTE]: '\t' }],
  // A conflicted column: the weakest value shows, and the gap and incomplete rules read that shown value.
  [{ [MODE]: 'off', [NOTE]: 'why', ...at(MODE, '2026-01-01T00:00:00Z') }, { [MODE]: 'on', ...at(MODE, '2026-02-01T00:00:00Z') }],
  [{ [MODE]: 'off' }, { [MODE]: 'on', [LEVEL]: 'high' }],
  // Properties of any other shape are no values.
  [{ [LEVEL]: 'high', level: 'x', dethernety_held_stamp: 'y' }, { [LEVEL]: 'low' }],
];

const VALUE_SETS: Record<string, unknown>[] = [
  {},
  { [MODE]: 'on' },
  { [LEVEL]: 'low', [MODE]: 'on' },
  { [LEVEL]: '', [MODE]: '   ' },
  { [MODE]: 'off' },
  { [MODE]: 'off', [NOTE]: '' },
  { [MODE]: 'off', [NOTE]: '   ' },
  { [MODE]: 'off', [NOTE]: '\t' },
  { [MODE]: 'off', [NOTE]: '  kept  ' },
  { [LEVEL]: String.fromCodePoint(0x200b), [MODE]: 'off', [NOTE]: String.fromCodePoint(0x200b, 0x20) },
  { [LEVEL]: 'low' },
  { [LEVEL]: 'low', [MODE]: 'off', [NOTE]: 'why' },
];

const HOLDER_TYPES: (local.LinkHolderType | null)[] = [...local.LINK_HOLDER_TYPES, null];

const COMPONENT_TYPES = ['STORE', 'PROCESS', 'EXTERNAL_ENTITY', 'BOUNDARY', 'SECURITY_BOUNDARY', 'DATA_FLOW', 'DATA', 'CONTROL', 'QUEUE', null, undefined];

const TEXTS = [
  'a\nb',
  'a\r\nb',
  'a\rb',
  'a\tb',
  `a${String.fromCodePoint(0x202e)}b`,
  `a${String.fromCodePoint(0x200b)}b`,
  `a${String.fromCharCode(0xd800)}b`,
  `kept ${String.fromCodePoint(0x1f600)} and ${String.fromCodePoint(0x200d)}`,
  '  a  ',
  '',
  ...[0xad, 0x34f, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xffa0, 0xfff9, 0xfffa, 0xfffb].map(
    (codePoint) => `a${String.fromCodePoint(codePoint)}b`,
  ),
  String.fromCodePoint(0x2764, 0xfe0f),
];

const KEYS = [
  'dtx_example_level',
  'dtx_ab_x',
  'dtx_',
  'dtx_example_',
  '__proto__',
  'constructor',
  'dtx_Example_level',
  'dtx_e_level',
  `dtx_example_${'a'.repeat(65)}`,
  'level',
  'dethernety_recorded__dtx_example_level',
];

const KIND = 'dtx_example_kind';
const KEY_TYPE = 'dtx_example_key_type';
const KEY_PLACE = 'dtx_example_key_place';

const enumOf = (...values: string[]) => ({ type: 'string', title: 'T', oneOf: values.map((value) => ({ const: value, title: value })) });

/** Two dependents of one key (rules are one level deep), and a field with no rule. */
const shown: local.LinkAttributeContribution = {
  target: 'dataItemHolder',
  label: 'Shown',
  properties: {
    [KIND]: enumOf('none', 'storage', 'application'),
    [KEY_TYPE]: enumOf('weak', 'strong'),
    [KEY_PLACE]: enumOf('with_data', 'separate'),
    [NOTE]: { type: 'string', title: 'Note', maxLength: 200 },
  },
  columns: [KIND],
  shortLabels: { [KIND]: { none: 'None', storage: 'Storage', application: 'Application' } },
  gapHolderTypes: ['STORE'],
  weakestFirst: { [KIND]: ['none', 'storage', 'application'], [KEY_TYPE]: ['weak', 'strong'], [KEY_PLACE]: ['with_data', 'separate'] },
  showWhen: {
    [KEY_TYPE]: { key: KIND, equals: ['storage', 'application'] },
    [KEY_PLACE]: { key: KIND, equals: ['application'] },
  },
  judged: [KIND, KEY_TYPE],
  noFinding: { [KIND]: ['none'] },
};

const SHOWN_VALUE_SETS: Record<string, unknown>[] = [
  {},
  { [KIND]: 'none', [KEY_TYPE]: 'strong', [KEY_PLACE]: 'separate' },
  { [KIND]: 'storage', [KEY_TYPE]: 'strong', [KEY_PLACE]: 'separate' },
  { [KIND]: 'application', [KEY_TYPE]: 'weak' },
  { [KIND]: 1, [KEY_TYPE]: 'strong' },
];

describe('hiddenLinkKeys', () => {
  const hidden = (values: Record<string, unknown>) => [...local.hiddenLinkKeys(values, shown)].sort();

  it('hides a dependent whose rule key holds none of its values, whatever the dependent stores', () => {
    expect(hidden({ [KIND]: 'none', [KEY_TYPE]: 'strong', [KEY_PLACE]: 'separate' })).toEqual([KEY_PLACE, KEY_TYPE].sort());
  });

  it('shows each dependent while its own rule is met', () => {
    expect(hidden({ [KIND]: 'storage' })).toEqual([KEY_PLACE]);
    expect(hidden({ [KIND]: 'application' })).toEqual([]);
  });

  it('hides a dependent while its rule key has no value, or one that is not a string', () => {
    expect(hidden({})).toEqual([KEY_PLACE, KEY_TYPE].sort());
    expect(hidden({ [KIND]: 1, [KEY_TYPE]: 'strong' })).toEqual([KEY_PLACE, KEY_TYPE].sort());
  });

  it('always shows a field without a rule, and a contribution without rules hides nothing', () => {
    expect(hidden({})).not.toContain(KIND);
    expect(hidden({})).not.toContain(NOTE);
    expect([...local.hiddenLinkKeys({ [MODE]: 'off' }, contribution)]).toEqual([]);
  });
});

describe('dt-module link fields: the same as dt-core', () => {
  it('hides the same keys', () => {
    for (const values of [...SHOWN_VALUE_SETS, ...VALUE_SETS]) {
      expect([...local.hiddenLinkKeys(values, shown)]).toEqual([...core.hiddenLinkKeys(values, shown)]);
      expect([...local.hiddenLinkKeys(values, contribution)]).toEqual([...core.hiddenLinkKeys(values, contribution)]);
    }
  });

  it('reads every edge set the same', () => {
    for (const edges of EDGE_SETS) {
      expect(local.aggregateLinkEdges(edges, [contribution])).toEqual(core.aggregateLinkEdges(edges, [contribution]));
      expect(local.aggregateLinkEdges(edges, [])).toEqual(core.aggregateLinkEdges(edges, []));
    }
  });

  it('finds the same gaps and the same incomplete values', () => {
    for (const values of VALUE_SETS) {
      for (const holderType of HOLDER_TYPES) {
        expect(local.linkValueGap(values, holderType, contribution)).toEqual(core.linkValueGap(values, holderType, contribution));
      }
      expect(local.linkValueIncomplete(values, contribution)).toEqual(core.linkValueIncomplete(values, contribution));
    }
  });

  it('counts the same values as not recorded', () => {
    const values: unknown[] = [undefined, null, 0, false, ...TEXTS, '   ', String.fromCodePoint(0x200b, 0x20)];
    for (const value of values) expect(local.linkValueAbsent(value)).toBe(core.linkValueAbsent(value));
  });

  it('finds the same gaps and incomplete values on what each edge set reads as, conflicted keys included', () => {
    for (const edges of EDGE_SETS) {
      const values = core.aggregateLinkEdges(edges, [contribution]).values;
      expect(local.aggregateLinkEdges(edges, [contribution]).values).toEqual(values);
      for (const holderType of HOLDER_TYPES) {
        expect(local.linkValueGap(values, holderType, contribution)).toEqual(core.linkValueGap(values, holderType, contribution));
      }
      expect(local.linkValueIncomplete(values, contribution)).toEqual(core.linkValueIncomplete(values, contribution));
    }
  });

  // The output checks above run against dt-core's build, which a test run does not rebuild. This one reads both
  // sources, so a change to one copy alone fails here even with a stale build.
  it('holds the same source, byte for byte', () => {
    const here = readFileSync(path.join(__dirname, '..', 'link-fields.ts'));
    const there = readFileSync(path.join(__dirname, '..', '..', '..', 'dt-core', 'src', 'dt-link-values', 'link-fields.ts'));
    expect(here.equals(there)).toBe(true);
  });

  it('gives every holder the same type', () => {
    for (const isBoundaryNode of [false, true]) {
      for (const componentType of COMPONENT_TYPES) {
        expect(local.linkHolderTypeOf({ isBoundaryNode, componentType })).toBe(core.linkHolderTypeOf({ isBoundaryNode, componentType }));
      }
    }
  });

  it('normalises, counts and checks keys the same', () => {
    for (const text of TEXTS) {
      expect(local.normalizeLinkText(text)).toBe(core.normalizeLinkText(text));
      expect(local.codePoints(text)).toBe(core.codePoints(text));
    }
    for (const key of KEYS) {
      expect(local.CONTRIBUTED_KEY_PATTERN.test(key)).toBe(core.CONTRIBUTED_KEY_PATTERN.test(key));
    }
  });

  it('holds the same constants', () => {
    expect(local.FORBIDDEN_DISPLAY_CHARS.source).toBe(core.FORBIDDEN_DISPLAY_CHARS.source);
    expect(local.FORBIDDEN_DISPLAY_CHARS.flags).toBe(core.FORBIDDEN_DISPLAY_CHARS.flags);
    expect(local.FORBIDDEN_CONTRIBUTED_TEXT_CHARS.source).toBe(core.FORBIDDEN_CONTRIBUTED_TEXT_CHARS.source);
    expect(local.FORBIDDEN_CONTRIBUTED_TEXT_CHARS.flags).toBe(core.FORBIDDEN_CONTRIBUTED_TEXT_CHARS.flags);
    expect(local.CONTRIBUTED_KEY_PATTERN.source).toBe(core.CONTRIBUTED_KEY_PATTERN.source);
    expect(local.CONTRIBUTED_KEY_PATTERN.flags).toBe(core.CONTRIBUTED_KEY_PATTERN.flags);
    expect(local.LINK_HOLDER_TYPES).toEqual(core.LINK_HOLDER_TYPES);
    expect(local.RECORDED_AT_PREFIX).toBe(core.RECORDED_AT_PREFIX);
    expect(local.recordedAtKey(LEVEL)).toBe(core.recordedAtKey(LEVEL));
  });

  it('declares the same types (checked by the type check)', () => {
    const same: [
      Equal<local.LinkAttributeContribution, core.LinkAttributeContribution>,
      Equal<local.LinkHolderType, core.LinkHolderType>,
      Equal<local.LinkConflict, core.LinkConflict>,
      Equal<local.LinkValue, core.LinkValue>,
      Equal<local.AggregatedLink, core.AggregatedLink>,
    ] = [true, true, true, true, true];
    expect(same).toEqual([true, true, true, true, true]);
  });
});
