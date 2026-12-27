// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createWebHistory, RouterView, type Router } from 'vue-router'
import {
  m, example, LEVEL, link, node, deferred, dialogStubs, datePlugin, type, button, pickValue,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * The Data holdings dialog: the model's holdings in one view, and every way out of it while they are unsaved. Each asks
 * first, before it starts, and a save goes through the list of what it will write. Over the real link values and flow
 * stores and a real router.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@/components/Dialogs/DataFlow/DataItemEditor.vue', async () =>
  ({ default: (await import('@/components/DataFlow/__tests__/dataItemEditorStub')).DataItemEditorStub }))

import LinkValuesOverviewDialog from '../LinkValuesOverviewDialog.vue'
import { editorState, resetEditor } from '@/components/DataFlow/__tests__/dataItemEditorStub'
import { useLinkLeaveGuard } from '@/composables/useLinkLeaveGuard'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let router: Router
let wrapper: VueWrapper<any> | null = null
let dialogProps: Record<string, unknown> = {}

const Editor = defineComponent({
  setup() {
    useLinkLeaveGuard(() => flow.resetStore())
    return () => h(LinkValuesOverviewDialog, { modelId: 'm1', modelName: 'Shop', ...dialogProps })
  },
})

beforeEach(async () => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  resetEditor()
  dialogProps = {}
  m.deleteDataItem.mockResolvedValue(true)
  m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }])
  m.getLinkValues.mockResolvedValue([
    { ...link('S1', 'd1', { [LEVEL]: 'low' }), conflicts: { [LEVEL]: { recorded: ['low', 'high'], missingOnSome: false } } },
    link('S1', 'd2', {}),
    link('P1', 'd1', {}),
  ])
  m.setLinkValues.mockImplementation(async (_model: string, links: any[]) => ({ written: links.length, refused: [], unsent: [] }))
  flow = useFlowStore()
  flow.$patch({
    modelId: 'm1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card' }, { id: 'd2', name: 'Mail' }] as any,
    edges: [{ id: 'F1', source: 'P1', target: 'S1', label: 'Query', data: { dataItems: ['d2'] } }] as any,
    nodes: [node('S1', 'STORE', 'Ledger', ['d1', 'd2']), node('P1', 'PROCESS', 'Payments', ['d1'])] as any,
  })
  router = createRouter({
    history: createWebHistory(),
    routes: [
      { path: '/dataflow', name: 'dataflow', component: Editor },
      { path: '/elsewhere', name: 'elsewhere', component: { render: () => h('p', 'elsewhere') } },
    ],
  })
  await router.push('/dataflow?id=m1')
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountDialog = async () => {
  wrapper = mount({ render: () => h(RouterView) }, {
    global: { plugins: [router, datePlugin], components: dialogStubs },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}
const dialog = () => wrapper!.findComponent(LinkValuesOverviewDialog)
const prompted = () => wrapper!.text().includes('Unsaved changes to holding details')
const reviewing = () => wrapper!.find('.lvr').exists()
const closed = () => !!dialog().emitted('close')
const editLink = async (holder: string, item: string, value: string) => {
  await wrapper!.find(`tr.mlv-row[data-holder="${holder}"][data-item="${item}"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
  await flushPromises()
  await type(wrapper!, LEVEL, value)
}
const dirty = () => editLink('S1', 'd2', 'high')

describe('the dialog', () => {
  it('reads the values when it opens, though nothing read them before', async () => {
    await mountDialog()
    expect(m.getLinkValues).toHaveBeenCalledWith('m1')
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
  })

  it('is named by its title, Data holdings and the model, and is as large as the zoning overview', async () => {
    await mountDialog()
    const shown = dialog().find('[role="dialog"]')
    const title = document.getElementById(shown.attributes('aria-labelledby')!)
    expect(title?.textContent?.trim()).toBe('Data holdings · Shop')
    expect(shown.attributes('width')).toBe('90vw')
    expect(shown.attributes('height')).toBe('85vh')
  })

  it('counts another model in the store as not read, and offers Try again', async () => {
    await mountDialog()
    await useLinkValuesStore().ensure('m2')
    await flushPromises()
    expect(wrapper!.find('.mlv-read-state').text()).toContain('Holding details could not be read')
    expect(wrapper!.find('.mlv-retry').exists()).toBe(true)
  })

  it('reads its own model when the editor holds no model id', async () => {
    flow.$patch({ modelId: null as any })
    await mountDialog()
    expect(m.getLinkValues).toHaveBeenCalledWith('m1')
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
  })

  it('offers Try again, not loading for ever, when the values went back to not read', async () => {
    await mountDialog()
    ;(useLinkValuesStore() as any).valuesStatus = 'idle'
    await flushPromises()
    expect(wrapper!.find('.mlv-read-state').text()).toContain('Holding details could not be read')
    await wrapper!.find('.mlv-retry').trigger('click')
    await flushPromises()
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
  })

  it('holds on while dirty, and marks its title, the mark named for a screen reader', async () => {
    await mountDialog()
    expect(dialog().find('[role="dialog"]').attributes('persistent')).toBe('false')
    expect(dialog().find('.dialog-banner-dirty').exists()).toBe(false)
    await dirty()
    expect(dialog().find('[role="dialog"]').attributes('persistent')).toBe('true')
    expect(dialog().find('.dialog-banner-dirty').attributes('aria-label')).toBe('Unsaved changes')
  })

  it('cuts a long title on one line, with its whole text as a tooltip', async () => {
    dialogProps = { modelName: 'A model with a very long name indeed' }
    await mountDialog()
    const title = dialog().find('.dialog-banner-title')
    expect(title.classes()).toContain('text-truncate')
    expect(title.attributes('title')).toBe('Data holdings · A model with a very long name indeed')
  })
})

describe('the list of what a save writes', () => {
  it('opens from the view’s Save, and Back sends nothing', async () => {
    await mountDialog()
    await dirty()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(reviewing()).toBe(true)
    expect(document.activeElement).toBe(wrapper!.find('.lvr-list').element)
    await wrapper!.find('.lvr-back').trigger('click')
    await flushPromises()
    expect(reviewing()).toBe(false)
    expect(m.setLinkValues).not.toHaveBeenCalled()
  })

  it('groups the changes by field and transition, and says how a disagreeing value changes', async () => {
    await mountDialog()
    await dirty()
    await editLink('P1', 'd1', 'high')
    await editLink('S1', 'd1', 'high')
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('[id^="lvr-title"]').text()).toBe('Save 3 holdings (3 changes)?')
    expect(wrapper!.findAll('.lvr-group-toggle').map(g => g.text())).toEqual([
      'Level: Not recorded → High · 2 holdings',
      'Level: Recorded differently: Low, High → High · 1 holding',
    ])
  })

  it('shows a heal as every edge taking the value', async () => {
    await mountDialog()
    await wrapper!.find(`tr.mlv-row[data-holder="S1"][data-item="d1"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
    await flushPromises()
    await wrapper!.findAll('.lv-heal').find(b => b.text() === 'Make them all Low')!.trigger('click')
    await flushPromises()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.lvr-group-toggle').text()).toBe('Level: all → Low · 1 holding')
  })

  it('keeps the current value of one link', async () => {
    await mountDialog()
    await dirty()
    await editLink('P1', 'd1', 'high')
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    await wrapper!.find('.lvr-group-toggle').trigger('click')
    await wrapper!.findAll('.lvr-keep')[0].trigger('click')
    await flushPromises()
    expect(wrapper!.find('[id^="lvr-title"]').text()).toBe('Save 1 holding (1 change)?')
  })

  it('sends one setLinkValues call with only the changed keys', async () => {
    await mountDialog()
    await dirty()
    await wrapper!.find('.mlv-save').trigger('click')
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(m.setLinkValues).toHaveBeenCalledTimes(1)
    expect(m.setLinkValues.mock.calls[0][1]).toEqual([{ holderId: 'S1', dataItemId: 'd2', values: { [LEVEL]: 'high' } }])
    expect(reviewing()).toBe(false)
  })

  it('after a partial failure keeps the rest marked, turns on Not saved, keeps the filters, and focuses the first', async () => {
    m.setLinkValues.mockResolvedValueOnce({ written: 1, refused: [{ index: 1, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    await mountDialog()
    await dirty()
    await editLink('P1', 'd1', 'high')
    await wrapper!.find('.mlv-type[data-type="PROCESS"]').trigger('click')
    await wrapper!.find('.mlv-type[data-type="STORE"]').trigger('click')
    await wrapper!.find('.mlv-save').trigger('click')
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-chip-notsaved').attributes('aria-pressed')).toBe('true')
    expect(wrapper!.find('.mlv-type[data-type="PROCESS"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper!.findAll('tr.mlv-row').map(r => `${r.attributes('data-holder')}/${r.attributes('data-item')}`)).toEqual(['P1/d1'])
    expect(wrapper!.find('.mlv-error').text()).toBe('Saved 1 of 2 holdings; the rest were refused. See the marked items.')
    const first = wrapper!.find(`tr.mlv-row[data-holder="P1"][data-item="d1"] .link-cell[data-key="${LEVEL}"]`)
    expect(document.activeElement).toBe(first.element)
  })
})

/** A way back to another page, as a link gives it. */
const BACK = { to: { name: 'elsewhere', query: {} }, path: '/elsewhere', title: 'Elsewhere' }

describe('every way out while holding details are unsaved', () => {
  // The way out, what shows it ran, and the dialog's props it needs.
  type Exit = [string, () => Promise<unknown>, () => boolean, Record<string, unknown>?]
  const exits: Exit[] = [
    ['the header’s Back', () => dialog().find('.holdings-back').trigger('click'), () => router.currentRoute.value.path === '/elsewhere', { back: BACK }],
    ['a holder’s name', () => wrapper!.findAll('.mlv-holder-link')[0].trigger('click'), () => !!dialog().emitted('open-holder') && closed()],
    ['a flow’s name', async () => {
      if (!wrapper!.find('.ifl-open').exists()) {
        await wrapper!.find(`tr.mlv-row[data-holder="S1"][data-item="d2"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
        await flushPromises()
      }
      await wrapper!.find('.ifl-open').trigger('click')
    }, () => dialog().emitted('open-flow')?.length === 1 && closed()],
    ['the close button', () => dialog().find('.dialog-banner-close').trigger('click'), closed],
    ['an outside click', async () => dialog().findComponent({ name: 'VDialog' }).vm.$emit('click:outside'), closed],
    ['Esc', () => dialog().find('[role="dialog"]').trigger('keydown', { key: 'Escape' }), closed],
    ['the overlay closing itself', async () => dialog().findComponent({ name: 'VDialog' }).vm.$emit('update:modelValue', false), closed],
    ['leaving the route', () => router.push('/elsewhere'), () => router.currentRoute.value.path === '/elsewhere'],
  ]

  describe.each(exits)('%s', (_name, act, ran, props) => {
    beforeEach(() => {
      if (props) dialogProps = { ...props }
    })

    it('asks first, and Keep editing runs nothing', async () => {
      await mountDialog()
      await dirty()
      await act()
      await flushPromises()
      expect(prompted()).toBe(true)
      expect(ran()).toBe(false)
      await button(wrapper!, 'Keep Editing')!.trigger('click')
      await flushPromises()
      expect(ran()).toBe(false)
    })

    it('runs after Discard', async () => {
      await mountDialog()
      await dirty()
      await act()
      await flushPromises()
      await button(wrapper!, 'Discard')!.trigger('click')
      await flushPromises()
      expect(ran()).toBe(true)
    })

    it('runs only after the list of what a save writes has written every link', async () => {
      await mountDialog()
      await dirty()
      await act()
      await flushPromises()
      await button(wrapper!, 'Review and save…')!.trigger('click')
      await flushPromises()
      expect(reviewing()).toBe(true)
      expect(ran()).toBe(false)
      await wrapper!.find('.lvr-save').trigger('click')
      await flushPromises()
      expect(ran()).toBe(true)
    })

    it('runs at once when nothing is unsaved', async () => {
      await mountDialog()
      await act()
      await flushPromises()
      expect(prompted()).toBe(false)
      expect(ran()).toBe(true)
    })
  })

  it.each([
    ['Close', {}, () => dialog().find('.dialog-banner-close').trigger('click'), closed],
    ['Back', { back: BACK }, () => dialog().find('.holdings-back').trigger('click'), () => router.currentRoute.value.path === '/elsewhere'],
    ['Open holder', {}, () => wrapper!.findAll('.mlv-holder-link')[0].trigger('click'), () => !!dialog().emitted('open-holder')],
  ] as const)('says %s was not done when a link was refused, and does nothing', async (name, props, act, ran) => {
    dialogProps = { ...props }
    m.setLinkValues.mockResolvedValueOnce({ written: 0, refused: [{ index: 0, holderId: 'S1', dataItemId: 'd2', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    await mountDialog()
    await dirty()
    await act()
    await flushPromises()
    await button(wrapper!, 'Review and save…')!.trigger('click')
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(ran()).toBe(false)
    expect(wrapper!.find('.mlv-error').text()).toBe(`${name} was not done. Saved 0 of 1 holding; the rest were refused. See the marked items.`)
  })

  it('runs nothing after the list’s Back', async () => {
    await mountDialog()
    await dirty()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    await button(wrapper!, 'Review and save…')!.trigger('click')
    await wrapper!.find('.lvr-back').trigger('click')
    await flushPromises()
    expect(closed()).toBe(false)
  })

  it('judges every link written from the write, even when the read after it fails', async () => {
    await mountDialog()
    await dirty()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    await button(wrapper!, 'Review and save…')!.trigger('click')
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(closed()).toBe(true)
  })

  it('names the prompt’s button for the list, and says how much is unsaved', async () => {
    await mountDialog()
    await dirty()
    await editLink('P1', 'd1', 'high')
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    expect(button(wrapper!, 'Review and save…')).toBeDefined()
    expect(wrapper!.find('.unsaved-detail').text()).toBe('2 holdings, 2 changes not saved')
  })

  it('takes no way out while a save runs', async () => {
    const answer = deferred<any>()
    m.setLinkValues.mockReturnValueOnce(answer.promise)
    await mountDialog()
    await dirty()
    await wrapper!.find('.mlv-save').trigger('click')
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    expect(prompted()).toBe(false)
    expect(closed()).toBe(false)
    answer.resolve({ written: 1, refused: [], unsent: [] })
    await flushPromises()
  })

  it('offers no save in the prompt, nor Save or Revert in the view, while the values are not read', async () => {
    await mountDialog()
    await dirty()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    await useLinkValuesStore().reload()
    await flushPromises()
    expect(wrapper!.find('.mlv-save').attributes('disabled')).toBeDefined()
    expect(wrapper!.find('.mlv-revert').attributes('disabled')).toBeDefined()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    expect(button(wrapper!, 'Review and save…')!.attributes('disabled')).toBeDefined()
    expect(wrapper!.find('.unsaved-save-reason').text()).toBe('Holding details could not be read')
  })
})

describe('a text and its code in the list of what a save writes', () => {
  it('are one line, and Keep current keeps both', async () => {
    const { rich, RICH_CONTRIBUTIONS, RICH_STATE, RICH_REASON, RICH_LEVEL, choose: pick } = await import('@/components/DataFlow/__tests__/linkValuesHarness')
    m.getLinkFieldContributions.mockResolvedValue(RICH_CONTRIBUTIONS)
    m.getLinkValues.mockResolvedValue([link('S1', 'd1', { [RICH_LEVEL]: 'low' }), link('S1', 'd2', {}), link('P1', 'd1', {})])
    expect(rich.label).toBe('Rich')
    await mountDialog()
    await wrapper!.find(`tr.mlv-row[data-holder="S1"][data-item="d1"] .link-cell[data-key="${RICH_STATE}"]`).trigger('click')
    await flushPromises()
    await pick(wrapper!, RICH_STATE, 'Skip')
    await type(wrapper!, RICH_REASON, 'Handled upstream')
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('[id^="lvr-title"]').text()).toBe('Save 1 holding (2 changes)?')
    expect(wrapper!.findAll('.lvr-group-toggle').map(g => g.text())).toEqual([
      'State: Not recorded → Skipped · 1 holding',
      'Reason: Not recorded → Handled upstream · 1 holding',
    ])
    await wrapper!.findAll('.lvr-group-toggle')[1].trigger('click')
    await wrapper!.find('.lvr-keep').trigger('click')
    await flushPromises()
    expect(wrapper!.find('[id^="lvr-title"]').text()).toBe('Save 1 holding (1 change)?')
  })
})

describe('a bulk Set, then Save', () => {
  it('lists every key the Set wrote, and sends them in one call', async () => {
    await mountDialog()
    for (const [holder, item] of [['S1', 'd2'], ['P1', 'd1']]) {
      await wrapper!.find(`tr.mlv-row[data-holder="${holder}"][data-item="${item}"] input.mlv-tick`).setValue(true)
    }
    await pickValue(wrapper!, 'select.mlv-bulk-field', LEVEL)
    await pickValue(wrapper!, 'select.mlv-bulk-value', 'high')
    await wrapper!.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(wrapper!.findAll('.lvr-group-toggle').map(g => g.text())).toEqual(['Level: Not recorded → High · 2 holdings'])
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(m.setLinkValues).toHaveBeenCalledTimes(1)
    expect(m.setLinkValues.mock.calls[0][1]).toEqual([
      { holderId: 'S1', dataItemId: 'd2', values: { [LEVEL]: 'high' } },
      { holderId: 'P1', dataItemId: 'd1', values: { [LEVEL]: 'high' } },
    ])
  })
})

describe('counting changes', () => {
  it('counts a text and its code as one change in the prompt, as the list does', async () => {
    const { RICH_CONTRIBUTIONS, RICH_STATE, RICH_REASON, RICH_LEVEL, choose: pick } = await import('@/components/DataFlow/__tests__/linkValuesHarness')
    m.getLinkFieldContributions.mockResolvedValue(RICH_CONTRIBUTIONS)
    m.getLinkValues.mockResolvedValue([link('S1', 'd1', { [RICH_LEVEL]: 'low' }), link('S1', 'd2', {}), link('P1', 'd1', {})])
    await mountDialog()
    await wrapper!.find(`tr.mlv-row[data-holder="S1"][data-item="d1"] .link-cell[data-key="${RICH_STATE}"]`).trigger('click')
    await flushPromises()
    await pick(wrapper!, RICH_STATE, 'Skip')
    await type(wrapper!, RICH_REASON, 'Handled upstream')
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.unsaved-detail').text()).toBe('1 holding, 2 changes not saved')
  })
})

describe('the view’s lines', () => {
  it('says when other filters hide every link not saved, and focuses that line', async () => {
    m.setLinkValues.mockResolvedValueOnce({ written: 1, refused: [{ index: 1, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    await mountDialog()
    await dirty()
    await editLink('P1', 'd1', 'high')
    await wrapper!.find('.mlv-type[data-type="STORE"]').trigger('click')
    await wrapper!.find('.mlv-save').trigger('click')
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-status').text()).toBe('1 not-saved holding is hidden by other filters')
    expect(document.activeElement).toBe(wrapper!.find('.mlv-status').element)
  })

  it('takes Esc in the list as Back', async () => {
    await mountDialog()
    await dirty()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    await wrapper!.find('.lvr-list').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(reviewing()).toBe(false)
    expect(m.setLinkValues).not.toHaveBeenCalled()
  })
})

describe('Back to the editor, the Save line, focus in the list, and Try again', () => {
  it('leaves Back to the editor’s guard, not to the overlay', async () => {
    await mountDialog()
    expect(dialog().find('[role="dialog"]').attributes('close-on-back')).toBe('false')
  })

  it('turns on no filter after a save that marked nothing, and focuses the view’s Save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.setLinkValues.mockRejectedValueOnce(new Error('offline'))
    await mountDialog()
    await dirty()
    await wrapper!.find('.mlv-save').trigger('click')
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-chip-notsaved').exists()).toBe(false)
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
    expect(document.activeElement).toBe(wrapper!.find('.mlv-save').element)
  })

  it('moves focus along the list on Keep current, and back to the view’s Save on Back', async () => {
    await mountDialog()
    await dirty()
    await editLink('P1', 'd1', 'high')
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.lvr-list').attributes('role')).toBe('region')
    await wrapper!.find('.lvr-group-toggle').trigger('click')
    await wrapper!.findAll('.lvr-keep')[0].trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper!.findAll('.lvr-keep')[0].element)
    await wrapper!.find('.lvr-back').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper!.find('.mlv-save').element)
  })

  it('runs the pending action when Keep current leaves nothing to save', async () => {
    await mountDialog()
    await dirty()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    await button(wrapper!, 'Review and save…')!.trigger('click')
    await flushPromises()
    await wrapper!.find('.lvr-group-toggle').trigger('click')
    await wrapper!.find('.lvr-keep').trigger('click')
    await flushPromises()
    expect(dialog().emitted('close')).toHaveLength(1)
  })

  it('reads its own model on Try again when the store holds another model that failed', async () => {
    await mountDialog()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkValues.mockRejectedValueOnce(new Error('offline'))
    await useLinkValuesStore().ensure('m2')
    await flushPromises()
    await wrapper!.find('.mlv-retry').trigger('click')
    await flushPromises()
    expect(m.getLinkValues).toHaveBeenLastCalledWith('m1')
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
  })

  it('offers no Save in the list while the values are not read', async () => {
    await mountDialog()
    await dirty()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    const pending = deferred<any>()
    m.getLinkValues.mockReturnValueOnce(pending.promise)
    void useLinkValuesStore().reload()
    await flushPromises()
    expect(wrapper!.find('.lvr-save').attributes('disabled')).toBeDefined()
    pending.resolve([])
    await flushPromises()
  })
})

describe('opened from a link', () => {
  const outcomes = () => (dialog().emitted('landing') ?? []).map(([outcome]: any[]) => outcome)
  const alert = () => dialog().find('.holdings-alert')

  it('shows Back left of Close, says where it goes and that it leaves the editor', async () => {
    dialogProps = { back: BACK }
    await mountDialog()
    const back = dialog().find('.holdings-back')
    expect(back.text()).toBe('Back to Elsewhere')
    expect(back.attributes('prepend-icon')).toBe('mdi-arrow-left')
    expect(back.element.closest('[data-tooltip]')?.getAttribute('data-tooltip')).toBe('Leave the editor')
    const buttons = dialog().findAll('button').map(b => b.element)
    expect(buttons.indexOf(back.element as HTMLButtonElement)).toBeLessThan(buttons.indexOf(dialog().find('.dialog-banner-close').element as HTMLButtonElement))
  })

  it('takes one Back press for one step', async () => {
    dialogProps = { back: BACK }
    await mountDialog()
    const push = vi.spyOn(router, 'push')
    // A double click: both presses before the first leave has ended.
    const back = dialog().find('.holdings-back').element as HTMLButtonElement
    back.click()
    back.click()
    await flushPromises()
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('shows no Back without one', async () => {
    await mountDialog()
    expect(dialog().find('.holdings-back').exists()).toBe(false)
  })

  it('says it is shown once its columns are known, once, and passes the view down', async () => {
    const view = { notRecorded: true, group: 'item' }
    dialogProps = { landing: true, initialView: view }
    await mountDialog()
    expect(outcomes()).toEqual(['shown'])
    expect(dialog().findComponent({ name: 'LinkValuesOverview' }).props('initialView')).toEqual(view)
    // The link fields read again (after a failed read, say): nothing more is said.
    const store = useLinkValuesStore()
    store.contributionsStatus = 'loading'
    await flushPromises()
    store.contributionsStatus = 'ready'
    await flushPromises()
    expect(outcomes()).toEqual(['shown'])
  })

  it('lands shown when the link fields failed at load and read now that it opens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkFieldContributions.mockRejectedValueOnce(new Error('offline'))
    await useLinkValuesStore().ensure('m1')
    await flushPromises()
    expect(useLinkValuesStore().contributionsStatus).toBe('error')
    dialogProps = { landing: true }
    await mountDialog()
    expect(outcomes()).toEqual(['shown'])
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
  })

  it('shows the holdings when no module records values on them, with no line saying they are not available', async () => {
    m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: { ...example, columns: [] } }])
    dialogProps = { landing: true }
    await mountDialog()
    expect(outcomes()).toEqual(['shown'])
    expect(alert().exists()).toBe(false)
    expect(dialog().find('.mlv-root').exists()).toBe(true)
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
  })

  it('shows them when the link fields were already read before the dialog opened, from the start', async () => {
    m.getLinkFieldContributions.mockResolvedValue([])
    await useLinkValuesStore().ensure('m1')
    await flushPromises()
    dialogProps = { landing: true }
    await mountDialog()
    expect(outcomes()).toEqual(['shown'])
    expect(alert().exists()).toBe(false)
  })

  it('says when the link fields could not be read, and Try again reads them', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkFieldContributions.mockRejectedValueOnce(new Error('offline'))
    dialogProps = { landing: true }
    await mountDialog()
    expect(outcomes()).toEqual(['unreadable'])
    expect(wrapper!.find('.mlv-read-state').text()).toContain('Holding details could not be read')
    await wrapper!.find('.mlv-retry').trigger('click')
    await flushPromises()
    expect(wrapper!.findAll('tr.mlv-row').length).toBe(3)
    expect(outcomes()).toEqual(['unreadable'])
  })

  it('says nothing when no link opened it', async () => {
    m.getLinkFieldContributions.mockResolvedValue([])
    await mountDialog()
    expect(outcomes()).toEqual([])
    expect(alert().exists()).toBe(false)
  })
})

describe('a data item\'s own fields', () => {
  const PERIOD = 'dtx_example_period'
  const UNTIL = 'dtx_example_until'
  const FIELDS = [
    { key: PERIOD, schema: { type: 'string', title: 'Kept secret for', oneOf: [{ const: 'short', title: 'Up to a year' }, { const: 'long', title: 'Over a year' }] }, label: 'Example holding' },
    { key: UNTIL, schema: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 }, label: 'Example holding' },
  ]
  const itemOf = (dataItemId: string, values: Record<string, unknown> = {}, writable = true) => ({ dataItemId, classId: 'k1', values, writable })
  const answer = (...items: ReturnType<typeof itemOf>[]) => ({ fields: FIELDS, items })
  const byItem = async () => {
    await wrapper!.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
  }
  const fieldsOf = (itemId: string) => wrapper!.find(`tr.mlv-item-fields[data-item="${itemId}"]`)
  const select = (itemId: string) => fieldsOf(itemId).find(`select[data-key="${PERIOD}"]`)
  const year = (itemId: string) => fieldsOf(itemId).find(`input[data-key="${UNTIL}"]`)
  const setYear = async (itemId: string, text: string) => {
    await year(itemId).setValue(text)
    await flushPromises()
  }

  beforeEach(() => {
    m.getLinkItemFieldValues.mockResolvedValue(answer(itemOf('d1', { [UNTIL]: 2040 }), itemOf('d2')))
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
  })

  it('shows each item\'s fields under its group head when grouped by data item, labelled, with Not set and its choices', async () => {
    await mountDialog()
    await byItem()
    expect((select('d1').element as HTMLSelectElement).value).toBe('')
    expect(select('d1').findAll('option').map(o => o.text())).toEqual(['Not set', 'Up to a year', 'Over a year'])
    expect(select('d1').attributes('aria-label')).toBe('Kept secret for of Card')
    expect((year('d1').element as HTMLInputElement).value).toBe('2040')
    expect(year('d1').attributes()).toMatchObject({ min: '2000', max: '2100', 'aria-label': 'Secret until of Card' })
    expect(fieldsOf('d1').text()).toContain('Example holding')
  })

  it('shows none grouped by holder, none in a collapsed group, and none when no module declares any', async () => {
    await mountDialog()
    expect(wrapper!.findAll('tr.mlv-item-fields')).toEqual([])
    await byItem()
    await wrapper!.find('tbody .mlv-caret').trigger('click')
    await flushPromises()
    expect(wrapper!.findAll('tr.mlv-item-fields').length).toBe(1)
    wrapper!.unmount()
    m.getLinkItemFieldValues.mockResolvedValue({ fields: [], items: [] })
    setActivePinia(createPinia())
    flow = useFlowStore()
    flow.$patch({ modelId: 'm1', defaultBoundaryId: 'B0', defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any, dataItems: [{ id: 'd1', name: 'Card' }] as any, nodes: [node('S1', 'STORE', 'Ledger', ['d1'])] as any })
    await mountDialog()
    await byItem()
    expect(wrapper!.findAll('tr.mlv-item-fields')).toEqual([])
  })

  it('asks to classify an item with no class first, and shows an item that may not be written read-only', async () => {
    m.getLinkItemFieldValues.mockResolvedValue(answer(itemOf('d1', { [PERIOD]: 'long' }, false)))
    await mountDialog()
    await byItem()
    expect(fieldsOf('d2').text()).toContain('Classify the item first')
    expect(fieldsOf('d2').find('select').exists()).toBe(false)
    expect(fieldsOf('d1').find('select').exists()).toBe(false)
    expect(fieldsOf('d1').text()).toContain('Kept secret for: Over a year')
    expect(fieldsOf('d1').text()).toContain('Secret until: Not set')
  })

  it('marks an edited field, counts the item as unsaved, and Revert takes the edit back', async () => {
    await mountDialog()
    await byItem()
    await select('d2').setValue('long')
    await flushPromises()
    expect(select('d2').classes()).toContain('mlv-item-field--dirty')
    expect(wrapper!.find('.mlv-status').text()).toBe('1 item has unsaved changes')
    expect(wrapper!.find('.mlv-save').attributes('disabled')).toBeUndefined()
    await wrapper!.find('.mlv-revert').trigger('click')
    await flushPromises()
    expect((select('d2').element as HTMLSelectElement).value).toBe('')
    expect(wrapper!.find('.mlv-revert').exists()).toBe(false)
  })

  it('blocks the save while a value is not one the field takes, and says why', async () => {
    await mountDialog()
    await byItem()
    await setYear('d1', '1999')
    expect(year('d1').attributes('aria-invalid')).toBe('true')
    expect(wrapper!.find('.mlv-save').attributes('disabled')).toBeDefined()
    expect(wrapper!.find('.mlv-blocked').text()).toBe('Secret until of Card must be a whole number from 2000 to 2100.')
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    expect(wrapper!.text()).toContain('Secret until of Card must be a whole number from 2000 to 2100.')
    expect(button(wrapper!, 'Review and save…')!.attributes('disabled')).toBeDefined()
  })

  it('lists an item\'s changes in what a save writes, and Keep current keeps the stored value', async () => {
    await mountDialog()
    await byItem()
    await setYear('d1', '2050')
    await select('d2').setValue('long')
    await flushPromises()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('[id^="lvr-title"]').text()).toBe('Save 2 items (2 changes)?')
    // In the order the item's fields are listed.
    expect(wrapper!.findAll('.lvr-group-toggle').map(g => g.text())).toEqual([
      'Kept secret for: Not set → Over a year · 1 item',
      'Secret until: 2040 → 2050 · 1 item',
    ])
    await wrapper!.findAll('.lvr-group-toggle')[1].trigger('click')
    await wrapper!.find('.lvr-keep').trigger('click')
    await flushPromises()
    expect(wrapper!.find('[id^="lvr-title"]').text()).toBe('Save 1 item (1 change)?')
    expect((year('d1').element as HTMLInputElement).value).toBe('2040')
  })

  it('lists one item field\'s changes together, in the fields\' order', async () => {
    await mountDialog()
    await byItem()
    // Card: Secret until, then Kept secret for; Mail: Secret until again, to another year.
    await setYear('d1', '2050')
    await select('d1').setValue('long')
    await setYear('d2', '2060')
    await flushPromises()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    const groups = wrapper!.findAll('.lvr-group-toggle').map(g => g.text().split(':')[0])
    expect(groups.filter(g => g === 'Secret until')).toHaveLength(2)
    expect(groups.indexOf('Secret until') + 1).toBe(groups.lastIndexOf('Secret until'))
  })

  it('writes the items first, then the links, each once, and runs the way out after both', async () => {
    await mountDialog()
    await byItem()
    await setYear('d1', '2050')
    await dirty()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-error').text()).toBe('')
    await button(wrapper!, 'Review and save…')!.trigger('click')
    await flushPromises()
    expect(wrapper!.find('[id^="lvr-title"]').text()).toBe('Save 1 holding and 1 item (2 changes)?')
    const order: string[] = []
    m.setInstantiationAttributesWithStaleCount.mockImplementation(async () => { order.push('item'); return { success: true, staleFlippedCount: 0 } })
    m.setLinkValues.mockImplementation(async (_model: string, links: any[]) => { order.push('links'); return { written: links.length, refused: [], unsent: [] } })
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(order).toEqual(['item', 'links'])
    expect(m.setInstantiationAttributesWithStaleCount).toHaveBeenCalledWith({ componentId: 'd1', classId: 'k1', attributes: { [UNTIL]: 2050 } })
    expect(closed()).toBe(true)
  })

  it('after an item fails, still saves the links, keeps the item\'s edit, and does not run the way out', async () => {
    m.setInstantiationAttributesWithStaleCount.mockRejectedValue(new Error('refused'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await mountDialog()
    await byItem()
    await setYear('d1', '2050')
    await dirty()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    await button(wrapper!, 'Review and save…')!.trigger('click')
    await flushPromises()
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(m.setLinkValues).toHaveBeenCalledTimes(1)
    expect(closed()).toBe(false)
    expect((year('d1').element as HTMLInputElement).value).toBe('2050')
    expect(wrapper!.find('.mlv-error').text()).toContain('Could not save')
  })

  it('shows the fields read-only by a holding grouped by holder, with Edit on the item', async () => {
    await mountDialog()
    await wrapper!.find(`tr.mlv-row[data-holder="S1"][data-item="d1"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
    await flushPromises()
    const line = wrapper!.find('.mlv-pane .lv-item-fields')
    expect(line.text()).toContain('Kept secret for: Not set')
    expect(line.text()).toContain('Secret until: 2040')
    expect(line.find('select').exists()).toBe(false)
    expect(line.find('.lv-edit-item').text()).toBe('Edit on the item')
  })

  it('keeps an item\'s unsaved field until its value comes to match, as a save in its Data dialog can make it', async () => {
    await mountDialog()
    await byItem()
    await setYear('d1', '2050')
    expect(wrapper!.find('.mlv-status').text()).toBe('1 item has unsaved changes')
    // Saved elsewhere to another value: the edit stays, over the value now held.
    m.getLinkItemFieldValues.mockResolvedValue(answer(itemOf('d1', { [UNTIL]: 2060 }), itemOf('d2')))
    await useLinkValuesStore().refreshItems()
    await flushPromises()
    expect((year('d1').element as HTMLInputElement).value).toBe('2050')
    expect(wrapper!.find('.mlv-status').text()).toBe('1 item has unsaved changes')
    // Saved elsewhere to the value it holds: nothing is left to save.
    m.getLinkItemFieldValues.mockResolvedValue(answer(itemOf('d1', { [UNTIL]: 2050 }), itemOf('d2')))
    await useLinkValuesStore().refreshItems()
    await flushPromises()
    expect(year('d1').classes()).not.toContain('mlv-item-field--dirty')
    expect(wrapper!.find('.mlv-status').text()).toBe('')
  })
})

describe('Edit on the item: the item\'s Data dialog, over the view', () => {
  const UNTIL = 'dtx_example_until'
  const FIELDS = [{ key: UNTIL, schema: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 }, label: 'Example holding' }]
  beforeEach(() => {
    m.getLinkItemFieldValues.mockResolvedValue({
      fields: FIELDS,
      items: ['d1', 'd2'].map(dataItemId => ({ dataItemId, classId: 'k1', values: { [UNTIL]: 2040 }, writable: true })),
    })
  })
  const openPane = async (holder: string, item: string) => {
    await wrapper!.find(`tr.mlv-row[data-holder="${holder}"][data-item="${item}"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
    await flushPromises()
  }
  const editOnItem = async () => {
    await wrapper!.find('.mlv-pane .lv-edit-item').trigger('click')
    await flushPromises()
  }
  const editor = () => document.querySelector<HTMLElement>('.editor-stub')
  const deleteInEditor = async () => {
    editor()!.querySelector<HTMLElement>('.editor-delete')!.click()
    await flushPromises()
  }
  const rowKeys = () => wrapper!.findAll('tr.mlv-row').map(row => `${row.attributes('data-holder')}/${row.attributes('data-item')}`)
  const firstCell = (holder: string, item: string) =>
    wrapper!.find(`tr.mlv-row[data-holder="${holder}"][data-item="${item}"] .link-cell--button`)

  it('opens the item\'s Data dialog over the view, which keeps its edits and grouping, and asks nothing', async () => {
    await mountDialog()
    await dirty()
    await openPane('S1', 'd1')
    await editOnItem()
    expect(editorState.open).toEqual({ action: 'edit', itemId: 'd1' })
    expect(document.activeElement).toBe(editor())
    expect(closed()).toBe(false)
    expect(prompted()).toBe(false)
    expect(wrapper!.find('.mlv-group-by-item').attributes('aria-pressed')).toBe('false')
    expect(wrapper!.find('.mlv-pane').exists()).toBe(true)
    expect(wrapper!.find('.mlv-status').text()).toContain('unsaved')
  })

  it('puts focus back on Edit on the item when the Data dialog closes', async () => {
    await mountDialog()
    await openPane('S1', 'd1')
    await editOnItem()
    editor()!.querySelector<HTMLElement>('.editor-close')!.click()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper!.find('.mlv-pane .lv-edit-item').element)
  })

  it('puts focus back on Edit on the item after it, though an item’s name opened the Data dialog before', async () => {
    await mountDialog()
    // Grouped by item, where the item's name is its group's heading.
    await wrapper!.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
    await wrapper!.find('.mlv-group-name .mlv-item-link[data-item="d1"]').trigger('click')
    await flushPromises()
    editor()!.querySelector<HTMLElement>('.editor-close')!.click()
    await flushPromises()
    await openPane('S1', 'd1')
    await editOnItem()
    editor()!.querySelector<HTMLElement>('.editor-close')!.click()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper!.find('.mlv-pane .lv-edit-item').element)
  })

  it('closes only the Data dialog on Esc in it: the view stays open', async () => {
    await mountDialog()
    await dirty()
    await openPane('S1', 'd1')
    await editOnItem()
    editor()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(editorState.open).toBeNull()
    expect(closed()).toBe(false)
    expect(prompted()).toBe(false)
  })

  it('on a delete from the pane on that item, takes its rows, closes the pane, drops its edits and says so, with focus on the next row', async () => {
    await mountDialog()
    expect(rowKeys()).toEqual(['S1/d1', 'S1/d2', 'P1/d1'])
    // Ledger holds Card at low: high is an edit.
    await editLink('S1', 'd1', 'high')
    await dirty()
    await openPane('S1', 'd1')
    await editOnItem()
    await deleteInEditor()
    expect(m.deleteDataItem).toHaveBeenCalledWith({ dataItemId: 'd1' })
    expect(rowKeys()).toEqual(['S1/d2'])
    expect(wrapper!.find('.mlv-pane').exists()).toBe(false)
    expect(wrapper!.find('.mlv-status').text()).toBe('Unsaved changes for Card were dropped with it')
    expect(document.activeElement).toBe(firstCell('S1', 'd2').element)
    // The other item's edit stays, and it alone is saved.
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    expect(wrapper!.findAll('.lvr-group-toggle').map(g => g.text())).toEqual(['Level: Not recorded → High · 1 holding'])
  })

  it('puts focus on the next row, not the previous, when the item\'s rows have both', async () => {
    await mountDialog()
    await openPane('S1', 'd2')
    await editOnItem()
    await deleteInEditor()
    expect(rowKeys()).toEqual(['S1/d1', 'P1/d1'])
    expect(document.activeElement).toBe(firstCell('P1', 'd1').element)
  })

  // Undo puts back the edits as they were before the Set, which may hold one on the item deleted since: a delete ends it,
  // whatever the item's edits were, so Undo never brings back an edit on a gone link.
  it('ends a bulk Set\'s Undo on a delete', async () => {
    await mountDialog()
    await wrapper!.find('tr.mlv-row[data-holder="S1"][data-item="d2"] input.mlv-tick').setValue(true)
    await pickValue(wrapper!, 'select.mlv-bulk-field', LEVEL)
    await pickValue(wrapper!, 'select.mlv-bulk-value', 'high')
    await wrapper!.find('.mlv-bulk-set').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-undo').exists()).toBe(true)
    await openPane('S1', 'd1')
    await editOnItem()
    await deleteInEditor()
    expect(wrapper!.find('.mlv-undo').exists()).toBe(false)
  })

  it('ends the delete\'s line on the next edit', async () => {
    await mountDialog()
    await editLink('S1', 'd1', 'high')
    await openPane('S1', 'd1')
    await editOnItem()
    await deleteInEditor()
    expect(wrapper!.find('.mlv-status').text()).toBe('Unsaved changes for Card were dropped with it')
    await editLink('S1', 'd2', 'high')
    expect(wrapper!.find('.mlv-status').text()).not.toContain('dropped')
  })

  it('drops the deleted item\'s unsaved field edits too', async () => {
    await mountDialog()
    await wrapper!.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
    await wrapper!.find(`tr.mlv-item-fields[data-item="d1"] input[data-key="${UNTIL}"]`).setValue('2050')
    await flushPromises()
    await openPane('S1', 'd1')
    await editOnItem()
    await deleteInEditor()
    expect(wrapper!.find('.mlv-status').text()).toBe('Unsaved changes for Card were dropped with it')
    expect(wrapper!.find('.mlv-save').attributes('disabled')).toBeDefined()
  })

  it('puts focus on the previous row when no row follows, and on the search when none is left', async () => {
    flow.$patch({ nodes: [node('S1', 'STORE', 'Ledger', ['d1', 'd2'])] as any })
    m.getLinkValues.mockResolvedValue([link('S1', 'd1', {}), link('S1', 'd2', {})])
    await mountDialog()
    expect(rowKeys()).toEqual(['S1/d1', 'S1/d2'])
    await openPane('S1', 'd2')
    await editOnItem()
    await deleteInEditor()
    expect(document.activeElement).toBe(firstCell('S1', 'd1').element)
    expect(wrapper!.find('.mlv-status').text()).toBe('')
    // With a holding left, the search is there to take focus.
    await openPane('S1', 'd1')
    await editOnItem()
    await deleteInEditor()
    expect(rowKeys()).toEqual([])
    // None is left, and the view says so: focus goes to that line, as the search goes with the rows.
    expect(document.activeElement).toBe(wrapper!.find('.mlv-empty').element)
  })

  it('puts focus on the search when the deleted item\'s rows were the only ones the filters showed', async () => {
    await mountDialog()
    await wrapper!.find('.mlv-find').setValue('Card')
    await wrapper!.find('.mlv-find').trigger('input')
    await flushPromises()
    expect(rowKeys()).toEqual(['S1/d1', 'P1/d1'])
    await openPane('S1', 'd1')
    await editOnItem()
    await deleteInEditor()
    expect(rowKeys()).toEqual([])
    expect(document.activeElement).toBe(wrapper!.find('.mlv-find').element)
  })

  it('passes on the Data dialog\'s messages', async () => {
    await mountDialog()
    await openPane('S1', 'd1')
    await editOnItem()
    const editorView = wrapper!.findComponent({ name: 'DataItemEditor' })
    editorView.vm.$emit('update:snackBar', { show: true, message: 'Saved', color: 'success' })
    await flushPromises()
    expect(dialog().emitted('update:snackBar')).toEqual([[{ show: true, message: 'Saved', color: 'success' }]])
  })
})

describe('a data item\'s own fields: a failed read, errors and edge values', () => {
  const PERIOD = 'dtx_example_period'
  const UNTIL = 'dtx_example_until'
  const FIELDS = [
    { key: PERIOD, schema: { type: 'string', title: 'Kept secret for', oneOf: [{ const: 'short', title: 'Up to a year' }, { const: 'long', title: 'Over a year' }] }, label: 'Example holding' },
    { key: UNTIL, schema: { type: 'integer', title: 'Secret until', minimum: 2000, maximum: 2100 }, label: 'Example holding' },
  ]
  const itemOf = (dataItemId: string, values: Record<string, unknown> = {}, writable = true) => ({ dataItemId, classId: 'k1', values, writable })
  const byItem = async () => {
    await wrapper!.find('.mlv-group-by-item').trigger('click')
    await flushPromises()
  }
  const fieldsOf = (itemId: string) => wrapper!.find(`tr.mlv-item-fields[data-item="${itemId}"]`)
  const select = (itemId: string) => fieldsOf(itemId).find(`select[data-key="${PERIOD}"]`)
  const year = (itemId: string) => fieldsOf(itemId).find(`input[data-key="${UNTIL}"]`)
  const openPane = async () => {
    await wrapper!.find(`tr.mlv-row[data-holder="S1"][data-item="d1"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
    await flushPromises()
  }

  beforeEach(() => {
    m.getLinkItemFieldValues.mockResolvedValue({ fields: FIELDS, items: [itemOf('d1', { [UNTIL]: 2040 }), itemOf('d2')] })
    m.setInstantiationAttributesWithStaleCount.mockResolvedValue({ success: true, staleFlippedCount: 0 })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('when the item fields cannot be read, says so in each item row with Try again, hides the pane line, and keeps links editable', async () => {
    m.getLinkItemFieldValues.mockRejectedValueOnce(new Error('offline'))
    await mountDialog()
    await byItem()
    expect(fieldsOf('d1').text()).toContain('Could not be read')
    expect(fieldsOf('d1').find('select').exists()).toBe(false)
    await fieldsOf('d1').find('.mlv-item-retry').trigger('click')
    await flushPromises()
    expect(select('d1').exists()).toBe(true)
    m.getLinkItemFieldValues.mockRejectedValueOnce(new Error('offline'))
    await useLinkValuesStore().refreshItems()
    await flushPromises()
    await wrapper!.find('.mlv-group-by-holder').trigger('click')
    await flushPromises()
    await openPane()
    expect(wrapper!.find('.mlv-pane .lv-item-fields').exists()).toBe(false)
    await type(wrapper!, LEVEL, 'high')
    expect(wrapper!.find('.mlv-save').attributes('disabled')).toBeUndefined()
  })

  it('shows a failed item\'s error in its row, its fields described by it, and goes to the item after the save', async () => {
    m.setInstantiationAttributesWithStaleCount.mockRejectedValue(new Error('refused'))
    await mountDialog()
    await byItem()
    await year('d1').setValue('2050')
    await flushPromises()
    await wrapper!.find('.mlv-group-by-holder').trigger('click')
    await flushPromises()
    await wrapper!.find('.mlv-save').trigger('click')
    await flushPromises()
    await wrapper!.find('.lvr-save').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-group-by-item').attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(select('d1').element)
    const error = fieldsOf('d1').find('.mlv-item-error')
    expect(error.text()).toBe('Not saved.')
    expect(year('d1').attributes('aria-describedby')).toContain(error.attributes('id'))
  })

  it('blocks a number that cannot be read, keeping the stored value, never clearing it', async () => {
    await mountDialog()
    await byItem()
    const input = year('d1').element as HTMLInputElement
    Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
    input.value = ''
    await year('d1').trigger('input')
    await flushPromises()
    expect(year('d1').attributes('aria-invalid')).toBe('true')
    expect(wrapper!.find('.mlv-save').attributes('disabled')).toBeDefined()
    await dialog().find('.dialog-banner-close').trigger('click')
    await flushPromises()
    await button(wrapper!, 'Discard')!.trigger('click')
    await flushPromises()
    expect(m.setInstantiationAttributesWithStaleCount).not.toHaveBeenCalled()
  })

  it('gives each field its own reason, says why a save is blocked politely, and a failed save at once', async () => {
    await mountDialog()
    await byItem()
    await year('d1').setValue('1999')
    await flushPromises()
    const describedBy = year('d1').attributes('aria-describedby')!
    const reason = wrapper!.find(`[id="${describedBy.split(' ')[0]}"]`)
    expect(reason.text()).toBe('Must be a whole number from 2000 to 2100.')
    expect(select('d1').attributes('aria-describedby')).toBeUndefined()
    // The reason is said politely, in a line of its own; a save that failed is still said at once.
    expect(wrapper!.find('.mlv-blocked').attributes('aria-live')).toBe('polite')
    expect(wrapper!.find('.mlv-blocked').text()).toBe('Secret until of Card must be a whole number from 2000 to 2100.')
    expect(wrapper!.find('.mlv-error').attributes('aria-live')).toBe('assertive')
    expect(wrapper!.find('.mlv-error').text()).toBe('')
  })

  it('shows a pending edit in the pane line, and Classify first for an item with no class', async () => {
    m.getLinkItemFieldValues.mockResolvedValue({ fields: FIELDS, items: [itemOf('d1', { [UNTIL]: 2040 })] })
    await mountDialog()
    await byItem()
    await year('d1').setValue('2055')
    await flushPromises()
    await wrapper!.find('.mlv-group-by-holder').trigger('click')
    await flushPromises()
    await openPane()
    expect(wrapper!.find('.mlv-pane .lv-item-fields').text()).toContain('Secret until: 2055')
    await wrapper!.find(`tr.mlv-row[data-holder="S1"][data-item="d2"] .link-cell[data-key="${LEVEL}"]`).trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-pane .lv-item-fields').text()).toContain('Classify the item first')
  })

  it('never writes "NaN" over a number being typed that cannot be read yet', async () => {
    await mountDialog()
    await byItem()
    const input = year('d1').element as HTMLInputElement
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!
    const written: string[] = []
    Object.defineProperty(input, 'value', {
      configurable: true,
      get () { return proto.get!.call(this) },
      set (next: string) { written.push(String(next)); proto.set!.call(this, next) },
    })
    Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true })
    await year('d1').trigger('input')
    await flushPromises()
    expect(written).not.toContain('NaN')
  })

  it('keeps the item rows while Try again reads, and puts focus back in the row after', async () => {
    m.getLinkItemFieldValues.mockRejectedValueOnce(new Error('offline'))
    await mountDialog()
    await byItem()
    const reading = deferred<unknown>()
    m.getLinkItemFieldValues.mockReturnValueOnce(reading.promise)
    ;(fieldsOf('d1').find('.mlv-item-retry').element as HTMLElement).focus()
    await fieldsOf('d1').find('.mlv-item-retry').trigger('click')
    await flushPromises()
    expect(fieldsOf('d1').exists()).toBe(true)
    reading.resolve({ fields: FIELDS, items: [itemOf('d1', { [UNTIL]: 2040 }), itemOf('d2')] })
    await flushPromises()
    expect(document.activeElement).toBe(select('d1').element)
  })

  it('shows a stored value outside the choices as a disabled choice with its value, not blank', async () => {
    m.getLinkItemFieldValues.mockResolvedValue({ fields: FIELDS, items: [itemOf('d1', { [PERIOD]: 'forever' })] })
    await mountDialog()
    await byItem()
    const options = select('d1').findAll('option')
    expect(options.map(o => [o.text(), o.attributes('disabled') !== undefined])).toEqual([
      ['Not set', false], ['forever', true], ['Up to a year', false], ['Over a year', false],
    ])
    expect((select('d1').element as HTMLSelectElement).value).toBe('forever')
  })

  it('asks to revert both a holding and an item in one line', async () => {
    await mountDialog()
    await byItem()
    await year('d1').setValue('2050')
    await flushPromises()
    await dirty()
    await wrapper!.find('.mlv-revert').trigger('click')
    await flushPromises()
    expect(wrapper!.find('.mlv-revert-confirm').text()).toContain('Revert 1 holding and 1 item?')
  })
})

describe('with no module, while the holdings are not read', () => {
  it('says they are loading while a node is being created, never that they could not be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getLinkFieldContributions.mockResolvedValue([])
    m.getLinkValues.mockRejectedValue(new Error('offline'))
    await mountDialog()
    expect(wrapper!.find('.mlv-read-state').exists()).toBe(false)
    useFlowStore().pendingNodes.add('temp-1')
    await flushPromises()
    expect(wrapper!.find('.mlv-read-state').text()).toBe('Loading holding details…')
    expect(wrapper!.find('.mlv-retry').exists()).toBe(false)
  })
})

describe('a holder’s name in an item’s holders list', () => {
  it('shows that holding: the Linked view grouped by item, focus on the holder’s name', async () => {
    await mountDialog()
    const editorView = wrapper!.findComponent({ name: 'DataItemEditor' })
    expect(editorView.vm.$attrs).toHaveProperty('holding-links')
    editorView.vm.$emit('open-holding', { itemId: 'd2', holderId: 'S1' })
    await flushPromises()
    expect(wrapper!.find('.mlv-group-by-item').attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(wrapper!.find('.mlv-holder-link[data-holder="S1"][data-item="d2"]').element)
  })
})

describe('an item’s name in the view', () => {
  it('opens the item’s Data dialog over the view, puts focus back on the name when it closes, and its holder links land', async () => {
    m.getLinkFieldContributions.mockResolvedValue([])
    await mountDialog()
    // Card is held twice: the name of its second holding opens it, and focus comes back to that one.
    const name = () => wrapper!.find('tr.mlv-row[data-holder="P1"][data-item="d1"] .mlv-item-link')
    expect(wrapper!.findAll('.mlv-item-link').filter(link => link.attributes('data-item') === 'd1')).toHaveLength(2)
    await name().trigger('click')
    await flushPromises()
    expect(editorState.open).toEqual({ action: 'edit', itemId: 'd1' })
    expect(closed()).toBe(false)
    document.querySelector<HTMLElement>('.editor-stub .editor-close')!.click()
    await flushPromises()
    expect(document.activeElement).toBe(name().element)

    await name().trigger('click')
    await flushPromises()
    wrapper!.findComponent({ name: 'DataItemEditor' }).vm.$emit('open-holding', { itemId: 'd1', holderId: 'S1' })
    await flushPromises()
    expect(wrapper!.find('.mlv-group-by-item').attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(wrapper!.find('.mlv-holder-link[data-holder="S1"][data-item="d1"]').element)
  })
})
