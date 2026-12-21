/**
 * DtFileOpaModule — an element rule's policy input, and the held-data rule set, through the real engine on a real
 * module tree. Only `dbOps` is stubbed.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { DtFileOpaModule } from '../dt-file-opa-module';
import { RegoEvalError } from '../rego-engine';
import { HeldInput } from '../policy-input';

const MODULE_NAME = 'test-module';

const FLOW_REGO = `package t.flow

exposures contains {"name": "Classical key exchange", "type": "weakness", "category": "crypto", "about_carried_data": true} if {
    input.key_exchange == "classical"
}

exposures contains {"name": "Leaked marker", "type": "weakness", "category": "crypto"} if {
    input.dethernety_marker
}
`;

const HELD_DEF = {
  name: 'Records readable through the holder',
  description: 'The copy is not encrypted.',
  type: 'weakness',
  category: 'data',
  score: 6.5,
  attack_vector: 'NETWORK',
  exploited_by: [{ label: 'MitreAttackTechnique', property: 'attack_id', value: 'T1213' }],
};

const DATA_REGO = `package t.data

exposures contains {"name": "Own item rule", "type": "weakness", "category": "data"} if {
    input.retention_days > 365
}

_held := ${JSON.stringify(HELD_DEF)}

held_exposures contains _held if {
    input.holding.example.at_rest == "none"
    input.item.sensitivity == "confidential"
    input.holder.type == "STORE"
    input.item.attributes.contains_pii == true
}

held_exposures contains {"name": "Leaked marker", "type": "weakness", "category": "data"} if {
    input.item.attributes.dethernety_marker == true
}
`;

const ELEMENT_ONLY_REGO = `package t.elem

exposures contains {"name": "E", "type": "weakness", "category": "c"} if {
    input.public == true
}
`;

/** `count()` over a boolean halts the rule: the failure must surface, never `[]`. */
const HALTING_HELD_REGO = `package t.halt

held_exposures contains {"name": "H", "type": "weakness", "category": "c"} if {
    count(input.item.attributes.allowlist) > 0
}
`;

/** A held rule whose definition carries a flow-only flag. */
const FLAGGED_HELD_REGO = `package t.flagged

held_exposures contains {"name": "Flagged", "type": "weakness", "category": "data", "about_carried_data": true} if {
    input.holding.example.at_rest == "none"
}
`;

let root: string;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-held-'));
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const stubLogger = { log: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), verbose: vi.fn() };

/** One class on disk, and a module whose `dbOps` answers the class path and the element's attributes. */
function moduleWith(classType: string, rego: string | undefined, element: { attributes?: Record<string, unknown> | null } = {}) {
  const dataDir = fs.mkdtempSync(path.join(root, 'mod-'));
  const classDir = path.join(dataDir, MODULE_NAME, classType, 'cls');
  fs.mkdirSync(classDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, MODULE_NAME, 'module.json'), JSON.stringify({ name: MODULE_NAME, description: 'd', version: '1.0.0' }));
  fs.writeFileSync(path.join(classDir, 'class.json'), JSON.stringify({ name: 'cls', type: 'X', category: 'c', description: 'd' }));
  if (rego !== undefined) fs.writeFileSync(path.join(classDir, 'policies.rego'), rego);
  const classPath = path.relative(dataDir, classDir);
  const mod = new DtFileOpaModule(dataDir, MODULE_NAME, {} as any, stubLogger as any);
  const dbOps = {
    getAttribute: vi.fn(async (id: string, attribute: string) => {
      if (id === 'class' && attribute === 'path') return classPath;
      throw new Error(`unexpected read ${id}.${attribute}`);
    }),
    getInstantiationAttributes: vi.fn(async () => (element.attributes === undefined ? {} : element.attributes)),
  };
  (mod as any).dbOps = dbOps;
  return { mod, dbOps };
}

const held = (over: { holding?: HeldInput['holding']; item?: Partial<HeldInput['item']>; holder?: Partial<HeldInput['holder']> } = {}): HeldInput => ({
  holding: over.holding ?? { example: { at_rest: 'none', key_place: null } },
  item: {
    attributes: { contains_pii: true },
    sensitivity: 'confidential',
    is_credential: false,
    regulatory_flags: [],
    secrecy_period: 'unrecorded',
    secret_until: null,
    ...over.item,
  },
  holder: { type: 'STORE', ...over.holder },
});

describe("an element rule reads the element's own answers", () => {
  it('and never a stored key the platform owns', async () => {
    const { mod } = moduleWith('dataFlow', FLOW_REGO, { attributes: { key_exchange: 'classical', dethernety_marker: true } });
    await mod.getMetadata();
    const [exposure, ...rest] = await mod.getExposures('el', 'class');
    expect(rest).toEqual([]);
    expect(exposure.name).toBe('Classical key exchange');
    // A finding names no carried items: the old flag is not projected.
    expect('aboutCarriedData' in exposure).toBe(false);
    mod.dispose();
  });

  it('and nothing beside them', async () => {
    const { mod } = moduleWith('dataFlow', FLOW_REGO, { attributes: { tls: true, dtx_example: 'x' } });
    await mod.getMetadata();
    const evaluate = vi.spyOn((mod as any).regoEngine, 'evaluate');
    await mod.getExposures('el', 'class');
    expect(evaluate.mock.calls[0][2]).toEqual({ tls: true });
    mod.dispose();
  });

  it('throws for a missing flow even when its class has no policy', async () => {
    for (const rego of [undefined, '']) {
      const { mod } = moduleWith('dataFlow', rego, { attributes: null });
      await mod.getMetadata();
      await expect(mod.getExposures('el', 'class')).rejects.toThrow(/not found for evaluation/);
      mod.dispose();
    }
  });
});

describe('getHeldExposures', () => {
  it('evaluates the held_exposures rule on the holding, the item and the holder, and maps its findings', async () => {
    const { mod } = moduleWith('data', DATA_REGO);
    await mod.getMetadata();
    const [exposure, ...rest] = await mod.getHeldExposures(held(), 'class');
    expect(rest).toEqual([]);
    expect(exposure).toMatchObject({ name: HELD_DEF.name, score: 6.5, attackVector: 'NETWORK', exploitedBy: HELD_DEF.exploited_by });
    expect(await mod.getHeldExposures(held({ holding: { example: { at_rest: 'storage', key_place: 'unrecorded' } } }), 'class')).toEqual([]);
    expect(await mod.getHeldExposures(held({ holder: { type: 'PROCESS' } }), 'class')).toEqual([]);
    expect(await mod.getHeldExposures(held({ item: { sensitivity: 'unrecorded' } }), 'class')).toEqual([]);
    mod.dispose();
  });

  it('hands the engine the item attributes without platform-owned keys', async () => {
    const { mod } = moduleWith('data', DATA_REGO);
    await mod.getMetadata();
    const evaluate = vi.spyOn((mod as any).regoEngine, 'evaluate');
    const input = held({ item: { attributes: { contains_pii: true, dethernety_marker: true, dtx_example: 'x' } } });
    const names = (await mod.getHeldExposures(input, 'class')).map((e) => e.name);
    expect(names).toEqual([HELD_DEF.name]);
    expect((evaluate.mock.calls[0][2] as HeldInput).item.attributes).toEqual({ contains_pii: true });
    expect(evaluate.mock.calls[0][1]).toBe('held_exposures');
    // The caller's input is not changed.
    expect(input.item.attributes).toEqual({ contains_pii: true, dethernety_marker: true, dtx_example: 'x' });
    mod.dispose();
  });

  it('returns [] for a class without the rule, without a policy file, or with an empty policy', async () => {
    for (const rego of [ELEMENT_ONLY_REGO, undefined, '']) {
      const { mod } = moduleWith('data', rego);
      await mod.getMetadata();
      expect(await mod.getHeldExposures(held(), 'class')).toEqual([]);
      mod.dispose();
    }
  });

  it('throws when the rule halts, never returning []', async () => {
    const { mod } = moduleWith('data', HALTING_HELD_REGO);
    await mod.getMetadata();
    await expect(mod.getHeldExposures(held({ item: { attributes: { allowlist: false } } }), 'class')).rejects.toThrow(RegoEvalError);
    expect(stubLogger.error).toHaveBeenCalledWith('Error getting held exposures', expect.objectContaining({ classId: 'class' }));
    mod.dispose();
  });

  it('hands the engine only the held input’s own keys, whatever else the caller adds', async () => {
    const { mod } = moduleWith('data', DATA_REGO);
    await mod.getMetadata();
    const evaluate = vi.spyOn((mod as any).regoEngine, 'evaluate');
    const base = held();
    const padded = {
      ...base,
      holderId: 'h-1',
      holding: { ...base.holding, edge_id: 'e-1' },
      item: { ...base.item, id: 'd-1' },
      holder: { ...base.holder, name: 'Orders DB' },
    } as unknown as HeldInput;
    await mod.getHeldExposures(padded, 'class');
    expect(evaluate.mock.calls[0][2]).toStrictEqual(held());
    mod.dispose();
  });

  it('logs no warning per call for a data class without a policy', async () => {
    const { mod } = moduleWith('data', undefined);
    await mod.getMetadata();
    stubLogger.warn.mockClear();
    expect(await mod.getHeldExposures(held(), 'class')).toEqual([]);
    expect(stubLogger.warn).not.toHaveBeenCalledWith(expect.stringContaining('Policies file not found'));
    mod.dispose();
  });

  it('projects no carried-data flag on held findings', async () => {
    const { mod } = moduleWith('data', FLAGGED_HELD_REGO);
    await mod.getMetadata();
    const [exposure] = await mod.getHeldExposures(held(), 'class');
    expect(exposure.name).toBe('Flagged');
    expect('aboutCarriedData' in exposure).toBe(false);
    mod.dispose();
  });

  it('refuses a class that is not a data class of this module, before evaluating', async () => {
    const { mod: flow } = moduleWith('dataFlow', DATA_REGO);
    await flow.getMetadata();
    const flowEvaluate = vi.spyOn((flow as any).regoEngine, 'evaluate');
    await expect(flow.getHeldExposures(held(), 'class')).rejects.toThrow(/not a data class of this module/);
    expect(flowEvaluate).not.toHaveBeenCalled();
    flow.dispose();

    const { mod: foreign, dbOps } = moduleWith('data', DATA_REGO);
    await foreign.getMetadata();
    const foreignEvaluate = vi.spyOn((foreign as any).regoEngine, 'evaluate');
    dbOps.getAttribute.mockImplementation(async () => path.join('another-module', 'data', 'cls'));
    await expect(foreign.getHeldExposures(held(), 'class')).rejects.toThrow(/not a data class of this module/);
    expect(foreignEvaluate).not.toHaveBeenCalled();
    foreign.dispose();
  });

  it('leaves the element rule to getExposures', async () => {
    const { mod } = moduleWith('data', DATA_REGO, { attributes: { retention_days: 400 } });
    await mod.getMetadata();
    expect((await mod.getExposures('el', 'class')).map((e) => e.name)).toEqual(['Own item rule']);
    mod.dispose();
  });
});
