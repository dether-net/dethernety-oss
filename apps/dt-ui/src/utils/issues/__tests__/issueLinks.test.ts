import { describe, expect, it, vi } from 'vitest'
import { linkDestination, linkView, linksSummary, orderedLinks } from '../issueLinks'
import { ME, OTHER, accepted, link } from './issueFixtures'

vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({ user: null }) }))

const ctx = { day: (iso: string | null | undefined) => (iso ?? '').slice(0, 10), me: ME }
const view = (over: Parameters<typeof link>[0]) => linkView(link(over), ctx)

describe('the links summary', () => {
  it('gives the count of each kind with its reasons', () => {
    const risk = link({ kind: 'risk', targetId: 'r-1', state: 'open', treatment: 'mitigate' })
    expect(linksSummary([risk, link(), link({ targetId: 'x-2', state: 'gone' }), accepted('x-3')])).toEqual([
      '3 exposures (1 gone, 1 accepted)',
      '1 risk (open)',
    ])
  })

  it('leaves out the count when one reason holds for all, and the brackets when there is none', () => {
    expect(linksSummary([link({ state: 'gone' }), link({ targetId: 'x-2', state: 'gone' })])).toEqual(['2 exposures (gone)'])
    expect(linksSummary([link(), link({ kind: 'data_flow', targetId: 'f-1' })])).toEqual(['1 exposure', '1 data flow'])
  })

  it('says a judgement that is outdated needs review, not what it was', () => {
    expect(linksSummary([accepted('x-1', { needsReview: true })])).toEqual(['1 exposure (needs review)'])
    const affirmed = link({ dispositionKind: 'AFFIRMED', needsReview: true })
    const superseded = link({ targetId: 'x-2', state: 'superseded', dispositionKind: 'SUPERSEDED', needsReview: true })
    expect(linksSummary([affirmed, superseded, link({ targetId: 'x-3' })])).toEqual(['3 exposures (2 need review)'])
  })
})

describe('the order of an issue\'s links', () => {
  const settled = accepted('settled')
  const outdated = accepted('outdated', { needsReview: true })
  const order = (status: 'open' | 'closed') =>
    orderedLinks({ status, links: [settled, link({ targetId: 'live' }), outdated] }).map((l) => l.targetId)

  it('starts with those that need review, and on a closed issue with the exposures still live', () => {
    expect(order('open')).toEqual(['outdated', 'settled', 'live'])
    expect(order('closed')).toEqual(['live', 'outdated', 'settled'])
  })
})

describe('a link\'s lines', () => {
  it('names what it is and what it hangs off, its state, and who linked it', () => {
    expect(view({})).toMatchObject({
      kindLine: 'Exposure on Web server',
      stateLine: 'Present',
      provenance: 'linked by you on 2026-12-01',
    })
  })

  it('never calls a gone exposure fixed', () => {
    expect(view({ state: 'gone' }).stateLine).toBe('Gone. That does not mean it is fixed.')
    expect(view({ kind: 'component', state: 'gone', parentName: null })).toMatchObject({ kindLine: 'Component', stateLine: 'Gone' })
  })

  it('says who judged an exposure, and when that needs review', () => {
    const line = linkView(accepted('x-1', { needsReview: true }), ctx)
    expect(line.stateLine).toBe('Risk Accepted · by user-oth… on 2026-12-02 · needs review')
    expect(line.title).toBe(OTHER)
    const affirmed = view({ dispositionKind: 'AFFIRMED', dispositionedBy: ME, dispositionedAt: '2026-12-03T00:00:00Z' })
    expect(affirmed.stateLine).toBe('Present · affirmed by you on 2026-12-03')
    expect(view({ state: 'superseded' }).stateLine).toBe("Superseded by a user's copy")
  })

  it('gives a risk\'s status with its treatment', () => {
    expect(view({ kind: 'risk', state: 'open', treatment: 'mitigate' }).stateLine).toBe('Open · Mitigate')
  })
})

describe('where a link opens', () => {
  it.each([
    ['an exposure on its element', link(), '/dataflow', { id: 'm-1', element: 'c-1', tab: 'exposures' }],
    ['an exposure of the model itself', link({ parentKind: 'model', parentId: 'm-1' }), '/dataflow', { id: 'm-1' }],
    ['an element', link({ kind: 'component', targetId: 'c-1' }), '/dataflow', { id: 'm-1', element: 'c-1' }],
    ['a model', link({ kind: 'model', targetId: 'm-1' }), '/dataflow', { id: 'm-1' }],
    ['an analysis, without a model too', link({ kind: 'analysis', targetId: 'a-1', modelIds: [] }), '/analysisresults', { id: 'a-1' }],
    ['a risk', link({ kind: 'risk', targetId: 'r-1', state: 'closed' }), '/risks', { model: 'm-1', risk: 'r-1' }],
  ])('opens %s', (_, target, path, query) => {
    expect(linkDestination(target)?.to).toEqual({ path, query })
  })

  it('opens nothing for a target that is gone or lives in no model', () => {
    expect(linkDestination(link({ state: 'gone' }))).toBeNull()
    expect(linkDestination(link({ kind: 'analysis', state: 'gone' }))).toBeNull()
    expect(linkDestination(link({ kind: 'control', modelIds: [] }))).toBeNull()
  })
})
