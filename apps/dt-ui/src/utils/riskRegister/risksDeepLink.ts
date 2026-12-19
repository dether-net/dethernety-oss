import type { LocationQuery } from 'vue-router'

/** The longest id a deep link may carry; anything longer is ignored. */
const MAX_ID_LENGTH = 128

export interface RisksDeepLink {
  /** Read this model's risks. */
  model?: string
  /** Open this risk's row, when it is in the list. */
  risk?: string
}

const first = (value: LocationQuery[string] | undefined): string | null => {
  const v = Array.isArray(value) ? value[0] : value
  return typeof v === 'string' ? v : null
}

const id = (value: LocationQuery[string] | undefined): string | undefined => {
  const v = first(value)?.trim()
  return v && v.length <= MAX_ID_LENGTH ? v : undefined
}

/** The Risks page's deep link: `?model=<id>&risk=<riskId>`. Empty or over-long ids are dropped; a repeat uses its first. */
export function parseRisksDeepLink(query: LocationQuery): RisksDeepLink {
  const link: RisksDeepLink = {}
  const model = id(query.model)
  if (model) link.model = model
  const risk = id(query.risk)
  if (risk) link.risk = risk
  return link
}

/** True when the query carries either parameter, valid or not, so the page knows to clear them. */
export function hasRisksDeepLink(query: LocationQuery): boolean {
  return 'model' in query || 'risk' in query
}
