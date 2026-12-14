// Golden answers of contract 1, one per query and one per refusal, over the seeded shop model. A client checks its
// parser against these files; a change to any of them is a change to what the module answers.
import { validateAnswer } from '@dethernety/dt-core/graph-routes';
import { describe, expect, it } from 'vitest';
import { Deadline } from '../src/bounds';
import type { QueryName } from '../src/contract';
import { call, manualClock, maximalModel, MODEL, moduleOver, shopModel } from './fixtures';

const golden = (name: string, answer: unknown) =>
  expect(JSON.stringify(answer, null, 2) + '\n').toMatchFileSnapshot(`./__snapshots__/contract1/${name}.json`);

const QUERIES: [string, QueryName, object][] = [
  ['reach', 'reach', { contract: 1, origins: { kind: 'external' }, maxHops: 2 }],
  ['reach-backward', 'reach', { contract: 1, origins: { kind: 'nodes', ids: ['db'] }, direction: 'backward' }],
  ['routes', 'routes', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, k: 3 }],
  ['chokePoints', 'chokePoints', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } }],
];

describe('golden answers, contract 1', () => {
  for (const [name, query, args] of QUERIES) {
    it(name, async () => {
      const { mod } = moduleOver();
      const answer = await call(mod, query, args);
      expect(validateAnswer(query, answer, { modelId: MODEL, args: args as never })).toMatchObject({ kind: 'ok' });
      await golden(name, answer);
    });
  }

  it('refusals', async () => {
    const { mod } = moduleOver();
    await golden('refusal-model_not_found', await call(mod, 'reach', QUERIES[0][2], { modelId: 'model-none' }));
    await golden('refusal-bad_argument', await call(mod, 'routes', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, k: 26 }));
    await golden('refusal-unknown_element', await call(mod, 'reach', { contract: 1, origins: { kind: 'nodes', ids: ['gw', 'nope'] } }));
    const big = shopModel();
    for (let i = 0; i < 10_001; i++) big.flows.push({ id: `x-${i}`, sources: ['gw'], targets: ['app'] });
    await golden('refusal-model_too_large', await call(moduleOver(big).mod, 'routes', QUERIES[2][2]));
    await golden('refusal-answer_too_large', await call(moduleOver(maximalModel()).mod, 'reach', { contract: 1, origins: { kind: 'external' }, limit: 200 }));
    const clock = manualClock();
    const late = moduleOver(shopModel(), () => {
      clock.advance(30_000);
    });
    await golden('refusal-deadline', await call(late.mod, 'reach', QUERIES[0][2], { deadline: new Deadline(25_000, clock.now) }));
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow = moduleOver(shopModel(), async () => {
      await held;
    });
    const first = call(slow.mod, 'reach', QUERIES[0][2]);
    await new Promise((r) => setImmediate(r));
    await golden('refusal-busy', await call(slow.mod, 'reach', QUERIES[0][2]));
    release();
    await first;
  });
});
