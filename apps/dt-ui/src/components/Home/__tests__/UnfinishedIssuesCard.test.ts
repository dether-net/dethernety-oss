// @vitest-environment happy-dom
/** The home page's issues: only the unfinished ones, the stale line, and what it says when there is nothing to show. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import type { IssueRecord } from '@dethernety/dt-core'
import { issue } from '@/utils/issues/__tests__/issueFixtures'

const store = reactive({ issues: [] as IssueRecord[], listState: 'ready', fetchAll: vi.fn() })
vi.mock('@/stores/issuesStore', () => ({ useIssuesStore: () => store }))

import UnfinishedIssuesCard from '../UnfinishedIssuesCard.vue'

const pass = { template: '<div><slot /></div>' }
const stubs = {
  HomeCard: { props: ['title'], template: '<section><h2>{{ title }}</h2><slot /></section>' },
  StateBlock: { props: ['title'], template: '<div class="state">{{ title }}<slot /></div>' },
  'v-skeleton-loader': { template: '<div class="skeleton" />' },
  'v-btn': { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
  'v-chip': { template: '<span><slot /></span>' },
  'v-list': pass,
  'v-list-item': { template: '<div><slot /><slot name="append" /></div>' },
  'v-list-item-title': pass,
}
const open = () => mount(UnfinishedIssuesCard, { global: { stubs } })
const shown = (w: ReturnType<typeof open>) => w.findAll('[data-issue]').map((i) => i.attributes('data-issue'))

enableAutoUnmount(afterEach)
beforeEach(() => {
  store.issues = []
  store.listState = 'ready'
  store.fetchAll.mockReset()
})

it('counts and lists the unfinished issues, most severe first, and leaves the closed ones out', () => {
  const now = new Date().toISOString()
  store.issues = [
    issue({ id: 'low', severity: 'low', updatedAt: now }),
    issue({ id: 'closed', severity: 'critical', status: 'closed', updatedAt: now }),
    issue({ id: 'high', severity: 'high', updatedAt: now }),
    issue({ id: 'none', updatedAt: now }),
  ]
  const w = open()
  expect(w.find('h2').text()).toBe('Unfinished issues')
  expect(w.findAll('.home-issues-severity').map((c) => c.text())).toEqual(['1 High', '1 Low'])
  expect(w.text()).toContain('1 not rated')
  expect(shown(w)).toEqual(['high', 'low', 'none'])
  expect(w.find('.home-issues-stale').exists()).toBe(false)
})

it('names those with no change in 30 days, and lists them on request', async () => {
  store.issues = [issue({ id: 'old', updatedAt: '2020-01-01T00:00:00.000Z' })]
  const w = open()
  const stale = w.find('.home-issues-stale')
  expect(stale.text()).toBe('1 with no change in 30 days')
  await stale.trigger('click')
  expect(shown(w)).toEqual(['old', 'old'])
})

it('offers Retry when the issues could not be read', async () => {
  store.listState = 'failed'
  await open().find('.home-issues-retry').trigger('click')
  expect(store.fetchAll).toHaveBeenCalledTimes(1)
})

it('says when there are none, and does not while they are being read', async () => {
  store.listState = 'loading'
  const w = open()
  expect(w.find('.skeleton').exists()).toBe(true)
  expect(w.text()).not.toContain('No unfinished issues.')
  store.listState = 'ready'
  await flushPromises()
  expect(w.find('.state').text()).toContain('No unfinished issues.')
})
