import {
  SECRECY_PERIOD_FACT,
  SECRET_UNTIL_FACT,
  canonicalInputHash,
  coerceNeoInt,
  linkHolderTypeOf,
  unflattenFlatKeys,
  withoutPlatformAttributes,
} from '@dethernety/dt-module';
import type { HeldInput } from '@dethernety/dt-module';
import { judgedHoldingValues, judgedNoFinding } from './held-judged';
import type { JudgedDeclaration } from './held-judged';

/**
 * The input of a data class's held-data rules for one data item held by one component or boundary, built from what
 * the graph holds. Every key is present: a fact nobody recorded is `"unrecorded"` (or null where the contract says so),
 * never absent, and nothing outside `HeldInput`'s keys is ever added, ids included.
 */

const UNRECORDED = 'unrecorded' as const;

const SECRECY_PERIODS: ReadonlySet<string> = new Set(SECRECY_PERIOD_FACT.values.map(({ value }) => value));
const SENSITIVITY_LEVELS: ReadonlySet<string> = new Set(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED']);

/** The data item's own fields, as the graph holds them. */
export interface HeldItemFields {
  sensitivity?: unknown;
  isCredential?: unknown;
  regulatoryFlags?: unknown;
  secrecyPeriod?: unknown;
  secretUntil?: unknown;
}

/** What one pair's input is built from. */
export interface HeldPairSource {
  /** The properties of every `HANDLES` edge from the holder to the item. */
  edges: readonly Record<string, unknown>[];
  item: HeldItemFields;
  /** The item's binding properties for the data class, as stored (flat keys). */
  itemBinding: Record<string, unknown>;
  holderType: HeldInput['holder']['type'];
  /** The loaded judged link fields: their values are the holding, under each module's prefix. */
  judged: readonly JudgedDeclaration[];
}

const inSet = (set: ReadonlySet<string>, value: unknown): value is string => typeof value === 'string' && set.has(value);

/** The holder type of a holder node, or null for one the held rules do not cover. */
export function heldHolderType(isBoundary: boolean, componentType: unknown): HeldInput['holder']['type'] | null {
  return linkHolderTypeOf({ isBoundaryNode: isBoundary, componentType: typeof componentType === 'string' ? componentType : null });
}

/** A year within the fact's bounds, from a graph integer or an integer-valued number; null otherwise. */
function secretUntilOf(raw: unknown): number | null {
  const value = coerceNeoInt(raw);
  return typeof value === 'number' && Number.isInteger(value) && value >= SECRET_UNTIL_FACT.minimum && value <= SECRET_UNTIL_FACT.maximum
    ? value
    : null;
}

/** A binding's attributes as a policy reads them: flat keys rebuilt, as the module's own reader does, then stripped. */
export function heldItemAttributes(binding: Record<string, unknown>): Record<string, unknown> {
  return withoutPlatformAttributes(unflattenFlatKeys(binding ?? {}, { leaf: coerceNeoInt }).value);
}

/**
 * Whether the platform itself decides a pair has no held finding, without asking a module's rules: an item recorded
 * as not secret, or a copy whose judged value is one of its field's no-finding answers (whichever module declared the
 * field). Every module's held rules would otherwise have to repeat these, and one forgotten condition is a false
 * finding. The input keeps the values either way.
 */
export function heldPairHasNoFinding(input: HeldInput, judged: readonly JudgedDeclaration[]): boolean {
  return input.item.secrecy_period === 'not_secret' || judgedNoFinding(input.holding, judged);
}

/** The held input of one pair. */
export function buildHeldInput(source: HeldPairSource): HeldInput {
  const { item } = source;
  const sensitivity = typeof item.sensitivity === 'string' && SENSITIVITY_LEVELS.has(item.sensitivity) ? item.sensitivity.toLowerCase() : UNRECORDED;
  const flags = Array.isArray(item.regulatoryFlags) ? item.regulatoryFlags.filter((flag): flag is string => typeof flag === 'string') : [];
  return {
    holding: { ...judgedHoldingValues(source.edges, source.judged) },
    item: {
      attributes: heldItemAttributes(source.itemBinding),
      sensitivity: sensitivity as HeldInput['item']['sensitivity'],
      is_credential: typeof item.isCredential === 'boolean' ? item.isCredential : null,
      regulatory_flags: flags,
      secrecy_period: (inSet(SECRECY_PERIODS, item.secrecyPeriod) ? item.secrecyPeriod : UNRECORDED) as HeldInput['item']['secrecy_period'],
      secret_until: secretUntilOf(item.secretUntil),
    },
    holder: { type: source.holderType },
  };
}

/** The hash a pair's stamp carries for its input. */
export function heldInputHash(input: HeldInput): string {
  return canonicalInputHash(input);
}
