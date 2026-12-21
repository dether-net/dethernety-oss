// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import {
  m, link, node, dialogStubs, RICH_CONTRIBUTIONS, rich,
  RICH_LEVEL, RICH_STATE, RICH_REASON, RICH_REASON_CODE, RICH_FLAG, RICH_COUNT,
  field, select, input, options, subtitles, choose, type, button, datePlugin, shownDate,
} from './linkValuesHarness'

/**
 * The detail pane of one link: a form per loaded module, over the real stores. It never edits the values itself: it
 * hands each change, and the heals it holds, to its owner, which keeps the buffer.
 */

vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import LinkValueDetail from '../LinkValueDetail.vue'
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
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [
      { id: 'd1', name: 'Card', description: 'Card numbers, in full', dataClass: { id: 'c1', name: 'Payment data' } },
      { id: 'd2', name: '<b>Bold</b>', description: '' },
    ] as any,
    nodes: [node('S1', 'STORE', 'Ledger', ['d1', 'd2']), node('E1', 'EXTERNAL_ENTITY', 'Bank', ['d1'])] as any,
  })
  store = useLinkValuesStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

/** Mounts the pane on a link read with these values; each change it hands up is applied, as its owner does. */
const mountDetail = async (
  links: unknown[],
  props: { holder?: string, itemId?: string, buffer?: Record<string, unknown>, heals?: string[], refusals?: unknown[], saving?: boolean } = {},
) => {
  m.getLinkValues.mockResolvedValue(links)
  await store.ensure('M1')
  await flushPromises()
  const holder = flow.nodes.find(n => n.id === (props.holder ?? 'S1'))
  const w: VueWrapper<any> = mount(LinkValueDetail, {
    props: {
      holder,
      itemId: props.itemId ?? 'd1',
      edits: { values: props.buffer ?? {}, heals: props.heals ?? [], hidden: {}, refusals: props.refusals ?? [] },
      saving: props.saving ?? false,
      'onUpdate:edits': (edits: unknown) => w.setProps({ edits }),
    } as any,
    global: { components: dialogStubs, plugins: [datePlugin] },
    attachTo: document.body,
  })
  wrapper = w
  await flushPromises()
  return w
}

/** Each set of edits the pane handed up, and the last as its buffer and heals. */
const changes = (w: VueWrapper) => (w.emitted('update:edits') ?? []) as any[]
const lastChange = (w: VueWrapper) => {
  const edits = changes(w).at(-1)[0]
  return { buffer: edits.values, heals: edits.heals }
}

describe('the header', () => {
  it('names the item, its class, its holder and type, and its whole description', async () => {
    const w = await mountDetail([])
    expect(w.find('.lv-item-name').text()).toBe('Card')
    expect(w.find('.lv-item-class').text()).toBe('Payment data')
    expect(w.find('.lv-held-by').text()).toBe('held by Ledger · Store')
    expect(w.find('.lv-item-description').text()).toBe('Card numbers, in full')
  })

  it('shows markup in a name as text', async () => {
    const w = await mountDetail([], { itemId: 'd2' })
    expect(w.find('.lv-item-name').text()).toBe('<b>Bold</b>')
    expect(w.find('.lv-item-name b').exists()).toBe(false)
  })
})

describe('the fields', () => {
  it('heads each module with its label, and offers Not recorded first, which clears, then each short label', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_LEVEL]: 'high' })])
    expect(w.find('.lv-section-label').text()).toBe('Rich')
    expect(options(w, RICH_LEVEL)).toEqual(['Not recorded', 'Low', 'High'])
    await choose(w, RICH_LEVEL, 'Not recorded')
    expect(lastChange(w).buffer).toEqual({ [RICH_LEVEL]: null })
    await choose(w, RICH_LEVEL, 'High')
    expect(lastChange(w).buffer).toEqual({})
  })

  it('draws no card for a contribution with no field to show', async () => {
    const w = await mountDetail([])
    expect(w.findAll('.lv-section').length).toBe(1)
    expect(w.find('.lv-storage').exists()).toBe(false)
  })

  it('gives each value its full title under the short one in the menu, and Not recorded says it clears', async () => {
    const w = await mountDetail([])
    expect(subtitles(w, RICH_LEVEL)).toEqual(['Clear the value', 'Low level', 'High level'])
    // The list items take the subtitles only through item-props, and wrap them only with no line count.
    expect(field(w, RICH_LEVEL).find('.stub-select').attributes('data-item-props')).toBe('true')
    expect(field(w, RICH_LEVEL).find('.stub-select').attributes('data-list-lines')).toBe('false')
  })

  /** Rich, with an enum that is no column and has no short labels, and its guide entry. */
  const withPlainEnum = () => m.getLinkFieldContributions.mockResolvedValue([{
    prefix: 'rich',
    contribution: {
      ...rich,
      properties: {
        ...rich.properties,
        dtx_rich_mode: { type: 'string', title: 'Mode', oneOf: [{ const: 'a', title: 'Alpha mode' }, { const: 'b', title: 'Beta mode' }] },
      },
      guide: [...rich.guide, { option_name: 'dtx_rich_mode', option_description: 'How it runs.', how_to_obtain: [] }],
    },
  }])

  it('shows an enum with no short labels by its titles, never by its raw values, with no subtitle', async () => {
    withPlainEnum()
    const w = await mountDetail([link('S1', 'd1', { dtx_rich_mode: 'a' })])
    expect(options(w, 'dtx_rich_mode')).toEqual(['Not recorded', 'Alpha mode', 'Beta mode'])
    expect(subtitles(w, 'dtx_rich_mode')).toEqual(['Clear the value', undefined, undefined])
    expect(field(w, 'dtx_rich_mode').find('.lv-full').exists()).toBe(false)
  })

  it('says a value once in its guide’s callout when it has no short label', async () => {
    withPlainEnum()
    const w = await mountDetail([link('S1', 'd1', { dtx_rich_mode: 'b' })])
    expect(w.find('.lv-guide-entry[data-guide-key="dtx_rich_mode"] .lv-guide-current').text()).toBe('Beta mode.')
  })

  it('keeps the field’s title as its name, and gives the chosen value’s full title as its description', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'on' })])
    const state = select(w, RICH_STATE)
    expect(field(w, RICH_STATE).find('.stub-label').text()).toBe('State')
    expect(state.attributes('aria-label')).toBeUndefined()
    expect(describedBy(state)).toEqual(['lv-full'])
    expect(field(w, RICH_STATE).find('.lv-full').text()).toBe('Switched on')
    expect(field(w, RICH_STATE).findAll('.stub-tooltip').some(t => t.attributes('data-tooltip') === 'Switched on')).toBe(true)
    await choose(w, RICH_STATE, 'Not recorded')
    expect(field(w, RICH_STATE).find('.lv-full').exists()).toBe(false)
  })

  it('reads a boolean as Yes, No or Not recorded, never Not recorded as No', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_FLAG]: false })])
    expect(options(w, RICH_FLAG)).toEqual(['Not recorded', 'Yes', 'No'])
    expect((select(w, RICH_FLAG).element as HTMLSelectElement).value).toBe('2')
    await choose(w, RICH_FLAG, 'Not recorded')
    expect(lastChange(w).buffer).toEqual({ [RICH_FLAG]: null })
    await choose(w, RICH_FLAG, 'Yes')
    expect(lastChange(w).buffer).toEqual({ [RICH_FLAG]: true })
  })

  it('takes an empty number as not recorded, and keeps 0', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_COUNT]: 3 })])
    await type(w, RICH_COUNT, '')
    expect(lastChange(w).buffer).toEqual({ [RICH_COUNT]: null })
    await type(w, RICH_COUNT, '0')
    expect(lastChange(w).buffer).toEqual({ [RICH_COUNT]: 0 })
  })

  it('shows a recorded 0 as 0', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_COUNT]: 0 })])
    expect((input(w, RICH_COUNT).element as HTMLInputElement).value).toBe('0')
  })
})

describe('text with templates', () => {
  const skipped = (values: Record<string, unknown> = {}) => link('S1', 'd1', { [RICH_STATE]: 'skip', ...values })

  it('puts a template and its code, sets the code for its exact text, and the other code for any other', async () => {
    const w = await mountDetail([skipped()])
    await button(w, 'Handled upstream')!.trigger('click')
    expect(lastChange(w).buffer).toEqual({ [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' })
    await type(w, RICH_REASON, 'Handled\tupstream ')
    expect(lastChange(w).buffer[RICH_REASON_CODE]).toBe('done')
    await type(w, RICH_REASON, 'Elsewhere')
    expect(lastChange(w).buffer).toEqual({ [RICH_REASON]: 'Elsewhere', [RICH_REASON_CODE]: 'other' })
  })

  // A template is a control people use, not a hint: in the secondary colour and outlined, as the buttons beside it,
  // so it never reads as disabled on the dark theme.
  it('shows each template as an enabled secondary control, outlined', async () => {
    const w = await mountDetail([skipped()])
    const template = button(w, 'Handled upstream')!
    expect(template.classes()).toContain('lv-chip')
    expect(template.attributes()).toMatchObject({ color: 'secondary', variant: 'outlined' })
    expect(template.attributes('disabled')).toBeUndefined()
  })

  it('clears both when the text is emptied', async () => {
    const w = await mountDetail([skipped({ [RICH_REASON]: 'x', [RICH_REASON_CODE]: 'other' })])
    await type(w, RICH_REASON, '')
    expect(lastChange(w).buffer).toEqual({ [RICH_REASON]: null, [RICH_REASON_CODE]: null })
  })

  it('shows the code under the text, under its own title, and never as a field', async () => {
    const w = await mountDetail([skipped({ [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' })])
    expect(field(w, RICH_REASON_CODE).exists()).toBe(false)
    // The code key is no column, so it has no short labels: its title shows, never the raw constant.
    expect(field(w, RICH_REASON).find('.lv-code').text()).toBe('Reason code: Done elsewhere')
  })

  it('counts its length in code points', async () => {
    const w = await mountDetail([skipped()])
    await type(w, RICH_REASON, String.fromCodePoint(0x1f600).repeat(3))
    expect(field(w, RICH_REASON).find('.lv-counter').text()).toBe('3 / 10')
  })
})

describe('a field shown only for some values', () => {
  it('clears a hidden field that holds a value, and gives it back when shown again', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'x', [RICH_REASON_CODE]: 'other' })])
    await choose(w, RICH_STATE, 'On')
    expect(field(w, RICH_REASON).exists()).toBe(false)
    expect(lastChange(w).buffer).toEqual({ [RICH_STATE]: 'on', [RICH_REASON]: null, [RICH_REASON_CODE]: null })
    await choose(w, RICH_STATE, 'Skip')
    expect(lastChange(w).buffer).toEqual({})
  })

  it("gives back the person's own edit from before the hide", async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'x', [RICH_REASON_CODE]: 'other' })])
    await type(w, RICH_REASON, 'mine')
    await choose(w, RICH_STATE, 'On')
    await choose(w, RICH_STATE, 'Skip')
    expect(lastChange(w).buffer).toEqual({ [RICH_REASON]: 'mine' })
  })

  it('keeps the text as typed when it is typed back to the shown text but for a space', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'abc', [RICH_REASON_CODE]: 'other' })])
    await type(w, RICH_REASON, 'abc d')
    await type(w, RICH_REASON, 'abc ')
    expect(lastChange(w).buffer).toEqual({})
    expect((input(w, RICH_REASON).element as HTMLInputElement).value).toBe('abc ')
  })

  it('puts nothing for a hidden field with nothing recorded', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip' })])
    await choose(w, RICH_STATE, 'On')
    expect(lastChange(w).buffer).toEqual({ [RICH_STATE]: 'on' })
  })
})

describe('under each field', () => {
  it('says when the value was recorded, or that it changed and is not saved, and nothing under an empty field', async () => {
    const at = '2026-01-02T03:04:05Z'
    const w = await mountDetail(
      [{ ...link('S1', 'd1', { [RICH_LEVEL]: 'low', [RICH_FLAG]: true }), recordedAt: { [RICH_LEVEL]: at, [RICH_COUNT]: at } }],
      { buffer: { [RICH_FLAG]: false } },
    )
    const level = field(w, RICH_LEVEL).find('.lv-recorded')
    expect(level.text()).toBe(`Recorded ${shownDate(at)}`)
    expect(field(w, RICH_LEVEL).find('[data-tooltip="Recorded on this platform"]').exists()).toBe(true)
    // Not recorded over Never recorded said the same twice: an empty field shows no line, even with a date for it.
    expect(field(w, RICH_STATE).find('.lv-recorded').exists()).toBe(false)
    expect(field(w, RICH_COUNT).find('.lv-recorded').exists()).toBe(false)
    expect(w.text()).not.toContain('Never recorded')
    expect(field(w, RICH_FLAG).find('.lv-recorded').text()).toBe('Changed, not saved')
  })

  it("shows an incomplete value's note under its field", async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip' })])
    expect(field(w, RICH_STATE).find('.lv-incomplete').text()).toBe('Say why it is skipped.')
  })

  it('shows the optional hint once, above the sections, only where a value is optional', async () => {
    const bank = await mountDetail([], { holder: 'E1' })
    expect(bank.findAll('.lv-optional-hint').map(h => h.text())).toEqual(['Optional here'])
    expect(bank.find('.lv-section .lv-optional-hint').exists()).toBe(false)
    const before = bank.find('.lv-optional-hint').element.compareDocumentPosition(bank.find('.lv-section').element)
    expect(before & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no optional hint where a missing value is a gap', async () => {
    const ledger = await mountDetail([])
    expect(ledger.find('.lv-optional-hint').exists()).toBe(false)
  })
})

describe('links that disagree', () => {
  const conflicted = (key: string, recorded: unknown[], values: Record<string, unknown>, missingOnSome = false) => ({
    ...link('S1', 'd1', values),
    conflicts: { [key]: { recorded, missingOnSome } },
    edgeCount: 3,
  })

  it('says so, offers each recorded value and nothing that clears, and holds the choice as a heal', async () => {
    const w = await mountDetail([conflicted(RICH_LEVEL, ['low', 'high'], { [RICH_LEVEL]: 'low' }, true)])
    expect(field(w, RICH_LEVEL).find('.lv-conflict-line').text())
      .toBe('Recorded differently in 3 places; showing the weakest, and some with no value')
    const heals = field(w, RICH_LEVEL).findAll('.lv-heal').map(b => b.text())
    expect(heals).toEqual(['Make them all Low', 'Make them all High'])
    // Two fields can offer the same choice: the name says which field.
    expect(field(w, RICH_LEVEL).findAll('.lv-heal')[0].attributes('aria-label')).toBe('Level: make them all Low')
    await field(w, RICH_LEVEL).findAll('.lv-heal')[0].trigger('click')
    // The shown value itself, held so that Save sends it.
    expect(lastChange(w)).toEqual({ buffer: { [RICH_LEVEL]: 'low' }, heals: [RICH_LEVEL] })
    expect(field(w, RICH_LEVEL).find('.lv-conflict-line').text()).toBe('All will be set to Low when you save')
    await field(w, RICH_LEVEL).find('.lv-undo-heal').trigger('click')
    expect(lastChange(w)).toEqual({ buffer: {}, heals: [] })
  })

  it('drops the heal when the person then chooses the shown value back', async () => {
    const w = await mountDetail([conflicted(RICH_LEVEL, ['low', 'high'], { [RICH_LEVEL]: 'low' })])
    await field(w, RICH_LEVEL).findAll('.lv-heal')[1].trigger('click')
    expect(lastChange(w)).toEqual({ buffer: { [RICH_LEVEL]: 'high' }, heals: [RICH_LEVEL] })
    await choose(w, RICH_LEVEL, 'Low')
    expect(lastChange(w)).toEqual({ buffer: {}, heals: [] })
    expect(field(w, RICH_LEVEL).find('.lv-conflict-line').text()).toBe('Recorded differently in 3 places; showing the weakest')
  })

  it('heals a text with templates with its code', async () => {
    const w = await mountDetail([conflicted(RICH_REASON, ['a', 'Handled upstream'], { [RICH_STATE]: 'skip', [RICH_REASON]: 'a', [RICH_REASON_CODE]: 'other' })])
    await field(w, RICH_REASON).findAll('.lv-heal')[1].trigger('click')
    expect(lastChange(w)).toEqual({
      buffer: { [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' },
      heals: [RICH_REASON, RICH_REASON_CODE],
    })
  })

  it('heals a code that disagrees alone through its text', async () => {
    const w = await mountDetail([conflicted(RICH_REASON_CODE, ['other', 'done'], { [RICH_STATE]: 'skip', [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'other' })])
    const heals = field(w, RICH_REASON).findAll('.lv-heal')
    expect(heals.map(b => b.text())).toEqual(['Make them all Handled upstream'])
    await heals[0].trigger('click')
    expect(lastChange(w)).toEqual({
      buffer: { [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' },
      heals: [RICH_REASON, RICH_REASON_CODE],
    })
  })
})

describe('values no loaded module declares', () => {
  it('lists them as text, and Clear marks one for clearing', async () => {
    const w = await mountDetail([link('S1', 'd1', { dtx_gone_a: 'y', dtx_rich_old: 'z' })])
    const section = w.find('.lv-undeclared')
    expect(section.text()).toContain('From a module that is not loaded or no longer declared')
    expect(section.findAll('.lv-undeclared-value').map(r => r.text())).toEqual(['dtx_gone_a: y', 'dtx_rich_old: z'])
    await section.findAll('.lv-clear')[0].trigger('click')
    expect(lastChange(w).buffer).toEqual({ dtx_gone_a: null })
    expect(w.findAll('.lv-undeclared-row')[0].text()).toContain('Cleared, not saved')
  })
})

describe('refusals', () => {
  const refused = (code: string, keys: string[] = []) => mountDetail([link('S1', 'd1', { [RICH_LEVEL]: 'low' })], { refusals: [{ index: 0, code, keys }] })

  it('marks a refused field, says what to do, and points the field at the reason', async () => {
    const w = await refused('INVALID_VALUE', [RICH_LEVEL])
    const reason = field(w, RICH_LEVEL).find('.lv-refusal')
    expect(reason.text()).toBe('Not a valid value; choose another.')
    expect(select(w, RICH_LEVEL).attributes('aria-invalid')).toBe('true')
    // After the value's full title, which comes first.
    expect(select(w, RICH_LEVEL).attributes('aria-describedby')!.split(' ')).toEqual([`${field(w, RICH_LEVEL).find('.lv-full').attributes('id')}`, reason.attributes('id')])
    expect(field(w, RICH_LEVEL).attributes('data-refused')).toBe('true')
  })

  it.each([
    ['UNREGISTERED_KEY', "Its module is no longer loaded; this value can't be saved."],
    ['TOO_LARGE', 'Too long; shorten the text.'],
  ])('words %s on its field, with no discard', async (code, words) => {
    const w = await refused(code, [RICH_LEVEL])
    expect(field(w, RICH_LEVEL).find('.lv-refusal').text()).toBe(words)
    expect(w.find('.lv-discard-item').exists()).toBe(false)
  })

  it.each([
    ['NO_LINK', "Ledger no longer holds Card. Discard this item's changes."],
    ['NOT_IN_MODEL', 'Card was deleted. Discard its changes.'],
    ['NOT_A_HOLDER', "Ledger cannot hold data items. Discard this item's changes."],
    // A key of a shape the platform refuses before reading it: sending it again is refused the same way.
    ['BAD_KEY', "This field can't be saved. Discard this item's changes."],
  ])('puts %s at the top, with a way to discard the item', async (code, words) => {
    const w = await refused(code)
    expect(w.find('.lv-refusals-top').text()).toContain(words)
    await w.find('.lv-discard-item').trigger('click')
    expect(w.emitted('discard-item')).toHaveLength(1)
  })

  it.each([
    ['TOO_MANY', 'Too many changes for one save. Save again; if it repeats, save fewer items at a time.'],
    ['INVALID_INPUT', 'The save was malformed. Reload the page and try again.'],
    ['DUPLICATE_PAIR', 'This item was sent twice in one save. Save again.'],
  ])('words %s at the top, with no discard', async (code, words) => {
    const w = await refused(code)
    expect(w.find('.lv-refusals-top').text()).toContain(words)
    expect(w.find('.lv-discard-item').exists()).toBe(false)
  })

  it('puts a refusal of a key no field shows at the top, and names an unknown reason by its code', async () => {
    const w = await mountDetail([], { refusals: [{ index: 0, code: 'INVALID_VALUE', keys: ['dtx_rich_unknown'] }, { index: 0, code: 'ODD', keys: [] }] })
    expect(w.find('.lv-refusals-top').text()).toContain('Not a valid value; choose another.')
    expect(w.find('.lv-refusals-top').text()).toContain('Not saved. Reason code: ODD')
  })
})

describe('the guide', () => {
  it("shows the shown fields' entries in the form's order, and focus does not reorder them", async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'on' })])
    const keys = () => w.findAll('.lv-guide-entry').map(e => e.attributes('data-guide-key'))
    expect(keys()).toEqual([RICH_LEVEL, RICH_STATE])
    await select(w, RICH_STATE).trigger('focus')
    await select(w, RICH_STATE).trigger('focusin')
    expect(keys()).toEqual([RICH_LEVEL, RICH_STATE])
    expect(w.find('.lv-guide-entry').text()).toContain('How strong it is.')
    expect(w.find('.lv-guide-entry').text()).toContain('Look it up.')
  })

  it('is headed Guide, and gives each entry its description, its security impact as a block, and no value type', async () => {
    const w = await mountDetail([])
    expect(w.find('.lv-guide .lv-guide-heading').text()).toBe('Guide')
    const level = w.find(`.lv-guide-entry[data-guide-key="${RICH_LEVEL}"]`)
    expect(level.find('.lv-guide-intro').text()).toBe('How strong it is.')
    // A heading of its own above its text, as the step kinds have.
    expect(level.find('.lv-guide-impact-heading').text()).toBe('Security impact')
    expect(level.find('.lv-guide-impact-heading').element.tagName).toBe(level.find('.lv-guide-steps-type').element.tagName)
    expect(level.find('.lv-guide-impact').text()).toBe('More.')
    expect(w.find('.lv-guide').text()).not.toContain('Value type')
    expect(w.find('.lv-guide').text()).not.toContain('enum')
  })

  it('lists the how-to steps under a heading for each kind of step, in the order the kinds first come', async () => {
    m.getLinkFieldContributions.mockResolvedValue([{
      prefix: 'rich',
      contribution: {
        ...rich,
        guide: [{
          option_name: RICH_LEVEL,
          option_description: 'How strong it is.',
          how_to_obtain: [
            { type: 'manual_check', instruction: 'Look it up.' },
            { type: 'command', command: 'level --show' },
            { type: 'manual_check', instruction: 'Ask the owner.' },
            { instruction: 'Read the notes.' },
          ],
        }],
      },
    }])
    const w = await mountDetail([])
    const groups = w.findAll('.lv-guide-steps').map(g => [g.find('.lv-guide-steps-type').text(), g.findAll('li').map(li => li.text())])
    expect(groups).toEqual([
      ['Manual check', ['Look it up.', 'Ask the owner.']],
      ['Command', ['level --show']],
      ['Steps', ['Read the notes.']],
    ])
  })

  it('opens an entry with the chosen value, short label first, and follows the field', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'on' })])
    const current = () => w.find(`.lv-guide-entry[data-guide-key="${RICH_STATE}"] .lv-guide-current`)
    expect(current().find('strong').text()).toBe('On.')
    expect(current().text()).toBe('On. Switched on')
    expect(w.find(`.lv-guide-entry[data-guide-key="${RICH_LEVEL}"] .lv-guide-current`).exists()).toBe(false)
    await choose(w, RICH_STATE, 'Skip')
    expect(current().text()).toBe('Skip. Skipped')
    await choose(w, RICH_STATE, 'Not recorded')
    expect(current().exists()).toBe(false)
  })
})

/** The classes that name what a control's description reads, in its order. */
const describedBy = (control: { attributes: (name: string) => string | undefined }) =>
  (control.attributes('aria-describedby') ?? '').split(' ').filter(Boolean).map(id => document.getElementById(id)?.classList[0])

const disagreeing = (key: string, recorded: unknown[], values: Record<string, unknown>) => ({
  ...link('S1', 'd1', values),
  conflicts: { [key]: { recorded, missingOnSome: false } },
  edgeCount: 3,
})

describe('a hide', () => {
  it('buffers nothing when a read hides a field', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'x', [RICH_REASON_CODE]: 'other' })])
    m.getLinkValues.mockResolvedValue([link('S1', 'd1', { [RICH_STATE]: 'on', [RICH_REASON]: 'x', [RICH_REASON_CODE]: 'other' })])
    await store.reload()
    await flushPromises()
    expect(field(w, RICH_REASON).exists()).toBe(false)
    expect(changes(w)).toEqual([])
  })

  it('says what it will clear, under the field that hid it, and Undo puts that field back', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip', [RICH_REASON]: 'x', [RICH_REASON_CODE]: 'other' })])
    await choose(w, RICH_STATE, 'On')
    expect(field(w, RICH_STATE).find('.lv-hide-note').text()).toContain('Reason will be cleared when you save')
    await field(w, RICH_STATE).find('.lv-hide-undo').trigger('click')
    await flushPromises()
    expect(lastChange(w)).toEqual({ buffer: {}, heals: [] })
    expect(field(w, RICH_STATE).find('.lv-hide-note').exists()).toBe(false)
  })

  it('gives a heal back when the field shows again', async () => {
    const w = await mountDetail([disagreeing(RICH_REASON, ['a', 'Handled upstream'], { [RICH_STATE]: 'skip', [RICH_REASON]: 'a', [RICH_REASON_CODE]: 'other' })])
    await field(w, RICH_REASON).findAll('.lv-heal')[1].trigger('click')
    await choose(w, RICH_STATE, 'On')
    expect(lastChange(w).heals).toEqual([])
    await choose(w, RICH_STATE, 'Skip')
    expect(lastChange(w)).toEqual({
      buffer: { [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' },
      heals: [RICH_REASON, RICH_REASON_CODE],
    })
  })
})

describe('focus in the pane', () => {
  it('goes from a heal to its Undo, and from Undo back to the first heal', async () => {
    const w = await mountDetail([disagreeing(RICH_LEVEL, ['low', 'high'], { [RICH_LEVEL]: 'low' })])
    await field(w, RICH_LEVEL).findAll('.lv-heal')[1].trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(field(w, RICH_LEVEL).find('.lv-undo-heal').element)
    await field(w, RICH_LEVEL).find('.lv-undo-heal').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(field(w, RICH_LEVEL).find('.lv-heal').element)
  })

  it('goes from a Clear to the next, and from the last to the heading', async () => {
    const w = await mountDetail([link('S1', 'd1', { dtx_gone_a: 'y', dtx_rich_old: 'z' })])
    await w.findAll('.lv-clear')[0].trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.lv-clear').element)
    await w.find('.lv-clear').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('.lv-undeclared-heading').element)
  })
})

describe('what a field is described by', () => {
  it('reads the refusal first, then the conflict, then that it changed', async () => {
    const w = await mountDetail([disagreeing(RICH_LEVEL, ['low', 'high'], { [RICH_LEVEL]: 'low' })], {
      buffer: { [RICH_LEVEL]: 'high' },
      refusals: [{ index: 0, code: 'INVALID_VALUE', keys: [RICH_LEVEL] }],
    })
    expect(describedBy(select(w, RICH_LEVEL))).toEqual(['lv-full', 'lv-refusal', 'lv-conflict-line', 'lv-recorded'])
  })

  it('reads the code, the change, the notes and the counter of a text', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip' })])
    // The note sits under the field its condition names.
    expect(describedBy(select(w, RICH_STATE))).toEqual(['lv-full', 'lv-incomplete'])
    expect(describedBy(input(w, RICH_REASON))).toEqual(['lv-counter'])
    await type(w, RICH_REASON, 'abc')
    expect(describedBy(input(w, RICH_REASON))).toEqual(['lv-code', 'lv-recorded', 'lv-counter'])
  })

  it('names Undo by its field', async () => {
    const w = await mountDetail([disagreeing(RICH_LEVEL, ['low', 'high'], { [RICH_LEVEL]: 'low' })])
    await field(w, RICH_LEVEL).findAll('.lv-heal')[0].trigger('click')
    expect(field(w, RICH_LEVEL).find('.lv-undo-heal').attributes('aria-label')).toBe('Level: undo making them all the same')
  })

  it('shows the counter as an error over its limit', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip' })])
    await type(w, RICH_REASON, 'abcdefghijk')
    expect(field(w, RICH_REASON).find('.lv-counter').classes()).toContain('text-error')
  })

  it('cuts a long heal label, with the whole value in its name', async () => {
    const long = 'x'.repeat(60)
    const w = await mountDetail([disagreeing(RICH_REASON, [long, 'b'], { [RICH_STATE]: 'skip', [RICH_REASON]: long, [RICH_REASON_CODE]: 'other' })])
    const heal = field(w, RICH_REASON).find('.lv-heal')
    expect(heal.text()).toBe(`Make them all ${'x'.repeat(40)}…`)
    expect(heal.attributes('aria-label')).toBe(`Reason: make them all ${long}`)
  })
})

describe('a way out of a refusal', () => {
  it('drops a change to a key its module no longer declares', async () => {
    const w = await mountDetail([link('S1', 'd1', { dtx_gone_a: 'y' })], {
      buffer: { dtx_gone_a: null },
      refusals: [{ index: 0, code: 'UNREGISTERED_KEY', keys: ['dtx_gone_a'] }],
    })
    const drop = w.find('.lv-drop-change')
    expect(drop.text()).toBe('Drop this change')
    await drop.trigger('click')
    expect(lastChange(w).buffer).toEqual({})
    expect(changes(w).at(-1)[0].refusals ?? []).toEqual([])
  })

  it('keeps a refusal that names no key when a change is dropped', async () => {
    const w = await mountDetail([link('S1', 'd1', { dtx_gone_a: 'y' })], {
      buffer: { dtx_gone_a: null },
      refusals: [
        { index: 0, code: 'UNREGISTERED_KEY', keys: ['dtx_gone_a'] },
        { index: 0, code: 'NO_LINK', keys: [] },
      ],
    })
    await w.find('.lv-drop-change').trigger('click')
    expect(changes(w).at(-1)[0].refusals).toEqual([{ index: 0, code: 'NO_LINK', keys: [] }])
  })

  it('offers Discard for an item the platform will never take, whichever field it names', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_LEVEL]: 'low' })], { refusals: [{ index: 0, code: 'NO_LINK', keys: [RICH_LEVEL] }] })
    expect(w.find('.lv-discard-item').exists()).toBe(true)
  })
})

describe('module text', () => {
  it('shows markup in a module label and a guide description as text', async () => {
    m.getLinkFieldContributions.mockResolvedValue([{
      prefix: 'rich',
      contribution: { ...rich, label: '<i>Rich</i>', guide: rich.guide.map((g, i) => (i === 0 ? { ...g, option_description: '<b>Why</b>' } : g)) },
    }])
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip' })])
    expect(w.find('.lv-section-label').text()).toBe('<i>Rich</i>')
    expect(w.find(`.lv-guide-entry[data-guide-key="${RICH_STATE}"]`).text()).toContain('<b>Why</b>')
  })
})

describe('while saving', () => {
  it('takes no edit', async () => {
    const w = await mountDetail([link('S1', 'd1', { [RICH_STATE]: 'skip', dtx_gone_a: 'y' })], { saving: true })
    for (const control of w.findAll('select, input, button')) expect(control.attributes('disabled')).toBeDefined()
  })
})
