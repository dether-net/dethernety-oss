// The staleness fingerprint. The golden was generated from the code before a new key could enter the hashed object: a
// stored report stays fresh across a change to this module only if an unchanged model hashes byte-identically. Since
// the report reads through the shared model read, the signatures are built from that read's rows; the tests below hold
// them to the values the report's own Cypher built before.
import { describe, expect, it } from 'vitest';

import { fingerprintOf, structureSigs, type StructureSigs } from '../model-read';
import { operationSignatures } from '../operation-adapter';
import { reportOver, type SimModel } from './report-db';

const SIGS: StructureSigs = {
  boundaryIds: ['b2', 'b1'],
  componentIds: ['c2', 'c1'],
  dataIds: ['d1'],
  dataSigs: ['d1|RESTRICTED'],
  dataFlowIds: ['f1'],
  exposureSigs: ['e1|||c1'],
  handlesSigs: ['c1|d1'],
  bZoning: [
    { id: 'b1', zone: 'INTERNAL', planes: ['DATA'], domains: [], parent: '' },
    { id: 'b2', zone: '', planes: [], domains: ['x'], parent: 'b1' },
  ],
  cjSigs: ['c1|true<b1', 'c2|<b2'],
  dRegs: [{ id: 'd1', flags: ['GDPR'] }],
  conduitSigs: ['b1>b2|why'],
  flowEndpointSigs: ['f1|c1>c2'],
  operationSigs: [],
  controlSigs: [],
  exposureScoreSigs: [],
  componentTypeSigs: [],
  flowClassSigs: [],
  representsSigs: [],
  heldSigs: [],
};

describe('the structure fingerprint', () => {
  it('hashes the same signatures byte-identically to before the op and ct keys when nothing declares and no control is set', () => {
    expect(fingerprintOf(SIGS)).toBe('4cbf6b1a3db28bb0');
  });

  it('moves when a control is set on an element, or moved to another, and not for the order it was read in', () => {
    const base = fingerprintOf(SIGS);
    const one = fingerprintOf({ ...SIGS, controlSigs: ['c1|k1'] });
    expect(one).not.toBe(base);
    expect(fingerprintOf({ ...SIGS, controlSigs: ['c2|k1'] })).not.toBe(one);
    const two = fingerprintOf({ ...SIGS, controlSigs: ['c1|k1', 'b1|k1'] });
    expect(fingerprintOf({ ...SIGS, controlSigs: ['b1|k1', 'c1|k1'] })).toBe(two);
    expect(two).not.toBe(one);
  });

  it('each 2.6.0 term moves it when present, and adds nothing when empty', () => {
    const base = fingerprintOf(SIGS);
    const terms = ['exposureScoreSigs', 'componentTypeSigs', 'flowClassSigs', 'representsSigs'] as const;
    const moved = terms.map((k) => fingerprintOf({ ...SIGS, [k]: ['x|1'] }));
    for (const fp of moved) expect(fp).not.toBe(base);
    // each term is its own key: the same signature under two terms hashes apart
    expect(new Set(moved).size).toBe(terms.length);
  });

  it('the held term moves it when present, under its own key and whatever the read order, and adds nothing when empty', () => {
    const base = fingerprintOf(SIGS);
    const held = fingerprintOf({ ...SIGS, heldSigs: ['e1|d1', 'e1|d2'] });
    expect(held).not.toBe(base);
    expect(fingerprintOf({ ...SIGS, heldSigs: ['e1|d2', 'e1|d1'] })).toBe(held);
    expect(fingerprintOf({ ...SIGS, heldSigs: ['e1|d1'] })).not.toBe(held);
    // its own key: the same signatures under a 2.6.0 term hash apart
    expect(fingerprintOf({ ...SIGS, exposureScoreSigs: ['e1|d1', 'e1|d2'] })).not.toBe(held);
    expect(fingerprintOf({ ...SIGS, heldSigs: [] })).toBe(base);
  });

  const withOperation = (rows: Array<{ id: string; pairs: [string, unknown][] }>) =>
    fingerprintOf({ ...SIGS, operationSigs: operationSignatures(rows) });

  it('moves when an element declares, and not for what it already reads the same', () => {
    const base = fingerprintOf(SIGS);
    const declared = withOperation([{ id: 'c1', pairs: [['dethernety_operated_by', 'VENDOR']] }]);
    expect(declared).not.toBe(base);
    expect(withOperation([{ id: 'c1', pairs: [['dethernety_operated_by', 'VENDOR'], ['dethernety_product', '   ']] }])).toBe(declared);
    expect(withOperation([{ id: 'c1', pairs: [['dethernety_operated_by', 'CUSTOMER']] }])).not.toBe(declared);
  });

  it('a cleared value hashes as if never declared', () => {
    expect(withOperation([{ id: 'c1', pairs: [['dethernety_operated_by', ''], ['dethernety_product', '  ']] }])).toBe(fingerprintOf(SIGS));
  });
});

// A model whose rows give exactly the signatures the old Cypher built, worked out by hand from that Cypher.
const MODEL: SimModel = {
  id: 'm',
  boundaries: [
    { id: 'b1', root: true, zone: 'INTERNAL', planes: ['DATA'], domains: [] },
    { id: 'b2', parents: ['b1'], domains: ['x'] },
  ],
  components: [
    { id: 'c1', name: 'App', type: 'PROCESS', crownJewel: true, parents: ['b1'] },
    { id: 'c2', name: 'DB', type: 'STORE', parents: ['b2', 'elsewhere'], classes: [{ id: 'k2' }, { id: 'k1' }] },
  ],
  flows: [{ id: 'f1', sources: ['c1'], targets: ['c2'], data: ['d1'] }],
  data: [{ id: 'd1', sensitivity: 'RESTRICTED', regulatoryFlags: ['GDPR'] }],
  handles: [['c1', 'd1'], ['f1', 'd1']],
  conduits: [['b1', 'b2', 'why'], ['b1', 'b2', 'why']],
  exposureSigs: { c1: ['e1|AFFIRMED|false'], c2: ['e1|AFFIRMED|false', 'e2||'] },
};

describe('the signatures, from the shared read', () => {
  async function sigsOf(model: SimModel): Promise<StructureSigs> {
    const { module } = reportOver(model);
    let sigs: StructureSigs | undefined;
    await module.inReadTransaction(async (run: any, gr: any) => {
      const rows = await gr.readGraphRows(run, model.id);
      const { readStructure, scopeOf } = await import('../model-read');
      sigs = structureSigs(rows, await readStructure(run, model.id, scopeOf(rows)));
    });
    return sigs!;
  }

  it('are the values the report read in Cypher', async () => {
    const s = await sigsOf(MODEL);
    expect(s.boundaryIds).toEqual(['b1', 'b2']);
    expect(s.componentIds).toEqual(['c1', 'c2']);
    expect(s.dataIds).toEqual(['d1']);
    expect(s.dataSigs).toEqual(['d1|RESTRICTED']);
    expect(s.dataFlowIds).toEqual(['f1']);
    // collected DISTINCT across the model's elements
    expect(s.exposureSigs.sort()).toEqual(['e1|AFFIRMED|false', 'e2||']);
    expect(s.handlesSigs.sort()).toEqual(['c1|d1', 'f1|d1']);
    // one per boundary and parent, an empty parent for a root; null planes and domains read as empty
    expect(s.bZoning).toEqual([
      { id: 'b1', zone: 'INTERNAL', planes: ['DATA'], domains: [], parent: '' },
      { id: 'b2', zone: '', planes: [], domains: ['x'], parent: 'b1' },
    ]);
    // the crownJewel flag as Cypher's toString, a parent only from this model, one per class, `~name|type` unclassified
    expect(s.cjSigs.sort()).toEqual(['c1|true<b1|~App|PROCESS', 'c2|<b2|k1', 'c2|<b2|k2']);
    expect(s.dRegs).toEqual([{ id: 'd1', flags: ['GDPR'] }]);
    expect(s.conduitSigs).toEqual(['b1>b2|why']);
    expect(s.flowEndpointSigs).toEqual(['f1|c1>c2']);
    expect(s.controlSigs).toEqual([]);
    expect(s.componentTypeSigs.sort()).toEqual(['c1|PROCESS', 'c2|STORE']);
    expect(s.exposureScoreSigs).toEqual([]);
    expect(s.flowClassSigs).toEqual([]);
    expect(s.representsSigs).toEqual([]);
    expect(s.heldSigs).toEqual([]);
  });

  it('sign each held finding with each data item it is about, once however often it is read', async () => {
    const held: SimModel = { ...MODEL, heldSigs: { c1: ['e1|d1', 'e1|d2'], c2: ['e1|d1'] } };
    expect((await sigsOf(held)).heldSigs.sort()).toEqual(['e1|d1', 'e1|d2']);
  });

  it('sign exposure scores and categories, flow classes with their Hidden Edge facts, and stand-ins', async () => {
    const rich: SimModel = {
      ...MODEL,
      boundaries: [{ ...MODEL.boundaries[0], represented: ['m-sub'] }, MODEL.boundaries[1]],
      components: [{ ...MODEL.components[0], represented: ['m-app'] }, MODEL.components[1]],
      flows: [{ ...MODEL.flows[0], classes: [{ id: 'he', category: 'Hidden Edge', kind: 'credential_reuse', tier: 'high', priv: 'user' }] }],
      exposureScores: { c1: [['e1', 7.5, 'Injection'], ['e1', 7.5, 'Injection']], c2: [['e2', null, null]] },
    };
    const s = await sigsOf(rich);
    expect(s.exposureScoreSigs.sort()).toEqual(['e1|7.5|Injection', 'e2||']);
    expect(s.flowClassSigs).toEqual(['f1|["he","Hidden Edge","credential_reuse","high","user",null,null,null]']);
    expect(s.representsSigs.sort()).toEqual(['b1|m-sub', 'c1|m-app']);
  });

  it('sign each control on each element once, by the element type and id, however often it is read', async () => {
    const guarded: SimModel = {
      ...MODEL,
      controls: {
        c1: [['k1', 'MFA', null, null], ['k1', 'MFA', null, null], ['k2', 'WAF', null, null]],
        b1: [['k1', 'MFA', null, null]],
        d1: [['k3', 'Encryption', null, null]],
        f1: [[null, 'No id', null, null]],
      },
    };
    expect((await sigsOf(guarded)).controlSigs.sort()).toEqual([
      'Component:c1|k1', 'Component:c1|k2', 'Data:d1|k3', 'DataFlow:f1|', 'SecurityBoundary:b1|k1',
    ]);
  });

  it('a flow with several ends is signed by the min id of each, never by row order', async () => {
    const two: SimModel = { ...MODEL, flows: [{ id: 'f1', sources: ['c2', 'c1'], targets: [] }] };
    expect((await sigsOf(two)).flowEndpointSigs).toEqual(['f1|c1>']);
  });
});

describe('the fingerprint, through the module', () => {
  it('is the same for the same model, and moves when it changes', async () => {
    const a = await reportOver(MODEL).module.computeStructure('m');
    expect(a).toMatchObject({ componentCount: 2, boundaryCount: 2 });
    expect((await reportOver(MODEL).module.computeStructure('m')).fingerprint).toBe(a.fingerprint);
    const moved: SimModel = { ...MODEL, components: [MODEL.components[0], { ...MODEL.components[1], parents: ['b1'] }] };
    expect((await reportOver(moved).module.computeStructure('m')).fingerprint).not.toBe(a.fingerprint);
  });

  it('moves when a control is assigned, and moves back when it is removed', async () => {
    const before = (await reportOver(MODEL).module.computeStructure('m')).fingerprint;
    const assigned: SimModel = { ...MODEL, controls: { c2: [['k1', 'Encryption at rest', null, null]] } };
    const after = (await reportOver(assigned).module.computeStructure('m')).fingerprint;
    expect(after).not.toBe(before);
    expect((await reportOver({ ...MODEL, controls: { c2: [] } }).module.computeStructure('m')).fingerprint).toBe(before);
  });

  it('moves when an exposure is re-scored, a component retyped, a flow re-classed, or a stand-in linked', async () => {
    const fp = async (m: SimModel) => (await reportOver(m).module.computeStructure('m')).fingerprint;
    const scored: SimModel = { ...MODEL, exposureScores: { c1: [['e1', 5, 'Injection']] } };
    const before = await fp(scored);
    expect(await fp({ ...MODEL, exposureScores: { c1: [['e1', 9.5, 'Injection']] } })).not.toBe(before);
    expect(await fp({ ...scored, components: [{ ...MODEL.components[0], type: 'EXTERNAL_ENTITY' }, MODEL.components[1]] })).not.toBe(before);
    expect(await fp({ ...scored, flows: [{ ...MODEL.flows[0], classes: [{ id: 'he', category: 'Hidden Edge', tier: 'low' }] }] })).not.toBe(before);
    expect(await fp({ ...scored, flows: [{ ...MODEL.flows[0], classes: [{ id: 'he', category: 'Hidden Edge', tier: 'high' }] }] })).not.toBe(
      await fp({ ...scored, flows: [{ ...MODEL.flows[0], classes: [{ id: 'he', category: 'Hidden Edge', tier: 'low' }] }] }),
    );
    expect(await fp({ ...scored, components: [{ ...MODEL.components[0], represented: ['m-app'] }, MODEL.components[1]] })).not.toBe(before);
    expect(await fp(scored)).toBe(before);
  });

  it('moves when a held finding is about another data item, and moves back', async () => {
    const fp = async (m: SimModel) => (await reportOver(m).module.computeStructure('m')).fingerprint;
    const before = await fp(MODEL);
    const held = await fp({ ...MODEL, heldSigs: { c1: ['e1|d1'] } });
    expect(held).not.toBe(before);
    expect(await fp({ ...MODEL, heldSigs: { c1: ['e1|d1', 'e1|d2'] } })).not.toBe(held);
    expect(await fp({ ...MODEL, heldSigs: { c1: [] } })).toBe(before);
  });

  it('is null for a model that is not there', async () => {
    expect(await reportOver(MODEL).module.computeStructure('other')).toBeNull();
  });

  it('reads as changed, never fresh, for a model over a read cap', async () => {
    const big: SimModel = { ...MODEL, data: Array.from({ length: 10_001 }, (_, i) => ({ id: `d${i}` })) };
    expect((await reportOver(big).module.computeStructure('m')).fingerprint).toBe('model-too-large');
  });

  it('reads as changed for a model over the Hidden Edge flow cap, which only the fold applies', async () => {
    const heFlows = Array.from({ length: 2_001 }, (_, i) => ({
      id: `he${i}`, sources: [MODEL.components[0].id], targets: [MODEL.components[1].id], classes: [{ id: 'hx', category: 'Hidden Edge' }],
    }));
    const over: SimModel = { ...MODEL, flows: [...MODEL.flows, ...heFlows] };
    expect((await reportOver(over).module.computeStructure('m')).fingerprint).toBe('model-too-large');
    const at: SimModel = { ...MODEL, flows: [...MODEL.flows, ...heFlows.slice(1)] };
    expect((await reportOver(at).module.computeStructure('m')).fingerprint).not.toBe('model-too-large');
  });

  it('runs only declared statements, in one read transaction', async () => {
    const { module, queries } = reportOver(MODEL);
    await module.computeStructure('m');
    expect(queries.some((q) => q.includes('*0..'))).toBe(false);
    const sneaky = reportOver(MODEL);
    await expect(
      sneaky.module.inReadTransaction(async (run: any) => run('MATCH (n) RETURN n', {})),
    ).rejects.toThrow('refused a query the report does not declare');
  });
});
