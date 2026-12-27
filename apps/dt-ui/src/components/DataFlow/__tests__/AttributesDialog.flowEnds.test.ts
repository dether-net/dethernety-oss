// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

/**
 * A flow's question also shows what the classes at both ends say about it: one row per end that has an entry for the
 * question in the flow's direction, above the general steps and closed. Without such an entry nothing is added.
 */

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => ({}) }))
vi.mock('@/components/Issues/AddIssueButton.vue', () => ({ default: { render: () => null } }))
vi.mock('@dethernety/dt-core', () => ({}))

import AttributesDialog from '../AttributesDialog.vue'
import type { FlowEnd } from '@/utils/guide'

const AttributesForm = defineComponent({
  name: 'AttributesForm',
  emits: ['form:panel-opened', 'form:info-clicked', 'form:panel-closed', 'attributes:changed'],
  setup: () => () => h('div'),
})
// A row draws its text only once it was opened, as the real panel does.
const Row = defineComponent({
  name: 'VExpansionPanel',
  data: () => ({ open: false }),
  provide () { return { row: this } },
  render () { return h('div', { class: 'row', onClick: () => { this.open = true } }, this.$slots.default?.()) },
})
const RowText = defineComponent({
  name: 'VExpansionPanelText',
  inject: ['row'],
  render () { return (this as unknown as { row: { open: boolean } }).row.open ? h('div', this.$slots.default?.()) : null },
})

const own = (option_name: string) => ({
  option_name,
  option_description: `About ${option_name}`,
  how_to_obtain: [
    { type: 'network_test', instruction: 'Try the port', command: 'probe one' },
    { type: 'network_test', instruction: 'Try it again', command: 'probe two' },
  ],
  value_type: 'enum',
  typical_values: [],
  security_impact: 'Impact',
})
const INBOUND = [{
  option_name: 'flow.in.min_version',
  option_description: 'For the flow from a client',
  how_to_obtain: [{ type: 'command', instruction: 'List the listeners', command: 'balancer list', expected_output: 'One line each' }],
}]
const OUTBOUND = [{ option_name: 'flow.out.min_version', option_description: 'For the flow to an origin' }]
const TARGET: FlowEnd = {
  end: 'target', elementId: 'S1', name: 'Front door', className: 'Example Load Balancer', guide: INBOUND, failed: false,
}
const SOURCE: FlowEnd = {
  end: 'source', elementId: 'P1', name: 'Edge cache', className: 'Example Cache', guide: OUTBOUND, failed: false,
}

async function open (flowEnds?: FlowEnd[], guide: { option_name: string }[] = [own('min_version'), own('key_exchange')]) {
  const wrapper = mount(AttributesDialog, {
    props: {
      show: true, itemId: 'F1', itemName: 'Visits', flowEnds,
      itemClass: { id: 'c1', name: 'Class', guide } as never,
      attributesSchema: { type: 'object', properties: {} },
      attributesUiSchema: { type: 'VerticalLayout', elements: [] } as never,
    },
    global: { components: { AttributesForm, VExpansionPanel: Row, VExpansionPanelText: RowText } },
  })
  wrapper.findComponent(AttributesForm).vm.$emit('form:panel-opened', { variableKeys: ['min_version', 'key_exchange'] })
  await flushPromises()
  return wrapper
}
type Wrapper = Awaited<ReturnType<typeof open>>
const bands = (w: Wrapper) => w.findAll('.guide-band').map(band => band.text())
const rows = (w: Wrapper) => w.findAll('[data-flow-end]')
const lines = (w: Wrapper) => rows(w).map(row => row.findAll('[data-flow-end-line]').map(line => line.text()))

describe('the help of the classes at a flow\'s ends', () => {
  it('stands above the general steps, under its own question only, and closed', async () => {
    const w = await open([TARGET])
    expect(bands(w)).toEqual(['For this flow\'s ends', 'General steps'])
    expect(lines(w)).toEqual([['To Front door', 'Example Load Balancer']])
    const text = w.text()
    const order = ['About min_version', 'To Front door', 'General steps', 'About key_exchange'].map(part => text.indexOf(part))
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(text).not.toContain('For the flow from a client')
    // The rows here always start closed; in the app only this would open one.
    expect(w.find('v-expansion-panels').attributes()).not.toHaveProperty('model-value')
  })

  it('shows the entry\'s text and steps when its row is opened', async () => {
    const w = await open([TARGET])
    await rows(w)[0].trigger('click')
    for (const part of ['For the flow from a client', 'List the listeners', 'balancer list', 'One line each']) expect(w.text()).toContain(part)
    expect(w.text()).not.toContain('Try the port')
  })

  it('has a row for each end, told apart by direction, with one class at both ends too', async () => {
    const guide = [...INBOUND, ...OUTBOUND]
    const w = await open([{ ...TARGET, guide }, { ...TARGET, end: 'source', elementId: 'P1', guide }])
    expect(lines(w)).toEqual([['To Front door', 'Example Load Balancer'], ['From Front door', 'Example Load Balancer']])
    await rows(w)[1].trigger('click')
    expect(w.text()).toContain('For the flow to an origin')
    expect(w.text()).not.toContain('For the flow from a client')
  })

  it('names each row in full for a screen reader', async () => {
    const w = await open([TARGET, SOURCE])
    expect(rows(w).map(row => row.find('[aria-label]').attributes('aria-label'))).toEqual([
      'Help for the flow\'s target, Front door, Example Load Balancer',
      'Help for the flow\'s source, Edge cache, Example Cache',
    ])
  })

  it('adds nothing without an entry for the question in the flow\'s direction', async () => {
    const plain = (await open()).html()
    expect(plain).toContain('About min_version')
    expect(plain).not.toContain('General steps')
    for (const guide of [OUTBOUND, undefined, { 'flow.in.min_version': 'not a list' }, [{ option_name: 'flow.in.min_version' }]]) {
      expect((await open([{ ...TARGET, guide }])).html()).toBe(plain)
    }
    expect((await open([])).html()).toBe(plain)
  })

  it('says once, by name, that an end\'s help could not be read, and keeps the rest', async () => {
    const lost: FlowEnd = { end: 'target', elementId: 'S1', name: 'Front door', failed: true }
    const w = await open([lost, { ...lost, end: 'source' }, SOURCE])
    expect(w.text().split('The help of Front door could not be read.')).toHaveLength(2)
    expect(lines(w)).toEqual([['From Edge cache', 'Example Cache']])
    expect(w.text()).toContain('About key_exchange')
  })

  it('prints names, text and commands as text, never as markup', async () => {
    const markup = '<img src="x"><b>bold</b>'
    const w = await open([{
      ...TARGET, name: markup, className: markup,
      guide: [{
        option_name: 'flow.in.min_version', option_description: markup, security_impact: markup,
        how_to_obtain: [{ instruction: markup, command: markup, file_path: markup, navigation: markup, expected_output: markup }],
      }],
    }])
    await rows(w)[0].trigger('click')
    // The element, its class, the text, the impact and the step's five fields.
    expect(w.text().split(markup)).toHaveLength(10)
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('b').exists()).toBe(false)
  })

  it('stays off a component\'s own form, whose class carries the entries', async () => {
    const w = await open(undefined, [own('min_version'), ...INBOUND])
    expect(w.text()).toContain('About min_version')
    expect(w.text()).not.toContain('For the flow from a client')
  })
})

it('keeps two general steps of one kind apart', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const w = await open()
  await w.findAll('.row')[1].trigger('click')
  expect(w.text()).toContain('probe two')
  expect(w.text()).not.toContain('probe one')
  expect(warn.mock.calls.filter(([said]) => String(said).includes('Duplicate keys'))).toEqual([])
  warn.mockRestore()
})
