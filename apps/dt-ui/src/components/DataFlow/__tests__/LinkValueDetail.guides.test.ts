// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import {
  m, node, dialogStubs, RICH_CONTRIBUTIONS, RICH_LEVEL, RICH_STATE, RICH_FLAG, field, choose, button, datePlugin,
} from './linkValuesHarness'

/**
 * The detail pane's guide, where the holder's own class and the item's data class add to a module's text, and the rules
 * every field's actions follow.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import LinkValueDetail from '../LinkValueDetail.vue'
import detailSource from '../LinkValueDetail.vue?raw'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let store: ReturnType<typeof useLinkValuesStore>
let wrapper: VueWrapper<any> | null = null

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  m.getLinkFieldContributions.mockResolvedValue(RICH_CONTRIBUTIONS)
  flow = useFlowStore()
  const withClass = (n: any, classId: string) => ({ ...n, data: { ...n.data, classId } })
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card', description: '' }] as any,
    nodes: [
      withClass(node('S1', 'STORE', 'Ledger', ['d1']), 'C-db'),
      node('S9', 'STORE', 'Unclassed', ['d1']),
      withClass(node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1']), 'C-ext'),
    ] as any,
  })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountDetail = async (links: unknown[], props: { holder?: string, buffer?: Record<string, unknown>, refusals?: unknown[] } = {}) => {
  m.getLinkValues.mockResolvedValue(links)
  await store.ensure('M1')
  await flushPromises()
  const holder = flow.nodes.find(n => n.id === (props.holder ?? 'S1'))
  const w: VueWrapper<any> = mount(LinkValueDetail, {
    props: {
      holder,
      itemId: 'd1',
      edits: { values: props.buffer ?? {}, heals: [], hidden: {}, refusals: props.refusals ?? [] },
      'onUpdate:edits': (edits: unknown) => w.setProps({ edits }),
    } as any,
    global: { components: dialogStubs, plugins: [datePlugin] },
    attachTo: document.body,
  })
  wrapper = w
  await flushPromises()
  return w
}

describe('a field and its actions', () => {
  it('gives its actions the readable action colour, not the default one', () => {
    // A button without a colour takes the dark theme's primary, which is close to the card's own colour.
    const buttons = detailSource.slice(detailSource.indexOf('<template>')).match(/<v-btn\b[^>]*>/g) ?? []
    expect(buttons.length).toBeGreaterThan(5)
    expect(buttons.filter(tag => !/\scolor="/.test(tag))).toEqual([])
  })

  it('wraps a long template\'s text instead of cutting it', () => {
    const style = detailSource.slice(detailSource.indexOf('<style'))
    const rule = (selector: string) => style.slice(style.indexOf(`${selector} {`)).split('}')[0]
    expect(rule('.lv-chip')).toMatch(/height: auto;/)
    expect(rule('.lv-chip')).toMatch(/max-width: 100%;/)
    expect(rule('.lv-chip :deep(.v-btn__content)')).toMatch(/white-space: normal;/)
  })

  it('says a hidden value that was never recorded will not be saved, not that it will be cleared', async () => {
    const w = await mountDetail([])
    await choose(w, RICH_STATE, 'Skip')
    await button(w, 'Handled upstream')!.trigger('click')
    await flushPromises()
    await choose(w, RICH_STATE, 'On')
    const note = field(w, RICH_STATE).find('.lv-hide-note').text()
    expect(note).toContain('Reason will not be saved')
    expect(note).not.toContain('cleared')
    expect(field(w, RICH_STATE).find('.lv-hide-undo').exists()).toBe(true)
  })

  it('says how to fix a value that does not fit the others, and offers no discard', async () => {
    const w = await mountDetail([], {
      buffer: { [RICH_LEVEL]: 'high' },
      refusals: [{ index: 0, code: 'INCONSISTENT_VALUE', keys: [RICH_LEVEL] }],
    })
    expect(w.text()).toContain("Doesn't fit the other answers on this holding; check them.")
    expect(w.find('.lv-discard-item').exists()).toBe(false)
  })
})

describe('the guide beside the form', () => {
  // The test DOM has no layout: whether the form is side by side with its guide (sticky) is given, and the scroll is
  // seen on the element asked to scroll.
  let scrolled: { key: string | undefined, options: unknown }[] = []
  const original = Element.prototype.scrollIntoView
  const layout = (position: string) => {
    const real = window.getComputedStyle
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) =>
      (el.classList.contains('lv-form') ? { position } as CSSStyleDeclaration : real(el)))
  }
  beforeEach(() => {
    scrolled = []
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      scrolled.push({ key: (this as HTMLElement).dataset.guideKey, options })
    }
  })
  afterEach(() => {
    Element.prototype.scrollIntoView = original
    vi.restoreAllMocks()
  })
  const focusField = async (w: VueWrapper, key: string) => {
    ;(field(w, key).find('select').element as HTMLElement).focus()
    await flushPromises()
  }

  it('brings the entry of the field that takes focus into view, as little as it needs', async () => {
    layout('sticky')
    const w = await mountDetail([])
    await focusField(w, RICH_STATE)
    expect(scrolled).toEqual([{ key: RICH_STATE, options: { block: 'nearest' } }])
  })

  it('follows a click that gives no focus, as on a button in Safari', async () => {
    layout('sticky')
    const w = await mountDetail([])
    await field(w, RICH_STATE).trigger('click')
    expect(scrolled).toEqual([{ key: RICH_STATE, options: { block: 'nearest' } }])
  })

  it('scrolls nothing for a field with no entry in the guide', async () => {
    layout('sticky')
    const w = await mountDetail([])
    await focusField(w, RICH_FLAG)
    expect(scrolled).toEqual([])
  })

  it('scrolls nothing when the guide is under the form: the field would leave the view', async () => {
    layout('static')
    const w = await mountDetail([])
    await focusField(w, RICH_STATE)
    expect(scrolled).toEqual([])
  })
})

describe('the guide\'s class layers', () => {
  // A class's guide names a module's field by the path a rule reads it by.
  const entry = (text: string) => [{ option_name: 'holding.rich.level', option_description: text }]
  /** The layers of the field's entry: each one's heading (none for the module's text) and its text. */
  const layers = (w: VueWrapper) => w.find(`[data-guide-key="${RICH_LEVEL}"]`).findAll('.lv-guide-layer').map(layer => [
    layer.find('.lv-guide-layer-heading').exists() ? layer.find('.lv-guide-layer-heading').text() : null,
    layer.find('.lv-guide-intro').text(),
  ])

  beforeEach(() => {
    flow.$patch({ dataItems: [{ id: 'd1', name: 'Card', description: '', dataClass: { id: 'DC-card', name: 'Card data' } }] as any })
  })

  it('adds the holder\'s class and the item\'s data class under the module\'s text, each for the field\'s key', async () => {
    m.getComponentClass.mockResolvedValue({ id: 'C-db', name: 'Database', guide: entry('Check the database\'s own copies.') })
    m.getDataClass.mockResolvedValue({ id: 'DC-card', name: 'Card data', guide: entry('Card numbers are tokenised before storage.') })
    const w = await mountDetail([])
    const shown = layers(w)
    expect(shown[0][0]).toBeNull()
    expect(shown.slice(1)).toEqual([
      ['For Database', 'Check the database\'s own copies.'],
      ['For Card data', 'Card numbers are tokenised before storage.'],
    ])
    expect(m.getComponentClass).toHaveBeenCalledWith({ componentId: 'S1' })
    expect(m.getDataClass).toHaveBeenCalledWith({ dataClassId: 'DC-card' })
  })

  it('leaves a class out without a word when it has no entry for the field', async () => {
    m.getComponentClass.mockResolvedValue({ id: 'C-db', name: 'Database', guide: [{ option_name: 'other', option_description: 'Not this' }] })
    m.getDataClass.mockResolvedValue({ id: 'DC-card', name: 'Card data', guide: null })
    const w = await mountDetail([])
    expect(layers(w)).toHaveLength(1)
  })

  it('reads no class for a holder with none', async () => {
    m.getDataClass.mockResolvedValue(null)
    const w = await mountDetail([], { holder: 'S9' })
    expect(m.getComponentClass).not.toHaveBeenCalled()
    expect(layers(w)).toHaveLength(1)
  })

  it('leaves the layer out and logs when a class cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    m.getComponentClass.mockRejectedValue(new Error('down'))
    m.getDataClass.mockResolvedValue({ id: 'DC-card', name: 'Card data', guide: entry('Card text') })
    const w = await mountDetail([])
    expect(layers(w).map(([heading]) => heading)).toEqual([null, 'For Card data'])
    expect(error).toHaveBeenCalledWith('A class guide could not be read', expect.any(Error))
  })
})
