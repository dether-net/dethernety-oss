import { DbOps, canonicalInputHash, recordedAtKey } from '@dethernety/dt-module';
import { Integer } from 'neo4j-driver';
import {
  buildHeldInput,
  heldHolderType,
  heldItemAttributes,
  heldPairHasNoFinding,
  heldInputHash,
  HeldPairSource,
} from '../held-input';
import { judgedDeclarations } from '../held-judged';
import type { LinkFieldContribution } from '../../../module-management-services/attribute-contributions';

const source = (over: Partial<HeldPairSource> = {}): HeldPairSource => ({
  edges: [{}],
  item: {},
  itemBinding: {},
  holderType: 'STORE',
  judged: [],
  ...over,
});

/** One module, prefix `copy`, with one judged field (`kind`) that has a no-finding answer, and a field not judged. */
const JUDGED_FIELDS = [
  {
    prefix: 'copy',
    contribution: {
      target: 'dataItemHolder',
      label: 'Copy',
      properties: {
        dtx_copy_kind: { type: 'string', title: 'Kind', oneOf: ['none', 'storage', 'not_stored'].map((v) => ({ const: v, title: v })) },
        dtx_copy_note: { type: 'string', title: 'Note', maxLength: 10 },
      },
      columns: ['dtx_copy_kind'],
      shortLabels: { dtx_copy_kind: { none: 'None', storage: 'Storage', not_stored: 'Not stored' } },
      gapHolderTypes: ['STORE'],
      weakestFirst: { dtx_copy_kind: ['none', 'storage', 'not_stored'] },
      judged: ['dtx_copy_kind'],
      noFinding: { dtx_copy_kind: ['not_stored'] },
    },
  },
] as LinkFieldContribution[];

describe('buildHeldInput', () => {
  it('gives every key, unrecorded or null where nothing is recorded, and nothing else', () => {
    const input = buildHeldInput(source());
    expect(input).toStrictEqual({
      holding: {},
      item: {
        attributes: {},
        sensitivity: 'unrecorded',
        is_credential: null,
        regulatory_flags: [],
        secrecy_period: 'unrecorded',
        secret_until: null,
      },
      holder: { type: 'STORE' },
    });
  });

  it('takes the item\'s own facts in their domains', () => {
    const item = buildHeldInput(
      source({
        item: { sensitivity: 'CONFIDENTIAL', isCredential: true, regulatoryFlags: ['GDPR', 7, 'PCI'], secrecyPeriod: 'up_to_10y', secretUntil: 2040 },
      }),
    ).item;
    expect(item).toMatchObject({ sensitivity: 'confidential', is_credential: true, regulatory_flags: ['GDPR', 'PCI'], secrecy_period: 'up_to_10y', secret_until: 2040 });
    const odd = buildHeldInput(source({ item: { sensitivity: 'secret', isCredential: 'yes', regulatoryFlags: 'GDPR', secrecyPeriod: 'forever' } })).item;
    expect(odd).toMatchObject({ sensitivity: 'unrecorded', is_credential: null, regulatory_flags: [], secrecy_period: 'unrecorded', secret_until: null });
  });

  it('takes a year as a graph integer or an integer-valued number, within bounds', () => {
    const year = (v: unknown) => buildHeldInput(source({ item: { secretUntil: v } })).item.secret_until;
    expect(year(Integer.fromNumber(2035))).toBe(2035);
    expect(year(2035.0)).toBe(2035);
    expect(year(2000)).toBe(2000);
    expect(year(2100)).toBe(2100);
    for (const v of [1999, 2101, 2035.5, '2035', null, undefined]) expect(year(v)).toBeNull();
  });

  it('rebuilds the item\'s attributes as the module reader does, and never passes a platform-owned key', () => {
    const stored = {
      contains_pii: true,
      'fields[0]': 'name',
      'fields[1]': 'email',
      'limits.max': Integer.fromNumber(3),
      dethernety_marker: 'x',
      '.dethernety_marker': 'x',
      'dethernety_marker.a.b': 'none',
      dtx_example_field: 'x',
    };
    const attributes = buildHeldInput(source({ itemBinding: stored })).item.attributes;
    expect(attributes).toEqual({ contains_pii: true, fields: ['name', 'email'], limits: { max: 3 } });
    // The same rebuild the module's own reader applies, then the same strip.
    const viaDbOps = new DbOps(null).unflattenProperties(stored);
    expect(attributes).toEqual(
      Object.fromEntries(Object.entries(viaDbOps).filter(([k]) => !k.startsWith('dethernety_') && !k.startsWith('dtx_'))),
    );
    expect(heldItemAttributes(stored)).toEqual(attributes);
  });

  it('ignores the recorded times and the stamps on the edges', () => {
    const judged = judgedDeclarations(JUDGED_FIELDS);
    const edge = { dtx_copy_kind: 'none', [recordedAtKey('dtx_copy_kind')]: '2026-01-01T00:00:00Z', dethernety_held_stamp: ['x'] };
    const a = buildHeldInput(source({ edges: [edge], judged }));
    const b = buildHeldInput(source({ edges: [{ dtx_copy_kind: 'none' }], judged }));
    expect(canonicalInputHash(a)).toBe(canonicalInputHash(b));
  });
});

describe('the holder', () => {
  it('has a type the held rules cover, or none', () => {
    expect(heldHolderType(true, 'STORE')).toBe('BOUNDARY');
    expect(heldHolderType(false, 'STORE')).toBe('STORE');
    expect(heldHolderType(false, 'PROCESS')).toBe('PROCESS');
    expect(heldHolderType(false, null)).toBeNull();
    expect(heldHolderType(false, 'WHATEVER')).toBeNull();
  });
});

describe('heldPairHasNoFinding', () => {
  const judged = judgedDeclarations(JUDGED_FIELDS);
  const KINDS = ['none', 'storage', undefined];
  const pair = (kind: string | undefined, secrecyPeriod: string) =>
    heldPairHasNoFinding(buildHeldInput(source({ edges: [kind === undefined ? {} : { dtx_copy_kind: kind }], item: { secrecyPeriod }, judged })), judged);

  it('holds for an item recorded as not secret, whatever its copy records', () => {
    for (const kind of [...KINDS, 'not_stored']) expect(pair(kind, 'not_secret')).toBe(true);
  });

  it('does not hold for any other pair, an unrecorded one included', () => {
    for (const secrecy of ['up_to_1y', 'up_to_5y', 'up_to_10y', 'up_to_25y', 'over_25y', 'unrecorded']) {
      for (const kind of KINDS) expect([secrecy, kind, pair(kind, secrecy)]).toEqual([secrecy, kind, false]);
      expect(pair('not_stored', secrecy)).toBe(true);
    }
  });

  it('holds for a copy whose judged value is one of its field\'s no-finding answers, and not for another answer', () => {
    const input = (kind: string) => buildHeldInput(source({ edges: [{ dtx_copy_kind: kind }], judged }));
    expect(heldPairHasNoFinding(input('not_stored'), judged)).toBe(true);
    expect(heldPairHasNoFinding(input('none'), judged)).toBe(false);
    // The declarations decide: the same input without them has no judged no-finding answer to meet.
    expect(heldPairHasNoFinding(input('not_stored'), [])).toBe(false);
  });
});

describe('buildHeldInput: judged link fields', () => {
  it('puts each judged value under its prefix and name, and no other key', () => {
    const judged = judgedDeclarations(JUDGED_FIELDS);
    const input = buildHeldInput(source({ edges: [{ protection: 'none', dtx_copy_kind: 'storage', dtx_copy_note: 'x' }], judged }));
    expect(input.holding).toStrictEqual({ copy: { kind: 'storage' } });
  });

  it('gives no judged values without declarations', () => {
    expect(Object.keys(buildHeldInput(source({ edges: [{ dtx_copy_kind: 'storage' }] })).holding)).toEqual([]);
  });

  it('changes the input hash with a judged value, so a pair is evaluated again', () => {
    const judged = judgedDeclarations(JUDGED_FIELDS);
    const hashOf = (kind: string) => heldInputHash(buildHeldInput(source({ edges: [{ dtx_copy_kind: kind }], judged })));
    expect(hashOf('storage')).not.toBe(hashOf('none'));
  });
});
