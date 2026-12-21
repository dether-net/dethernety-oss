import { ConfigService } from '@nestjs/config';
import { SetInstantiationAttributesService } from '../set-instantiation-attributes.service';
import { ElementBindingService } from '../element-binding.service';
import { ModuleRegistryService } from '../../module-management-services/module-registry.service';
import { AuthorizationService } from '../../services/authorization.service';
import { MonitoringService } from '../../services/monitoring.service';

/**
 * The save path's part in held evaluation: held findings are never flagged by the holder's own answers or swept by its
 * class change, a flow's findings name the data they are about, and the re-evaluation an answer or binding change calls
 * for runs only once the element's exclusion is released, and never fails the save.
 */

const toRecord = (row: Record<string, unknown>) => ({ get: (key: string) => row[key] });

function makeService(session: unknown = {}) {
  const service = new SetInstantiationAttributesService(
    { session: jest.fn(() => session) } as any,
    { get: jest.fn().mockReturnValue({}) } as unknown as ConfigService,
    { getModuleByName: jest.fn() } as unknown as ModuleRegistryService,
    { extractAuthContext: jest.fn(() => ({})) } as unknown as AuthorizationService,
    { recordOperation: jest.fn() } as unknown as MonitoringService,
  );
  for (const level of ['log', 'debug', 'warn', 'error'] as const) jest.spyOn((service as any).logger, level).mockImplementation(() => {});
  (service as any).config.batchEnabled = false;
  return service as any;
}

function recordingTx(answers: Record<string, unknown[]> = {}) {
  const statements: Array<{ query: string; params: any }> = [];
  const tx = {
    run: jest.fn(async (query: string, params: any) => {
      statements.push({ query, params });
      for (const [needle, rows] of Object.entries(answers)) if (query.includes(needle)) return { records: rows.map((r) => toRecord(r as any)) };
      if (query.includes('valueChanged')) {
        return { records: [toRecord({ moduleName: 'mod-1', type: 'Component', valueChanged: true, changedKeys: ['k'], classKeysSame: false, stampCurrent: false, policyHash: null })] };
      }
      if (query.includes('staleFlippedCount')) return { records: [toRecord({ staleFlippedCount: 0 })] };
      if (query.includes('instantiatedName')) return { records: [toRecord({ instantiatedName: 'X' })] };
      return { records: [] };
    }),
  };
  return { tx, statements };
}

describe('the holder\'s own save', () => {
  it('flags only its own findings, never a held finding, when its answers change', async () => {
    const { tx, statements } = recordingTx();
    const service = makeService({ executeWrite: async (work: any) => work(tx), close: async () => {} });
    await service.setAttributes({ componentId: 'h-1', classId: 'cls-1', attributes: { k: 'v' } });
    const flip = statements.find((s) => s.query.includes('HAS_EXPOSURE') && s.query.includes('SET e.dispositionStale = true'))!;
    expect(flip.query).toContain('coalesce(e.heldData, false) = false');
  });

  it('reports what the write committed, also when the evaluation after it fails', async () => {
    const { tx } = recordingTx();
    const service = makeService({ executeWrite: async (work: any) => work(tx), close: async () => {} });
    // No module is loaded, so the evaluation after the committed write fails.
    const result = await service.setAttributes({ componentId: 'h-1', classId: 'cls-1', attributes: { k: 'v' } });
    expect(result).toMatchObject({ success: false, valueChanged: true, changedKeys: ['k'], elementType: 'Component' });
  });
});

describe('a class change', () => {
  it('sweeps the element\'s own derived findings but never a held one', async () => {
    const { tx, statements } = recordingTx({ deletedNames: [{ deletedNames: [] }] });
    await (ElementBindingService.prototype as any).deleteDerivedExposuresSingleClass.call({}, tx, 'h-1', 'cls-1');
    expect(statements[0].query).toContain('coalesce(e.heldData, false) = false');
  });

  it('re-evaluates held findings after the exclusion is released, and only after a successful change', async () => {
    const order: string[] = [];
    const setInstantiation = {
      runExclusive: jest.fn(async (_id: string, _type: string, op: () => Promise<any>) => {
        order.push('lock');
        const result = await op();
        order.push('unlock');
        return result;
      }),
      reevaluateHeldAfter: jest.fn(async () => order.push('held')),
    };
    const binding = new ElementBindingService({} as any, {} as any, {} as any, {} as any, setInstantiation as any);
    const bind = jest.spyOn(binding as any, 'bindExclusively').mockResolvedValue({ success: true });
    await binding.changeElementBinding({ elementId: 'd-1', target: { kind: 'CLASS', classIds: ['c'] } } as any, {});
    expect(order).toEqual(['lock', 'unlock', 'held']);
    expect(setInstantiation.reevaluateHeldAfter).toHaveBeenCalledWith('d-1');
    bind.mockResolvedValue({ success: false });
    setInstantiation.reevaluateHeldAfter.mockClear();
    await binding.changeElementBinding({ elementId: 'd-1', target: { kind: 'CLASS', classIds: ['c'] } } as any, {});
    expect(setInstantiation.reevaluateHeldAfter).not.toHaveBeenCalled();
  });
});

describe('a binding change with the real exclusion', () => {
  it('lets the re-evaluation take the element again, because it runs after the exclusion is released', async () => {
    const save = makeService();
    const ran: string[] = [];
    save.registerHeldEvaluation({
      // What held evaluation of a holder does: take the element's exclusion itself.
      reevaluateElement: jest.fn((elementId: string) => save.runExclusive(elementId, 'held', async () => ran.push(elementId))),
    });
    const binding = new ElementBindingService({} as any, {} as any, {} as any, {} as any, save);
    jest.spyOn(binding as any, 'bindExclusively').mockResolvedValue({ success: true });
    await binding.changeElementBinding({ elementId: 'h-1', target: { kind: 'CLASS', classIds: ['c'] } } as any, {});
    expect(ran).toEqual(['h-1']);
  }, 2000);
});

describe('the re-evaluation after a save', () => {
  const resolve = async (service: any, result: Record<string, unknown>) => {
    jest.spyOn(service, 'setAttributes').mockResolvedValue(result);
    return service.getResolvers().Mutation.setInstantiationAttributes({}, { componentId: 'el-1', classId: 'cls-1', attributes: { k: 'v' } }, {});
  };

  it('runs for a data item whose answers changed, after its exclusion is released', async () => {
    const service = makeService();
    const held: boolean[] = [];
    service.registerHeldEvaluation({
      reevaluateElement: jest.fn(async () => held.push((service as any).concurrentOperations.has('el-1'))),
    });
    await resolve(service, { success: true, valueChanged: true, elementType: 'Data', changedKeys: ['k'] });
    expect(held).toEqual([false]);
  });

  it('runs on a committed change whose own evaluation then failed, and not on a save that changed nothing', async () => {
    const reevaluateElement = jest.fn(async () => undefined);
    const service = makeService();
    service.registerHeldEvaluation({ reevaluateElement });
    await resolve(service, { success: false, valueChanged: true, elementType: 'Data' });
    expect(reevaluateElement).toHaveBeenCalledTimes(1);
    await resolve(service, { success: true, valueChanged: false, elementType: 'Data' });
    await resolve(service, { success: true, elementType: 'Data' });
    expect(reevaluateElement).toHaveBeenCalledTimes(1);
  });

  it('does not run when an item\'s save changed only platform-owned keys, which no held input reads', async () => {
    const reevaluateElement = jest.fn(async () => undefined);
    const service = makeService();
    service.registerHeldEvaluation({ reevaluateElement });
    await resolve(service, { success: true, valueChanged: true, elementType: 'Data', changedKeys: ['dtx_example_flag', 'dtx_example_list[0]', '.dtx_example_name', '[dtx_example_other]'] });
    await resolve(service, { success: true, valueChanged: true, elementType: 'Data', changedKeys: ['dethernety_example'] });
    expect(reevaluateElement).not.toHaveBeenCalled();
    await resolve(service, { success: true, valueChanged: true, elementType: 'Data', changedKeys: ['dtx_example_flag', 'contains_pii'] });
    expect(reevaluateElement).toHaveBeenCalledTimes(1);
  });

  it('does not run for another element, whose answers no held input reads', async () => {
    const reevaluateElement = jest.fn(async () => undefined);
    const service = makeService();
    service.registerHeldEvaluation({ reevaluateElement });
    for (const elementType of ['Component', 'SecurityBoundary', 'DataFlow']) {
      await resolve(service, { success: true, valueChanged: true, elementType, changedKeys: ['encrypted_at_rest'] });
    }
    expect(reevaluateElement).not.toHaveBeenCalled();
  });

  it('never fails the save', async () => {
    const service = makeService();
    service.registerHeldEvaluation({ reevaluateElement: jest.fn(async () => { throw new Error('down'); }) });
    expect(await resolve(service, { success: true, valueChanged: true, elementType: 'Data' })).toMatchObject({ success: true });
  });
});

describe('runExclusive', () => {
  it('refuses a nested call on the element the operation holds, instead of waiting for itself', async () => {
    const service = makeService();
    const nested: Promise<unknown> = service.runExclusive('el-1', 'setAttributes', () => service.runExclusive('el-1', 'held', async () => 'inner'));
    // Without the refusal the nested call would wait forever: race it, then free the element so nothing is left waiting.
    const outcome = await Promise.race([
      nested.then(() => 'ran', (error: Error) => error.message),
      new Promise((resolve) => setTimeout(() => resolve('waited'), 500)),
    ]);
    (service as any).concurrentOperations.clear();
    await nested.catch(() => undefined);
    expect(outcome).toMatch(/called again for element el-1/);
    expect(await service.runExclusive('el-1', 'setAttributes', () => service.runExclusive('el-2', 'held', async () => 'inner'))).toBe('inner');
    // Released: a later call on the element runs.
    expect(await service.runExclusive('el-1', 'held', async () => 'again')).toBe('again');
  }, 2000);
});

describe('the upsert of a class\'s findings', () => {
  const upsert = async (exposures: any[], componentId = 'h-1') => {
    const { tx, statements } = recordingTx({});
    const service = makeService();
    await service.upsertExposuresInTx(tx, { componentId, classId: 'cls', exposures });
    return statements;
  };

  it('stores a finding\'s question key with its other attributes, for a held finding as for any other', async () => {
    const statements = await upsert([{ name: 'Readable copy', type: 'weakness', category: 'data', questionKey: 'dtx_general_encryption_at_rest' }]);
    const write = statements.find((s) => s.params?.attributes?.name === 'Readable copy')!;
    expect(write.params.attributes).toMatchObject({ questionKey: 'dtx_general_encryption_at_rest' });
  });

  it('clears a stored question key when the rule now names none, on the element\'s path and the held one alike', async () => {
    // The held evaluation writes through this same upsert: one writer, one rule.
    const statements = await upsert([{ name: 'Readable copy', type: 'weakness', category: 'data' }]);
    const write = statements.find((s) => s.params?.attributes?.name === 'Readable copy')!;
    expect(write.query).toContain('SET e += $attributes');
    expect(write.params.attributes).toEqual({ name: 'Readable copy', type: 'weakness', category: 'data', questionKey: null });
  });

  it('writes no item list on a flow\'s findings: a finding names no carried items', async () => {
    const statements = await upsert([{ name: 'Cleartext', type: 't', category: 'c', aboutCarriedData: true }], 'f-1');
    expect(statements.some((s) => s.query.includes('aboutDataIds'))).toBe(false);
    expect(statements.some((s) => s.query.includes('AS carried'))).toBe(false);
  });
});
