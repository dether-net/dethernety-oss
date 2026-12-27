// @vitest-environment happy-dom
/**
 * DataDialog "Discard and change class" must revert ALL edited fields.
 *
 * onClassChangeDiscard used to restore only name/description, then apply the new class and
 * submit — so the discarded sensitivity/regulatoryFlags were persisted and dirty attributes
 * were written under the NEW class relationship. It now reuses revertPending (full revert
 * from initialState) plus a synchronous attributesDirty=false, so onSubmit persists only the
 * class change with the ORIGINAL general fields and skips saveAttributes.
 *
 * Harness mirrors ControlDialog.test.ts: no Pinia, stores mocked directly, shallowMount
 * auto-stubs children, internals reached via DataDialog's defineExpose seam.
 */
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'

const DATA_ITEM = {
  name: 'N',
  description: 'D',
  dataClass: { id: 'classA' },
  sensitivity: 'LOW',
  regulatoryFlags: ['GDPR'],
  origin: 'THIRD_PARTY',
  isCredential: false,
}

const mocks = vi.hoisted(() => ({
  flow: {
    getDataItem: vi.fn(),
    getDataClass: vi.fn().mockResolvedValue(null),
    getExposures: vi.fn().mockResolvedValue([]),
    getAttributesFromClassRelationship: vi.fn().mockResolvedValue({}),
    setInstantiationAttributesWithStaleCount: vi.fn().mockResolvedValue(1),
    updateDataItem: vi.fn().mockResolvedValue(true),
    isOperationLoading: vi.fn().mockReturnValue(false),
    createDataItem: vi.fn().mockResolvedValue({ id: 'd1' }),
    selectedItem: { id: 'el1' } as { id: string } | null,
    modelId: 'm1',
  },
}))

vi.mock('@/stores/flowStore', () => ({ useFlowStore: () => mocks.flow }))
// The stubbed-out AttributesForm statically imports @jsonforms/vue-vuetify, which pulls Vuetify component CSS that Vitest's node env can't parse.
// Mock the package to cut that chain for every importer in the graph at once.
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))

import DataDialog from '../DataDialog.vue'
import AttributesDialog from '@/components/DataFlow/AttributesDialog.vue'
import SettingsAttributesTab from '@/components/DataFlow/SettingsTabs/SettingsAttributesTab.vue'
import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
import dataDialogSource from '../DataDialog.vue?raw'

interface Exposed {
  onClassChangeDiscard: () => Promise<void>
  onSubmit: () => Promise<void>
  name: string
  description: string
  dataClass: string | null
  sensitivity: string | null
  regulatoryFlags: string[]
  origin: string | null
  isCredential: boolean | null
  attributesDirty: boolean
  pendingClassId: string | null
  initialState: { name: string; description: string; dataClass: string | null; sensitivity: string | null; regulatoryFlags: string[]; origin: string | null; isCredential: boolean | null }
  lastLoadedAttributes: object
  storedAttributeKeys: Record<string, unknown>
  pendingAttributes: object
  saveAttributes: () => Promise<void>
  onAttributesChanged: (data: object) => void
}

// v-hover exposes a scoped slot ({ isHovering, props }); the shallowMount auto-stub doesn't
// supply those, so the template's destructure throws. Stub it to pass inert slot props.
const stubs = {
  'v-hover': { template: '<div><slot :isHovering="false" :props="{}" /></div>' },
}

const mountDialog = () =>
  shallowMount(DataDialog, {
    props: { show: true, action: 'edit', id: 'd1' },
    global: { stubs },
  })

const vm = (w: ReturnType<typeof mountDialog>) => w.vm as unknown as Exposed

beforeEach(() => {
  vi.clearAllMocks()
  mocks.flow.getDataItem.mockReturnValue({ ...DATA_ITEM, regulatoryFlags: [...DATA_ITEM.regulatoryFlags] })
})

describe('DataDialog — discard-and-change-class reverts every edited field', () => {
  it('persists only the class change with the original sensitivity/flags and no stale attributes', async () => {
    const wrapper = mountDialog()
    await flushPromises() // let onMounted getCurrentDataItem seed initialState

    // The user edited sensitivity/flags/attributes, then chose a different class + Discard.
    vm(wrapper).sensitivity = 'HIGH'
    vm(wrapper).regulatoryFlags = ['GDPR', 'HIPAA']
    vm(wrapper).attributesDirty = true
    vm(wrapper).pendingClassId = 'classB'

    await vm(wrapper).onClassChangeDiscard()

    // Only the class change is persisted, and the discarded edits are no longer merely CORRECT in the
    // payload — they are absent from it. A save now carries what the user changed, and after the revert
    // the only thing that changed is the class, so there is nothing left for a discard to get right.
    expect(mocks.flow.updateDataItem).toHaveBeenCalledTimes(1)
    expect(mocks.flow.updateDataItem).toHaveBeenCalledWith({ dataItemId: 'd1', classId: 'classB' })
    // The discarded dirty attributes are NOT flushed under the new class.
    expect(mocks.flow.setInstantiationAttributesWithStaleCount).not.toHaveBeenCalled()
  })
})

/**
 * A save carries what the user changed.
 *
 * Everything in `initialState` is a snapshot taken when the dialog opened, so a save that writes it back
 * asserts a view of the item that may be minutes old. For sensitivity and the regulatory flags it was
 * worse than stale: the writer read an ABSENCE as a clear, so sending them was the only way not to wipe
 * them — and sending them is what reverted whatever anybody else had set.
 *
 * The negative assertions carry the finding. Without them every test here is satisfied by a dialog that
 * still sends all five fields, since all five includes the one being asserted.
 */
// Data holdings, or a link, open an item's dialog with nothing selected on the canvas: an edit needs no element, only a
// create does (the new item goes on it).
describe('DataDialog — an attribute save', () => {
  it('leaves reading the findings again to the store\'s counter, so one save gives one read', async () => {
    const w = mountDialog()
    await flushPromises()
    vm(w).dataClass = 'classA'
    vm(w).onAttributesChanged({ encrypted: true })
    mocks.flow.getExposures.mockClear()
    mocks.flow.setInstantiationAttributesWithStaleCount.mockResolvedValueOnce({ success: true, staleFlippedCount: 0 })
    await vm(w).saveAttributes()
    await flushPromises()
    expect(mocks.flow.setInstantiationAttributesWithStaleCount).toHaveBeenCalledTimes(1)
    expect(mocks.flow.getExposures).not.toHaveBeenCalled()
  })
})

describe('DataDialog — with nothing selected on the canvas', () => {
  afterEach(() => { mocks.flow.selectedItem = { id: 'el1' } })

  it('saves an edit', async () => {
    mocks.flow.selectedItem = null
    const w = mountDialog()
    await flushPromises()
    mocks.flow.updateDataItem.mockClear()
    vm(w).name = 'renamed'
    await vm(w).onSubmit()
    expect(mocks.flow.updateDataItem).toHaveBeenCalledWith({ dataItemId: 'd1', name: 'renamed' })
  })

  it('creates nothing', async () => {
    mocks.flow.selectedItem = null
    const w = shallowMount(DataDialog, { props: { show: true, action: 'create', id: null } as any, global: { stubs } })
    await flushPromises()
    vm(w).name = 'New'
    await vm(w).onSubmit()
    expect(mocks.flow.createDataItem).not.toHaveBeenCalled()
  })
})

describe('DataDialog — a save carries only what changed', () => {
  const lastSave = () => mocks.flow.updateDataItem.mock.calls.at(-1)![0]

  /** Mount, let the seed land, and forget the mount-time noise. */
  const ready = async () => {
    const w = mountDialog()
    await flushPromises()
    mocks.flow.updateDataItem.mockClear()
    return w
  }

  it('sends the name alone on a rename', async () => {
    const w = await ready()
    vm(w).name = 'renamed'

    await vm(w).onSubmit()

    expect(lastSave()).toEqual({ dataItemId: 'd1', name: 'renamed' })
  })

  it('sends the description alone', async () => {
    const w = await ready()
    vm(w).description = 'edited'

    await vm(w).onSubmit()

    expect(lastSave()).toEqual({ dataItemId: 'd1', description: 'edited' })
  })

  it('sends the sensitivity alone, and does not re-assert the name beside it', async () => {
    const w = await ready()
    vm(w).sensitivity = 'HIGH'

    await vm(w).onSubmit()

    expect(lastSave()).toEqual({ dataItemId: 'd1', sensitivity: 'HIGH' })
  })

  // A clear is an edit, and it has to survive as one all the way to the writer — an absence there means
  // the opposite.
  it('sends an explicit null when the sensitivity is cleared', async () => {
    const w = await ready()
    vm(w).sensitivity = null

    await vm(w).onSubmit()

    expect(lastSave()).toEqual({ dataItemId: 'd1', sensitivity: null })
  })

  it('sends an explicit empty list when the flags are cleared', async () => {
    const w = await ready()
    vm(w).regulatoryFlags = []

    await vm(w).onSubmit()

    expect(lastSave()).toEqual({ dataItemId: 'd1', regulatoryFlags: [] })
  })

  // A class change used to drag the other four fields with it, and a class was sent on every save of
  // any field — so each one attempted a rebind it had no reason to.
  it('sends the class alone when only the class changed', async () => {
    const w = await ready()
    vm(w).dataClass = 'classB'

    await vm(w).onSubmit()

    expect(lastSave()).toEqual({ dataItemId: 'd1', classId: 'classB' })
  })

  it('carries two edits together when there are two', async () => {
    const w = await ready()
    vm(w).name = 'renamed'
    vm(w).regulatoryFlags = ['GDPR', 'HIPAA']

    await vm(w).onSubmit()

    expect(lastSave()).toEqual({ dataItemId: 'd1', name: 'renamed', regulatoryFlags: ['GDPR', 'HIPAA'] })
  })

  it('does not call the store at all when nothing changed', async () => {
    const w = await ready()

    await vm(w).onSubmit()

    expect(mocks.flow.updateDataItem).not.toHaveBeenCalled()
  })
})

describe('DataDialog — origin and credential', () => {
  const lastSave = () => mocks.flow.updateDataItem.mock.calls.at(-1)![0]
  const ready = async () => {
    const w = mountDialog()
    await flushPromises()
    mocks.flow.updateDataItem.mockClear()
    return w
  }

  it('seeds both from the loaded item and snapshots them, so nothing is dirty on open', async () => {
    const w = await ready()
    expect(vm(w).origin).toBe('THIRD_PARTY')
    expect(vm(w).isCredential).toBe(false)
    expect(vm(w).initialState).toMatchObject({ origin: 'THIRD_PARTY', isCredential: false })
    await vm(w).onSubmit()
    expect(mocks.flow.updateDataItem).not.toHaveBeenCalled()
  })

  it('sends the origin alone when only the origin changed', async () => {
    const w = await ready()
    vm(w).origin = 'ARBITRARY_PUBLIC'
    await vm(w).onSubmit()
    expect(lastSave()).toEqual({ dataItemId: 'd1', origin: 'ARBITRARY_PUBLIC' })
  })

  it('sends an explicit null when the origin or the credential flag is cleared', async () => {
    const w = await ready()
    vm(w).origin = null
    vm(w).isCredential = null
    await vm(w).onSubmit()
    expect(lastSave()).toEqual({ dataItemId: 'd1', origin: null, isCredential: null })
  })

  it('sends true when the item is marked a credential', async () => {
    const w = await ready()
    vm(w).isCredential = true
    await vm(w).onSubmit()
    expect(lastSave()).toEqual({ dataItemId: 'd1', isCredential: true })
  })
})

describe('DataDialog — the Attributes tab', () => {
  const attributesTab = (w: ReturnType<typeof mountDialog>) => w.findComponent(SettingsAttributesTab)
  const dialog = (w: ReturnType<typeof mountDialog>) => w.findComponent(AttributesDialog)

  it('opens the attributes dialog at a row’s category, or where it opens by itself', async () => {
    const w = mountDialog()
    await flushPromises()
    expect(attributesTab(w).props('notice')).toBe('')
    attributesTab(w).vm.$emit('open', 2)
    await flushPromises()
    expect(dialog(w).props()).toMatchObject({ show: true, start: { category: 2 }, itemId: 'd1' })
    dialog(w).vm.$emit('close')
    await flushPromises()
    expect(dialog(w).exists()).toBe(false)
    attributesTab(w).vm.$emit('open')
    await flushPromises()
    expect(dialog(w).props('start')).toBeNull()
  })

  it('gives focus back to what opened the dialog', async () => {
    const table = document.createElement('div')
    table.className = 'attributes-overview'
    const opener = document.createElement('button')
    table.append(opener)
    document.body.append(table)
    const w = mountDialog()
    await flushPromises()
    opener.focus()
    attributesTab(w).vm.$emit('open', 0)
    await flushPromises()
    opener.blur()
    dialog(w).vm.$emit('close')
    await flushPromises()
    expect(document.activeElement).toBe(opener)
    table.remove()
  })

  it('says when the answers could not be read, saves nothing over them, and reads them again on Try again', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => {
      said.mockRestore()
      mocks.flow.getDataClass.mockResolvedValue(null)
    })
    mocks.flow.getDataClass.mockResolvedValue({ id: 'c1', template: { schema: {}, uischema: {} } })
    mocks.flow.getAttributesFromClassRelationship.mockRejectedValueOnce(new Error('down'))
    const w = mountDialog()
    await vi.waitFor(() => expect(w.find('.attributes-error').exists()).toBe(true))
    expect(attributesTab(w).exists()).toBe(false)
    vm(w).onAttributesChanged({ encrypted: true })
    await vm(w).saveAttributes()
    expect(mocks.flow.setInstantiationAttributesWithStaleCount).not.toHaveBeenCalled()
    await w.find('.attributes-error v-btn-stub, .attributes-error v-btn').trigger('click')
    await flushPromises()
    expect(w.find('.attributes-error').exists()).toBe(false)
    expect(attributesTab(w).exists()).toBe(true)
  })

  it('asks to save a new item first', async () => {
    const w = shallowMount(DataDialog, { props: { show: true, action: 'create', id: null }, global: { stubs } })
    await flushPromises()
    expect(attributesTab(w as ReturnType<typeof mountDialog>).props('notice')).toBe('Save the data item first. Its attributes can be answered after that.')
  })
})

describe('DataDialog — saving attributes', () => {
  const prepare = async (result: object) => {
    mocks.flow.setInstantiationAttributesWithStaleCount.mockResolvedValue(result)
    const w = mountDialog()
    await flushPromises()
    vm(w).dataClass = 'classA'
    // Mounting an element with a class starts an attribute load 100 ms later that resets the baseline: let it run first.
    await flushPromises()
    await new Promise((r) => setTimeout(r, 150))
    await flushPromises()
    vm(w).lastLoadedAttributes = { encrypted: true, owner: 'ops' }
    vm(w).pendingAttributes = { owner: 'ops' }
    vm(w).attributesDirty = true
    return w
  }

  it('sends an answer taken back as null, and makes what was saved the new baseline', async () => {
    const w = await prepare({ success: true, staleFlippedCount: 0 })
    await vm(w).saveAttributes()
    expect(mocks.flow.setInstantiationAttributesWithStaleCount).toHaveBeenCalledWith(
      expect.objectContaining({ attributes: { owner: 'ops', encrypted: null } }),
    )
    expect(vm(w).lastLoadedAttributes).toEqual({ owner: 'ops' })
  })

  it('clears a stored key the form cannot show — a whole list beside its entries, a key over the limits — and then forgets it', async () => {
    const w = await prepare({ success: true, staleFlippedCount: 0 })
    vm(w).storedAttributeKeys = { open_ports: [22, 443], 'x[4294967294]': 'z' }
    vm(w).lastLoadedAttributes = { open_ports: [22, 443] }
    vm(w).pendingAttributes = { open_ports: [22, 8443] }
    await vm(w).saveAttributes()
    await flushPromises() // the exposure refetch the save starts settles before the test ends
    expect(mocks.flow.setInstantiationAttributesWithStaleCount).toHaveBeenCalledWith(
      expect.objectContaining({
        attributes: { 'open_ports[0]': 22, 'open_ports[1]': 8443, open_ports: null, 'x[4294967294]': null },
      }),
    )
    expect(vm(w).storedAttributeKeys).toEqual({ 'open_ports[0]': 22, 'open_ports[1]': 8443 })
  })

  it('a save that returns after the dialog shows another class leaves the baseline of that one alone', async () => {
    const w = await prepare({ success: true, staleFlippedCount: 0 })
    let finish!: (v: unknown) => void
    mocks.flow.setInstantiationAttributesWithStaleCount.mockImplementationOnce(() => new Promise((r) => { finish = r }))
    const saving = vm(w).saveAttributes()
    vm(w).dataClass = 'classB'
    vm(w).lastLoadedAttributes = { other: 'b' }
    vm(w).storedAttributeKeys = { 'other[0]': 'b' }
    finish({ success: true, staleFlippedCount: 0 })
    await saving
    await flushPromises()
    expect(vm(w).lastLoadedAttributes).toEqual({ other: 'b' })
    expect(vm(w).storedAttributeKeys).toEqual({ 'other[0]': 'b' })
  })

  it('keeps the baseline when the server refuses the save, so a retry sends the cleared answer again', async () => {
    const w = await prepare({ success: false, staleFlippedCount: null })
    await vm(w).saveAttributes()
    expect(vm(w).lastLoadedAttributes).toEqual({ encrypted: true, owner: 'ops' })
    expect(vm(w).attributesDirty).toBe(true)
    expect(w.emitted('update:snackBar')?.at(-1)?.[0]).toMatchObject({ color: 'error' })
  })

  it('keeps an answer cleared while a save is in flight unsaved, and sends its clearing on the next save', async () => {
    const w = await prepare({ success: true, staleFlippedCount: 0 })
    let finish: (v: unknown) => void = () => {}
    mocks.flow.setInstantiationAttributesWithStaleCount.mockImplementationOnce(() => new Promise((r) => { finish = r }))
    const saving = vm(w).saveAttributes()
    vm(w).onAttributesChanged({})
    finish({ success: true, staleFlippedCount: 0 })
    await saving
    expect(vm(w).lastLoadedAttributes).toEqual({ owner: 'ops' })
    expect(vm(w).attributesDirty).toBe(true)
    await vm(w).saveAttributes()
    expect(mocks.flow.setInstantiationAttributesWithStaleCount).toHaveBeenLastCalledWith(
      expect.objectContaining({ attributes: { owner: null } }),
    )
    expect(vm(w).attributesDirty).toBe(false)
  })
})

describe('DataDialog — the item’s holders', () => {
  const mountWith = (props: { action: string, id: string | null, holdingLinks?: boolean }) =>
    shallowMount(DataDialog, { props: { show: true, ...props }, global: { stubs, renderStubDefaultSlot: true } })
  const holders = (w: ReturnType<typeof mountWith>) => w.findComponent({ name: 'DataItemHolders' })
  /** The discard question's answers, as its confirm dialog gives them. */
  const answer = (w: ReturnType<typeof mountWith>) => w.vm as unknown as { onDiscardCanceled: () => void, onDiscardConfirmed: () => void, showDiscardChangesDialog: boolean }

  it('lists the holders of an item that exists, saying whether a name opens Data holdings', async () => {
    const w = mountWith({ action: 'edit', id: 'd1', holdingLinks: true })
    await flushPromises()
    expect(holders(w).props()).toMatchObject({ itemId: 'd1', holdingLinks: true })
    const plain = mountWith({ action: 'edit', id: 'd1' })
    await flushPromises()
    expect(holders(plain).props('holdingLinks')).toBe(false)
  })

  it('shows them above the tabs’ pane, which scrolls, so no field can push them out of sight', async () => {
    const w = mountWith({ action: 'edit', id: 'd1', holdingLinks: true })
    await flushPromises()
    expect(w.find('.data-window').exists()).toBe(true)
    expect(holders(w).element.closest('.data-window')).toBeNull()
  })

  it('caps the line’s height and scrolls it inside, so many holders never grow the dialog', () => {
    // Layout is not computed here: the dialog's own rule for the line is read.
    const rule = /\.data-holders-top[^{]*\{([^}]*)\}/.exec(dataDialogSource)?.[1] ?? ''
    expect(rule).toMatch(/\bmax-height:\s*[^;]+;/)
    expect(rule).toMatch(/\boverflow-y:\s*auto;/)
  })

  it('asks with the shared prompt, and says why a nameless item cannot be saved', async () => {
    const w = mountWith({ action: 'edit', id: 'd1', holdingLinks: true })
    await flushPromises()
    ;(w.vm as unknown as Exposed).name = 'Renamed'
    await flushPromises()
    await holders(w).vm.$emit('open', 'S1')
    await flushPromises()
    const question = w.findComponent(UnsavedChangesPrompt)
    expect(question.props()).toMatchObject({ show: true, changes: 'changes to this data item', saveBlockedReason: undefined })
    ;(w.vm as unknown as Exposed).name = ''
    await flushPromises()
    expect(question.props('saveBlockedReason')).toBe('It needs a name before it can be saved.')
  })

  it('lists none for an item being created', async () => {
    mocks.flow.getDataItem.mockReturnValue(null)
    const w = mountWith({ action: 'create', id: null })
    await flushPromises()
    expect(holders(w).exists()).toBe(false)
  })

  it('closes for the holding at once when nothing is unsaved', async () => {
    const w = mountWith({ action: 'edit', id: 'd1', holdingLinks: true })
    await flushPromises()
    await holders(w).vm.$emit('open', 'S1')
    expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd1', holderId: 'S1' }]])
    expect(w.emitted('cancel-data')).toBeUndefined()
    expect(w.emitted('data-added')).toBeUndefined()
  })

  it('asks first when something is unsaved: Cancel stays, Discard goes to the holding', async () => {
    const w = mountWith({ action: 'edit', id: 'd1', holdingLinks: true })
    await flushPromises()
    ;(w.vm as unknown as Exposed).name = 'Renamed'
    await flushPromises()
    await holders(w).vm.$emit('open', 'S1')
    expect(w.emitted('open-holding')).toBeUndefined()
    expect(answer(w).showDiscardChangesDialog).toBe(true)
    answer(w).onDiscardCanceled()
    await flushPromises()
    expect(w.emitted('open-holding')).toBeUndefined()
    await holders(w).vm.$emit('open', 'S1')
    answer(w).onDiscardConfirmed()
    expect(w.emitted('open-holding')).toEqual([[{ itemId: 'd1', holderId: 'S1' }]])
    expect(w.emitted('data-added')).toBeUndefined()
  })
})

describe('DataDialog — the tab it opens on', () => {
  const pane = (initialTab?: 'exposures') =>
    shallowMount(DataDialog, { props: { show: true, action: 'edit', id: 'd1', initialTab }, global: { stubs } }).find('.data-window')

  it('opens on Exposures when asked, else on General', () => {
    expect(pane('exposures').attributes('modelvalue')).toBe('exposures')
    expect(pane().attributes('modelvalue')).toBe('general')
  })
})

describe('DataDialog — issue and risk controls', () => {
  it('offers them for a data item that exists, named after it', async () => {
    const w = mountDialog()
    await flushPromises()
    const risk = w.findComponent(AddRiskButton)
    expect(risk.exists()).toBe(true)
    expect(risk.props('subject')).toEqual({ kind: 'element', modelId: 'm1', elementId: 'd1', elementLabel: 'N' })
    const issue = w.findComponent(AddIssueButton)
    expect(issue.props('subject')).toEqual({ finding: null, element: { id: 'd1', name: 'N' }, modelId: 'm1' })
    // Issue first, then risk.
    expect(issue.element.compareDocumentPosition(risk.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('offers neither while the data item is being created', async () => {
    const w = shallowMount(DataDialog, { props: { show: true, action: 'create', id: '' }, global: { stubs } })
    await flushPromises()
    expect(w.findComponent(AddRiskButton).exists()).toBe(false)
    expect(w.findComponent(AddIssueButton).exists()).toBe(false)
  })
})
