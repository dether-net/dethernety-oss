// The snapshot's model graph as the engine's input: a new snapshot passes through as the shared read folded it, and
// an older one is read with the same rules where it can be.
import { describe, it, expect } from 'vitest';
import { HIDDEN_EDGE_CATEGORY as CORE_HIDDEN_EDGE_CATEGORY } from '@dethernety/dt-core/graph-read';
import { SENSITIVITY_ORDER as CORE_SENSITIVITY_ORDER } from '@dethernety/dt-core/graph-routes';
import { HIDDEN_EDGE_CATEGORY } from '../model-read';
import { completenessOf, routeGraphOf, SENSITIVITY_ORDER } from '../route-graph';

describe("copies of dt-core's values", () => {
  it('equal the originals', () => {
    expect(HIDDEN_EDGE_CATEGORY).toBe(CORE_HIDDEN_EDGE_CATEGORY);
    expect(SENSITIVITY_ORDER).toEqual(CORE_SENSITIVITY_ORDER);
  });
});

const component = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id.toUpperCase(),
  type: 'PROCESS',
  classId: null,
  className: null,
  crownJewel: false,
  boundaryId: 'b1',
  ...extra,
});
const flow = (id: string, sourceId: unknown, targetId: unknown, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  sourceId,
  targetId,
  sensitivities: [],
  ...extra,
});

describe('routeGraphOf', () => {
  it('reads an older snapshot: no stand-ins, no read gaps, a missing representedModelId is null', () => {
    const g = routeGraphOf({
      boundaries: [{ id: 'b1', name: 'B1', parentBoundaryId: null }],
      components: [component('a'), component('b')],
      flows: [flow('f', 'a', 'b')],
    });
    expect(g.components.map((c) => [c.id, c.representedModelId, c.underStandIn, c.type])).toEqual([
      ['a', null, false, 'process'],
      ['b', null, false, 'process'],
    ]);
    expect(g.boundaries).toEqual([{ id: 'b1', name: 'B1', parentBoundaryId: null, representedModelId: null }]);
    expect(g.readGaps).toEqual({ droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0, multiParent: [] });
  });

  it('keeps a new snapshot’s stand-in facts and read gaps', () => {
    const g = routeGraphOf({
      boundaries: [{ id: 'b1', name: 'B1', parentBoundaryId: null, representedModelId: 'm2' }],
      components: [component('a', { underStandIn: true }), component('b', { representedModelId: 'm3' })],
      flows: [],
      readGaps: { droppedFlows: 2, droppedElements: 1, boundaryDepthCut: 3, multiParent: ['a'] },
    });
    expect(g.components.map((c) => [c.representedModelId, c.underStandIn])).toEqual([
      [null, true],
      ['m3', false],
    ]);
    expect(g.boundaries[0].representedModelId).toBe('m2');
    expect(g.readGaps).toEqual({ droppedFlows: 2, droppedElements: 1, boundaryDepthCut: 3, multiParent: ['a'] });
  });

  it('leaves out and counts a flow whose ends are not two different components of the snapshot', () => {
    const g = routeGraphOf({
      components: [component('a'), component('b')],
      flows: [
        flow('ok', 'a', 'b'),
        flow('dangling', 'a', null),
        flow('gone', 'a', 'removed'),
        flow('loop', 'a', 'a'),
        flow('fan', ['a', 'b'], 'b'),
      ],
      readGaps: { droppedFlows: 1 },
    });
    expect(g.flows.map((f) => f.id)).toEqual(['ok']);
    expect(g.readGaps.droppedFlows).toBe(5); // the one the read dropped, and the four here
  });

  it('maps sensitivities to the contract set, an unknown one to UNCLASSIFIED', () => {
    const g = routeGraphOf({
      components: [component('a'), component('b')],
      flows: [flow('f', 'a', 'b', { sensitivities: ['RESTRICTED', 'secret', null, 'PUBLIC', 'RESTRICTED'] })],
    });
    expect(g.flows[0].sensitivities).toEqual(['PUBLIC', 'RESTRICTED', 'UNCLASSIFIED']);
  });

  it('reads Hidden Edge facts, including an older `hiddenEdge: true` with none recorded', () => {
    const g = routeGraphOf({
      components: [component('a'), component('b')],
      flows: [
        flow('h1', 'a', 'b', { hiddenEdge: true }),
        flow('h2', 'a', 'b', { hiddenEdge: { kind: 'credential-reuse', tier: 'medium', techniqueIds: ['T1078', 7] } }),
        flow('plain', 'a', 'b', { hiddenEdge: null }),
        // Any falsy value is a modeled flow, as the report's views read it.
        flow('zero', 'a', 'b', { hiddenEdge: 0 }),
        flow('empty', 'a', 'b', { hiddenEdge: '' }),
      ],
    });
    expect(g.flows.map((f) => f.hiddenEdge)).toEqual([
      { kind: null, tier: null, grantedPrivilege: null, proposedBy: null, techniqueIds: [], sourceExposureIds: [] },
      { kind: 'credential-reuse', tier: 'medium', grantedPrivilege: null, proposedBy: null, techniqueIds: ['T1078'], sourceExposureIds: [] },
      null,
      null,
      null,
    ]);
  });

  it('tolerates a null or empty model graph', () => {
    expect(routeGraphOf(null)).toEqual({
      components: [],
      boundaries: [],
      flows: [],
      readGaps: { droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0, multiParent: [] },
    });
  });
});

describe('completenessOf', () => {
  it('gives what the read left out, and nothing when it left nothing out', () => {
    expect(completenessOf({ components: [], flows: [] })).toEqual({ droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0, multiParent: [] });
    expect(completenessOf({ readGaps: { multiParent: ['x'] } })).toMatchObject({ multiParent: ['x'] });
    expect(completenessOf({ readGaps: { boundaryDepthCut: 1 } })).toMatchObject({ boundaryDepthCut: 1 });
    expect(completenessOf({ components: [component('a')], flows: [flow('f', 'a', null)] })).toMatchObject({ droppedFlows: 1 });
  });
});
