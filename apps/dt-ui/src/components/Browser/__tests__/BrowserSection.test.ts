// @vitest-environment happy-dom
/**
 * A section of the Browser shows its tiles, or one stand-in for them: skeletons, the failure with a retry, or the empty
 * line with its create button, which never shows while a read is on its way. A tile's own action is not inside the
 * button that opens it.
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import BrowserSection from '../BrowserSection.vue'
import BrowserTile from '../BrowserTile.vue'

const stubs = {
  'v-btn': { emits: ['click'], template: '<button class="action" @click="$emit(\'click\')"><slot /></button>' },
  'v-icon': { template: '<i />' },
  'v-skeleton-loader': { template: '<div class="skeleton" />' },
}
const section = (props: Partial<{ count: number, skeleton: boolean, loading: boolean, error: string }> = {}) =>
  mount(BrowserSection, {
    props: { title: 'Models', count: 0, skeleton: false, loading: false, emptyText: 'No models here.', createLabel: 'New model', ...props },
    slots: { default: '<div class="tile" />' },
    global: { stubs },
  })

describe('BrowserSection', () => {
  it('shows its tiles and their count', () => {
    const w = section({ count: 2 })
    expect(w.find('.tile').exists()).toBe(true)
    expect(w.find('h2').text()).toMatch(/^Models\s+2$/)
    expect(w.find('.action').exists()).toBe(false)
  })

  it('offers to create the first when it is empty', async () => {
    const w = section()
    expect(w.text()).toContain('No models here.')
    await w.find('.action').trigger('click')
    expect(w.emitted('create')).toHaveLength(1)
  })

  it('does not call itself empty while a read is on its way', () => {
    const w = section({ loading: true })
    expect(w.text()).not.toContain('No models here.')
    expect(w.find('.action').exists()).toBe(false)
  })

  it('keeps the tiles on show while they are read again', () => {
    expect(section({ count: 2, loading: true }).find('.tile').exists()).toBe(true)
  })

  it('shows skeletons in place of the tiles', () => {
    const w = section({ count: 2, loading: true, skeleton: true })
    expect(w.findAll('.skeleton')).toHaveLength(3)
    expect(w.find('.tile').exists()).toBe(false)
  })

  it('shows a failed read with a retry, not as empty', async () => {
    const w = section({ error: 'Could not load models' })
    expect(w.find('[role="alert"]').text()).toContain('Could not load models')
    expect(w.text()).not.toContain('No models here.')
    await w.find('.action').trigger('click')
    expect(w.emitted('retry')).toHaveLength(1)
  })
})

describe('BrowserTile', () => {
  it('shows its facts on one line, and the description and the full wording in its tooltip', () => {
    const w = mount(BrowserTile, {
      props: {
        icon: 'mdi-vector-polyline',
        name: 'Shop',
        description: ' The web shop ',
        facts: [
          { key: 'issues', text: '2 issues', hint: '2 unfinished issues (1 critical)', worst: { severity: 'critical', text: '1 critical' } },
          { key: 'risks', text: '1 risk', hint: '1 open risk' },
        ],
      },
      global: { stubs: { ...stubs, 'v-tooltip': { template: '<div class="tip"><slot /></div>' } } },
    })
    expect(w.findAll('.tile-fact').map(f => f.text().replace(/\s+/g, ' '))).toEqual(['2 issues (1 critical)', '1 risk'])
    expect(w.findAll('.tip > div').map(d => d.text())).toEqual(['Shop', 'The web shop', '2 unfinished issues (1 critical)', '1 open risk'])
  })

  it('opens from its button, and keeps its own action beside it', async () => {
    const w = mount(BrowserTile, {
      props: { icon: 'mdi-vector-polyline', name: 'Shop' },
      slots: { default: '<button class="settings" />' },
      global: { stubs: { ...stubs, 'v-tooltip': { template: '<i />' } } },
    })
    const open = w.find('button.tile-open')
    expect(open.text()).toBe('Shop')
    expect(open.find('.settings').exists()).toBe(false)
    await w.find('.settings').trigger('click')
    expect(w.emitted('open')).toBeUndefined()
    await open.trigger('click')
    expect(w.emitted('open')).toHaveLength(1)
  })
})
