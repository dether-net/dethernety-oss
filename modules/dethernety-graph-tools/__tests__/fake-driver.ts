// A fake Bolt driver for the module's unit tests: it answers each of the shared read's declared queries from an
// in-memory model the way the Cypher does (DISTINCT nodes, the LIMIT written in the text, collected tuples) and
// refuses any other text. A local copy of dt-core's own read fake, so the module's tests take no dependency on
// another package's test files. It records the sessions it opens, their options and every read.
import { GRAPH_READS } from '@dethernety/dt-core/graph-read';

type Row = Record<string, unknown>;

export interface FakeBoundary {
  id: unknown;
  name?: unknown;
  parents?: unknown[];
  represented?: string[];
}
export interface FakeComponent {
  id: unknown;
  name?: unknown;
  type?: unknown;
  crownJewel?: unknown;
  parents: unknown[];
  classes?: [unknown, unknown][];
  represented?: string[];
  exposures?: number;
}
export interface FakeFlow {
  id: unknown;
  name?: unknown;
  sources: unknown[];
  targets: unknown[];
  data?: [unknown, unknown][];
  classes?: unknown[][];
}
export interface FakeModel {
  id: string;
  roots: unknown[];
  boundaries: FakeBoundary[];
  components: FakeComponent[];
  flows: FakeFlow[];
}

const limitOf = (cypher: string) => Number(/LIMIT (\d+)/.exec(cypher)![1]);
const tuple = (v: unknown) => [v];
const driverInteger = (n: number) => ({ low: n, high: 0, inSafeRange: () => true, toNumber: () => n });

function answer(model: FakeModel, read: string, cypher: string, params: Record<string, unknown>): Row[] {
  const limit = cypher.includes('LIMIT') ? limitOf(cypher) : Number.POSITIVE_INFINITY;
  const ids = (k: string) => new Set(params[k] as unknown[]);
  switch (read) {
    case 'modelExists':
      return params.modelId === model.id ? [{ id: model.id }] : [];
    case 'rootBoundaries':
      return [...new Set(model.roots)].map((id) => ({ id })).slice(0, limit);
    case 'childBoundaries': {
      const out: Row[] = [];
      const seen = new Set<string>();
      for (const parentId of params.parentIds as unknown[]) {
        for (const b of model.boundaries) {
          if (!(b.parents ?? []).includes(parentId)) continue;
          const key = JSON.stringify([b.id, parentId]);
          if (!seen.has(key)) {
            seen.add(key);
            out.push({ id: b.id, parentId });
          }
        }
      }
      return out.slice(0, limit);
    }
    case 'boundaries': {
      const want = ids('boundaryIds');
      return model.boundaries
        .filter((b) => want.has(b.id))
        .slice(0, limit)
        .map((b) => ({ id: b.id, name: b.name ?? null, represented: (b.represented ?? []).map(tuple) }));
    }
    case 'components': {
      const want = ids('boundaryIds');
      return model.components
        .filter((c) => c.parents.some((p) => want.has(p)))
        .slice(0, limit)
        .map((c) => ({
          id: c.id,
          name: c.name ?? null,
          type: c.type ?? null,
          crownJewel: c.crownJewel ?? null,
          parents: c.parents.map(tuple),
          classes: c.classes ?? [],
          represented: (c.represented ?? []).map(tuple),
        }));
    }
    case 'flows': {
      const want = ids('componentIds');
      return model.flows
        .filter((f) => [...f.sources, ...f.targets].some((x) => want.has(x)))
        .slice(0, limit)
        .map((f) => ({
          id: f.id,
          name: f.name ?? null,
          sources: f.sources.map(tuple),
          targets: f.targets.map(tuple),
          data: f.data ?? [],
          classes: f.classes ?? [],
        }));
    }
    case 'jewelExposures': {
      const out: Row[] = [];
      for (const id of params.jewelIds as string[]) {
        for (const c of model.components) if (c.id === id) out.push({ id, exposures: driverInteger(c.exposures ?? 0) });
      }
      return out.slice(0, limit);
    }
  }
  throw new Error('unreachable');
}

export interface FakeDriver {
  session(opts: Record<string, unknown>): unknown;
  sessions: Record<string, unknown>[];
  /** The transaction config each executeRead was given. */
  reads: Record<string, unknown>[];
  /** The declared reads run, by name. */
  log: string[];
  closed: number;
}

/**
 * A driver over `model`. `hook`, when given, runs before each read with its name: it may throw (a fault, a timeout)
 * or wait (to hold a call in flight).
 */
export function fakeDriver(model: FakeModel, hook?: (read: string) => void | Promise<void>): FakeDriver {
  const name = (cypher: string) => Object.entries(GRAPH_READS).find(([, text]) => text === cypher)?.[0];
  const d: FakeDriver = {
    sessions: [],
    reads: [],
    log: [],
    closed: 0,
    session(opts) {
      d.sessions.push(opts);
      return {
        executeRead: async (work: (tx: unknown) => Promise<unknown>, config: Record<string, unknown>) => {
          d.reads.push(config);
          return work({
            run: async (cypher: string, params: Record<string, unknown>) => {
              const read = name(cypher);
              if (!read) throw new Error('not a declared read');
              d.log.push(read);
              await hook?.(read);
              return { records: answer(model, read, cypher, params).map((r) => ({ toObject: () => r })) };
            },
          });
        },
        executeWrite: async () => {
          throw new Error('the module opened a write transaction');
        },
        close: async () => {
          d.closed += 1;
        },
      };
    },
  };
  return d;
}

/** A Hidden Edge class tuple as the flows read collects it. */
export function heClass(id: string, facts: Partial<Record<'kind' | 'tier' | 'priv' | 'by', unknown>> & { techniques?: unknown; sources?: unknown } = {}) {
  return [id, 'Hidden Edge', facts.kind ?? null, facts.tier ?? null, facts.priv ?? null, facts.by ?? null, facts.techniques ?? null, facts.sources ?? null];
}
