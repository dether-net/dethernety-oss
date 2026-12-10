/**
 * The timing script's statistics: percentiles by nearest rank, a run's summary, and a least-squares line through
 * (element count, p90) points, from which the read's export budget is set.
 */

export interface Summary {
  n: number
  p50_ms: number
  p90_ms: number
  max_ms: number
}

/** The nearest-rank percentile of the values (0 < p ≤ 100); 0 for none. */
export function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[Math.min(rank, sorted.length) - 1]!
}

export function summary(values: readonly number[]): Summary {
  return { n: values.length, p50_ms: Math.round(percentile(values, 50)), p90_ms: Math.round(percentile(values, 90)), max_ms: Math.round(values.length ? Math.max(...values) : 0) }
}

/**
 * The line y = a + b·x the export budget follows, never one that shrinks with size or starts below zero:
 * - two points, or points too close in size to tell a slope from noise (the largest under twice the smallest): flat at
 *   the slowest;
 * - otherwise the least-squares line; a falling one is read as flat at the slowest, and one that would start below
 *   zero is fitted through the origin instead.
 */
export function linearFit(points: ReadonlyArray<{ x: number; y: number }>): { a: number; b: number } {
  if (!points.length) return { a: 0, b: 0 }
  const ys = points.map((p) => p.y)
  const xs = points.map((p) => p.x)
  const flat = { a: Math.max(...ys), b: 0 }
  if (points.length < 3 || Math.max(...xs) < 2 * Math.min(...xs)) return flat
  const n = points.length
  const mx = xs.reduce((s, x) => s + x, 0) / n
  const my = ys.reduce((s, y) => s + y, 0) / n
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  if (sxx === 0) return flat
  const b = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx
  if (b < 0) return flat
  const a = my - b * mx
  if (a >= 0) return { a, b }
  const sx2 = points.reduce((s, p) => s + p.x * p.x, 0)
  return { a: 0, b: points.reduce((s, p) => s + p.x * p.y, 0) / sx2 }
}

/** The export budget from a fit: the line raised by `margin` (0.25 = 25% over), rounded up to whole ms. */
export function budgetOf(fit: { a: number; b: number }, margin: number): { a_ms: number; per_element_ms: number } {
  return { a_ms: Math.ceil(Math.max(0, fit.a) * (1 + margin)), per_element_ms: Math.ceil(fit.b * (1 + margin) * 100) / 100 }
}
