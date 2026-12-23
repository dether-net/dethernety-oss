// @vitest-environment happy-dom
/**
 * The Risks page's filter bar: the search, the toggle chips with their counts and their pressed state, the matrix
 * cell's chip, and Clear only while it has something to do.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import FilterMultiSelect from '@/components/ListPage/FilterMultiSelect.vue'
import RiskFilterBar from '../RiskFilterBar.vue'
import { DEFAULT_RISK_FILTERS, type RiskFilters } from '@/utils/riskRegister/riskFilters'

const stubs = {
  'v-tooltip': { template: '<span><slot name="activator" :props="{}" /></span>' },
  'v-btn': { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
  'v-autocomplete': true,
  'v-select': true,
  'v-icon': true,
}

enableAutoUnmount(afterEach)

const mountBar = (props: Partial<{ filters: RiskFilters; clearShown: boolean; clearLabel: string }> = {}) =>
  mount(RiskFilterBar, {
    props: {
      filters: { ...DEFAULT_RISK_FILTERS },
      groupBy: 'model',
      modelIds: [],
      models: [],
      owners: [],
      loading: false,
      counts: { assessed: 4, unassessed: 3, overdue: 2 },
      ...props,
    },
    global: { stubs },
  })
const lastFilters = (w: ReturnType<typeof mountBar>) => w.emitted('update:filters')!.at(-1)![0] as RiskFilters

describe('RiskFilterBar', () => {
  it('searches as you type, and Esc clears the search', async () => {
    const w = mountBar()
    const input = w.find('input[type="search"]')
    expect(input.attributes('aria-label')).toBe('Search ref, statement, owner, model')
    await input.setValue('payment')
    expect(lastFilters(w).search).toBe('payment')
    await w.setProps({ filters: { ...DEFAULT_RISK_FILTERS, search: 'payment' } })
    await input.trigger('keydown', { key: 'Escape' })
    expect(lastFilters(w).search).toBe('')
  })

  it('sizes the search to its whole placeholder', () => {
    const input = mountBar().find('input[type="search"]').element as HTMLInputElement
    expect(input.style.getPropertyValue('--search-chars')).toBe(String(input.placeholder.length))
  })

  it('counts on each chip, and presses one filter value at a time', async () => {
    const w = mountBar()
    const unassessed = w.find('.risk-chip-unassessed')
    expect(unassessed.text()).toBe('Unassessed · 3')
    expect(w.find('.risk-chip-assessed').text()).toBe('Assessed · 4')
    expect(w.find('.risk-chip-overdue').text()).toBe('Overdue · 2')
    expect(unassessed.attributes('aria-pressed')).toBe('false')
    await unassessed.trigger('click')
    expect(lastFilters(w).assessment).toBe('unassessed')
    await w.setProps({ filters: { ...DEFAULT_RISK_FILTERS, assessment: 'unassessed' } })
    expect(unassessed.attributes('aria-pressed')).toBe('true')
    await w.find('.risk-chip-assessed').trigger('click')
    expect(lastFilters(w).assessment).toBe('assessed')
    await unassessed.trigger('click')
    expect(lastFilters(w).assessment).toBe('all')
    await w.find('.risk-chip-overdue').trigger('click')
    expect(lastFilters(w).overdueOnly).toBe(true)
  })

  it('shows the matrix cell as a pressed chip that clears it', async () => {
    const w = mountBar({ filters: { ...DEFAULT_RISK_FILTERS, cell: 'LIKELY|HIGH' } })
    const chip = w.find('.risk-cell-chip')
    expect(chip.text()).toBe('Likely\u00a0· High')
    expect(chip.attributes('aria-pressed')).toBe('true')
    expect(chip.attributes('aria-label')).toBe('Clear the matrix cell filter, Likelihood Likely · Impact High')
    await chip.trigger('click')
    expect(lastFilters(w).cell).toBeNull()
  })

  it('offers Clear only when the page says it has something to do', async () => {
    expect(mountBar().find('.risk-filter-clear').exists()).toBe(false)
    const w = mountBar({ clearShown: true, clearLabel: 'Show all' })
    expect(w.find('.risk-filter-clear').text()).toBe('Show all')
    await w.find('.risk-filter-clear').trigger('click')
    expect(w.emitted('clear')).toHaveLength(1)
  })

  it('sets the status and the grouping from their segmented controls', async () => {
    const w = mountBar()
    const status = w.find('.risk-filter-status')
    expect(status.attributes('aria-label')).toBe('Status')
    await status.findAll('button').find((b) => b.text() === 'Closed')!.trigger('click')
    expect(lastFilters(w).status).toBe('closed')
    await w.find('.risk-group-by').findAll('button').find((b) => b.text() === 'Cell')!.trigger('click')
    expect(w.emitted('update:groupBy')).toEqual([['cell']])
  })

  it('sets each select\'s own filter, and lets only the models be typed into', async () => {
    const w = mountBar()
    const [model, treatment, owner] = w.findAllComponents(FilterMultiSelect)
    expect([model, treatment, owner].map((s) => s.props('label'))).toEqual(['Model', 'Treatment', 'Owner'])
    expect([model, treatment, owner].map((s) => s.props('searchable'))).toEqual([true, false, false])
    model.vm.$emit('update:modelValue', ['m1'])
    expect(w.emitted('update:modelIds')).toEqual([[['m1']]])
    treatment.vm.$emit('update:modelValue', ['accept'])
    expect(lastFilters(w)).toEqual({ ...DEFAULT_RISK_FILTERS, treatments: ['accept'] })
    owner.vm.$emit('update:modelValue', ['Ann'])
    expect(lastFilters(w)).toEqual({ ...DEFAULT_RISK_FILTERS, owners: ['Ann'] })
  })
})
