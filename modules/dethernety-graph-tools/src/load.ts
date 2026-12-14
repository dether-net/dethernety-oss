/**
 * dt-core's graph-routes engine and shared model read are ES modules; this module compiles to CommonJS, where tsc
 * would turn a plain `import()` into `require()` and fail with ERR_REQUIRE_ESM. The `new Function` indirection keeps a
 * real dynamic import. The specifiers are constants, the subpaths are loaded once and cached, and there is no fallback:
 * on a platform whose dt-core lacks them the load probe fails, the platform gets no schema fragment from the module,
 * so no field is added and clients see `module_not_loaded`, which is true.
 */
import type * as GraphRead from '@dethernety/dt-core/graph-read';
import type * as GraphRoutes from '@dethernety/dt-core/graph-routes';

export type Routes = typeof GraphRoutes;
export type Read = typeof GraphRead;
export interface Libs {
  routes: Routes;
  read: Read;
}

const ROUTES_NEEDS = [
  'BudgetExceeded',
  'chokePointsForTarget',
  'CHOKE_LIST_MAX',
  'cmp',
  'createBudget',
  'deadOrigins',
  'DIRECTION_TEXT',
  'GAP_ITEMS_MAX',
  'JEWELS_MAX',
  'jewelsWithoutExposures',
  'makeRouteBuilder',
  'notComputedChokeTarget',
  'notComputedRoutesTarget',
  'prepareChokePoints',
  'prepareRoutes',
  'project',
  'reach',
  'resolveSpec',
  'routeFingerprintInput',
  'routesForTarget',
  'structuralGaps',
] as const;
const READ_NEEDS = ['GRAPH_READS', 'ReadCapExceeded', 'ReadDeadlineExceeded', 'readRouteGraph'] as const;

/** Imports a specifier as an ES module. Replaceable in tests. */
export type Importer = (specifier: string) => Promise<unknown>;

// eslint-disable-next-line no-new-func -- a real dynamic import from CommonJS; see the file comment
const nativeImport = new Function('s', 'return import(s)') as Importer;

function check<T>(lib: unknown, needs: readonly string[]): T {
  const l = lib as Record<string, unknown> | null;
  if (!l || needs.some((n) => l[n] === undefined)) throw new Error('graph-tools: the platform has no graph engine');
  return lib as T;
}

/** Loads both subpaths, once per importer. A failed load is not cached, so a later probe tries again. */
export function makeLoader(importer: Importer = nativeImport): () => Promise<Libs> {
  let loading: Promise<Libs> | undefined;
  return () => {
    loading ??= (async () => ({
      routes: check<Routes>(await importer('@dethernety/dt-core/graph-routes'), ROUTES_NEEDS),
      read: check<Read>(await importer('@dethernety/dt-core/graph-read'), READ_NEEDS),
    }))().catch((err: unknown) => {
      loading = undefined;
      throw err;
    });
    return loading;
  };
}
