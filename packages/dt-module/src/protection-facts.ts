/**
 * Protection facts: the platform's own question about a data item, how long it must stay secret. It varies with the
 * item and with no class, so no class declares it. How a copy or a connection is protected is asked elsewhere: by the
 * link fields modules contribute, and by the data flow's class. Pure data, no I/O.
 *
 * Keep in step: dt-core protection-facts.ts and dt-module protection-facts.ts hold the same code. dt-module is
 * CommonJS and cannot load ESM-only dt-core at run time; a dt-module test compares the two sources byte for byte and
 * compares their exports and types.
 */

/** How long a data item's content stays valuable to an attacker who records it. */
export type SecrecyPeriod = 'not_secret' | 'up_to_1y' | 'up_to_5y' | 'up_to_10y' | 'up_to_25y' | 'over_25y'

/** Freezes the value and everything under it. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** One value of a fact, with its select title. */
export interface ProtectionFactValue<V extends string> {
  value: V
  title: string
}

/** A fact on a node with a closed list of values. */
export interface EnumFactDescriptor<V extends string> {
  /** The GraphQL field. */
  field: string
  /** The name in a model file. */
  fileKey: string
  title: string
  description: string
  /** In select order. */
  values: readonly ProtectionFactValue<V>[]
  /** The platform's guide entry, in the class guide shape, keyed by `field`. */
  guide: object
}

/** A fact on a node that holds a year. */
export interface YearFactDescriptor {
  field: string
  fileKey: string
  title: string
  description: string
  minimum: number
  maximum: number
  guide: object
}

// A guide step in the class guide shape.
const step = (type: string, instruction: string, more: { command?: string; file_path?: string; expected_output?: string } = {}) => ({
  type,
  instruction,
  command: more.command ?? null,
  file_path: more.file_path ?? null,
  navigation: null,
  expected_output: more.expected_output ?? null,
})

/** The select title of `value` in a fact's list of values. */
const titleOf = <V extends string>(list: readonly ProtectionFactValue<V>[], value: V): string => list.find((v) => v.value === value)!.title

const SECRECY_PERIOD_VALUES: readonly ProtectionFactValue<SecrecyPeriod>[] = [
  { value: 'not_secret', title: 'Not secret (public)' },
  { value: 'up_to_1y', title: 'Up to 1 year' },
  { value: 'up_to_5y', title: 'Up to 5 years' },
  { value: 'up_to_10y', title: 'Up to 10 years' },
  { value: 'up_to_25y', title: 'Up to 25 years' },
  { value: 'over_25y', title: 'More than 25 years' },
]

/** How long a data item must stay secret, as a period. Setting it clears `secretUntil`. */
export const SECRECY_PERIOD_FACT: EnumFactDescriptor<SecrecyPeriod> = deepFreeze<EnumFactDescriptor<SecrecyPeriod>>({
  field: 'secrecyPeriod',
  fileKey: 'secrecy_period',
  title: 'Must stay secret for',
  description:
    'How long the content stays valuable, from today, to an attacker who records it: not how long it is kept. For a single document, use "Secret until" instead.',
  values: SECRECY_PERIOD_VALUES,
  guide: {
    option_name: 'secrecyPeriod',
    option_description:
      'How long this data stays valuable to an attacker who records it today: not how long you keep it. Choose the shortest range that covers its longest-lived content. For a credential, choose how long it stays valid. For a key that decrypts data (a data or backup key, a wrapped key, an RSA private key without forward secrecy), choose the longest period of the data it decrypts, not its rotation period. Sensitivity answers a different question and is never used to fill this one in.',
    security_impact:
      'Traffic and copies recorded today stay worth attacking for this long, so their protection has to hold for at least as long. Data that is not secret needs no protection for its secrecy.',
    how_to_obtain: [
      step(
        'note',
        [
          `${titleOf(SECRECY_PERIOD_VALUES, 'not_secret')}: content that is public or meant to be published.`,
          `${titleOf(SECRECY_PERIOD_VALUES, 'up_to_1y')}: session tokens.`,
          `${titleOf(SECRECY_PERIOD_VALUES, 'up_to_5y')}: card data.`,
          `${titleOf(SECRECY_PERIOD_VALUES, 'up_to_25y')}: contracts and intellectual property.`,
          `${titleOf(SECRECY_PERIOD_VALUES, 'over_25y')}: health, genetic, state or identity records.`,
          'A credential: for as long as it stays valid.',
          'A retention period is how long you keep the data; it is the answer only when the content stays valuable for exactly that long.',
        ].join(' '),
      ),
      step(
        'process_audit',
        'Ask the data owner how long disclosure would still harm the organisation or the people the data is about: contract terms, the lifetime of the secrets it holds, how long a record stays current.',
      ),
    ],
    typical_values: SECRECY_PERIOD_VALUES.map(({ value }) => value),
    value_type: 'enum',
  },
})

/** How long a data item must stay secret, as the last year. Setting it clears `secrecyPeriod`. */
export const SECRET_UNTIL_FACT: YearFactDescriptor = deepFreeze<YearFactDescriptor>({
  field: 'secretUntil',
  fileKey: 'secret_until',
  title: 'Secret until',
  description: 'For a single document: the last year it must stay secret. Setting it clears "Must stay secret for", and setting that clears it.',
  minimum: 2000,
  maximum: 2100,
  guide: {
    option_name: 'secretUntil',
    option_description:
      'For a single document whose content does not change (a contract, a design, a trade secret): the last year it must stay secret. A fixed year needs no editing as the document ages. For data that keeps being produced (records, orders, logs), use "Must stay secret for" instead: the newest copy always needs the full period. Record one of the two; setting one clears the other.',
    security_impact: 'Traffic and copies recorded before this year stay worth attacking until it ends, so their protection has to hold until then.',
    how_to_obtain: [
      step(
        'note',
        `Two secrets, each valuable for 10 years: one created 8 years ago stays secret until 2 years from now; one created 2 months ago, until 10 years from now. "${titleOf(SECRECY_PERIOD_VALUES, 'up_to_10y')}" treats both alike; the year tells them apart.`,
      ),
      step(
        'process_audit',
        "Ask the data owner when the content stops mattering (the end of a contract's term plus any confidentiality clause that survives it, a design's release, an announcement date), and enter that year.",
      ),
    ],
    typical_values: [],
    value_type: 'integer',
  },
})
