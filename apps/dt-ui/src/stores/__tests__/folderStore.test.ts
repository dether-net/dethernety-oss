import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { Folder } from '@dethernety/dt-core'

const { getFolders, updateFolder, deleteFolder } = vi.hoisted(() => ({
  getFolders: vi.fn(),
  updateFolder: vi.fn(async () => true),
  deleteFolder: vi.fn(),
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))
vi.mock('@dethernety/dt-core', () => ({
  DtFolder: class {
    getFolders = getFolders
    updateFolder = updateFolder
    deleteFolder = deleteFolder
  },
}))

import { useFolderStore } from '../folderStore'

/** A call to the server that is answered when the test says so. */
const later = (mock: typeof getFolders) => {
  let answer: (value: unknown) => void = () => {}
  mock.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
  return (value: unknown) => { answer(value) }
}
const flush = () => new Promise(resolve => setTimeout(resolve))

const pay = { id: 'pay', name: 'Payments' }
const hr = { id: 'hr', name: 'People' }

beforeEach(() => {
  setActivePinia(createPinia())
  getFolders.mockReset()
})

describe('folderStore.fetchFolders during a write', () => {
  it.each(['before', 'after'])('does not bring a deleted folder back when it answers %s the delete ends', async when => {
    const store = useFolderStore()
    getFolders.mockResolvedValueOnce([pay, hr])
    await store.fetchFolders()

    const answerDelete = later(deleteFolder)
    const deleted = store.deleteFolder('pay')
    const answerRead = later(getFolders)
    void store.fetchFolders({ quiet: true })
    getFolders.mockResolvedValue([{ ...hr, name: 'HR' }])
    if (when === 'before') {
      answerRead([pay, hr])
      await flush()
      expect(store.folders).toEqual([hr])
      answerDelete(true)
    } else {
      answerDelete(true)
      await deleted
      answerRead([pay, hr])
    }
    await flush()
    // And the list was read again, once, after the delete.
    expect(store.folders).toEqual([{ ...hr, name: 'HR' }])
    expect(getFolders).toHaveBeenCalledTimes(3)
  })

  it('reads the list again after a failed delete', async () => {
    const store = useFolderStore()
    getFolders.mockResolvedValueOnce([pay])
    await store.fetchFolders()
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    deleteFolder.mockResolvedValueOnce(false)
    getFolders.mockResolvedValueOnce([pay, hr])
    await expect(store.deleteFolder('pay')).rejects.toThrow()
    await flush()
    expect(store.folders).toEqual([pay, hr])
  })
})

describe('folderStore.updateFolder', () => {
  it('keeps what the folder holds when the update does not name it', async () => {
    const store = useFolderStore()
    const models = [{ id: 'm1', name: 'Shop' }]
    getFolders.mockResolvedValue([{ id: 'pay', name: 'Payments', models, controls: [] }])
    await store.fetchFolders()
    await store.updateFolder({ id: 'pay', name: 'Billing' } as Folder)
    expect(store.folders).toEqual([{ id: 'pay', name: 'Billing', models, controls: [] }])
  })
})
