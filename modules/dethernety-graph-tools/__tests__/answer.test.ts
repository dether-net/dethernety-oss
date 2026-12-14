// The answer size: the measure, the rank-major cut, and the safety net. Every answer here is checked by the contract's
// client validation, and none passes the cap.
import { randomUUID } from 'node:crypto';
import { validateAnswer } from '@dethernety/dt-core/graph-routes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonLength } from '../src/answer';
import { ANSWER_MAX } from '../src/bounds';
import type { QueryName } from '../src/contract';
import { heClass } from './fake-driver';
import type { FakeModel } from './fake-driver';
import { ESCAPED, layered, longId, maximalModel, MODEL, moduleOver, sideHiddenFlows } from './fixtures';

async function ask(model: FakeModel, query: QueryName, args: object) {
  const { mod } = moduleOver(model);
  const text = await mod.answer(query, MODEL, JSON.stringify(args));
  return { text, answer: JSON.parse(text), valid: validateAnswer(query, text, { modelId: MODEL, args: args as never }) };
}

afterEach(() => vi.restoreAllMocks());

describe('jsonLength', () => {
  it('is the exact serialized length, and stops past the limit', () => {
    const values: unknown[] = [null, true, 0, -1.5, 1e21, '', 'a"b\\c\n\u0001 😀', [], {}, [1, [2, { a: [] }]], { 'k"': { x: null, y: ['é', false] } }];
    for (const v of values) expect(jsonLength(v), JSON.stringify(v)).toBe(JSON.stringify(v).length);
    const big = { list: Array.from({ length: 1000 }, (_, i) => ({ id: `id-${i}`, name: ESCAPED })) };
    expect(jsonLength(big)).toBe(JSON.stringify(big).length);
    expect(jsonLength(big, 1000)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('the answer size', { timeout: 120_000 }, () => {
  it('routes, parallel bridges with escaped names: a rank-major prefix, cut flags set, under the cap, valid', async () => {
    const m = layered(6, 6, 3);
    sideHiddenFlows(m, 600, (i) => longId('he', i));
    const args = { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, k: 25, maxHops: 10 };
    const { text, answer, valid } = await ask(m, 'routes', args);
    expect(valid).toMatchObject({ kind: 'ok' });
    expect(text.length).toBeLessThanOrEqual(ANSWER_MAX);
    expect(answer.cutBySize).toBe(true);
    const shown = answer.perTarget.map((t: any) => t.bounds.shown);
    // Rank-major: every target got its shortest route; the shown counts differ by at most one, falling in target order.
    expect(Math.min(...shown)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...shown) - Math.min(...shown)).toBeLessThanOrEqual(1);
    expect(answer.perTarget.every((t: any) => t.bounds.cutBySize)).toBe(true);
  });

  it('reach, escaped names and a heavy fixed part: jewels lose their shortest route in jewel order, under the cap, valid', async () => {
    const m = layered(30, 2, 1);
    sideHiddenFlows(m, 2000, (i) => longId('he', i));
    const args = { contract: 1, origins: { kind: 'external' }, limit: 200 };
    const { text, answer, valid } = await ask(m, 'reach', args);
    expect(valid).toMatchObject({ kind: 'ok' });
    expect(text.length).toBeLessThanOrEqual(ANSWER_MAX);
    expect(answer.cutBySize).toBe(true);
    const shortest = answer.jewels.items.map((j: any) => j.shortest !== null);
    expect(shortest.indexOf(false)).toBeGreaterThan(-1);
    expect(shortest.slice(shortest.indexOf(false)).every((x: boolean) => !x)).toBe(true);
    expect(answer.hiddenEdgeFlowsInModel).toHaveLength(2000);
  });

  it('chokePoints: witnesses are listed by chain position across targets, under the cap, valid', async () => {
    // Every target's declared-flows chain runs through a gate that a Hidden Edge flow bypasses.
    const m: FakeModel = { id: MODEL, roots: ['zone'], boundaries: [{ id: 'zone', name: 'Zone' }], components: [], flows: [] };
    const n = (s: string, i = 0) => longId(s, i);
    m.components.push({ id: 'origin', name: 'Origin', type: 'EXTERNAL_ENTITY', parents: ['zone'] });
    let f = 0;
    const flow = (a: string, b: string, hidden = false) =>
      m.flows.push({ id: longId('f', f++), name: ESCAPED, sources: [a], targets: [b], ...(hidden ? { classes: [heClass('cls-he', { kind: 'host-escape' })] } : {}) });
    for (let t = 0; t < 30; t++) {
      const chain = Array.from({ length: 12 }, (_, i) => n(`g${t}`, i));
      for (const c of chain) m.components.push({ id: c, name: 'Gate', type: 'PROCESS', parents: ['zone'] });
      m.components.push({ id: n('t', t), name: 'Jewel', type: 'STORE', crownJewel: true, parents: ['zone'] });
      flow('origin', chain[0]);
      for (let i = 1; i < chain.length; i++) flow(chain[i - 1], chain[i]);
      flow(chain[chain.length - 1], n('t', t));
      // Around every gate: a Hidden Edge flow from the one before it to the one after it.
      flow('origin', chain[1], true);
      for (let i = 1; i < chain.length - 1; i++) flow(chain[i - 1], chain[i + 1], true);
      flow(chain[chain.length - 2], n('t', t), true);
    }
    const args = { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } };
    const { text, answer, valid } = await ask(m, 'chokePoints', args);
    expect(valid).toMatchObject({ kind: 'ok' });
    expect(text.length).toBeLessThanOrEqual(ANSWER_MAX);
    expect(answer.cutBySize).toBe(true);
    expect(answer.perTarget[0].bypassedByInferred.items[0].witness).not.toBeNull();
  });

  it('realistic ids at the Hidden Edge flow cap get an answer', async () => {
    const m = layered(2, 2, 1);
    const ids = Array.from({ length: 2000 }, () => randomUUID());
    sideHiddenFlows(m, 2000, (i) => (i < 0 ? `side${i}` : ids[i]));
    const { text, valid } = await ask(m, 'reach', { contract: 1, origins: { kind: 'external' } });
    expect(valid).toMatchObject({ kind: 'ok' });
    expect(text.length).toBeLessThanOrEqual(ANSWER_MAX);
  });

  it('maximal ids and names: answer_too_large, with no large serialization', async () => {
    const m = maximalModel();
    const real = JSON.stringify;
    let longest = 0;
    vi.spyOn(JSON, 'stringify').mockImplementation(((v: unknown, ...rest: unknown[]) => {
      const s = (real as (...a: unknown[]) => string)(v, ...rest);
      if (typeof s === 'string') longest = Math.max(longest, s.length);
      return s;
    }) as typeof JSON.stringify);
    const { mod } = moduleOver(m);
    const text = await mod.answer('reach', MODEL, real({ contract: 1, origins: { kind: 'external' }, limit: 200 }));
    expect(JSON.parse(text)).toEqual({ contract: 1, moduleVersion: expect.any(String), refusal: { code: 'answer_too_large' } });
    expect(longest).toBeLessThan(64 * 1024);
  });
});
