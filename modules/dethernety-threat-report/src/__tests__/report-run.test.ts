// A report run end to end, through `runAnalysis` over a fake database: the shared model read and its fold, the
// report's own reads keyed by the ids it returned, and the snapshot written. Replaces the tests that answered the
// report's old statements by their text.
import { describe, expect, it } from 'vitest';

import { reportOver, type SimModel } from './report-db';
// @ts-expect-error -- the frontend libraries are plain JS without declarations
import { computeCrossings } from '../../frontend/lib/boundaryCrossings.js';
// @ts-expect-error -- the frontend libraries are plain JS without declarations
import { computeCompletenessFlags } from '../../frontend/lib/completenessFlags.js';

const HE = 'Hidden Edge';

const MODEL: SimModel = {
  id: 'm',
  name: 'Shop',
  boundaries: [
    { id: 'zone', name: 'Zone', root: true, zone: 'INTERNAL', classes: [{ id: 'kb', name: 'VPC', description: 'A network' }] },
    { id: 'inner', name: 'Inner', parents: ['zone'] },
    { id: 'stand', name: 'Payments', root: true, represented: ['m2'] },
  ],
  components: [
    { id: 'c1', name: 'Web', type: 'EXTERNAL_ENTITY', parents: ['zone'] },
    { id: 'c2', name: 'App', type: 'Process', parents: ['inner'], classes: [{ id: 'k9', name: 'Service', description: 'later' }, { id: 'k1', name: 'API', description: 'An API' }] },
    { id: 'c3', name: 'DB', type: 'STORE', crownJewel: true, parents: ['inner'] },
    { id: 'c4', name: 'Ledger', type: 'PROCESS', parents: ['stand'] },
  ],
  flows: [
    { id: 'f1', name: 'Orders', sources: ['c1'], targets: ['c2'], data: ['d1', 'd2'], classes: [{ id: 'kf', name: 'HTTPS', category: 'Data Flow' }] },
    {
      id: 'h1', name: 'Reused credential', sources: ['c2'], targets: ['c3'],
      classes: [
        { id: 'he-b', name: 'Hidden Edge: Remote Service', category: HE, kind: 'remote-service' },
        { id: 'he-a', name: 'Hidden Edge: Credential Reuse', category: HE, kind: 'credential-reuse', tier: 'medium', priv: 'admin', techniques: ['T1078', 'T1021.001'] },
      ],
    },
    // A Hidden Edge flow that records nothing about itself is still one.
    { id: 'h2', name: 'Bare edge', sources: ['c3'], targets: ['c4'], classes: [{ id: 'he-c', category: HE, tier: '  ' }] },
    // The class name or the relation facts alone never mark a flow.
    { id: 'f2', name: 'Lookalike', sources: ['c1'], targets: ['c3'], classes: [{ id: 'kx', name: 'Hidden Edge: Remote Service', kind: 'remote-service' }] },
    // Malformed: two targets, and a flow to itself. Dropped from the graph and counted; their findings stay listed.
    { id: 'bad', name: 'Fan', sources: ['c1'], targets: ['c2', 'c3'] },
    { id: 'loop', name: 'Self', sources: ['c2'], targets: ['c2'] },
  ],
  data: [
    { id: 'd1', name: 'Card', sensitivity: 'RESTRICTED' },
    { id: 'd2', name: 'Note', sensitivity: null },
  ],
  handles: [['c2', 'd1'], ['f1', 'd1'], ['outside', 'd1']],
  findings: {
    bad: [['e9', 'Open fan', 7, null, null, null, null, null, [], [], [], 'SYSTEM', null, null, null, null, null, null]],
    c1: [
      ['e3', 'Third', 2, null, null, null, null, null, [], [], [], 'SYSTEM', null, null, null, null, null, null],
      ['e1', 'First', 5, null, null, null, null, null, [], [], [], 'SYSTEM', null, null, null, null, null, null],
    ],
  },
  controls: { c1: [['k2', 'WAF', null, null], ['k1', 'MFA', null, null]], d1: [['k3', 'Vault', null, null]] },
};

describe('a report run', () => {
  it('writes the model graph from the shared read, in id order, with the read gaps', async () => {
    const { module, doc } = reportOver(MODEL);
    await module.runAnalysis('a', 'x', 'm', {});
    const g = doc().modelGraph;
    expect(g.components.map((c: any) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(g.flows.map((f: any) => f.id)).toEqual(['f1', 'f2', 'h1', 'h2']);
    expect(g.readGaps).toEqual({ droppedFlows: 2, droppedElements: 0, boundaryDepthCut: 0, multiParent: [] });
    const c = Object.fromEntries(g.components.map((x: any) => [x.id, x]));
    expect(c.c1).toMatchObject({ type: 'external_entity', boundaryId: 'zone', underStandIn: false, representedModelId: null });
    // the class is the min-id one, its description that class's own
    expect(c.c2).toMatchObject({ classId: 'k1', className: 'API', classDescription: 'An API', type: 'process' });
    expect(c.c4).toMatchObject({ underStandIn: true });
    const b = Object.fromEntries(g.boundaries.map((x: any) => [x.id, x]));
    expect(b.stand).toMatchObject({ representedModelId: 'm2', parentBoundaryId: null });
    expect(b.zone).toMatchObject({ zone: 'INTERNAL', className: 'VPC', classDescription: 'A network', planes: [], domains: [] });
    expect(b.inner.parentBoundaryId).toBe('zone');
  });

  it('marks a flow of a Hidden Edge class with the facts of the min-id one, and no other', async () => {
    const { module, doc } = reportOver(MODEL);
    await module.runAnalysis('a', 'x', 'm', {});
    const f = Object.fromEntries(doc().modelGraph.flows.map((x: any) => [x.id, x]));
    expect(f.h1.hiddenEdge).toEqual({
      kind: 'credential-reuse', tier: 'medium', grantedPrivilege: 'admin', proposedBy: null,
      techniqueIds: ['T1078', 'T1021.001'], sourceExposureIds: [],
    });
    expect(f.h1.className).toBe('Hidden Edge: Credential Reuse');
    // a fact that fails its pattern is null, never cut
    expect(f.h2.hiddenEdge).toMatchObject({ kind: null, tier: null });
    expect(f.f1.hiddenEdge).toBeNull();
    expect(f.f2.hiddenEdge).toBeNull();
    expect(doc().zoning.hiddenEdgeFlowsSetApart).toBe(2);
  });

  it('carries sensitivities in order, unclassified data as UNCLASSIFIED, and the data count', async () => {
    const { module, doc } = reportOver(MODEL);
    await module.runAnalysis('a', 'x', 'm', {});
    const f1 = doc().modelGraph.flows.find((x: any) => x.id === 'f1');
    expect(f1).toMatchObject({ sensitivities: ['RESTRICTED', 'UNCLASSIFIED'], dataItemCount: 2 });
  });

  it('keeps a Data handler only when the model graph holds it', async () => {
    const { module, doc } = reportOver(MODEL);
    await module.runAnalysis('a', 'x', 'm', {});
    expect(doc().modelGraph.dataNodes.find((d: any) => d.id === 'd1').handledBy).toEqual(['c2', 'f1']);
  });

  it('lists the findings of a flow the graph drops, in a ledger ordered by type and id', async () => {
    const { module, doc } = reportOver(MODEL);
    await module.runAnalysis('a', 'x', 'm', {});
    const ledger = doc().ledger;
    expect(ledger.map((e: any) => `${e.type}:${e.id}`)).toEqual([
      'SecurityBoundary:inner', 'SecurityBoundary:stand', 'SecurityBoundary:zone',
      'Component:c1', 'Component:c2', 'Component:c3', 'Component:c4',
      'Data:d1', 'Data:d2',
      'DataFlow:bad', 'DataFlow:f1', 'DataFlow:f2', 'DataFlow:h1', 'DataFlow:h2', 'DataFlow:loop',
    ]);
    expect(ledger.find((e: any) => e.id === 'bad').findings).toEqual([
      expect.objectContaining({ id: 'e9', name: 'Open fan', score: 7, createdBy: 'SYSTEM', mitigationSuggestions: [] }),
    ]);
  });

  it('joins each element its controls from their own read, findings and controls in id order', async () => {
    const { module, doc } = reportOver(MODEL);
    await module.runAnalysis('a', 'x', 'm', {});
    const byId = (id: string) => doc().ledger.find((e: any) => e.id === id);
    expect(byId('c1').findings.map((f: any) => f.id)).toEqual(['e1', 'e3']);
    expect(byId('c1').supportingControls).toEqual([
      { id: 'k1', name: 'MFA', type: null, category: null },
      { id: 'k2', name: 'WAF', type: null, category: null },
    ]);
    expect(byId('d1').supportingControls.map((c: any) => c.id)).toEqual(['k3']);
    expect(byId('c2').supportingControls).toEqual([]);
  });

  it('names the data items a held finding is about: those the element handles, in id order, each once', async () => {
    const row = (id: string, name: string, held: unknown, about: unknown) =>
      [id, name, 5, null, null, null, null, null, [], [], [], 'SYSTEM', null, null, null, null, null, null, held, about];
    const HELD: SimModel = {
      ...MODEL,
      data: [...MODEL.data!, { id: 'd3', name: 'Spare' }, { id: 'd4', name: '' }],
      handles: [...MODEL.handles!, ['c3', 'd1'], ['c3', 'd2'], ['c3', 'd4'], ['bad', 'd2']],
      findings: {
        c3: [
          row('x1', 'Readable from stolen media', true, ['d4', 'd2', 'd1', 'd3', 'd1']),
          row('x2', 'Plain', null, []),
          row('x3', 'Gone', true, ['d3']),
          row('x4', 'Not marked', false, ['d1']),
        ],
        // a flow the graph drops still keeps the items it handles
        bad: [row('x5', 'On a dropped flow', true, ['d2'])],
      },
    };
    const { module, doc } = reportOver(HELD);
    await module.runAnalysis('a', 'x', 'm', {});
    const findings = (id: string) => Object.fromEntries(doc().ledger.find((e: any) => e.id === id).findings.map((f: any) => [f.id, f]));
    const c3 = findings('c3');
    expect(c3.x1).toMatchObject({
      heldData: true,
      about: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Note' }, { id: 'd4', name: '' }],
    });
    expect(c3.x3).toMatchObject({ heldData: true, about: [] });
    // a finding that is not held carries neither key, as before
    for (const id of ['x2', 'x4']) {
      expect('heldData' in c3[id]).toBe(false);
      expect('about' in c3[id]).toBe(false);
    }
    expect(findings('bad').x5.about).toEqual([{ id: 'd2', name: 'Note' }]);
  });

  it('keeps a malformed flow out of zoning and the crossings, and flags it on the banner', async () => {
    const { module, doc } = reportOver(MODEL);
    await module.runAnalysis('a', 'x', 'm', {});
    const { modelGraph, ledger, zoning } = doc();
    // Zoning ran over the graph without them: never resolved to an arbitrary end.
    expect(JSON.stringify(zoning)).not.toMatch(/"(bad|loop)"/);
    // The crossings see the well-formed flows that cross, and neither malformed one, though both are in the ledger.
    const crossings = computeCrossings(modelGraph, ledger, zoning);
    const crossing = [...crossings.crossings, ...crossings.underModeled].map((g: any) => g.flowId);
    expect(crossing).toEqual(expect.arrayContaining(['f1', 'f2']));
    expect(crossing).not.toContain('bad');
    expect(crossing).not.toContain('loop');
    expect(computeCompletenessFlags(modelGraph, ledger)).toContainEqual(
      expect.objectContaining({ key: 'read-dropped-flows', label: expect.stringMatching(/^2 data flows were left out/) }),
    );
  });

  it('freezes the model name, and leaves a blank or missing one out', async () => {
    const named = reportOver(MODEL);
    await named.module.runAnalysis('a', 'x', 'm', {});
    expect(named.doc().modelName).toBe('Shop');
    for (const name of [null, '  ']) {
      const r = reportOver({ ...MODEL, name });
      await r.module.runAnalysis('a', 'x', 'm', {});
      expect(r.doc().generated).toBe(true);
      expect('modelName' in r.doc()).toBe(false);
    }
  });

  it('fails without writing when the model is not there', async () => {
    const { module, doc } = reportOver(MODEL);
    await expect(module.runAnalysis('a', 'x', 'other', {})).rejects.toThrow("model 'other' not found");
    expect(doc()).toEqual({});
  });

  it('fails as too large, naming the read, and writes nothing, so the previous report is kept', async () => {
    const big: SimModel = { ...MODEL, components: Array.from({ length: 5001 }, (_, i) => ({ id: `c${i}`, parents: ['zone'] })) };
    const { module, doc } = reportOver(big);
    await expect(module.runAnalysis('a', 'x', 'm', {})).rejects.toThrow(
      'The model is too large for the threat report: it has more components than the report reads. The previous report is kept.',
    );
    expect(doc()).toEqual({});
  });

  it('fails as too large past the Hidden Edge flow cap, which only the fold can count', async () => {
    const flows = Array.from({ length: 2001 }, (_, i) => ({ id: `h${i}`, sources: ['c1'], targets: ['c2'], classes: [{ id: 'he', category: HE }] }));
    const { module } = reportOver({ ...MODEL, flows });
    await expect(module.runAnalysis('a', 'x', 'm', {})).rejects.toThrow('more Hidden Edge flows');
  });
});

describe('who runs each element, when a report is generated', () => {
  const RULES = {
    operatorOf: () => ({ party: 'VENDOR', source: 'declared' }),
    hostingOf: () => ({ party: 'CUSTOMER', source: 'undeclared' }),
  };
  const WITH_ROWS: SimModel = { ...MODEL, operation: [{ id: 'c2', pairs: [['dethernety_operated_by', 'VENDOR']] }] };

  it('freezes what was resolved into the report', async () => {
    const { module, doc } = reportOver(WITH_ROWS, { loadOperationRules: async () => RULES });
    await module.runAnalysis('a', 'x', 'm', {});
    expect(doc().operation.state).toBe('resolved');
    expect(doc().operation.elements.c2.operator).toEqual({ party: 'VENDOR', source: 'declared' });
  });

  it('says unavailable when zoning failed, since the zones are an input, and still writes the report', async () => {
    const { module, doc } = reportOver(WITH_ROWS, {
      loadOperationRules: async () => RULES,
      loadZoningEngine: async () => {
        throw new Error('no zoning');
      },
    });
    await module.runAnalysis('a', 'x', 'm', {});
    expect(doc().generated).toBe(true);
    expect(doc().operation).toEqual({ state: 'unavailable', elements: {} });
  });

  it('says unavailable when the rules cannot load, and still writes the report', async () => {
    const { module, doc } = reportOver(WITH_ROWS, {
      loadOperationRules: async () => {
        throw new Error('no rules');
      },
    });
    await module.runAnalysis('a', 'x', 'm', {});
    expect(doc().generated).toBe(true);
    expect(doc().operation).toEqual({ state: 'unavailable', elements: {} });
  });
});
