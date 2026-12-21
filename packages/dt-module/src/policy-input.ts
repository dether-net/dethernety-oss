import { createHash } from 'node:crypto';
import { withoutPlatformAttributes } from './operation-fields';
import { CONTRIBUTION_PREFIX_PATTERN } from './contributed-fields';
import { stableStringify } from './remote/response-cache';

/**
 * The held-data policy input the platform builds. An element rule (`exposures`, `countermeasures`) reads the element's
 * own class attributes, without any key the platform owns; a held-data rule (`held_exposures`) reads a `HeldInput` about
 * one data item held by one component or boundary.
 */

/**
 * The revision of the platform's held-data evaluation: how it builds the held input, calls the rules and writes their
 * findings. A record of a held evaluation names it, so a platform change to any of these that no module version shows
 * (a held-rule method a module did not have, for one) makes every held finding be evaluated again. Raise it with such a
 * change.
 *
 * 2: a pair whose item is recorded as not secret has no held finding, decided by the platform without calling the rules.
 *
 * 3: the judged link fields of the loaded modules reach the held input, under `holding.<prefix>.<name>`, and a pair
 * whose judged value is one of its field's no-finding answers has no held finding, decided by the platform.
 */
export const HELD_EVALUATION_REVISION = 3;

/** The value a platform field takes when nobody has recorded it. Rules test it; they never test absence. */
type Unrecorded = 'unrecorded';

/**
 * The values of one module's judged link fields on a holding, by name (the key without `dtx_<prefix>_`): a declared
 * answer, `"unrecorded"` when none is recorded or the stored value is not a declared answer, or null when the field
 * does not count (its `showWhen` is not met).
 */
export type HeldJudgedValues = Record<string, string | null>;

/**
 * Input of a data class's `held_exposures` rule, for one data item held by one holder. It carries no ids and no free
 * text except the item's own class attributes. Every key is present.
 */
export interface HeldInput {
  holding: {
    /**
     * The judged link fields of a loaded module, under its prefix (lowercase letters and digits, no `_`). Present for
     * every loaded module that declares judged fields.
     */
    [prefix: string]: HeldJudgedValues;
  };
  item: {
    /** The item's class attributes, without any key the platform owns. */
    attributes: Record<string, unknown>;
    sensitivity: 'public' | 'internal' | 'confidential' | 'restricted' | Unrecorded;
    is_credential: boolean | null;
    regulatory_flags: string[];
    secrecy_period: 'not_secret' | 'up_to_1y' | 'up_to_5y' | 'up_to_10y' | 'up_to_25y' | 'over_25y' | Unrecorded;
    /** The year the item stops being secret, 2000–2100; null when absent or out of range. */
    secret_until: number | null;
  };
  holder: {
    type: 'STORE' | 'PROCESS' | 'EXTERNAL_ENTITY' | 'BOUNDARY';
  };
}

/**
 * A judged field's name as the registry allows it: it starts with a letter, so `input.holding.<prefix>.<name>` is a
 * Rego reference. A prefix is checked with the attribute hook's own pattern.
 */
const JUDGED_NAME = /^[a-z][a-z0-9_]{0,63}$/;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

/**
 * The holding's judged values, copied: each own key of prefix shape holding a plain object, and in it each own key of
 * name shape holding a string or null. Anything else a caller put there never reaches a policy.
 */
function judgedHolding(holding: HeldInput['holding']): Record<string, HeldJudgedValues> {
  const out: Record<string, HeldJudgedValues> = {};
  for (const [prefix, values] of Object.entries(holding)) {
    if (!CONTRIBUTION_PREFIX_PATTERN.test(prefix) || !isPlainRecord(values)) continue;
    const copied: HeldJudgedValues = {};
    for (const [name, value] of Object.entries(values)) {
      if (JUDGED_NAME.test(name) && (typeof value === 'string' || value === null)) copied[name] = value;
    }
    out[prefix] = copied;
  }
  return out;
}

/**
 * The held input as a policy receives it: a fresh object of exactly `HeldInput`'s keys, named one by one, with the
 * item's attributes stripped of platform-owned keys. Any other key a caller adds, such as an id, never reaches a policy.
 * Internal.
 */
export function heldPolicyInput(input: HeldInput): HeldInput {
  const { holding, item, holder } = input;
  return {
    holding: judgedHolding(holding),
    item: {
      attributes: withoutPlatformAttributes(item.attributes),
      sensitivity: item.sensitivity,
      is_credential: item.is_credential,
      regulatory_flags: item.regulatory_flags,
      secrecy_period: item.secrecy_period,
      secret_until: item.secret_until,
    },
    holder: { type: holder.type },
  };
}

/**
 * The sha256 hex of `input` as canonical JSON, taken from the input as the policy engine serialises it (`input ?? {}`
 * through `JSON.stringify`: an `undefined` member left out, `toJSON` applied), then with object keys sorted at every
 * depth and array order kept. Equal policy inputs hash equal whatever their key order, and inputs a rule tells apart
 * hash apart.
 */
export function canonicalInputHash(input: unknown): string {
  const asEvaluated: unknown = JSON.parse(JSON.stringify(input ?? {}));
  return createHash('sha256').update(stableStringify(asEvaluated)).digest('hex');
}
