// @vitest-environment happy-dom
/** The issues linked to a risk: their status in words, unfinished ones first, and Add issue on the risk. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { issue, link } from '@/utils/issues/__tests__/issueFixtures'
import { allFixture } from '@/utils/riskRegister/__tests__/riskFixtures'

const dt = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@dethernety/dt-core', async (original) => ({
  ...(await original<typeof import('@dethernety/dt-core')>()),
  DtIssues: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import RiskIssues from '../RiskIssues.vue'
import { useIssueEditorStore } from '@/stores/issueEditorStore'

const row = { ...allFixture().risks[0]!, riskId: 'r-1', modelId: 'm-1', eventText: 'Orders leak' }
const stubs = {
  'v-btn': { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
  'v-tooltip': true,
  RouterLink: { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' },
}
const open = async () => {
  const w = mount(RiskIssues, { props: { row }, global: { stubs } })
  await flushPromises()
  return w
}
const onRisk = link({ kind: 'risk', targetId: 'r-1', parentKind: null, parentId: null, parentName: null })
const answer = (...issues: ReturnType<typeof issue>[]) => ({ issues, truncated: false, limit: 2000 })

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
})

it('lists the issues linked to the risk only, unfinished ones first, each opening on the Issues page', async () => {
  dt.list.mockResolvedValue(answer(
    issue({ id: 'done', status: 'closed', closeReason: 'fixed', links: [onRisk], updatedAt: '2026-12-20T00:00:00.000Z' }),
    issue({ id: 'open', name: 'Encrypt orders', severity: 'high', links: [onRisk] }),
    issue({ id: 'other', links: [link()] }),
  ))
  const w = await open()
  expect(w.findAll('.risk-issue').map((i) => i.attributes('data-issue'))).toEqual(['open', 'done'])
  const first = w.find('.risk-issue')
  expect(first.text()).toMatch(/^Encrypt orders\s*Open · High$/)
  expect(JSON.parse(first.find('a').attributes('data-to')!)).toEqual({ path: '/issues', query: { issue: 'open' } })
  expect(w.findAll('.risk-issue')[1]!.text()).toMatch(/Closed.* · Not rated$/)
})

it('says there are none, and raises one on the risk', async () => {
  dt.list.mockResolvedValue(answer())
  const w = await open()
  expect(w.find('.risk-issues-none').text()).toBe('No issues linked to this risk.')
  await w.find('.risk-issues-add button').trigger('click')
  expect(useIssueEditorStore().args).toEqual({
    mode: 'add',
    subject: { finding: null, element: { id: 'r-1', name: 'Orders leak' }, modelId: 'm-1', place: 'risk' },
  })
})

it('says beside "none" that the list was cut, as one may be among those not read', async () => {
  dt.list.mockResolvedValue({ ...answer(issue({ id: 'other', links: [link()] })), truncated: true })
  const w = await open()
  expect(w.find('.risk-issues-none').exists()).toBe(true)
  expect(w.find('.risk-issues-truncated').text()).toContain('Only 1 issues are listed; there are more.')
})

it('says the issues could not be read, and reads them again on request', async () => {
  dt.list.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'NETWORK' })).mockResolvedValue(answer(issue({ links: [onRisk] })))
  const w = await open()
  expect(w.find('.risk-issues-none').exists()).toBe(false)
  await w.find('.risk-issues-failed button').trigger('click')
  await flushPromises()
  expect(w.findAll('.risk-issue')).toHaveLength(1)
})
