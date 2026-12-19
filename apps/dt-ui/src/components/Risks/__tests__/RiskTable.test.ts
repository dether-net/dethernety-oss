// @vitest-environment happy-dom
/**
 * The Risks page's table on its own: its headings and cells from one column list, its content-sized CSS, a closed
 * risk's marker beside its ref, and its models and actions handed to the page. The page's tests cover it in place.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import type { RiskSummaryRow } from '@dethernety/dt-core'
import { allFixture } from '@/utils/riskRegister/__tests__/riskFixtures'
import { DEFAULT_RISK_SORT } from '@/utils/riskRegister/riskFilters'
import RiskTable from '../RiskTable.vue'
import tableSource from '../RiskTable.vue?raw'

const stubs = {
  RiskDetail: {
    name: 'RiskDetail',
    props: ['row', 'installedModules'],
    template: '<div class="detail"><button class="edit" @click="$emit(\'edit\')" /><button class="unlink" @click="$emit(\'unlink\', \'element:c-1\')" /></div>',
  },
  DescriptionCell: { props: ['text'], template: '<span class="desc">{{ text }}</span>' },
  'v-icon': true,
  'v-tooltip': { props: ['text'], template: '<span class="tip" :data-text="text" /><slot name="activator" :props="{}" />' },
}
const vuetify = createVuetify()

enableAutoUnmount(afterEach)

const rows = (): RiskSummaryRow[] => allFixture().risks
const mountTable = (props: Partial<{ showModel: boolean; expanded: string[]; rows: RiskSummaryRow[] }> = {}) =>
  mount(RiskTable, {
    props: {
      groups: [{ sortKey: '', label: '', rows: props.rows ?? rows() }],
      showModel: props.showModel ?? false,
      today: '2026-12-18',
      installedModules: null,
      sort: { ...DEFAULT_RISK_SORT },
      expanded: props.expanded ?? [],
      collapsed: [],
    },
    global: { plugins: [vuetify], stubs },
  })

/** The component's own CSS, as written: the test environment applies none of it. */
const styles = (tableSource.split('<style scoped>')[1] ?? '').replace(/\s+/g, ' ')

describe('RiskTable', () => {
  it('heads its columns from one list, in order, the Model column only when shown', () => {
    for (const showModel of [false, true]) {
      const w = mountTable({ showModel })
      const heads = w.findAll('thead tr > *').map((h) => h.classes().find((c) => c.startsWith('risks-th-')))
      expect(heads).toEqual([
        'risks-th-ref',
        'risks-th-statement',
        ...(showModel ? ['risks-th-model'] : []),
        'risks-th-rating',
        'risks-th-treatment',
        'risks-th-owner',
        'risks-th-due',
        'risks-th-evidence',
        'risks-th-expand',
      ])
      // Every row has a cell under every heading.
      expect(w.find('.risks-row').findAll('td')).toHaveLength(heads.length)
    }
  })

  it('sizes its columns by content in CSS, never in pixels: no colgroup, no pixel width', () => {
    const w = mountTable()
    expect(w.find('colgroup').exists()).toBe(false)
    expect(styles).not.toMatch(/width: \d+px/)
  })

  it('cuts the statement, the owner and the model with their tooltips, and lets only "Almost certain" ratings wrap', () => {
    const almost = rows().map((r, i) => (i === 0 ? { ...r, assessedLikelihood: 'ALMOST_CERTAIN' as const } : { ...r, assessedLikelihood: 'LIKELY' as const }))
    const w = mountTable({ rows: almost, showModel: true })
    const [first, second] = w.findAll('.risks-row')
    for (const cls of ['risks-statement', 'risks-owner', 'risks-model']) expect(first!.find(`td.${cls} .desc`).exists()).toBe(true)
    expect(first!.find('td.risks-rating').classes()).toContain('risks-rating--wrap')
    expect(second!.find('td.risks-rating').classes()).not.toContain('risks-rating--wrap')
  })

  it('shows a ref whole, on one line', () => {
    const ref = 'DT-CFASSGMT-261218-1'
    const w = mountTable({ rows: rows().map((r, i) => (i === 0 ? { ...r, refId: ref } : r)) })
    const button = w.find(`.risks-row[data-risk-row="${rows()[0]!.riskId}"] button.risks-ref`)
    expect(button.text()).toBe(ref)
    expect(button.element.children).toHaveLength(0)
  })

  it('breaks the evidence count only between its parts', () => {
    const summary = { total: 2, bySource: { platform: 2 }, unknownSource: 0, live: { present: 0, gone: 1, dispositioned: 1 } }
    const w = mountTable({ rows: rows().map((r, i) => (i === 0 ? { ...r, evidenceSummary: summary } : r)) })
    const cell = w.find(`.risks-row[data-risk-row="${rows()[0]!.riskId}"] .risks-evidence`)
    expect(cell.findAll('.risks-evidence-part').map((p) => p.text())).toEqual(['2 links', '1 gone', '1 dispositioned'])
    // A no-break space before each separator keeps it with the part before it.
    expect(cell.text()).toBe('2 links\u00a0· 1 gone\u00a0· 1 dispositioned')
  })

  it('spans every column with a group row', () => {
    for (const showModel of [false, true]) {
      const w = mount(RiskTable, {
        props: {
          groups: [{ sortKey: 'a', label: 'Shop', rows: rows() }],
          showModel,
          today: '2026-12-18',
          installedModules: null,
          sort: { ...DEFAULT_RISK_SORT },
          expanded: [],
          collapsed: [],
        },
        global: { plugins: [vuetify], stubs },
      })
      expect(w.find('.risks-group-header').attributes('colspan')).toBe(String(w.findAll('thead tr > *').length))
    }
  })

  it('heads the ratings column as the others are headed', () => {
    const th = mountTable().find('th.risks-th-rating')
    expect(th.text()).toBe('Likelihood\u00a0· Impact')
    expect(th.findAll('*')).toHaveLength(0)
  })

  it("marks a closed risk beside its ref, on the ref's line, named in words", () => {
    const closed = rows().map((r, i) => (i === 0 ? { ...r, status: 'closed' as const } : r))
    const w = mountTable({ rows: closed })
    const line = w.find(`.risks-row[data-risk-row="${closed[0]!.riskId}"] .risks-ref-line`)
    expect(line.find('button.risks-ref').exists()).toBe(true)
    const marker = line.find('.risks-closed')
    expect(marker.find('.d-sr-only').text()).toBe('Closed')
    expect(marker.find('.tip').attributes('data-text')).toBe('Closed')
    expect(w.find(`.risks-row[data-risk-row="${closed[1]!.riskId}"] .risks-closed`).exists()).toBe(false)
  })

  it('expands a row through its model, and hands its actions on with the row', async () => {
    const w = mountTable()
    const first = rows()[0]!
    await w.find(`.risks-row[data-risk-row="${first.riskId}"] button.risks-ref`).trigger('click')
    expect(w.emitted('update:expanded')).toEqual([[[first.riskId]]])
    await w.setProps({ expanded: [first.riskId] })
    await w.find('.detail .edit').trigger('click')
    await w.find('.detail .unlink').trigger('click')
    expect(w.emitted('edit')![0]![0]).toMatchObject({ riskId: first.riskId })
    expect(w.emitted('unlink')![0]).toEqual([expect.objectContaining({ riskId: first.riskId }), 'element:c-1'])
  })

  it('sorts by a heading through its model, and again the other way', async () => {
    const w = mountTable()
    const owner = w.findAll('button.risks-sort').find((b) => b.text() === 'Owner')!
    await owner.trigger('click')
    expect(w.emitted('update:sort')).toEqual([[{ key: 'owner', descending: false }]])
    // The page takes the new order back in through the model; the same heading then turns it round.
    await w.setProps({ sort: { key: 'owner', descending: false } })
    await owner.trigger('click')
    expect(w.emitted('update:sort')![1]).toEqual([{ key: 'owner', descending: true }])
  })
})
