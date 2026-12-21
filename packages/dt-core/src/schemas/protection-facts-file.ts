/**
 * The platform's protection facts as model files carry them: a data item's `secrecy_period` or `secret_until`. Read
 * here once, for the validator's warnings and for the values import and update write: a value that is not one of the
 * platform's is left out, and when an item gives both a period and a year, the year wins. Absent, null
 * and left out all read as null (not recorded). Pure: no I/O.
 */
import {
  SECRECY_PERIOD_FACT,
  SECRET_UNTIL_FACT,
  type SecrecyPeriod,
} from '../dt-link-values/protection-facts.js'

/** One fact of a file that is not written as it stands. */
export interface ProtectionFactProblem {
  field: 'secrecy_period' | 'secret_until'
  /** INVALID_PROTECTION_FACT: not a platform value, left out. SECRECY_PERIOD_AND_YEAR: the period, dropped for the year. */
  code: 'INVALID_PROTECTION_FACT' | 'SECRECY_PERIOD_AND_YEAR'
}

const PERIODS: ReadonlySet<unknown> = new Set(SECRECY_PERIOD_FACT.values.map((v) => v.value))

const given = (value: unknown): boolean => value !== undefined && value !== null

const isYear = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= SECRET_UNTIL_FACT.minimum &&
  value <= SECRET_UNTIL_FACT.maximum

/** A data item's secrecy as its file gives it: at most one of the period and the year, the year winning. */
export function itemFactsOf(item: { secrecy_period?: unknown; secret_until?: unknown }): {
  secrecyPeriod: SecrecyPeriod | null
  secretUntil: number | null
  problems: ProtectionFactProblem[]
} {
  const problems: ProtectionFactProblem[] = []
  let secrecyPeriod: SecrecyPeriod | null = null
  let secretUntil: number | null = null
  if (given(item.secrecy_period)) {
    if (PERIODS.has(item.secrecy_period)) secrecyPeriod = item.secrecy_period as SecrecyPeriod
    else problems.push({ field: 'secrecy_period', code: 'INVALID_PROTECTION_FACT' })
  }
  if (given(item.secret_until)) {
    if (isYear(item.secret_until)) secretUntil = item.secret_until
    else problems.push({ field: 'secret_until', code: 'INVALID_PROTECTION_FACT' })
  }
  if (secrecyPeriod !== null && secretUntil !== null) {
    secrecyPeriod = null
    problems.push({ field: 'secrecy_period', code: 'SECRECY_PERIOD_AND_YEAR' })
  }
  return { secrecyPeriod, secretUntil, problems }
}

/** An item's facts as the platform holds them; a new item holds none. */
export interface StoredItemFacts {
  secrecyPeriod?: SecrecyPeriod | null
  secretUntil?: number | null
}

/** One write of an item's secrecy: a year (the platform clears the period), a period (it clears the year), or a clear. */
export type ItemFactInput = { secretUntil: number } | { secrecyPeriod: SecrecyPeriod } | { secrecyPeriod: null; secretUntil: null }

/** A field the file gave a value that is not the platform's: it keeps what the platform holds. */
const badValue = (problems: ProtectionFactProblem[], field: ProtectionFactProblem['field']) =>
  problems.some((p) => p.field === field && p.code === 'INVALID_PROTECTION_FACT')

/**
 * What an item's file facts write over the facts the platform holds (none, for a new item): a valid year, else a
 * valid period; with neither, a field the file gave a bad value for keeps its stored value, and an absent or null one
 * clears. `write` is null when the result is what the platform already holds. Pure: no I/O.
 */
export function itemFactWrite(
  item: { secrecy_period?: unknown; secret_until?: unknown },
  stored: StoredItemFacts = {},
): { write: ItemFactInput | null; problems: ProtectionFactProblem[] } {
  const facts = itemFactsOf(item)
  const storedPeriod = stored.secrecyPeriod ?? null
  const storedYear = typeof stored.secretUntil === 'number' ? stored.secretUntil : null
  let year: number | null
  let period: SecrecyPeriod | null
  if (facts.secretUntil !== null || facts.secrecyPeriod !== null) {
    year = facts.secretUntil
    period = year !== null ? null : facts.secrecyPeriod
  } else {
    year = badValue(facts.problems, 'secret_until') ? storedYear : null
    period = year !== null ? null : badValue(facts.problems, 'secrecy_period') ? storedPeriod : null
  }
  if (year === storedYear && period === storedPeriod) return { write: null, problems: facts.problems }
  const write: ItemFactInput =
    year !== null ? { secretUntil: year } : period !== null ? { secrecyPeriod: period } : { secrecyPeriod: null, secretUntil: null }
  return { write, problems: facts.problems }
}

/** The warning text for a problem: the item and the field, never the value. */
export function protectionFactWarning(itemId: string, problem: ProtectionFactProblem): string {
  return problem.code === 'SECRECY_PERIOD_AND_YEAR'
    ? `Data item ${itemId}: both secrecy_period and secret_until are given; the year is kept and the period left out`
    : `Data item ${itemId}: ${problem.field} is not one of the platform's values; it is left out`
}
