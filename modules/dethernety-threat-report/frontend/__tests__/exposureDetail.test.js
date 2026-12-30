import { describe, expect, it } from 'vitest'
import { buildExposureDetail } from '../lib/exposureDetail.js'

const full = {
  id: 'e1',
  name: 'SQL Injection',
  score: 8.5,
  attackVector: 'NETWORK',
  description: 'Unsanitised input reaches the query (Citation: OWASP). See [docs](http://x).',
  references: 'CVE-2021-1234\nhttps://example.com',
  mitigationSuggestions: ['Parameterise queries', ' Validate input ', 'Parameterise queries', '', null],
  detectionMethods: ['WAF alerts', 'Query log review'],
  createdBy: 'USER',
  dispositionKind: null,
}

describe('buildExposureDetail', () => {
  it('tells the exposure with clean texts and each suggestion once', () => {
    expect(buildExposureDetail(full)).toEqual({
      name: 'SQL Injection',
      score: 8.5,
      band: 'high',
      attackVector: 'NETWORK',
      provenance: 'USER',
      about: [],
      description: 'Unsanitised input reaches the query. See docs.',
      references: 'CVE-2021-1234\nhttps://example.com',
      mitigationSuggestions: ['Parameterise queries', 'Validate input'],
      detectionMethods: ['WAF alerts', 'Query log review'],
      disposition: null,
    })
  })

  it('names every data item it is about, in name order, an unnamed one by its id', () => {
    const items = ['E', 'D', 'C', 'B', 'A'].map((name, i) => ({ id: `d${i}`, name }))
    expect(buildExposureDetail({ ...full, heldData: true, about: [...items, { id: 'd9', name: '' }] }).about).toEqual(['A', 'B', 'C', 'D', 'd9', 'E'])
  })

  it('stands on a thin finding of an older report, and on none', () => {
    expect(buildExposureDetail({ id: 'e9', name: 'Legacy', score: null })).toMatchObject({ band: 'unknown', provenance: 'SYSTEM', description: '', mitigationSuggestions: [], disposition: null })
    expect(buildExposureDetail(null)).toBeNull()
  })

  it('carries the decision', () => {
    const decided = { ...full, dispositionKind: 'RISK_ACCEPTED', dispositionReason: 'Accepted by owner', dispositionedBy: 'alice', dispositionedAt: '2026-01-01T00:00:00Z', dispositionStale: true }
    expect(buildExposureDetail(decided).disposition).toEqual({ kindLabel: 'Risk Accepted', reason: 'Accepted by owner', by: 'alice', at: '2026-01-01T00:00:00Z', stale: true })
  })

  it('keeps the severity and the source the row already has', () => {
    expect(buildExposureDetail({ ...full, band: 'critical', provenance: 'SYSTEM' })).toMatchObject({ band: 'critical', provenance: 'SYSTEM' })
  })
})
