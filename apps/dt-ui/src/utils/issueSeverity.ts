import type { IssueSeverity } from '@dethernety/dt-core'

export type Severity = IssueSeverity

// Triage order, high→low.
export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low']

// Ordinal heat ramp (monotonic by hue + luminance: red→deep-orange→amber→grey).
// The severity chip ALWAYS shows the severity word, so colour is reinforcement
// (colourblind-safe by construction). `low` is cool blue-grey, NOT green — green
// would read as "done".
export const SEVERITY_COLOR: Record<Severity, string> = {
  critical: 'red-darken-2',
  high: 'deep-orange',
  medium: 'amber-darken-2',
  low: 'blue-grey',
}
