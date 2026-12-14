/**
 * The query contract this module answers in: contract 1 (docs/architecture/dethernety-graph-tools/query-contract.md).
 * Every answer, a refusal too, carries the contract and the module's version, which a client checks before it reads
 * anything else.
 */

export const MODULE_NAME = 'dethernety-graph-tools';
/** Kept equal to manifest.json and package.json by a test. */
export const MODULE_VERSION = '0.1.0';
export const CONTRACT = 1;

export type QueryName = 'reach' | 'routes' | 'chokePoints';

export type RefusalCode =
  | 'model_not_found'
  | 'bad_argument'
  | 'unknown_element'
  | 'model_too_large'
  | 'busy'
  | 'deadline'
  | 'answer_too_large';

export interface Refusal {
  contract: typeof CONTRACT;
  moduleVersion: string;
  refusal: { code: RefusalCode; detail?: string; ids?: string[] };
}

/**
 * A refusal, answered in the JSON string rather than thrown: the platform masks every error a module resolver throws
 * in production, so a thrown refusal would reach the client as a module fault. `detail` names a key or a read, never
 * a value; `ids` is for `unknown_element` only.
 */
export function refusal(code: RefusalCode, detail?: string, ids?: string[]): Refusal {
  const r: Refusal['refusal'] = { code };
  if (detail !== undefined) r.detail = detail;
  if (ids !== undefined) r.ids = ids;
  return { contract: CONTRACT, moduleVersion: MODULE_VERSION, refusal: r };
}
