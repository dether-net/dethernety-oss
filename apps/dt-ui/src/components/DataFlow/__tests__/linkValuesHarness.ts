/**
 * Shared by the link values specs: the dt-core clients they replace, an example contribution, an inert link values
 * store for the window specs that do not exercise it, and stubs for the Vuetify tags whose slots the specs read. The
 * test build loads no Vuetify (see src/test-setup.ts), so an unresolved tag renders as a plain element and drops its
 * named slots; these stubs render them.
 *
 * A spec mocks dt-core with `vi.mock('@dethernety/dt-core', async () => (await import('./linkValuesHarness')).dtCoreMock())`
 * and imports `m` from here for the same mock functions.
 */
import { vi } from 'vitest'
import { defineComponent, h, ref, type PropType } from 'vue'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { formatDateTime } from '@/utils/formatDateTime'

/**
 * Vuetify without its components, for the date adapter the detail pane formats a recorded date with. A spec that
 * mounts the pane, alone or inside a dialog, adds it to its mount's `global.plugins`.
 */
export const datePlugin = createVuetify()

/** A recorded date as the pane shows it, through the same adapter. */
export const shownDate = (at: string): string => formatDateTime(datePlugin.date.instance, at)

export const m = {
  getLinkFieldContributions: vi.fn(),
  getLinkValues: vi.fn(),
  setLinkValues: vi.fn(),
  getLinkItemFieldValues: vi.fn(),
  setInstantiationAttributes: vi.fn(),
  setInstantiationAttributesWithStaleCount: vi.fn(),
  updateDataItem: vi.fn(),
  updateComponent: vi.fn(),
  updateBoundaryNode: vi.fn(),
  deleteComponent: vi.fn(),
  deleteBoundary: vi.fn(),
  getDescendants: vi.fn(),
  deleteDataItem: vi.fn(),
  createDataItem: vi.fn(),
  changeElementBinding: vi.fn(),
  dumpModelData: vi.fn(),
  getAttributesFromClassRelationship: vi.fn(),
  reconcileHeldFindings: vi.fn(),
  updateDataFlow: vi.fn(),
  setDataProtectionFacts: vi.fn(),
  getExposures: vi.fn(),
  getHeldExposuresAbout: vi.fn(),
  getComponentClass: vi.fn(),
  getBoundaryClass: vi.fn(),
  getComponentRepresentedModel: vi.fn(),
  getDataFlowClass: vi.fn(),
  getDataClass: vi.fn(),
}

// A default given below (`m.x.mockResolvedValue(...)` in a field) is set when a store builds its client: a spec sets its
// own answer for that call after the store exists.
export const dtCoreMock = async () => {
  // The pure link-field rules, unmocked: they come from their own subpath.
  const actual = await vi.importActual<typeof import('@dethernety/dt-core')>('@dethernety/dt-core/link-fields')
  // What the Add issue button knows of issues, unmocked.
  const { ISSUE_CAPS, ISSUE_SEVERITIES, ISSUE_STATUSES } = await vi.importActual<typeof import('@dethernety/dt-core')>('@dethernety/dt-core')
  return {
    ISSUE_CAPS,
    ISSUE_SEVERITIES,
    ISSUE_STATUSES,
    DtBoundary: class {
      updateBoundaryNode = m.updateBoundaryNode
      deleteBoundary = m.deleteBoundary
      getDescendants = m.getDescendants
      getBoundaryRepresentedModel = vi.fn().mockResolvedValue(null)
    },
    DtClass: class {
      getComponentClass = m.getComponentClass.mockResolvedValue(null)
      getBoundaryClass = m.getBoundaryClass.mockResolvedValue(null)
      getDataFlowClass = m.getDataFlowClass.mockResolvedValue(null)
      getDataClass = m.getDataClass.mockResolvedValue(null)
      getAttributesFromClassRelationship = m.getAttributesFromClassRelationship
      changeElementBinding = m.changeElementBinding
      setInstantiationAttributes = m.setInstantiationAttributes
      setInstantiationAttributesWithStaleCount = m.setInstantiationAttributesWithStaleCount
    },
    DtComponent: class {
      updateComponent = m.updateComponent
      deleteComponent = m.deleteComponent
      getComponentRepresentedModel = m.getComponentRepresentedModel.mockResolvedValue(null)
    },
    DtControl: class { getControls = vi.fn().mockResolvedValue([]) },
    DtDataflow: class {
      updateDataFlow = m.updateDataFlow
    },
    DtDataItem: class {
      deleteDataItem = m.deleteDataItem
      updateDataItem = m.updateDataItem
      createDataItem = m.createDataItem
      setDataProtectionFacts = m.setDataProtectionFacts
    },
    DtExposure: class {
      getExposures = m.getExposures.mockResolvedValue([])
      getHeldExposuresAbout = m.getHeldExposuresAbout
    },
    DtMitreAttack: class {},
    DtModel: class { dumpModelData = m.dumpModelData },
    DtModule: class {},
    DtUtils: class {
      handleError = vi.fn()
      performQuery = vi.fn().mockResolvedValue(null)
      performMutation = vi.fn().mockResolvedValue(null)
    },
    executeSupersedeFlow: vi.fn(),
    DtLinkValues: class {
      getLinkFieldContributions = m.getLinkFieldContributions
      getLinkValues = m.getLinkValues
      setLinkValues = m.setLinkValues
      getLinkItemFieldValues = m.getLinkItemFieldValues
      reconcileHeldFindings = m.reconcileHeldFindings
    },
    linkHolderTypeOf: actual.linkHolderTypeOf,
    linkValueAbsent: actual.linkValueAbsent,
    linkValueGap: actual.linkValueGap,
    linkValueIncomplete: actual.linkValueIncomplete,
  }
}

export const LEVEL = 'dtx_example_level'
export const MODE = 'dtx_example_mode'
export const NOTE = 'dtx_example_note'
export const KIND = 'dtx_alpha_kind'

export const example = {
  target: 'dataItemHolder',
  label: 'Example',
  properties: {
    [LEVEL]: { type: 'string', title: 'Level' },
    [MODE]: { type: 'string', title: 'Mode' },
    [NOTE]: { type: 'string', title: 'Note' },
  },
  columns: [LEVEL, MODE],
  shortLabels: { [LEVEL]: { low: 'Low', high: 'High' }, [MODE]: { off: 'Off', on: 'On' } },
  gapHolderTypes: ['STORE', 'PROCESS'],
  optionalHint: 'Optional on this element',
  weakestFirst: { [LEVEL]: ['low', 'high'], [MODE]: ['off', 'on'] },
  incompleteWhen: [{ key: MODE, equals: ['off'], missing: NOTE, note: 'Say why it is off.' }],
}

export const alpha = {
  target: 'dataItemHolder',
  label: 'Alpha',
  properties: { [KIND]: { type: 'string', title: 'Kind' } },
  columns: [KIND],
  shortLabels: { [KIND]: { a: 'A' } },
  gapHolderTypes: ['STORE'],
  weakestFirst: { [KIND]: ['a'] },
}

export const CONTRIBUTIONS = [{ prefix: 'example', contribution: example }, { prefix: 'alpha', contribution: alpha }]

export const link = (holderId: string, dataItemId: string, values: Record<string, unknown>) =>
  ({ holderId, dataItemId, values, recordedAt: {}, conflicts: {}, edgeCount: 1 })

export const node = (id: string, type: string, label: string, dataItems: string[] = []) =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label, description: '', dataItems, controls: [] } })

/**
 * A store joined to `d1` by two links, as the platform lists it: the item once per link. Load it through the flow
 * store's `fetchData` (with `m.dumpModelData` answering `dumpWith(...)`), as the editor does.
 */
export const twiceListed = () => node('S2', 'STORE', 'Archive', ['d1', 'd1'])

/** A model dump, as dt-core's `dumpModelData` answers it, holding the given components and data items. */
export const dumpWith = (components: unknown[], dataItems: unknown[]) => ({
  currentModel: { id: 'M1', name: 'Model' },
  components,
  boundaries: [],
  dataFlows: [],
  dataItems,
  modules: [],
  defaultBoundary: node('B0', 'BOUNDARY', 'Root'),
})

/**
 * The platform's answer to a component save: the writer is sent only the edited paths, and answers with the whole
 * element, from the node the flow store holds.
 */
export const serverComponent = (nodes: readonly any[], updatedNode: any) => {
  const held: any = nodes.find(n => n.id === updatedNode.id)
  const data = { ...held.data, ...updatedNode.data }
  return {
    id: held.id,
    name: data.label,
    type: held.type,
    description: data.description,
    positionX: held.position.x,
    positionY: held.position.y,
    parentBoundary: null,
    controls: (data.controls ?? []).map((id: string) => ({ id })),
    dataItems: (data.dataItems ?? []).map((id: string) => ({ id })),
  }
}

/**
 * The link values store module for a window spec that mocks the flow store with a plain object (which has no
 * `$onAction` to follow): `vi.mock('@/stores/linkValuesStore', async () => (await import(...)).inertLinkValuesStore())`.
 */
export const inertLinkValuesStore = () => ({
  useLinkValuesStore: () => ({ status: 'idle', ensure: vi.fn(), gapItemIds: () => [] }),
  holderTypeOf: () => null,
})

export const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

/**
 * Renders `#top`, each header's `#header.<key>` slot, each row's `#item.<key>` slot and `#bottom`, from the props it is
 * given. Every row renders, whatever the page or the sort; the page, the page size and the sort it is bound to are on
 * the table as `data-page`, `data-items-per-page` and `data-sort-by`, its density, fixed header and hidden default footer
 * as `data-density`, `data-fixed-header` and `data-hide-default-footer`. A row takes what its `row-props` give it, its
 * class and listeners included, and a click on it emits `click:row` with its item, as Vuetify's table does.
 */
export const VDataTableStub = defineComponent({
  name: 'VDataTable',
  props: {
    headers: { type: Array as PropType<any[]>, default: () => [] },
    items: { type: Array as PropType<any[]>, default: () => [] },
    page: { type: [Number, String], default: undefined },
    itemsPerPage: { type: [Number, String], default: undefined },
    sortBy: { type: Array as PropType<{ key: string, order?: string }[]>, default: undefined },
    rowProps: { type: Function as PropType<(data: { item: any }) => Record<string, unknown>>, default: undefined },
    density: { type: String, default: undefined },
    fixedHeader: { type: Boolean, default: false },
    hideDefaultFooter: { type: Boolean, default: false },
    modelValue: { type: Array as PropType<string[]>, default: () => [] },
  },
  emits: ['update:page', 'update:itemsPerPage', 'update:sortBy', 'update:modelValue', 'click:row'],
  setup (props, { slots, emit }) {
    // The select cell's slot gets what Vuetify's gives it: the item, and whether it is selected and how to toggle it.
    const selectSlot = (item: any) => {
      const internalItem = { value: item.id, raw: item }
      return {
        item,
        internalItem,
        isSelected: (one: { value: string }) => props.modelValue.includes(one.value),
        toggleSelect: (one: { value: string }) => emit('update:modelValue', props.modelValue.includes(one.value)
          ? props.modelValue.filter(id => id !== one.value)
          : [...props.modelValue, one.value]),
      }
    }
    // A row takes everything its row-props give it, as Vuetify's does, and a click on it emits click:row.
    const row = (item: any) => {
      const { class: rowClass, ...rest } = props.rowProps?.({ item }) ?? {}
      return {
        ...rest,
        class: ['stub-row', rowClass],
        'data-id': item.id,
        onClick: (event: MouseEvent) => {
          ;(rest.onClick as ((e: MouseEvent) => void) | undefined)?.(event)
          emit('click:row', event, { item })
        },
      }
    }
    return () => h('div', {
      class: 'stub-table',
      'data-page': props.page,
      'data-items-per-page': props.itemsPerPage,
      'data-sort-by': props.sortBy ? JSON.stringify(props.sortBy) : undefined,
      'data-density': props.density,
      'data-fixed-header': String(props.fixedHeader),
      'data-hide-default-footer': String(props.hideDefaultFooter),
    }, [
      slots.top?.(),
      h('div', { class: 'stub-headers' }, props.headers.map(header =>
        h('div', { class: 'stub-header', 'data-key': header.key }, slots[`header.${header.key}`]?.({ column: header }) ?? header.title),
      )),
      ...props.items.map(item => h('div', row(item), props.headers.map(header =>
        h('div', { class: 'stub-cell', 'data-key': header.key },
          slots[`item.${header.key}`]?.(header.key === 'data-table-select' ? selectSlot(item) : { item }) ?? String(item[header.key] ?? '')),
      ))),
      slots.bottom?.(),
    ])
  },
})

/**
 * The activator, and the tooltip's text beside it; when its owner drives it, whether it is open, as `data-open`; its
 * width limit, when it has one, as `data-max-width`.
 */
export const VTooltipStub = defineComponent({
  name: 'VTooltip',
  props: {
    text: { type: String, default: '' },
    modelValue: { type: Boolean, default: undefined },
    maxWidth: { type: [Number, String], default: undefined },
  },
  setup (props, { slots }) {
    return () => h('span', {
      class: 'stub-tooltip',
      'data-tooltip': props.text,
      'data-open': props.modelValue === undefined ? undefined : String(props.modelValue),
      'data-max-width': props.maxWidth === undefined ? undefined : String(props.maxWidth),
    }, slots.activator?.({ props: {} }))
  },
})

/**
 * A menu: its activator, which a click opens and closes, and its content while open, in a `.stub-menu-content`. Open
 * or closed is on it as `data-open`; each change is emitted as `update:modelValue`, as Vuetify's menu does.
 */
export const VMenuStub = defineComponent({
  name: 'VMenu',
  props: { modelValue: { type: Boolean, default: undefined } },
  emits: ['update:modelValue'],
  setup (props, { slots, emit }) {
    const inner = ref(false)
    const isOpen = () => props.modelValue ?? inner.value
    const set = (open: boolean) => {
      inner.value = open
      emit('update:modelValue', open)
    }
    return () => h('span', { class: 'stub-menu', 'data-open': String(isOpen()) }, [
      slots.activator?.({ props: { onClick: () => set(!isOpen()) }, isActive: isOpen() }),
      isOpen() ? h('div', { class: 'stub-menu-content' }, slots.default?.()) : null,
    ])
  },
})

/** A native button; its other props stay as attributes, so a spec can find it by its icon. */
export const VBtnStub = defineComponent({
  name: 'VBtn',
  props: { disabled: { type: Boolean, default: false } },
  setup (props, { slots }) {
    return () => h('button', { type: 'button', disabled: props.disabled }, slots.default?.())
  },
})

export const vuetifyStubs = { VDataTable: VDataTableStub, VTooltip: VTooltipStub, VBtn: VBtnStub }

/**
 * A dialog that renders its content only while open, as Vuetify's does, with its attributes and listeners on the
 * element that stands for the dialog. It emits `afterEnter` once open, as Vuetify does after its transition.
 */
export const VDialogStub = defineComponent({
  name: 'VDialog',
  props: { modelValue: { type: Boolean, default: false } },
  emits: ['afterEnter', 'update:modelValue'],
  setup (props, { slots, emit }) {
    let entered = false
    return () => {
      if (!props.modelValue) {
        entered = false
        return null
      }
      if (!entered) {
        entered = true
        void Promise.resolve().then(() => emit('afterEnter'))
      }
      return h('div', { class: 'stub-dialog', role: 'dialog' }, slots.default?.())
    }
  },
})

/**
 * A native select over `items` ({ title, subtitle?, value }), emitting the chosen item's own value. An option's text
 * is its title, its own value is on it as `data-value` (its `value` is its index), and its subtitle as `data-subtitle`; whether the list items take the item's props (which is how
 * Vuetify shows a subtitle) is on the label as `data-item-props`, and the list's line count as `data-list-lines`.
 * Attributes such as `aria-describedby` go to the select.
 */
export const VSelectStub = defineComponent({
  name: 'VSelect',
  inheritAttrs: false,
  props: {
    modelValue: { type: null, default: undefined },
    items: { type: Array as PropType<{ title: string, subtitle?: string, value: unknown }[]>, default: () => [] },
    itemProps: { type: [Boolean, Function], default: undefined },
    listProps: { type: Object as PropType<{ lines?: unknown }>, default: undefined },
    label: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup (props, { attrs, emit }) {
    return () => h('label', {
      class: 'stub-select',
      'data-item-props': props.itemProps === undefined ? undefined : String(props.itemProps),
      'data-list-lines': props.listProps === undefined ? undefined : String(props.listProps.lines),
    }, [
      h('span', { class: 'stub-label' }, props.label),
      h('select', {
        ...attrs,
        disabled: props.disabled,
        value: String(props.items.findIndex(item => item.value === props.modelValue)),
        onChange: (event: Event) => emit('update:modelValue', props.items[Number((event.target as HTMLSelectElement).value)]?.value),
      }, props.items.map((item, index) => h('option', { value: String(index), 'data-value': String(item.value), 'data-subtitle': item.subtitle }, item.title))),
    ])
  },
})

/** A native input, emitting its text. */
export const VTextFieldStub = defineComponent({
  name: 'VTextField',
  inheritAttrs: false,
  props: {
    modelValue: { type: null, default: undefined },
    label: { type: String, default: '' },
    type: { type: String, default: 'text' },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup (props, { attrs, emit }) {
    return () => h('label', { class: 'stub-text-field' }, [
      h('span', { class: 'stub-label' }, props.label),
      h('input', {
        ...attrs,
        type: props.type,
        disabled: props.disabled,
        value: props.modelValue ?? '',
        onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
      }),
    ])
  },
})

/**
 * A field as Vuetify's v-select renders one with a chosen value: a hidden input for the value, before the field's own
 * input. A hidden input takes no focus in a browser; a spec registers this as `VTextField` to see focus pass it by.
 */
export const HiddenFirstFieldStub = defineComponent({
  name: 'VTextField',
  inheritAttrs: false,
  props: {
    modelValue: { type: null, default: undefined },
    label: { type: String, default: '' },
  },
  setup (props, { attrs }) {
    return () => h('label', { class: 'stub-text-field' }, [
      h('span', { class: 'stub-label' }, props.label),
      h('input', { type: 'hidden', value: props.modelValue ?? '' }),
      h('input', { ...attrs, class: 'stub-visible', value: props.modelValue ?? '' }),
    ])
  },
})

/** The stubs a link values dialog spec needs. */
export const dialogStubs = {
  ...vuetifyStubs,
  VDialog: VDialogStub,
  VSelect: VSelectStub,
  VTextField: VTextFieldStub,
}

// A link values form over these stubs: a field by its key, its control, and the ways a person changes it.
export const field = (w: VueWrapper<any>, key: string) => w.find(`[data-field-key="${key}"]`)
export const select = (w: VueWrapper<any>, key: string) => field(w, key).find('select')
export const input = (w: VueWrapper<any>, key: string) => field(w, key).find('input')
export const options = (w: VueWrapper<any>, key: string) => select(w, key).findAll('option').map(o => o.text())
export const subtitles = (w: VueWrapper<any>, key: string) => select(w, key).findAll('option').map(o => o.attributes('data-subtitle'))
export const choose = async (w: VueWrapper<any>, key: string, title: string) => {
  const index = options(w, key).indexOf(title)
  // A title the field does not offer would choose nothing, so a case could pass on a choice never made: a title, never
  // its index, and only one the field offers.
  if (index < 0) throw new Error(`${key} offers no "${title}": ${options(w, key).join(', ')}`)
  await select(w, key).setValue(String(index))
  await flushPromises()
}
/** Chooses the item of a select with this value, the select found by a selector; it must offer it. */
export const pickValue = async (w: VueWrapper<any>, selector: string, value: string) => {
  const select = w.find(selector)
  const option = select.findAll('option').find(o => o.attributes('data-value') === value)
  if (!option) throw new Error(`${selector} offers no value "${value}"`)
  await select.setValue(option.attributes('value') ?? '')
  await flushPromises()
}
export const type = async (w: VueWrapper<any>, key: string, text: string) => {
  await input(w, key).setValue(text)
  await flushPromises()
}
export const button = (w: VueWrapper<any>, text: string) => w.findAll('button').find(b => b.text().trim() === text)

export const RICH_LEVEL = 'dtx_rich_level'
export const RICH_STATE = 'dtx_rich_state'
export const RICH_REASON = 'dtx_rich_reason'
export const RICH_REASON_CODE = 'dtx_rich_reason_code'
export const RICH_FLAG = 'dtx_rich_flag'
export const RICH_COUNT = 'dtx_rich_count'

/** A contribution with every kind of field the detail pane renders. */
export const rich = {
  target: 'dataItemHolder',
  label: 'Rich',
  properties: {
    [RICH_LEVEL]: { type: 'string', title: 'Level', oneOf: [{ const: 'low', title: 'Low level' }, { const: 'high', title: 'High level' }] },
    [RICH_STATE]: { type: 'string', title: 'State', oneOf: [{ const: 'on', title: 'Switched on' }, { const: 'skip', title: 'Skipped' }] },
    [RICH_REASON]: { type: 'string', title: 'Reason', maxLength: 10 },
    [RICH_REASON_CODE]: { type: 'string', title: 'Reason code', oneOf: [{ const: 'done', title: 'Done elsewhere' }, { const: 'other', title: 'Other' }] },
    [RICH_FLAG]: { type: 'boolean', title: 'Flag' },
    [RICH_COUNT]: { type: 'integer', title: 'Count' },
  },
  columns: [RICH_LEVEL, RICH_STATE],
  // Short labels for the columns only, as the contract promises them: the code key shows its titles.
  shortLabels: {
    [RICH_LEVEL]: { low: 'Low', high: 'High' },
    [RICH_STATE]: { on: 'On', skip: 'Skip' },
  },
  gapHolderTypes: ['STORE'],
  optionalHint: 'Optional here',
  weakestFirst: { [RICH_LEVEL]: ['low', 'high'], [RICH_STATE]: ['skip', 'on'], [RICH_REASON_CODE]: ['other', 'done'] },
  incompleteWhen: [{ key: RICH_STATE, equals: ['skip'], missing: RICH_REASON, note: 'Say why it is skipped.' }],
  showWhen: { [RICH_REASON]: { key: RICH_STATE, equals: ['skip'] } },
  suggestions: {
    [RICH_REASON]: { codeKey: RICH_REASON_CODE, otherCode: 'other', items: [{ text: 'Handled upstream', code: 'done' }] },
  },
  guide: [
    { option_name: RICH_STATE, option_description: 'Whether it is on.', value_type: 'enum', security_impact: 'Some.', how_to_obtain: [] },
    { option_name: RICH_LEVEL, option_description: 'How strong it is.', value_type: 'enum', security_impact: 'More.', how_to_obtain: [{ type: 'manual', instruction: 'Look it up.' }] },
    { option_name: RICH_REASON, option_description: 'Why it is skipped.', value_type: 'string', security_impact: 'Little.', how_to_obtain: [] },
  ],
}

export const RICH_CONTRIBUTIONS = [{ prefix: 'rich', contribution: rich }]

export const COVER = 'dtx_sample_cover'
export const STRENGTH = 'dtx_sample_strength'
export const PLACE = 'dtx_sample_place'
export const SPARE = 'dtx_sample_spare'

const choice = (title: string, values: Record<string, string>) =>
  ({ type: 'string', title, oneOf: Object.entries(values).map(([value, label]) => ({ const: value, title: label })) })

/**
 * One question with follow-ups, each asked only after some of its answers. Only the first question is a column; an asked
 * follow-up left empty, and any question answered Unknown, is incomplete.
 */
export const sample = {
  target: 'dataItemHolder',
  label: 'Sample',
  properties: {
    [COVER]: choice('Cover', { none: 'None', outer: 'Outer', inner: 'Inner', unknown: 'Unknown', absent: 'Not kept' }),
    [STRENGTH]: choice('Strength', { weak: 'Weak', strong: 'Strong', unknown: 'Unknown' }),
    [PLACE]: choice('Place', { near: 'Near', far: 'Far', unknown: 'Unknown' }),
    [SPARE]: choice('Spare', { open: 'Open', closed: 'Closed', unknown: 'Unknown' }),
  },
  columns: [COVER],
  shortLabels: { [COVER]: { none: 'None', outer: 'Outer', inner: 'Inner', unknown: 'Unknown', absent: 'Not kept' } },
  gapHolderTypes: ['STORE', 'BOUNDARY'],
  optionalHint: 'Optional here',
  weakestFirst: {
    [COVER]: ['none', 'outer', 'unknown', 'inner', 'absent'],
    [STRENGTH]: ['weak', 'unknown', 'strong'],
    [PLACE]: ['near', 'unknown', 'far'],
    [SPARE]: ['open', 'unknown', 'closed'],
  },
  incompleteWhen: [
    { key: COVER, equals: ['outer', 'inner'], missing: STRENGTH, note: 'Strength is not recorded.' },
    { key: COVER, equals: ['outer', 'inner'], missing: PLACE, note: 'Place is not recorded.' },
    { key: COVER, equals: ['none', 'outer'], missing: SPARE, note: 'Spare is not recorded.' },
    { key: COVER, equals: ['unknown'], note: 'Cover is not known.' },
    { key: STRENGTH, equals: ['unknown'], note: 'Strength is not known.' },
    { key: PLACE, equals: ['unknown'], note: 'Place is not known.' },
    { key: SPARE, equals: ['unknown'], note: 'Spare is not known.' },
  ],
  showWhen: {
    [STRENGTH]: { key: COVER, equals: ['outer', 'inner'] },
    [PLACE]: { key: COVER, equals: ['outer', 'inner'] },
    [SPARE]: { key: COVER, equals: ['none', 'outer'] },
  },
  guide: [{ option_name: COVER, option_description: 'What covers the copy.', value_type: 'enum', security_impact: 'Some.', how_to_obtain: [] }],
}

export const SAMPLE_CONTRIBUTIONS = [{ prefix: 'sample', contribution: sample }]
