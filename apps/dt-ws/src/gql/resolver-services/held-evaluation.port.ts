/**
 * What a write of a holding's values or of an item's secrecy asks of the held-data evaluation, after its own transaction
 * has committed: to re-evaluate the holdings it changed, or a model as a whole. Each call takes ids only and reads the
 * state it needs when it runs, so concurrent writers converge on the last committed state.
 */
export interface HeldEvaluationPort {
  reevaluatePairs(modelId: string, pairs: readonly { holderId: string; dataItemId: string }[]): Promise<unknown>;
  reconcileModel(modelId: string): Promise<unknown>;
}

/** The injection token of the port. */
export const HELD_EVALUATION = 'HELD_EVALUATION';

/** The port that does nothing, for a test that needs no evaluation. */
export const NO_HELD_EVALUATION: HeldEvaluationPort = Object.freeze({
  reevaluatePairs: async () => undefined,
  reconcileModel: async () => undefined,
});
