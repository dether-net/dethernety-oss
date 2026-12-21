/**
 * dumpModelData maps the ROOT default boundary's own
 * controls and dataItems. Previously the root boundary read the stale `.data` field
 * (never produced) and its controls weren't selected, so both were dropped on the
 * UI load path.
 */

import { describe, it, expect, vi } from 'vitest';
import { DtModel } from '../dt-model.js';

describe('DtModel.dumpModelData — root default-boundary controls + dataItems', () => {
  it('maps rootBoundary.controls and rootBoundary.dataItems onto defaultBoundary.data', async () => {
    const dtModel = new DtModel({} as any) as any;
    dtModel.dtUtils.performQuery = vi.fn().mockResolvedValue({
      models: [{
        id: 'm1',
        name: 'M',
        description: '',
        controls: [{ id: 'mc1' }],
        defaultBoundary: [{
          id: 'b0',
          name: 'root',
          description: '',
          controls: [{ id: 'rc1' }],
          dataItems: [{ id: 'rd1' }],
          allDescendantComponents: [],
          allDescendantBoundaries: [],
          allDescendantDataFlows: [],
        }],
        dataItems: [],
      }],
    });

    const result = await dtModel.dumpModelData({ modelId: 'm1' });

    expect(result.defaultBoundary.data.controls).toEqual(['rc1']);
    expect(result.defaultBoundary.data.dataItems).toEqual(['rd1']); // was rootBoundary.data (undefined)
  });

  it('maps the root boundary\'s zone: what inherits from the root inherits what it declares', async () => {
    const dump = async (zone: string | null) => {
      const dtModel = new DtModel({} as any) as any;
      dtModel.dtUtils.performQuery = vi.fn().mockResolvedValue({
        models: [{
          id: 'm1',
          name: 'M',
          description: '',
          controls: [],
          defaultBoundary: [{
            id: 'b0',
            name: 'root',
            description: '',
            zone,
            controls: [],
            dataItems: [],
            allDescendantComponents: [],
            allDescendantBoundaries: [],
            allDescendantDataFlows: [],
          }],
          dataItems: [],
        }],
      });
      return dtModel.dumpModelData({ modelId: 'm1' });
    };

    expect((await dump('VENDOR')).defaultBoundary.data.zone).toBe('VENDOR');
    expect((await dump(null)).defaultBoundary.data.zone).toBeNull();
  });

  it('maps the root boundary\'s class id', async () => {
    const dump = async (securityBoundaryClass: { id: string }[]) => {
      const dtModel = new DtModel({} as any) as any;
      dtModel.dtUtils.performQuery = vi.fn().mockResolvedValue({
        models: [{
          id: 'm1',
          name: 'M',
          description: '',
          controls: [],
          defaultBoundary: [{
            id: 'b0',
            name: 'root',
            description: '',
            securityBoundaryClass,
            controls: [],
            dataItems: [],
            allDescendantComponents: [],
            allDescendantBoundaries: [],
            allDescendantDataFlows: [],
          }],
          dataItems: [],
        }],
      });
      return dtModel.dumpModelData({ modelId: 'm1' });
    };

    expect((await dump([{ id: 'cls' }])).defaultBoundary.data.classId).toBe('cls');
    expect((await dump([])).defaultBoundary.data.classId).toBeNull();
  });
});

describe('DtModel.dumpModelData — data flows', () => {
  it('leaves out a flow that has lost its source or target', async () => {
    const flow = (id: string, source: { id: string }[], target: { id: string }[]) =>
      ({ id, name: id, description: '', controls: [], dataItems: [], source, target });
    const dtModel = new DtModel({} as any) as any;
    dtModel.dtUtils.performQuery = vi.fn().mockResolvedValue({
      models: [{
        id: 'm1', name: 'M', description: '', controls: [],
        defaultBoundary: [{
          id: 'b0', name: 'root', description: '', controls: [], dataItems: [],
          allDescendantComponents: [],
          allDescendantBoundaries: [],
          allDescendantDataFlows: [
            flow('whole', [{ id: 'a' }], [{ id: 'b' }]),
            flow('no-source', [], [{ id: 'b' }]),
            flow('no-target', [{ id: 'a' }], []),
          ],
        }],
        dataItems: [],
      }],
    });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await dtModel.dumpModelData({ modelId: 'm1' });

    expect(result.dataFlows.map((f: { id: string }) => f.id)).toEqual(['whole']);
    expect(result.dataFlows[0]).toMatchObject({ source: 'a', target: 'b' });
    expect(warn.mock.calls.map(call => call[0])).toEqual([
      expect.stringContaining('no-source'),
      expect.stringContaining('no-target'),
    ]);
    warn.mockRestore();
  });
});

describe('DtModel.dumpModelData — the protection facts', () => {
  it('keeps a data item\'s secrecy', async () => {
    const dtModel = new DtModel({} as any) as any;
    dtModel.dtUtils.performQuery = vi.fn().mockResolvedValue({
      models: [{
        id: 'm1', name: 'M', description: '', controls: [],
        defaultBoundary: [{
          id: 'b0', name: 'root', description: '', controls: [], dataItems: [],
          allDescendantComponents: [],
          allDescendantBoundaries: [],
          allDescendantDataFlows: [],
        }],
        dataItems: [
          { id: 'd1', name: 'Cards', description: '', dataClass: [], controls: [], secrecyPeriod: 'up_to_5y', secretUntil: null },
          { id: 'd2', name: 'Contract', description: '', dataClass: [], controls: [], secrecyPeriod: null, secretUntil: 2040 },
        ],
      }],
    });

    const result = await dtModel.dumpModelData({ modelId: 'm1' });

    expect(result.dataItems.map((d: any) => [d.id, d.secrecyPeriod, d.secretUntil])).toEqual([
      ['d1', 'up_to_5y', null],
      ['d2', null, 2040],
    ]);
  });

  it('selects the facts in the model query', async () => {
    const { DUMP_MODEL_DATA } = await import('../dt-model-gql.js');
    const text = JSON.stringify(DUMP_MODEL_DATA);
    for (const field of ['secrecyPeriod', 'secretUntil']) expect(text).toContain(`"value":"${field}"`);
  });
});
