// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

/**
 * The model dialog holds the model's settings only: the data holdings have a view of their own, so the dialog reads
 * none, offers General and Controls only, and has one Save. Closing it over unsaved edits asks first.
 */

const models = reactive<Record<string, any>>({
  error: '',
  getModel: vi.fn(),
  updateModel: vi.fn(),
  deleteModel: vi.fn(),
})
const linkStore = vi.hoisted(() => ({ used: vi.fn() }))
const router = vi.hoisted(() => ({ push: vi.fn() }))

vi.mock('@/stores/modelsStore', () => ({ useModelsStore: () => models }))
const issues = vi.hoisted(() => ({ listState: 'ready', refresh: vi.fn() }))
vi.mock('@/stores/issuesStore', () => ({ useIssuesStore: () => issues }))
vi.mock('@/stores/linkValuesStore', () => ({ useLinkValuesStore: () => { linkStore.used(); return {} } }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: router.push, currentRoute: { value: { path: '/dataflow', query: {} } } }),
}))

import ModelDialog from '../ModelDialog.vue'
import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
import SettingsControlsTab from '@/components/DataFlow/SettingsTabs/SettingsControlsTab.vue'

const mountDialog = async (props: Record<string, unknown> = {}) => {
  const w = mount(ModelDialog, {
    props: { show: true, id: 'm1', showFileActions: true, ...props } as any,
    shallow: true,
    global: { stubs: { teleport: true } },
  })
  await flushPromises()
  return w
}
type Dialog = Awaited<ReturnType<typeof mountDialog>>

const rename = async (w: Dialog, name = 'Renamed') => {
  ;(w.vm as any).newName = name
  await flushPromises()
}
const close = (w: Dialog) => w.find('.dialog-banner-close').trigger('click')
const prompt = (w: Dialog) => w.findComponent(UnsavedChangesPrompt)

beforeEach(() => {
  vi.clearAllMocks()
  models.error = ''
  models.getModel.mockResolvedValue({ id: 'm1', name: 'Shop', description: '', controls: [], complianceDrivers: [] })
  models.updateModel.mockImplementation(async (edit: any) => ({ id: 'm1', name: 'Shop', description: '', controls: [], complianceDrivers: [], ...edit }))
})

describe('the model dialog, settings only', () => {
  it('reads no holding details and offers General and Controls only, whatever it is given', async () => {
    const w = await mountDialog({ linkValues: true, initialTab: 'links' })
    expect(linkStore.used).not.toHaveBeenCalled()
    expect(w.findAll('v-tab').map(tab => tab.text())).toEqual(['General', 'Controls'])
    expect(w.text()).not.toContain('Link values')
    expect(w.text()).not.toContain('Data holdings')
  })

  it('has one Save, the settings’ own', async () => {
    const w = await mountDialog()
    expect(w.findAll('.dialog-foot-main').map(b => b.text())).toEqual(['Save'])
    await rename(w)
    await w.find('v-form').trigger('submit')
    await flushPromises()
    expect(models.updateModel).toHaveBeenCalledWith({ id: 'm1', name: 'Renamed' })
    expect(w.emitted('model:saved')).toEqual([[true, undefined]])
  })

  it('closes at once on Close with nothing unsaved, and lets the browser’s Back close it as any dialog', async () => {
    const w = await mountDialog()
    expect(w.find('v-dialog').attributes('close-on-back')).toBeUndefined()
    expect(w.find('v-dialog').attributes('persistent')).toBe('false')
    await close(w)
    expect(w.emitted('model:closed')).toHaveLength(1)
  })

  it('opens the move, delete and export dialogs from its labelled buttons', async () => {
    const w = await mountDialog()
    await w.find('.model-move').trigger('click')
    await w.find('.model-delete').trigger('click')
    await w.find('.model-export').trigger('click')
    await flushPromises()
    expect(w.find('folderselectdialog').exists()).toBe(true)
    expect(w.find('confirmdeletemodeldialog').exists()).toBe(true)
    expect(w.find('exportmodeldialog').exists()).toBe(true)
  })

  it('has none of them in the editor, where the model is already open', async () => {
    const w = await mountDialog({ showFileActions: false })
    for (const button of ['.model-open', '.model-export', '.model-move', '.model-delete']) expect(w.find(button).exists()).toBe(false)
  })

  it('reads the issues again after a delete, once something has read them, and not after a failed one', async () => {
    const deleteModel = async (deleted: boolean, listState: string) => {
      issues.listState = listState
      issues.refresh.mockClear()
      models.deleteModel.mockResolvedValue(deleted)
      const w = await mountDialog()
      await w.find('.model-delete').trigger('click')
      await w.find('confirmdeletemodeldialog').trigger('delete:confirmed')
      await flushPromises()
      expect(w.emitted('model:deleted')).toEqual([[deleted]])
      return issues.refresh.mock.calls.length
    }
    expect(await deleteModel(true, 'ready')).toBe(1)
    expect(await deleteModel(true, 'idle')).toBe(0)
    expect(await deleteModel(false, 'ready')).toBe(0)
  })

  it('offers no way back in its header', async () => {
    const w = await mountDialog({ back: { to: { name: 'analysisresults', query: {} }, path: '/analysisresults', title: 'Analysis Results' } })
    expect(w.text()).not.toContain('Back to')
  })
})

describe('the model dialog, unsaved edits', () => {
  it('asks before closing over them, and Keep Editing leaves them as they are', async () => {
    const w = await mountDialog()
    await rename(w)
    expect(w.find('v-dialog').attributes('persistent')).toBe('true')
    await close(w)
    expect(prompt(w).props('show')).toBe(true)
    expect(w.emitted('model:closed')).toBeUndefined()
    prompt(w).vm.$emit('keep-editing')
    await flushPromises()
    expect(prompt(w).props('show')).toBe(false)
    expect((w.vm as any).newName).toBe('Renamed')
    expect(w.emitted('model:closed')).toBeUndefined()
  })

  it('closes on Discard, writing nothing', async () => {
    const w = await mountDialog()
    await rename(w)
    await close(w)
    prompt(w).vm.$emit('discard')
    expect(w.emitted('model:closed')).toHaveLength(1)
    expect(models.updateModel).not.toHaveBeenCalled()
  })

  it('writes them and closes on Save & Close', async () => {
    const w = await mountDialog()
    await rename(w)
    await close(w)
    prompt(w).vm.$emit('save-and-close')
    await flushPromises()
    expect(models.updateModel).toHaveBeenCalledWith({ id: 'm1', name: 'Renamed' })
    expect(w.emitted('model:saved')).toEqual([[true, undefined]])
    expect(w.emitted('model:closed')).toHaveLength(1)
  })

  it('stays open with them when that save fails', async () => {
    const w = await mountDialog()
    await rename(w)
    await close(w)
    models.updateModel.mockRejectedValue(new Error('down'))
    models.error = 'The name is taken'
    prompt(w).vm.$emit('save-and-close')
    await flushPromises()
    expect(w.emitted('model:saved')).toEqual([[false, 'The name is taken']])
    expect(w.emitted('model:closed')).toBeUndefined()
    expect((w.vm as any).newName).toBe('Renamed')
  })

  it('puts the loaded values back on Revert', async () => {
    const w = await mountDialog()
    const revert = () => w.findAll('v-btn').find(b => b.text() === 'Revert')
    expect(revert()).toBeUndefined()
    await rename(w)
    await revert()!.trigger('click')
    expect((w.vm as any).newName).toBe('Shop')
    expect(w.text()).toContain('No changes to save')
  })

  it('says that Open and Export save first', async () => {
    const w = await mountDialog()
    expect(w.find('.model-open').text()).toBe('Open')
    await rename(w)
    expect(w.find('.model-export').text()).toBe('Save and export')
    expect(w.find('.model-open').text()).toBe('Save and open')
    await w.find('.model-open').trigger('click')
    await flushPromises()
    expect(models.updateModel).toHaveBeenCalledWith({ id: 'm1', name: 'Renamed' })
    expect(router.push).toHaveBeenCalledWith({ path: '/dataflow', query: { id: 'm1' } })
  })
})

describe('the model dialog, risks', () => {
  it('offers Add risk on the model, beside Add Issue', async () => {
    const w = await mountDialog()
    const risk = w.findComponent(AddRiskButton)
    expect(risk.exists()).toBe(true)
    expect(risk.props('subject')).toEqual({ kind: 'model', modelId: 'm1', modelName: 'Shop' })
    const issue = w.findComponent(AddIssueButton)
    expect(issue.props('subject')).toEqual({ finding: null, element: { id: 'm1', name: 'Shop' }, modelId: 'm1', place: 'model' })
    // Issue first, then risk.
    expect(issue.element.compareDocumentPosition(risk.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('the model dialog, its Controls tab', () => {
  const WAF = { id: 'waf', name: 'Firewall' }
  const MFA = { id: 'mfa', name: 'Second factor' }
  const LOGS = { id: 'logs', name: 'Log retention' }
  const open = async () => {
    models.getModel.mockResolvedValue({ id: 'm1', name: 'Shop', description: '', controls: [WAF, MFA], complianceDrivers: [] })
    const w = await mountDialog()
    return { w, tab: w.findComponent(SettingsControlsTab) }
  }

  it('is the settings window\'s own, with the model\'s controls ticked', async () => {
    const { tab } = await open()
    expect(tab.props('controls')).toEqual([WAF, MFA])
    expect(tab.props('selectedControlIds')).toEqual(['waf', 'mfa'])
    // Without an item it shows no table.
    expect(tab.props('selectedItem')).toEqual({ id: 'm1' })
  })

  it('leaves an unticked control for Save, its row still there to tick again', async () => {
    const { w, tab } = await open()
    await tab.vm.$emit('update:selectedControlIds', ['mfa'])
    expect(tab.props('selectedControlIds')).toEqual(['mfa'])
    expect(tab.props('controls')).toHaveLength(2)
    expect(models.updateModel).not.toHaveBeenCalled()
    await w.find('v-form').trigger('submit')
    await flushPromises()
    expect(models.updateModel).toHaveBeenCalledWith({ id: 'm1', controls: ['mfa'], baselineControls: ['waf', 'mfa'] })
  })

  it('saves an added control at once, and does not tick again one that was unticked before', async () => {
    const { tab } = await open()
    await tab.vm.$emit('update:selectedControlIds', ['mfa'])
    await tab.vm.$emit('update:addControls', [LOGS])
    await flushPromises()
    expect(models.updateModel).toHaveBeenCalledWith({ id: 'm1', controls: ['mfa', 'logs'], baselineControls: ['waf', 'mfa'] })
  })

  it('ticks an unticked control again when it is chosen again, without a second row', async () => {
    const { tab } = await open()
    await tab.vm.$emit('update:selectedControlIds', ['mfa'])
    await tab.vm.$emit('update:addControls', [WAF, LOGS])
    expect((tab.props('controls') as { id: string }[]).map(c => c.id)).toEqual(['waf', 'mfa', 'logs'])
    expect(tab.props('selectedControlIds')).toEqual(['mfa', 'waf', 'logs'])
  })
})
