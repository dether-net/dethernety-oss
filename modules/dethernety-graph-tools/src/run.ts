/**
 * One query, from the checked arguments to the answer (contract 1, "How a call runs"): the read, the resolution of
 * the specs, the computation under the budget and the deadline, and the answer under its size cap. Refusals come back
 * as values; anything thrown is a fault.
 */
import type { RouteGraphRead } from '@dethernety/dt-core/graph-read';
import type { Budget } from '@dethernety/dt-core/graph-routes';
import type { AppliedOf, ChokePointsApplied, ReachApplied, RoutesApplied } from './args';
import { answerChokePoints, answerReach, answerRoutes, AnswerInput } from './answer';
import { Deadline, yieldTurn } from './bounds';
import { QueryName, Refusal, refusal } from './contract';
import type { Libs } from './load';

/**
 * A server-side transaction timeout: the deadline passed inside a read. Neo4j names it by code
 * (`Neo.ClientError.Transaction.TransactionTimedOut…`); Memgraph gives a generic `Memgraph.TransientError…` code and
 * says so in the message.
 */
export function isTransactionTimeout(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = e?.code;
  if (typeof code !== 'string') return false;
  if (code.includes('TransactionTimedOut')) return true;
  return code.startsWith('Memgraph.') && typeof e?.message === 'string' && /\btransaction timeout\b/i.test(e.message);
}

/**
 * A per-target query: the shared preparation once, then every target in order, yielding between targets so other
 * requests run. The budget is checked before the preparation and before each target. The first `BudgetExceeded` marks
 * the target it stopped and every later one `not_computed`; one that stops the preparation marks them all. Any other
 * error is a fault.
 */
async function perTarget<S, T>(
  libs: Libs,
  budget: Budget,
  targets: readonly string[],
  prepare: () => S,
  compute: (shared: S, t: string) => T,
  notComputed: (t: string) => T,
): Promise<T[]> {
  const stoppedBy = (err: unknown): true => {
    if (err instanceof libs.routes.BudgetExceeded) return true;
    throw err;
  };
  let shared: S | undefined;
  let stopped = false;
  try {
    budget.check();
    shared = prepare();
  } catch (err) {
    stopped = stoppedBy(err);
  }
  const out: T[] = [];
  for (const t of targets) {
    if (!stopped) {
      await yieldTurn();
      try {
        budget.check();
        out.push(compute(shared as S, t));
        continue;
      } catch (err) {
        stopped = stoppedBy(err);
      }
    }
    out.push(notComputed(t));
  }
  return out;
}

export async function runQuery<Q extends QueryName>(
  libs: Libs,
  query: Q,
  modelId: string,
  applied: AppliedOf<Q>,
  read: () => Promise<RouteGraphRead | null>,
  deadline: Deadline,
): Promise<string | Refusal> {
  const { routes } = libs;
  let model: RouteGraphRead | null;
  try {
    model = await read();
  } catch (err) {
    if (err instanceof libs.read.ReadCapExceeded) return refusal('model_too_large', err.read);
    if (err instanceof libs.read.ReadDeadlineExceeded || isTransactionTimeout(err)) return refusal('deadline');
    throw err;
  }
  if (model === null) return refusal('model_not_found');

  const p = routes.project(model.graph);
  const direction = query === 'reach' ? (applied as ReachApplied).direction : 'forward';
  const o = routes.resolveSpec(p, applied.origins, 'origins', query, direction);
  if (!o.ok) return refusal(o.code, o.detail, o.code === 'unknown_element' ? o.ids : undefined);
  let targets: string[] | undefined;
  if (query !== 'reach') {
    const t = routes.resolveSpec(p, (applied as RoutesApplied).targets, 'targets', query);
    if (!t.ok) return refusal(t.code, t.detail, t.code === 'unknown_element' ? t.ids : undefined);
    targets = t.ids;
  }

  const budget = routes.createBudget({ deadline: deadline.end, now: deadline.now });
  const input: AnswerInput = {
    routes,
    p,
    jewelExposureCounts: model.jewelExposureCounts,
    modelId,
    origins: o.ids,
    targets,
    direction,
  };

  if (query === 'reach') {
    const a = applied as ReachApplied;
    try {
      budget.check();
      return answerReach(input, a, routes.reach(p, o.ids, a.direction, a.maxHops, budget));
    } catch (err) {
      // `reach` is linear and not computed per target: a budget that runs out refuses the call.
      if (err instanceof routes.BudgetExceeded) return refusal('deadline');
      throw err;
    }
  }

  if (query === 'routes') {
    const a = applied as RoutesApplied;
    const computed = await perTarget(
      libs,
      budget,
      targets!,
      () => routes.prepareRoutes(p, o.ids, budget),
      (shared, t) => routes.routesForTarget(p, shared, t, a.k, a.maxHops, budget),
      routes.notComputedRoutesTarget,
    );
    return answerRoutes(input, a, computed);
  }

  const a = applied as ChokePointsApplied;
  const computed = await perTarget(
    libs,
    budget,
    targets!,
    () => routes.prepareChokePoints(p, o.ids, budget),
    (shared, t) => routes.chokePointsForTarget(p, shared, t, budget),
    routes.notComputedChokeTarget,
  );
  return answerChokePoints(input, a, computed);
}
