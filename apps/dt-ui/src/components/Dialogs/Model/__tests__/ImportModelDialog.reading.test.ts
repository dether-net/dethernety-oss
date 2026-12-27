// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

/**
 * The import dialog reads the chosen archive before it can offer a name to import it under. Until that read is done
 * there is no name, so Import must wait: clicking it early read the archive again and then refused with "Please give
 * the model a name", which says nothing about what was actually happening.
 */

let releaseNames: (names: string[]) => void = () => {}
const readModelNames = vi.fn((_: { folderId?: string }) => new Promise<string[]>((resolve) => { releaseNames = resolve }))
const importModel = vi.fn()
const fetchModels = vi.fn()

vi.mock('@/stores/folderStore', () => ({ useFolderStore: () => reactive({ selectedFolder: { id: 'f1', name: 'Shops' } }) }))
vi.mock('@/stores/modelsStore', () => ({ useModelsStore: () => ({ fetchModels, readModelNames, importModel }) }))
vi.mock('@/utils/modelZipUtils', () => ({
  zipToSplitModel: () => ({ manifest: { model: { name: 'Payments' } } }),
}))

import ImportModelDialog from '../ImportModelDialog.vue'
import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'

// happy-dom's FileReader never finishes reading a File. This one finishes when the test says so.
let finishRead: () => void = () => {}
class HeldFileReader {
  result: ArrayBuffer | null = null
  error: Error | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  readAsArrayBuffer () {
    finishRead = () => {
      this.result = new ArrayBuffer(1)
      this.onload?.()
    }
  }
}
vi.stubGlobal('FileReader', HeldFileReader)

const mountDialog = () => mount(ImportModelDialog, {
  props: { show: true },
  shallow: true,
  global: { stubs: { teleport: true, DialogBody: { template: '<div><slot /></div>' } } },
})
const foot = (w: ReturnType<typeof mountDialog>) => w.findComponent(DialogFoot)
const banner = (w: ReturnType<typeof mountDialog>) => w.findComponent(DialogBanner)

/** Choose a file through the hidden input, the way the Choose file button does. */
const chooseFile = async (w: ReturnType<typeof mountDialog>) => {
  const input = w.find('input[type=file]')
  Object.defineProperty(input.element, 'files', { value: [new File([new Uint8Array([1])], 'payments.zip')], configurable: true })
  await input.trigger('change')
}

/** The dialog with its archive read and its name filled in: Import can be clicked. */
const readyToImport = async () => {
  const w = mountDialog()
  await chooseFile(w)
  finishRead()
  await vi.waitFor(() => expect(readModelNames).toHaveBeenCalled())
  releaseNames([])
  await flushPromises()
  return w
}

const clickMain = async (w: ReturnType<typeof mountDialog>) => {
  foot(w).vm.$emit('main')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Import waits for the chosen archive to be read', () => {
  it('is disabled while the archive is read, and enabled with the suggested name once it is', async () => {
    const w = mountDialog()
    expect(banner(w).props('title')).toBe('Import model into Shops')
    expect(foot(w).props()).toMatchObject({ mainDisabled: true, hint: 'Choose a file to import it' })
    await chooseFile(w)

    // The file itself is still being read: no name yet.
    expect(foot(w).props()).toMatchObject({ mainDisabled: true, hint: 'Reading the file…' })

    finishRead()
    await vi.waitFor(() => expect(readModelNames).toHaveBeenCalledWith({ folderId: 'f1' }))
    // The folder's models are still being listed: the name is still empty.
    expect(foot(w).props('mainDisabled')).toBe(true)

    releaseNames(['Payments'])
    await flushPromises()

    expect((w.vm as any).modelName).toBe('Payments (2)')
    expect((w.vm as any).nameHint).toContain('This folder already has a model named “Payments”')
    expect(foot(w).props()).toMatchObject({ mainDisabled: false, hint: '' })

    importModel.mockResolvedValue({ success: true, warnings: [], errors: [], model: { id: 'm9' } })
    await clickMain(w)
    expect(importModel).toHaveBeenCalledWith(expect.objectContaining({
      archive: { manifest: { model: { name: 'Payments (2)' } } }, folderId: 'f1',
    }))
  })

  it('says when the folder could not be checked for the same name, and is enabled again', async () => {
    readModelNames.mockRejectedValueOnce(new Error('down'))
    const w = mountDialog()
    await chooseFile(w)
    finishRead()
    await vi.waitFor(() => expect(readModelNames).toHaveBeenCalled())
    await flushPromises()

    expect((w.vm as any).readingArchive).toBe(false)
    expect((w.vm as any).modelName).toBe('Payments')
    // The folder could not be checked, so the dialog says the name may already be in use.
    expect((w.vm as any).nameHint).toContain("Couldn't check this folder for a model of the same name")
    expect(w.find('v-text-field').attributes('hint')).toContain("Couldn't check this folder")
  })
})

describe('The result of an import', () => {
  const oneError = [{ step: 'dataFlow', error: 'SQL could not be created' }]

  it('offers to open the imported model, and closing does not open it', async () => {
    importModel.mockResolvedValue({ success: true, warnings: ['Could not find control: WAF'], errors: [], model: { id: 'm9' } })
    const w = await readyToImport()
    await clickMain(w)

    expect(w.find('.import-done').text()).toContain('Payments is now in Shops.')
    expect(w.find('.import-warnings').text()).toContain('Could not find control: WAF')
    expect(fetchModels).toHaveBeenCalledWith({ folderId: 'f1' })
    expect(foot(w).props()).toMatchObject({ cancelLabel: 'Close', mainLabel: 'Open model' })

    foot(w).vm.$emit('cancel')
    expect(w.emitted('update:show')).toEqual([[false]])
    expect(w.emitted('open')).toBeUndefined()
    foot(w).vm.$emit('main')
    expect(w.emitted('open')).toEqual([['m9']])
  })

  it('counts a model with missing parts as imported, so that a second Import makes no copy', async () => {
    importModel.mockResolvedValue({ success: false, warnings: [], errors: oneError, model: { id: 'm9' } })
    const w = await readyToImport()
    await clickMain(w)

    expect(w.find('.import-done').text()).toContain('Payments is now in Shops, but some of it could not be imported.')
    expect(w.find('.import-errors').text()).toContain('SQL could not be created')
    expect(foot(w).props('mainLabel')).toBe('Open model')
    expect(fetchModels).toHaveBeenCalledWith({ folderId: 'f1' })
  })

  it('offers Import again when nothing was imported', async () => {
    importModel.mockResolvedValue({ success: false, warnings: [], errors: oneError })
    const w = await readyToImport()
    await clickMain(w)

    expect(w.find('.import-done').exists()).toBe(false)
    expect(w.find('.import-errors').exists()).toBe(true)
    expect(foot(w).props()).toMatchObject({ mainLabel: 'Import', mainDisabled: false })
    expect(fetchModels).not.toHaveBeenCalled()
  })

  it('stays open while the import runs', async () => {
    let finish: (result: object) => void = () => {}
    importModel.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const w = await readyToImport()
    await clickMain(w)
    expect(banner(w).props('closeDisabled')).toBe(true)
    banner(w).vm.$emit('close')
    expect(w.emitted('update:show')).toBeUndefined()

    finish({ success: true, warnings: [], errors: [], model: { id: 'm9' } })
    await flushPromises()
    banner(w).vm.$emit('close')
    expect(w.emitted('update:show')).toEqual([[false]])
  })
})
