// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { vuetifyStubs } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * Exporting a model: the file downloads, and when the platform could not give the holding details, the dialog says the
 * file has none rather than closing as if all were well.
 */

const { exportModelToSplit } = vi.hoisted(() => ({ exportModelToSplit: vi.fn() }))
vi.mock('@dethernety/dt-core', () => ({ DtExportSplit: class { exportModelToSplit = exportModelToSplit } }))
vi.mock('@/plugins/apolloComposable', () => ({ useApolloClient: () => ({ client: {} }) }))
vi.mock('@/utils/modelZipUtils', () => ({ splitModelToZip: () => new Uint8Array([1, 2, 3]) }))

import ExportModelDialog from '../ExportModelDialog.vue'

const splitModel = (over: Record<string, unknown> = {}) => ({ manifest: { model: { name: 'Shop' } }, ...over })

let wrapper: VueWrapper | null = null
let clicked: ReturnType<typeof vi.spyOn>

const exportNow = async () => {
  wrapper = mount(ExportModelDialog, {
    props: { modelId: 'M1', show: true },
    global: { components: vuetifyStubs },
    attachTo: document.body,
  })
  await wrapper.find('[icon="mdi-download-outline"]').trigger('click')
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
  clicked.mockRestore()
})

describe('exporting a model', () => {
  it('downloads the file and closes when everything was read', async () => {
    exportModelToSplit.mockResolvedValue(splitModel())
    const w = await exportNow()
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(w.emitted('update:show')).toEqual([[false]])
    expect(w.find('.export-omitted').exists()).toBe(false)
  })

  it('downloads the file, stays open and says it has no holding details when they could not be read', async () => {
    exportModelToSplit.mockResolvedValue(splitModel({ linkValuesOmitted: true }))
    const w = await exportNow()
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(w.emitted('update:show')).toBeUndefined()
    expect(w.find('.export-omitted').text()).toBe('The export has no holding details: they could not be read. Everything else is in the file.')
  })
})
