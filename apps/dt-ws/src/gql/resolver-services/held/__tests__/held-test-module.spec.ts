import * as path from 'path';
import { DtFileOpaModule } from '@dethernety/dt-module';
import type { HeldInput } from '@dethernety/dt-module';
import { validateContributions } from '../../../module-management-services/attribute-contributions';

/** The lab-only test module's class data, evaluated by the real policy engine. */
const DATA_DIR = path.resolve(__dirname, '../../../../../test/fixtures/held-test-module/data');
const MODULE_NAME = 'held-rules-test';
const PATHS: Record<string, string> = {
  data: 'held-rules-test/data/held-rules-test-data',
  flow: 'held-rules-test/dataFlow/held-rules-test-flow',
};

const quiet = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), verbose: jest.fn() };

let mod: DtFileOpaModule;
let attributes: Record<string, unknown> = {};

beforeAll(async () => {
  mod = new DtFileOpaModule(DATA_DIR, MODULE_NAME, {} as any, quiet as any);
  (mod as any).dbOps = {
    getAttribute: async (id: string, attribute: string) => {
      if (attribute === 'path' && PATHS[id]) return PATHS[id];
      throw new Error(`unexpected read ${id}.${attribute}`);
    },
    getInstantiationAttributes: async () => attributes,
  };
  await mod.getMetadata();
});

afterAll(() => mod.dispose());

const held = (
  copy: string | null,
  secrecy: HeldInput['item']['secrecy_period'] = 'up_to_10y',
  holderType: HeldInput['holder']['type'] = 'STORE',
): HeldInput => ({
  holding: { heldtest: { copy } },
  item: {
    attributes: { test_secret: true },
    sensitivity: 'confidential',
    is_credential: false,
    regulatory_flags: [],
    secrecy_period: secrecy,
    secret_until: null,
  },
  holder: { type: holderType },
});

const names = async (input: HeldInput) => (await mod.getHeldExposures(input, 'data')).map((e) => e.name).sort();

describe('the lab test module, on the real engine', () => {
  it('finds a copy readable through the holder only when it is kept in clear and secret, with the holder\'s technique', async () => {
    for (const [holderType, technique] of [['STORE', 'T1213'], ['PROCESS', 'T1005'], ['BOUNDARY', 'T1530']] as const) {
      const [finding] = await mod.getHeldExposures(held('clear', 'up_to_10y', holderType), 'data');
      expect(finding).toMatchObject({ name: 'Test: copy readable through the holder', score: 6.5, attackVector: 'NETWORK' });
      expect(finding.exploitedBy?.map((r: any) => r.value)).toEqual([technique]);
    }
    expect(await names(held('clear', 'not_secret'))).toEqual([]);
    expect(await names(held('sealed'))).toEqual([]);
  });

  it('finds the state not recorded for unrecorded and unknown copies of a secret item, with no technique', async () => {
    for (const copy of ['unrecorded', 'unknown']) {
      const findings = await mod.getHeldExposures(held(copy), 'data');
      expect(findings.map((e) => [e.name, e.score, e.exploitedBy])).toEqual([['Test: copy state not recorded', 3.0, undefined]]);
      expect(await names(held(copy, 'not_secret'))).toEqual([]);
    }
  });

  it('never fires on a copy that is not stored, or whose field does not count, whatever the secrecy', async () => {
    for (const secrecy of ['unrecorded', 'over_25y', 'not_secret'] as const) {
      for (const copy of ['not_stored', null]) expect(await names(held(copy, secrecy))).toEqual([]);
    }
  });

  it('declares its judged link field in its data, and the registry accepts it', async () => {
    const answer = await mod.getAttributeContributions();
    expect(answer?.prefix).toBe('heldtest');
    expect(answer?.linkContributions?.[0]).toMatchObject({ judged: ['dtx_heldtest_copy'], noFinding: { dtx_heldtest_copy: ['not_stored'] } });
    expect(validateContributions(new Map([[MODULE_NAME, answer]])).rejected).toEqual([]);
  });

  it('finds the flow\'s payload in clear only when its own answer says so', async () => {
    attributes = { test_encrypted: false };
    const [finding, ...rest] = await mod.getExposures('el', 'flow');
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ name: 'Test: payload sent in clear' });
    expect('aboutCarriedData' in finding).toBe(false);
    for (const answers of [{ test_encrypted: true }, {}]) {
      attributes = answers;
      expect(await mod.getExposures('el', 'flow')).toEqual([]);
    }
  });
});
