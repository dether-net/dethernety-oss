/**
 * The workflow state an interview's part ends and its sign-off move the model to, as the interview's own State section
 * says it (a test holds the two together):
 * - Part 1's end: DISCOVERED, with no code baseline (the model is not built from code);
 * - Parts 2, 3 and 5: none (ENRICHING is never set at Part 5's end);
 * - Part 4's end: STRUCTURE_COMPLETE;
 * - the sign-off: as far as the parts reached allow, never below DISCOVERED (a state is never created here, so the
 *   quick mark set-up gives it stays): after Part 1, DISCOVERED; after Part 4, STRUCTURE_COMPLETE; ENRICHING only when
 *   both Parts 4 and 5 were reached. Never REVIEWED, never quick_through.
 * Every move is forward only, one state at a time; a state already there or past it is left alone.
 */
import type { ModelStateName } from '../../tools/model-state.tool.js'

/** The state each part's end moves to, or none. */
export const PART_END_STATE: Readonly<Record<1 | 2 | 3 | 4 | 5, ModelStateName | null>> = {
  1: 'DISCOVERED',
  2: null,
  3: null,
  4: 'STRUCTURE_COMPLETE',
  5: null,
}

/** The state a sign-off moves to, from the parts reached; null when it makes no move (nothing reached). */
export function signOffState(partsReached: readonly number[]): ModelStateName | null {
  const reached = new Set(partsReached)
  if (reached.has(4) && reached.has(5)) return 'ENRICHING'
  if (reached.has(4)) return 'STRUCTURE_COMPLETE'
  if (reached.has(1)) return 'DISCOVERED'
  return null
}

/** The order the states are stepped through, forward. */
export const FORWARD_STEPS: readonly ModelStateName[] = ['DISCOVERED', 'STRUCTURE_COMPLETE', 'ENRICHING']
