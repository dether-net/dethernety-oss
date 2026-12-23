// @vitest-environment happy-dom
/** The Issues page's filter bar: what each control asks for, and the chip that is about unfinished issues only. */
import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { DEFAULT_ISSUE_FILTERS, type IssueFilters } from '@/utils/issues/issueFilters'
import IssueFilterBar from '../IssueFilterBar.vue'
import { vuetifyStubs } from './issueStubs'

enableAutoUnmount(afterEach)

const bar = (filters: Partial<IssueFilters> = {}, clearShown = false) =>
  mount(IssueFilterBar, {
    props: {
      filters: { ...DEFAULT_ISSUE_FILTERS, ...filters },
      groupBy: 'none',
      items: { models: [], classes: [], owners: [] },
      counts: { severities: { critical: 1, high: 2, medium: 0, low: 0, none: 4 }, overdue: 3, noLiveExposure: 5 },
      loading: false,
      clearLabel: 'Clear filters',
      clearShown,
    },
    global: {
      stubs: {
        ...vuetifyStubs,
        SegmentedControl: { name: 'SegmentedControl', props: ['label', 'modelValue', 'options'], emits: ['update:modelValue'], template: '<div />' },
        FilterMultiSelect: { name: 'FilterMultiSelect', props: ['label', 'items', 'modelValue'], emits: ['update:modelValue'], template: '<div />' },
      },
    },
  })
type W = ReturnType<typeof bar>
const byLabel = (w: W, name: string, label: string) => w.findAllComponents({ name }).find((c) => c.props('label') === label)!

describe('the Issues filter bar', () => {
  it('offers the severities with their counts, not rated included', () => {
    expect(byLabel(bar(), 'FilterMultiSelect', 'Severity').props('items').map((i: { title: string }) => i.title)).toEqual([
      'Critical · 1', 'High · 2', 'Medium · 0', 'Low · 0', 'Not rated · 4',
    ])
  })

  it('changes one filter and keeps the others', async () => {
    const w = bar({ owners: ['Ann'] })
    expect(w.find('.issue-chip-overdue').text()).toBe('Overdue · 3')
    await w.find('.issue-chip-overdue').trigger('click')
    expect(w.emitted('update:filters')).toEqual([[{ ...DEFAULT_ISSUE_FILTERS, owners: ['Ann'], due: ['overdue'] }]])
  })

  it('turns the filters about unfinished issues off while only closed ones are listed', () => {
    const w = bar({ noLiveExposure: true, due: ['week'] })
    byLabel(w, 'SegmentedControl', 'Status').vm.$emit('update:modelValue', 'closed')
    expect(w.emitted('update:filters')![0]).toEqual([{ ...DEFAULT_ISSUE_FILTERS, status: 'closed', noLiveExposure: false }])
    expect(w.find('.issue-chip-no-live').attributes('disabled')).toBeUndefined()
    expect(bar({ status: 'closed' }).find('.issue-chip-no-live').attributes('disabled')).toBeDefined()
  })

  it('names what the side panel filters by, and lets go of it', async () => {
    expect(bar({ due: ['overdue'] }).find('.issue-chip-due').exists()).toBe(false)
    const w = bar({ statuses: ['on_hold', 'open'], due: ['week', 'overdue'] })
    expect(w.find('.issue-chip-status').text()).toBe('Status: Open, On hold')
    expect(w.find('.issue-chip-due').text()).toBe('Due: Overdue, Next 7 days')
    await w.find('.issue-chip-due').trigger('click')
    expect(w.emitted('update:filters')![0]).toEqual([{ ...DEFAULT_ISSUE_FILTERS, statuses: ['on_hold', 'open'] }])
  })

  it('moves the focus of a chip that goes to the last one left', async () => {
    const w = bar({ statuses: ['open'] })
    document.body.append(w.element)
    const chip = w.find('.issue-chip-status')
    ;(chip.element as HTMLElement).focus()
    const pressed = chip.trigger('click')
    await w.setProps({ filters: { ...DEFAULT_ISSUE_FILTERS } })
    await pressed
    expect(w.find('.issue-chip-status').exists()).toBe(false)
    expect(document.activeElement).toBe(w.find('.issue-chip-no-live').element)
  })

  it('shows Clear only when there is something to clear, and asks for refresh and a new issue', async () => {
    expect(bar().find('.issue-filter-clear').exists()).toBe(false)
    const w = bar({}, true)
    await w.find('.issue-filter-clear').trigger('click')
    await w.find('.issue-refresh').trigger('click')
    await w.find('.issue-new').trigger('click')
    expect(w.emitted()).toMatchObject({ 'clear': [[]], 'refresh': [[]], 'new-issue': [[]] })
  })
})
