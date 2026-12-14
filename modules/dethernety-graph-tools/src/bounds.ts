/**
 * The bounds of one call. The platform's resolver timeout cancels nothing, so the work is bounded here: the shared
 * read caps every read, the engine runs under a budget with this deadline, and the answer is listed under a measured
 * size budget.
 */

/** The module's own deadline, below the platform's 30 s resolver timeout. */
export const DEADLINE_MS = 25_000;

/** The largest `args` string, in UTF-8 bytes, checked before it is parsed. */
export const ARGS_MAX_BYTES = 128 * 1024;

/** A model id is a string of 1 to 128 characters. */
export const MODEL_ID_MAX = 128;

/** The answer cap, in UTF-16 code units of the serialized JSON. */
export const ANSWER_MAX = 1024 * 1024;

/** Left free under the answer cap when routes are listed. */
export const ANSWER_MARGIN = 4 * 1024;

/** A deadline on an injected clock, so tests need not wait. */
export class Deadline {
  readonly end: number;

  constructor(
    ms: number = DEADLINE_MS,
    readonly now: () => number = Date.now,
  ) {
    this.end = now() + ms;
  }

  remaining(): number {
    return Math.max(0, this.end - this.now());
  }
}

/** Let other requests run between targets: the engine's work per target is synchronous. */
export function yieldTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
