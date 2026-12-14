// The contract's `args` rules, each with the detail it refuses with.
import { DEFAULTS, ID_PATTERN as ENGINE_ID_PATTERN, REFUSAL_DETAILS } from '@dethernety/dt-core/graph-routes';
import { describe, expect, it } from 'vitest';
import { ID_PATTERN, parseArgs, RANGES } from '../src/args';
import { ARGS_MAX_BYTES } from '../src/bounds';
import type { QueryName } from '../src/contract';

const ok = (query: QueryName, args: unknown) => {
  const r = parseArgs(query, typeof args === 'string' ? args : JSON.stringify(args));
  if (!r.ok) throw new Error(`refused: ${(r as { detail: string }).detail}`);
  return r.applied;
};
const detail = (query: QueryName, args: unknown) => {
  const r = parseArgs(query, typeof args === 'string' ? args : JSON.stringify(args));
  return r.ok ? 'ok' : (r as { detail: string }).detail;
};

const nodes = (...ids: unknown[]) => ({ kind: 'nodes', ids });

describe('parseArgs', () => {
  it('keeps the engine’s id pattern and the validator’s defaults', () => {
    expect(ID_PATTERN.source).toBe(ENGINE_ID_PATTERN.source);
    expect(RANGES.k.default).toBe(DEFAULTS.routes.k);
    expect(RANGES.maxHops.routesDefault).toBe(DEFAULTS.routes.maxHops);
    expect(RANGES.limit.default).toBe(DEFAULTS.reach.limit);
  });

  it('fills the defaults, per query, with keys outside a query absent', () => {
    expect(ok('reach', { contract: 1, origins: { kind: 'external' } })).toEqual({ origins: { kind: 'external' }, direction: 'forward', maxHops: null, limit: 50 });
    expect(ok('routes', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } })).toEqual({
      origins: { kind: 'external' },
      targets: { kind: 'jewels' },
      maxHops: 6,
      k: 5,
    });
    expect(ok('chokePoints', { contract: 1, origins: { kind: 'jewels' }, targets: { kind: 'external' } })).toEqual({
      origins: { kind: 'jewels' },
      targets: { kind: 'external' },
      maxHops: null,
    });
  });

  it('the string itself: not a string, over the byte cap before parsing, not JSON, not an object', () => {
    expect(parseArgs('reach', 42)).toEqual({ ok: false, detail: 'args' });
    expect(parseArgs('reach', undefined)).toEqual({ ok: false, detail: 'args' });
    const pad = (n: number) => JSON.stringify({ contract: 1, origins: { kind: 'external' }, x: 'a'.repeat(n) });
    const base = pad(0).length;
    // At the cap the size rule passes (and the unknown key refuses); one byte over, the size rule refuses.
    expect(detail('reach', pad(ARGS_MAX_BYTES - base))).toBe('args has an unknown key');
    expect(detail('reach', pad(ARGS_MAX_BYTES - base + 1))).toBe('args');
    // Counted in UTF-8 bytes: 'é' is two.
    const half = Math.floor((ARGS_MAX_BYTES - base) / 2) + 1;
    expect(detail('reach', JSON.stringify({ contract: 1, origins: { kind: 'external' }, x: 'é'.repeat(half) }))).toBe('args');
    for (const s of ['{', '', 'null', '[]', '"x"', '1']) expect(detail('reach', s)).toBe('args');
  });

  it('contract: required, and exactly 1', () => {
    for (const c of [undefined, 2, '1', 1.5, null]) expect(detail('reach', { contract: c, origins: { kind: 'external' } })).toBe('contract');
    expect(detail('reach', { origins: { kind: 'external' } })).toBe('contract');
  });

  it('exact own keys: a key the query does not read refuses, modelId included', () => {
    expect(detail('reach', { contract: 1, origins: { kind: 'external' }, modelId: 'm' })).toBe('args has an unknown key');
    expect(detail('reach', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' } })).toBe('args has an unknown key');
    expect(detail('chokePoints', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, maxHops: 3 })).toBe('args has an unknown key');
    expect(detail('routes', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, limit: 3 })).toBe('args has an unknown key');
    expect(detail('reach', '{"contract":1,"origins":{"kind":"external"},"__proto__":{"limit":1}}')).toBe('args has an unknown key');
  });

  it('origins and targets: the kinds per query, exact keys, 1..50 well-formed ids, de-duplicated', () => {
    expect(detail('reach', { contract: 1 })).toBe('origins');
    expect(detail('routes', { contract: 1, origins: { kind: 'external' } })).toBe('targets');
    for (const o of [null, [], 'external', { kind: 'all' }, { kind: 'external', ids: ['a'] }, { kind: 'nodes' }, nodes(), { kind: 'nodes', ids: 'a' }]) {
      expect(detail('reach', { contract: 1, origins: o }), JSON.stringify(o)).toBe('origins');
    }
    expect(detail('routes', { contract: 1, origins: { kind: 'entry' }, targets: { kind: 'jewels' } })).toBe('origins');
    expect(detail('routes', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'entry' } })).toBe('targets');
    for (const id of ['', 'a b', 'a.b', 'x'.repeat(129), 7, null, 'é']) {
      expect(detail('reach', { contract: 1, origins: nodes(id) }), String(id)).toBe('origins');
    }
    expect(detail('reach', { contract: 1, origins: nodes(...Array.from({ length: 51 }, (_, i) => `n${i}`)) })).toBe('origins');
    expect(ok('reach', { contract: 1, origins: nodes(...Array.from({ length: 50 }, (_, i) => `n${i}`)) }).origins).toMatchObject({ kind: 'nodes' });
    expect(ok('reach', { contract: 1, origins: nodes('b', 'a', 'b', 'x'.repeat(128)) }).origins).toEqual(nodes('b', 'a', 'x'.repeat(128)));
  });

  it('ids that are also Object.prototype names are ids like any other', () => {
    const applied = ok('routes', { contract: 1, origins: nodes('__proto__', 'constructor'), targets: nodes('hasOwnProperty', 'toString') });
    expect(applied).toMatchObject({ origins: nodes('__proto__', 'constructor'), targets: nodes('hasOwnProperty', 'toString') });
  });

  it('entry: forward reach only', () => {
    expect(ok('reach', { contract: 1, origins: { kind: 'entry' } }).origins).toEqual({ kind: 'entry' });
    expect(detail('reach', { contract: 1, origins: { kind: 'entry' }, direction: 'backward' })).toBe('origins');
  });

  it('direction, k, maxHops and limit: integers in range', () => {
    const r = (extra: object) => detail('reach', { contract: 1, origins: { kind: 'external' }, ...extra });
    const q = (extra: object) => detail('routes', { contract: 1, origins: { kind: 'external' }, targets: { kind: 'jewels' }, ...extra });
    for (const d of ['up', null, 1]) expect(r({ direction: d })).toBe('direction');
    for (const v of [0, 11, 2.5, '3', true]) expect(r({ maxHops: v }), String(v)).toBe('maxHops');
    expect(r({ maxHops: null })).toBe('ok');
    expect(r({ maxHops: 10 })).toBe('ok');
    for (const v of [0, 201, 1.5, null]) expect(r({ limit: v }), String(v)).toBe('limit');
    expect(r({ limit: 200 })).toBe('ok');
    for (const v of [0, 26, 2.5, null]) expect(q({ k: v }), String(v)).toBe('k');
    for (const v of [0, 11, null]) expect(q({ maxHops: v }), String(v)).toBe('maxHops');
    expect(q({ k: 25, maxHops: 1 })).toBe('ok');
  });

  it('every detail is one the client validation accepts', () => {
    const all = ['args', 'args has an unknown key', 'contract', 'origins', 'targets', 'direction', 'k', 'maxHops', 'limit'];
    expect([...(REFUSAL_DETAILS.bad_argument ?? [])].sort()).toEqual([...all].sort());
  });
});
