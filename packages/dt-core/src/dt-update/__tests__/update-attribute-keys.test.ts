/**
 * What an attribute write sends, through the update path (split model → monolithic → element update → the queued
 * write): exactly the file's keys, flattened. A key the file leaves out is not sent, so the platform keeps its value;
 * a key the file sets to null is sent as null, which removes it; and a flat key already in the answers (`tags[0]`) is
 * sent as it is, so a clear can name each stored key of a list or an object.
 */

import { describe, it, expect, vi } from 'vitest';
import { DtUpdate } from '../dt-update.js';
import { splitToMonolithic } from '../../schemas/model.schema.js';

const sent = async (attributes: Record<string, unknown>) => {
  const dtUpdate = new DtUpdate({} as any) as any;
  dtUpdate.existingDataitemIds = new Set(['d1']);
  dtUpdate.dtDataitem.updateDataItem = vi.fn().mockResolvedValue({ residualOk: true });
  const write = vi.fn().mockResolvedValue({ success: true, staleFlippedCount: 0, errorMessage: null });
  dtUpdate.dtClass.setInstantiationAttributesWithStaleCount = write;
  const split = {
    manifest: { schemaVersion: '2.0.0', format: 'split', model: { id: 'm1', name: 'M', defaultBoundaryId: 'b0' }, modules: [] },
    structure: { defaultBoundary: { id: 'b0', name: 'M', boundaries: [], components: [] } },
    dataFlows: [],
    dataItems: [{ id: 'd1', name: 'Token', classData: { id: 'cls-1' } }],
    attributes: { boundaries: {}, components: {}, dataFlows: {}, dataItems: { d1: { elementId: 'd1', classData: { id: 'cls-1' }, attributes } } },
  } as any;
  await dtUpdate.updateDataItems(splitToMonolithic(split).dataItems);
  await Promise.all(dtUpdate.attributeWrites.map((w: () => Promise<void>) => w()));
  expect(write).toHaveBeenCalledTimes(1);
  return write.mock.calls[0][0].attributes as Record<string, unknown>;
};

describe('DtUpdate — the keys an attribute write sends', () => {
  it('sends no key the file leaves out, and a null for a key the file clears', async () => {
    expect(await sent({ kept: 'x' })).toEqual({ kept: 'x' });
    expect(await sent({ kept: 'x', cleared: null })).toEqual({ kept: 'x', cleared: null });
  });

  it('sends flat keys in the answers as they are: a list, an object, a list stored whole, and both forms', async () => {
    expect(await sent({ 'tags[0]': null, 'tags[1]': null, tags2: 'keep' })).toEqual({ 'tags[0]': null, 'tags[1]': null, tags2: 'keep' });
    expect(await sent({ 'cfg.min': null, 'cfg.cipher': null })).toEqual({ 'cfg.min': null, 'cfg.cipher': null });
    expect(await sent({ tags: null })).toEqual({ tags: null });
    expect(await sent({ tags: null, 'tags[0]': null })).toEqual({ tags: null, 'tags[0]': null });
  });

  it('flattens a nested answer to the same keys the platform stores', async () => {
    expect(await sent({ tags: ['a', 'b'], cfg: { min: '1.2' } })).toEqual({ 'tags[0]': 'a', 'tags[1]': 'b', 'cfg.min': '1.2' });
  });
});
