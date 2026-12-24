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

// The same ramp as text on the page's dark blue-grey, where the chips' own fills are too dark to read (under 4.5:1).
// Only the severities that are written that way.
export const SEVERITY_TEXT_CLASS: Record<'critical' | 'high', string> = {
  critical: 'text-red-lighten-3',
  high: 'text-deep-orange-lighten-2',
}
