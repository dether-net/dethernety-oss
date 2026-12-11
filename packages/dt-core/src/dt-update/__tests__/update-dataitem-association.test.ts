/**
 * Orchestrator threading (update path): proves DtUpdate HANDS each element's
 * `dataItemIds` to the per-element builders as `data.dataItems`, with the
 * element's links as `baselineLinks`, so data-item↔element links survive an
 * `update_model` re-sync and an unchanged link is not written at all.
 *
 * Mirrors push-threading.test.ts: sub-methods are spied; private orchestrator
 * methods are reached via the `(instance as any)` idiom. `idMapping` is seeded
 * to prove ids are remapped (new items → server ids) before linking.
 */

import { describe, it, expect, vi } from 'vitest';
import { DtUpdate } from '../dt-update.js';

const seed = (dtUpdate: any) => {
  dtUpdate.idMapping = new Map([['d1', 'D1'], ['d2', 'D2']]);
};

/** Each existing element's links as the run read them: the baseline its write deltas against. */
const seedLinks = (dtUpdate: any, id: string) => {
  dtUpdate.attachedControlIds = new Map([[id, ['ctl-1']]]);
  dtUpdate.attachedDataItemIds = new Map([[id, ['D9']]]);
};
const BASELINE = { controls: ['ctl-1'], dataItems: ['D9'] };

describe('DtUpdate — data-item association threading (update)', () => {
  it('updateComponent threads mapped dataItemIds into node.data.dataItems', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    seedLinks(dtUpdate, 'c1');
    const spy = vi.fn().mockResolvedValue({ id: 'c1' });
    dtUpdate.dtComponent.updateComponent = spy;

    await dtUpdate.updateComponent({ id: 'c1', type: 'STORE', name: 'C', dataItemIds: ['d1', 'd2'] }, 'b0');

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].updatedNode.data.dataItems).toEqual(['D1', 'D2']);
    expect(spy.mock.calls[0][0].baselineLinks).toEqual(BASELINE);
  });

  it('updateComponent hands the builder empty lists and the baseline when no controls/dataItemIds', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    seedLinks(dtUpdate, 'c1');
    const spy = vi.fn().mockResolvedValue({ id: 'c1' });
    dtUpdate.dtComponent.updateComponent = spy;

    await dtUpdate.updateComponent({ id: 'c1', type: 'STORE', name: 'C' }, 'b0');

    // The element re-sync is authoritative: an element with no controls/dataItems
    // sends explicit [] with its baseline, so the builder disconnects exactly the
    // links it had. This is the signal that lets the conduit "safe node" — which
    // OMITS the keys — leave them alone.
    expect(spy.mock.calls[0][0].updatedNode.data.dataItems).toEqual([]);
    expect(spy.mock.calls[0][0].updatedNode.data.controls).toEqual([]);
    expect(spy.mock.calls[0][0].baselineLinks).toEqual(BASELINE);
  });

  it('updateDataFlow threads mapped dataItemIds into edge.data.dataItems', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    seedLinks(dtUpdate, 'f1');
    const spy = vi.fn().mockResolvedValue({ id: 'f1' });
    dtUpdate.dtDataflow.updateDataFlow = spy;

    await dtUpdate.updateDataFlow(
      { id: 'f1', name: 'F', source: { id: 's' }, target: { id: 't' }, dataItemIds: ['d1'] },
      's', 't',
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].edge.data.dataItems).toEqual(['D1']);
    expect(spy.mock.calls[0][0].baselineLinks).toEqual(BASELINE);
  });

  it('updateBoundary threads mapped dataItemIds into node.data.dataItems', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    seedLinks(dtUpdate, 'b1');
    const spy = vi.fn().mockResolvedValue({ id: 'b1' });
    dtUpdate.dtBoundary.updateBoundaryNode = spy;

    await dtUpdate.updateBoundary({ id: 'b1', name: 'B', dataItemIds: ['d2'] }, 'b0');

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].updatedNode.data.dataItems).toEqual(['D2']);
    expect(spy.mock.calls[0][0].baselineLinks).toEqual(BASELINE);
  });

  it('updateDefaultBoundary threads mapped dataItemIds into node.data.dataItems', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    dtUpdate.defaultBoundaryId = 'b0'; // required, else the method early-returns
    seedLinks(dtUpdate, 'b0');
    const spy = vi.fn().mockResolvedValue({ id: 'b0' });
    dtUpdate.dtBoundary.updateBoundaryNode = spy;

    await dtUpdate.updateDefaultBoundary({ name: 'Root', dataItemIds: ['d1'] });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].updatedNode.data.dataItems).toEqual(['D1']);
    expect(spy.mock.calls[0][0].baselineLinks).toEqual(BASELINE);
  });
});

describe('DtUpdate — data-item association threading (create follow-ups)', () => {
  it('createComponent follow-up carries dataItems even when no controls', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    dtUpdate.dtComponent.createComponentNode = vi.fn().mockResolvedValue({ id: 'C1' });
    const updateSpy = vi.fn().mockResolvedValue({ id: 'C1' });
    dtUpdate.dtComponent.updateComponent = updateSpy;

    await dtUpdate.createComponent({ id: 'c1', type: 'STORE', name: 'C', dataItemIds: ['d1'] }, 'b0');

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy.mock.calls[0][0].updatedNode.data.dataItems).toEqual(['D1']);
    expect(updateSpy.mock.calls[0][0].updatedNode.data).not.toHaveProperty('controls');
  });

  it('createDataFlow follow-up carries dataItems even when no controls', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    dtUpdate.dtDataflow.createDataFlow = vi.fn().mockResolvedValue({ id: 'F1' });
    const updateSpy = vi.fn().mockResolvedValue({ id: 'F1' });
    dtUpdate.dtDataflow.updateDataFlow = updateSpy;

    await dtUpdate.createDataFlow(
      { id: 'f1', name: 'F', source: { id: 's' }, target: { id: 't' }, dataItemIds: ['d2'] },
      's', 't',
    );

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy.mock.calls[0][0].edge.data.dataItems).toEqual(['D2']);
  });

  it('createBoundary follow-up carries dataItems even when no controls', async () => {
    const dtUpdate = new DtUpdate({} as any) as any;
    seed(dtUpdate);
    dtUpdate.dtBoundary.createBoundaryNode = vi.fn().mockResolvedValue({ id: 'B1' });
    const updateSpy = vi.fn().mockResolvedValue({ id: 'B1' });
    dtUpdate.dtBoundary.updateBoundaryNode = updateSpy;

    await dtUpdate.createBoundary({ id: 'b1', name: 'B', dataItemIds: ['d1'] }, 'b0');

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy.mock.calls[0][0].updatedNode.data.dataItems).toEqual(['D1']);
  });
});

/**
 * The push is a full sync, so a field the file omits is CLEARED — and the writer now leaves a field it
 * was not given alone. That makes this the control the whole data-item narrowing rests on: without it
 * the gate would silently turn the full sync into a partial one, and a push would stop being able to
 * remove a classification somebody had set by hand.
 */
describe('DtUpdate — the data-item push states its clears rather than implying them', () => {
  const pushItem = async (itemData: Record<string, unknown>) => {
    const dtUpdate = new DtUpdate({} as any) as any;
    dtUpdate.existingDataitemIds = new Set(['d1']);
    const spy = vi.fn().mockResolvedValue({ residualOk: true, dataItem: { id: 'd1' }, bindingResult: null });
    dtUpdate.dtDataitem.updateDataItem = spy;

    await dtUpdate.updateDataItems([{ id: 'd1', name: 'D', ...itemData }]);

    expect(spy).toHaveBeenCalledTimes(1);
    return spy.mock.calls[0][0];
  };

  it('sends an explicit clear for an asset-context field the file omits', async () => {
    const args = await pushItem({});
    expect(args.sensitivity).toBeNull();
    expect(args.regulatoryFlags).toEqual([]);
  });

  // The control. A clear that fired for every push would be the same data loss from the other side.
  it('sends the values the file does carry', async () => {
    const args = await pushItem({ sensitivity: 'restricted', regulatory_flags: ['PCI cardholder'] });
    expect(args.sensitivity).toBe('restricted');
    expect(args.regulatoryFlags).toEqual(['PCI cardholder']);
  });

  it('still names the item and its description, so the clear is not all it writes', async () => {
    const args = await pushItem({ description: 'd' });
    expect(args).toMatchObject({ dataItemId: 'd1', name: 'D', description: 'd' });
  });
});
