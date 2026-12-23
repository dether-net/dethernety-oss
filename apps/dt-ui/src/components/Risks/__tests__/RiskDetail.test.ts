// @vitest-environment happy-dom
/**
 * An expanded risk: its fields (status included, days formatted), and one read of its model's register however many
 * rows of that model are open at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createVuetify } from 'vuetify'
import { allFixture, readFixture } from '@/utils/riskRegister/__tests__/riskFixtures'

const dt = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@dethernety/dt-core', async (original) => ({
  ...(await original<typeof import('@dethernety/dt-core')>()),
  DtRiskRegister: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { useAuthStore } from '@/stores/authStore'
import RiskDetail from '../RiskDetail.vue'

const stubs = {
  'v-btn': { template: '<button><slot /></button>' },
  'v-chip': { template: '<span><slot /></span>' },
  'v-spacer': true,
  RiskEvidenceList: true,
  RiskIssues: true,
}
const vuetify = createVuetify()

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  dt.read.mockReturnValue(new Promise(() => {}))
})

const mountDetail = (row = allFixture().risks[0]!) =>
  mount(RiskDetail, { props: { row, installedModules: null }, global: { plugins: [vuetify], stubs } })

describe('RiskDetail', () => {
  it('reads a model once for several of its rows open at once', async () => {
    const [a, b] = allFixture().risks
    mountDetail(a)
    mountDetail(b)
    await flushPromises()
    expect(dt.read).toHaveBeenCalledTimes(1)
  })

  it('shows the status, and the review and due days formatted', async () => {
    dt.read.mockResolvedValue(readFixture())
    const row = { ...allFixture().risks[0]!, status: 'closed' as const, reviewBy: '2027-03-04', treatmentDue: '2027-05-06' }
    const w = mountDetail(row)
    await flushPromises()
    const pairs = Object.fromEntries(
      w.findAll('.risk-fields dt').map((dt) => [dt.text(), (dt.element.nextElementSibling as HTMLElement).textContent!.trim()]),
    )
    expect(pairs.Model).toBe('Shop')
    expect(pairs.Status).toBe('Closed')
    expect(pairs['Review by']).toMatch(/\S/)
    expect(pairs['Review by']).not.toBe('2027-03-04')
    expect(pairs['Treatment due']).not.toBe('2027-05-06')
  })

  it('says who wrote the risk and who changed it last, in one line', () => {
    const w = mountDetail()
    const text = w.find('.risk-provenance').text()
    expect(text).toMatch(/^Treatment decided by user-a on .+\s*By user-a on .+ · last changed by user-a on .+$/)
    expect(w.text()).not.toContain('as written by')
  })

  it('names the signed-in user "you", anyone else by the start of their id, the whole ids in the title', () => {
    const me = 'f304c8f2-f0b1-4c39-9a2e-5d1b7e0c6a11'
    const other = '7a1b2c3d-0000-4000-8000-000000000001'
    useAuthStore().setUser({ id: me, email: 'me@example.test', name: 'Me' })
    const w = mountDetail({ ...allFixture().risks[0]!, treatmentSetBy: me, createdBy: me, updatedBy: other })
    const foot = w.find('.risk-treatment-foot')
    expect(foot.text()).toMatch(/^Treatment decided by you on /)
    expect(foot.attributes('title')).toBeUndefined()
    const authors = w.find('.risk-authors')
    expect(authors.text()).toMatch(/^By you on .+ · last changed by 7a1b2c3d… on .+$/)
    expect(authors.attributes('title')).toBe(other)
  })

  it('offers Open model only while no evidence opens an element', async () => {
    // r-1 holds platform evidence: until it is read, its summary says so.
    const w = mountDetail()
    expect(w.find('.risk-open-model').exists()).toBe(false)
    // r-4 holds none.
    const none = { ...allFixture().risks[3]!, evidenceSummary: { total: 0, bySource: {}, unknownSource: 0, live: { present: 0, gone: 0, dispositioned: 0 } } }
    expect(mountDetail(none).find('.risk-open-model').text()).toBe('Open model')
    // Once read, evidence whose element is gone opens nothing.
    dt.read.mockResolvedValue(
      readFixture().map((r) => ({ ...r, evidence: r.evidence.map((e) => ({ ...e, live: e.live ? { ...e.live, state: 'gone' } : e.live })) })),
    )
    setActivePinia(createPinia())
    const gone = mountDetail()
    await flushPromises()
    expect(gone.find('.risk-open-model').exists()).toBe(true)
  })

  it('heads the evidence and the issues as sections of their own, with Try again when the evidence cannot be read', async () => {
    dt.read.mockRejectedValue(Object.assign(new Error('x'), { code: 'NETWORK' }))
    const w = mountDetail()
    await flushPromises()
    expect(w.findAll('.risk-section-band').map((band) => band.text())).toEqual(['Evidence', 'Issues'])
    expect(w.findComponent({ name: 'RiskIssues' }).props('row')).toEqual(allFixture().risks[0]!)
    expect(w.find('.risk-evidence-failed').text()).toContain("Couldn't load the evidence.")
    expect(w.find('.risk-evidence-failed button').text()).toBe('Try again')
    // No evidence row can open an element now, so Open model stands in, though r-1's summary counts platform evidence.
    expect(w.find('.risk-open-model').exists()).toBe(true)
  })
})
