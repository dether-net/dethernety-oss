/**
 * The `args` rules of contract 1, applied before anything else: size before parsing, exact own keys, integers in
 * range, well-formed ids once each. A value that breaks a rule is refused as `bad_argument` with a `detail` that names
 * the key, never the value. The checks run in a fixed order, so a request that breaks several rules always gets the
 * same detail.
 */
import type { Direction, OriginSpec, TargetSpec } from '@dethernety/dt-core/graph-routes';
import { ARGS_MAX_BYTES } from './bounds';
import { CONTRACT, QueryName } from './contract';

/** The element id pattern; a test keeps it equal to the engine's. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** The most ids a `nodes` spec may give. */
export const SPEC_IDS_MAX = 50;

export const RANGES = {
  k: { min: 1, max: 25, default: 5 },
  maxHops: { min: 1, max: 10, routesDefault: 6 },
  limit: { min: 1, max: 200, default: 50 },
} as const;

const KEYS: Record<QueryName, readonly string[]> = {
  reach: ['contract', 'origins', 'direction', 'maxHops', 'limit'],
  routes: ['contract', 'origins', 'targets', 'k', 'maxHops'],
  chokePoints: ['contract', 'origins', 'targets'],
};

export interface ReachApplied {
  origins: OriginSpec;
  direction: Direction;
  maxHops: number | null;
  limit: number;
}
export interface RoutesApplied {
  origins: OriginSpec;
  targets: TargetSpec;
  maxHops: number;
  k: number;
}
export interface ChokePointsApplied {
  origins: OriginSpec;
  targets: TargetSpec;
  maxHops: null;
}
export type AppliedOf<Q extends QueryName> = Q extends 'reach' ? ReachApplied : Q extends 'routes' ? RoutesApplied : ChokePointsApplied;

export type ArgsDetail = 'args' | 'args has an unknown key' | 'contract' | 'origins' | 'targets' | 'direction' | 'k' | 'maxHops' | 'limit';

export type ArgsResult<Q extends QueryName> = { ok: true; applied: AppliedOf<Q> } | { ok: false; detail: ArgsDetail };

class Bad extends Error {
  constructor(readonly detail: ArgsDetail) {
    super(detail);
  }
}

type Obj = Record<string, unknown>;

const has = (o: Obj, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function integer(v: unknown, range: { min: number; max: number }, detail: ArgsDetail): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < range.min || v > range.max) throw new Bad(detail);
  return v;
}

/** A spec, with a `nodes` spec's ids once each, in the order first given. */
function spec(v: unknown, kinds: readonly string[], detail: 'origins' | 'targets'): OriginSpec | TargetSpec {
  if (!isObj(v) || !has(v, 'kind') || typeof v.kind !== 'string' || !kinds.includes(v.kind)) throw new Bad(detail);
  const keys = Object.keys(v);
  if (v.kind !== 'nodes') {
    if (keys.length !== 1) throw new Bad(detail);
    return { kind: v.kind } as OriginSpec;
  }
  if (keys.length !== 2 || !has(v, 'ids')) throw new Bad(detail);
  const ids = v.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > SPEC_IDS_MAX) throw new Bad(detail);
  for (const id of ids) if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Bad(detail);
  return { kind: 'nodes', ids: [...new Set(ids as string[])] };
}

function parse<Q extends QueryName>(query: Q, raw: unknown): AppliedOf<Q> {
  // A string of more code units than the byte cap is over it whatever it holds, so the byte count is only taken for
  // strings that may fit.
  if (typeof raw !== 'string' || raw.length > ARGS_MAX_BYTES || Buffer.byteLength(raw, 'utf8') > ARGS_MAX_BYTES) throw new Bad('args');
  let a: unknown;
  try {
    a = JSON.parse(raw);
  } catch {
    throw new Bad('args');
  }
  if (!isObj(a)) throw new Bad('args');
  if (!has(a, 'contract') || a.contract !== CONTRACT) throw new Bad('contract');
  for (const k of Object.keys(a)) if (!KEYS[query].includes(k)) throw new Bad('args has an unknown key');

  const originKinds = query === 'reach' ? ['external', 'entry', 'jewels', 'nodes'] : ['external', 'jewels', 'nodes'];
  if (!has(a, 'origins')) throw new Bad('origins');
  const origins = spec(a.origins, originKinds, 'origins') as OriginSpec;

  if (query === 'reach') {
    const direction = has(a, 'direction') ? a.direction : 'forward';
    if (direction !== 'forward' && direction !== 'backward') throw new Bad('direction');
    const maxHops = has(a, 'maxHops') && a.maxHops !== null ? integer(a.maxHops, RANGES.maxHops, 'maxHops') : null;
    const limit = has(a, 'limit') ? integer(a.limit, RANGES.limit, 'limit') : RANGES.limit.default;
    // `entry` would make the gateway an origin of a backward walk, which answers nothing the contract states.
    if (origins.kind === 'entry' && direction !== 'forward') throw new Bad('origins');
    return { origins, direction, maxHops, limit } as AppliedOf<Q>;
  }

  if (!has(a, 'targets')) throw new Bad('targets');
  const targets = spec(a.targets, ['jewels', 'external', 'nodes'], 'targets') as TargetSpec;
  if (query === 'routes') {
    const k = has(a, 'k') ? integer(a.k, RANGES.k, 'k') : RANGES.k.default;
    const maxHops = has(a, 'maxHops') ? integer(a.maxHops, RANGES.maxHops, 'maxHops') : RANGES.maxHops.routesDefault;
    return { origins, targets, maxHops, k } as AppliedOf<Q>;
  }
  return { origins, targets, maxHops: null } as AppliedOf<Q>;
}

/** The arguments as applied, defaults filled in, or the key that broke a rule. */
export function parseArgs<Q extends QueryName>(query: Q, raw: unknown): ArgsResult<Q> {
  try {
    return { ok: true, applied: parse(query, raw) };
  } catch (err) {
    if (err instanceof Bad) return { ok: false, detail: err.detail };
    throw err;
  }
}
