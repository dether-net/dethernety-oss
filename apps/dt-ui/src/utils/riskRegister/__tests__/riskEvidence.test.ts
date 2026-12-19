import { describe, expect, it } from 'vitest'
import {
  evidenceElementLink,
  evidenceView,
  moduleValues,
  nativeElementKey,
  nativeExposureKey,
  nativeKeyElementId,
  orderLinkTargets,
  risksOnElement,
  type EvidenceViewContext,
} from '../riskEvidence'
import { readFixture } from './riskFixtures'

const rows = readFixture()
const ctx = (installed: string[] | null = ['example-judge']): EvidenceViewContext => ({
  day: (iso) => (iso ? iso.slice(0, 10) : '?'),
  kindLabel: (kind) => ({ FALSE_POSITIVE: 'False Positive', AFFIRMED: 'Affirmed' })[kind] ?? '',
  installedModules: installed ? new Set(installed) : null,
})
const evidence = (riskId: string, key: string) => rows.find((r) => r.riskId === riskId)!.evidence.find((e) => e.evidenceKey === key)!

describe('native keys', () => {
  it('builds and reads them', () => {
    expect(nativeElementKey('c-1')).toBe('element:c-1')
    expect(nativeExposureKey('c-1', 'x-1')).toBe('exposure:c-1:x-1')
    expect(nativeKeyElementId('exposure:c-1:x-1')).toBe('c-1')
    expect(nativeKeyElementId('element:c-1')).toBe('c-1')
    expect(nativeKeyElementId('ex:c-1:q')).toBeNull()
  })
})

describe('evidenceView — who', () => {
  const SUB = 'f304c8f2-f0b1-4c39-9a2e-5d1b7e0c6a11'
  const row = { ...evidence('r-1', 'exposure:c-1:x-1'), linkedBy: SUB }
  const affirmedBy = (by: string) => ({ ...row, live: { ...row.live!, disposition: { ...row.live!.disposition!, by } } })

  it('names the signed-in user "you"', () => {
    const view = evidenceView(affirmedBy(SUB), { ...ctx(), me: SUB })
    expect(view.provenance).toBe('linked by you on 2026-11-01')
    expect(view.liveLine).toBe('present · affirmed by you on 2026-11-05')
    expect(view.provenanceTitle).toBeNull()
    expect(view.liveTitle).toBeNull()
  })

  it('names another user by the start of their id, the whole id in the title', () => {
    const view = evidenceView(affirmedBy(SUB), { ...ctx(), me: 'someone-else' })
    expect(view.provenance).toBe('linked by f304c8f2… on 2026-11-01')
    expect(view.provenanceTitle).toBe(SUB)
    expect(view.liveLine).toBe('present · affirmed by f304c8f2… on 2026-11-05')
    expect(view.liveTitle).toBe(SUB)
  })
})

describe('evidenceView — native rows', () => {
  it('says where an element is', () => {
    expect(evidenceView(evidence('r-1', 'element:c-1'), ctx()).liveLine).toBe('in the model')
    expect(evidenceView(evidence('r-2', 'element:c-2'), ctx()).liveLine).toBe('no longer in the model')
  })

  it('says affirmed, dispositioned and gone for exposures, with the frozen score', () => {
    const affirmed = evidenceView(evidence('r-1', 'exposure:c-1:x-1'), ctx(), 'm-1')
    expect(affirmed.liveLine).toBe('present · affirmed by user-c on 2026-11-05')
    expect(affirmed.scoreLine).toBe('Exposure score (CVSS-like) at link, 2026-11-01: 7.5')
    expect(affirmed).toMatchObject({ elementId: 'c-1', tab: 'exposures' })
    expect(evidenceView(evidence('r-2', 'exposure:c-1:x-3'), ctx()).liveLine).toBe('marked False Positive by user-c on 2026-11-06')
    const gone = evidenceView(evidence('r-2', 'exposure:c-2:x-2'), ctx())
    expect(gone.liveLine).toBe('no longer on the element')
    expect(gone.scoreLine).toBeNull()
    expect(gone.elementId).toBeNull()
    // The element deleted while its exposure survives: the platform reads it gone, and so does the page.
    const elementGone = evidenceView({ ...evidence('r-2', 'exposure:c-2:x-2'), anchorIds: ['x-2'] }, ctx(), 'm-1')
    expect(elementGone.liveLine).toBe('no longer on the element')
    expect(elementGone).toMatchObject({ elementId: null, tab: null })
  })

  it('says present for an exposure with no disposition, and nothing without a live state', () => {
    const row = { ...evidence('r-1', 'exposure:c-1:x-1'), live: { state: 'present' as const, disposition: null } }
    expect(evidenceView(row, ctx()).liveLine).toBe('present')
    const { live: _live, ...older } = evidence('r-1', 'element:c-1')
    expect(evidenceView({ ...older, anchorIds: [] }, ctx()).liveLine).toBeNull()
  })

  it('opens the model only for an exposure on the model', () => {
    const row = { ...evidence('r-1', 'exposure:c-1:x-1'), evidenceKey: 'exposure:m-1:x-9' }
    expect(evidenceView(row, ctx(), 'm-1').elementId).toBeNull()
  })
})

describe('evidenceElementLink', () => {
  it('opens an element or an exposure while it is there, and nothing else', () => {
    expect(evidenceElementLink(evidence('r-1', 'element:c-1'), 'm-1')).toEqual({ elementId: 'c-1', tab: 'general' })
    expect(evidenceElementLink(evidence('r-1', 'exposure:c-1:x-1'), 'm-1')).toEqual({ elementId: 'c-1', tab: 'exposures' })
    // Gone from the model, on the model itself, or judged by a module: no element to open.
    expect(evidenceElementLink(evidence('r-2', 'element:c-2'), 'm-1')).toBeNull()
    expect(evidenceElementLink({ ...evidence('r-1', 'element:c-1'), evidenceKey: 'element:m-1' }, 'm-1')).toBeNull()
    expect(evidenceElementLink(evidence('r-1', 'ex:c-1:q'), 'm-1')).toBeNull()
  })
})

describe('evidenceView — module rows', () => {
  it('shows the source, the values at link and where it is judged', () => {
    const view = evidenceView(evidence('r-1', 'ex:c-1:q'), ctx())
    expect(view.native).toBe(false)
    expect(view.sourceLine).toBe('Source: example-judge')
    expect(view.values).toEqual(['Count at link: 3 (at link, 2026-11-01)', 'Severity at link: high (at link, 2026-11-01)'])
    expect(view.judgedLine).toBe('Judged by example-judge; open it there.')
    expect(view.elementId).toBeNull()
  })

  it('says when the module is not installed, and renders an unknown source', () => {
    expect(evidenceView(evidence('r-1', 'ex:c-1:q'), ctx([])).judgedLine).toBe("Judged by example-judge, which isn't installed here.")
    const unknown = evidenceView(evidence('r-3', 'ex:legacy'), ctx())
    expect(unknown.sourceLine).toBe('Unknown source')
    expect(unknown.title).toBe('ex:legacy')
    expect(unknown.provenance).toBe('linked by someone on an unknown day')
  })

  it('keeps platform fields out of the module values', () => {
    expect(moduleValues(evidence('r-1', 'exposure:c-1:x-1'))).toEqual([])
    expect(moduleValues(evidence('r-1', 'ex:c-1:q')).map((v) => v.key)).toEqual(['countAtLink', 'severityAtLink'])
  })
})

describe('risks on an element', () => {
  it('matches native keys and anchors', () => {
    expect(risksOnElement(rows, 'c-1').map((r) => r.riskId)).toEqual(['r-1', 'r-2'])
    expect(risksOnElement(rows, 'c-2').map((r) => r.riskId)).toEqual(['r-2'])
    expect(risksOnElement(rows, 'c-9')).toEqual([])
  })

  it('orders link targets: on this element first, then newest first', () => {
    const order = orderLinkTargets(rows, 'c-2').map((t) => [t.risk.riskId, t.onElement])
    expect(order).toEqual([['r-2', true], ['r-4', false], ['r-3', false], ['r-1', false]])
  })
})
