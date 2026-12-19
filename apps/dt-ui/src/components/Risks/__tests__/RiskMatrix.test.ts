// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import RiskMatrix from '../RiskMatrix.vue'

const stubs = {
  'v-tooltip': { props: ['text'], template: '<span class="tip" :data-text="text"><slot name="activator" :props="{}" /></span>' },
  'v-btn': { props: ['color'], emits: ['click'], template: '<button :data-color="color" @click="$emit(\'click\')"><slot /></button>' },
}

const rows = [
  { assessedLikelihood: 'LIKELY' as const, assessedImpact: 'HIGH' as const, status: 'open' },
  { assessedLikelihood: 'LIKELY' as const, assessedImpact: 'HIGH' as const, status: 'open' },
  { assessedLikelihood: 'RARE' as const, assessedImpact: 'LOW' as const, status: 'open' },
  { assessedLikelihood: 'RARE' as const, assessedImpact: null, status: 'open' },
  { assessedLikelihood: null, assessedImpact: null, status: 'open' },
  { assessedLikelihood: 'POSSIBLE' as const, assessedImpact: 'LOW' as const, status: 'closed' },
]

enableAutoUnmount(afterEach)

/** Mounted as the page mounts it: `v-model:open`, the page holding the state. */
const mountMatrix = (props: Partial<{ rows: typeof rows; includeClosed: boolean; selectedCell: string | null }> = {}) => {
  const w = mount(RiskMatrix, {
    attachTo: document.body,
    props: {
      rows,
      includeClosed: false,
      selectedCell: null,
      open: true,
      'onUpdate:open': (open: boolean) => w.setProps({ open }),
      ...props,
    },
    global: { stubs },
  })
  return w
}

describe('RiskMatrix', () => {
  it('shows counts in their cells and leaves empty ones blank, without colour', () => {
    const w = mountMatrix()
    expect(w.find('[data-cell="LIKELY|HIGH"]').text()).toBe('2')
    expect(w.find('[data-cell="RARE|LOW"]').text()).toBe('1')
    expect(w.find('[data-cell="POSSIBLE|LOW"]').exists()).toBe(false)
    const empty = w.findAll('.risk-cell-empty')
    expect(empty.length).toBe(16 - 2)
    // No glyph stands in for an empty cell.
    for (const cell of empty) expect(cell.text()).toBe('')
    expect(w.html()).not.toMatch(/background-color|bg-/)
  })

  it('borders only the grid cells: the last cell of every row is a side cell', () => {
    const w = mountMatrix()
    for (const tr of w.findAll('tbody tr')) expect(tr.findAll('td').at(-1)!.classes()).toContain('risk-side')
  })

  it('labels the axes, without a combined corner header', () => {
    const w = mountMatrix()
    const axes = w.findAll('.risk-axis').map((th) => th.text())
    expect(axes).toEqual(['Impact', 'Likelihood'])
    expect(w.html()).not.toContain('\\')
  })

  it('says what a side count means, in its title and in words', () => {
    const w = mountMatrix()
    const side = w.find('[title^="1 risk rated likelihood Rare"]')
    expect(side.exists()).toBe(true)
    expect(side.text()).toContain('+1')
    expect(side.find('.d-sr-only').text()).toBe('1 risk rated likelihood Rare, impact not assessed')
  })

  it('writes one line under the grid, and the ordinal note behind the information button', () => {
    const w = mountMatrix()
    expect(w.find('.risk-count-line').text()).toBe('3 placed · 2 unassessed · open risks only')
    expect(w.findAll('.tip').find((t) => t.find('.risk-matrix-about').exists())!.attributes('data-text')).toContain('not a single risk score')
    // Not the app's default button colour (secondary): the band's medium emphasis.
    expect(w.find('button.risk-matrix-about').attributes('data-color')).toBe('medium-emphasis')
    expect(mountMatrix({ includeClosed: true }).find('.risk-count-line').text()).toBe('4 placed · 2 unassessed · closed risks included')
  })

  it('collapses to a rail from its band and back, focus on the button that undoes it', async () => {
    const w = mountMatrix()
    const hide = w.find('button.risk-matrix-collapse')
    expect(hide.attributes('aria-label')).toBe('Hide the risk matrix')
    expect(hide.attributes('aria-expanded')).toBe('true')
    expect(w.find('.risk-band-title').text()).toBe('Risk matrix')
    await hide.trigger('click')
    await flushPromises()
    expect(w.emitted('update:open')).toEqual([[false]])
    // The grid is gone: the rail's one button brings it back, and holds the focus.
    expect(w.find('.risk-grid').exists()).toBe(false)
    const show = w.find('button.risk-rail-toggle')
    expect(show.attributes('aria-label')).toBe('Show the risk matrix')
    expect(show.attributes('aria-expanded')).toBe('false')
    expect(show.text()).toBe('Risk matrix')
    expect(document.activeElement).toBe(show.element)
    await show.trigger('click')
    await flushPromises()
    expect(w.find('.risk-grid').exists()).toBe(true)
    expect(document.activeElement).toBe(w.find('button.risk-matrix-collapse').element)
  })

  it('shows the empty grid with its count when every risk is unassessed', () => {
    const w = mountMatrix({ rows: [{ assessedLikelihood: null, assessedImpact: null, status: 'open' }] })
    expect(w.findAll('button.risk-cell')).toHaveLength(0)
    expect(w.find('.risk-count-line').text()).toBe('0 placed · 1 unassessed · open risks only')
  })

  it('emits the cell on click, and clears it on a second click', async () => {
    const w = mountMatrix()
    await w.find('[data-cell="LIKELY|HIGH"]').trigger('click')
    expect(w.emitted('select-cell')).toEqual([['LIKELY|HIGH']])
    await w.setProps({ selectedCell: 'LIKELY|HIGH' })
    await w.find('[data-cell="LIKELY|HIGH"]').trigger('click')
    expect(w.emitted('select-cell')![1]).toEqual([null])
  })

  it('moves between populated cells with the arrow keys, one tab stop at a time', async () => {
    const w = mountMatrix()
    const stops = w.findAll('button.risk-cell').filter((b) => b.attributes('tabindex') === '0')
    expect(stops).toHaveLength(1)
    expect(stops[0]!.attributes('data-cell')).toBe('LIKELY|HIGH')
    // Down skips the empty Possible|High and lands on the next populated cell in the column.
    await w.setProps({ rows: [...rows, { assessedLikelihood: 'RARE' as const, assessedImpact: 'HIGH' as const, status: 'open' }] })
    await w.find('[data-cell="LIKELY|HIGH"]').trigger('keydown', { key: 'ArrowDown' })
    await w.vm.$nextTick()
    expect(document.activeElement?.getAttribute('data-cell')).toBe('RARE|HIGH')
  })
})
