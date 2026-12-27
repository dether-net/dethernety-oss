/**
 * Store finder error contract: the list/fetch finders on the core pages catch a
 * dt-core failure, set their error ref, and RESOLVE to an empty sentinel — they
 * do NOT re-throw. Callers distinguish "fetch failed" from "empty" via the error
 * ref (the controlsStore pattern) instead of an unhandled rejection.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const getFoldersMock = vi.fn()
const findAnalysesMock = vi.fn()
const findAnalysisClassesMock = vi.fn()
const getModelsMock = vi.fn()
const getModulesMock = vi.fn()

vi.mock('@dethernety/dt-core', () => ({
  DtFolder: class { getFolders = getFoldersMock },
  DtClass: class {},
  DtAnalysis: class { findAnalyses = findAnalysesMock; findAnalysisClasses = findAnalysisClassesMock },
  DtMitreAttack: class {},
  DtMitreDefend: class {},
  DtMitreAtlas: class {},
  DtExportSplit: class {},
  DtImportSplit: class {},
  DtModel: class { getModels = getModelsMock },
  DtModule: class { getModules = getModulesMock },
}))

vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

let useFolderStore: typeof import('../folderStore').useFolderStore
let useAnalysisStore: typeof import('../analysisStore').useAnalysisStore
let useModelsStore: typeof import('../modelsStore').useModelsStore

beforeEach(async () => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  useFolderStore = (await import('../folderStore')).useFolderStore
  useAnalysisStore = (await import('../analysisStore')).useAnalysisStore
  useModelsStore = (await import('../modelsStore')).useModelsStore
})

const boom = () => new Error('network unreachable')

describe('folderStore.fetchFolders', () => {
  it('resolves and sets error (no throw) on failure', async () => {
    getFoldersMock.mockRejectedValue(boom())
    const store = useFolderStore()
    await expect(store.fetchFolders()).resolves.toBeUndefined()
    expect(store.error).toBeTruthy()
  })
  it('keeps the reason of a failed read apart from other failures, until a read succeeds', async () => {
    const store = useFolderStore()
    await expect(store.createFolder({ name: '' })).rejects.toThrow()
    expect(store.error).toBeTruthy()
    expect(store.fetchFoldersError).toBe('')

    getFoldersMock.mockRejectedValueOnce(boom())
    await store.fetchFolders()
    expect(store.fetchFoldersError).toBeTruthy()

    getFoldersMock.mockResolvedValue([{ id: 'f1' }])
    await store.fetchFolders({ quiet: true })
    expect(store.fetchFoldersError).toBe('')
  })
  it('loads folders and leaves error clear on success', async () => {
    getFoldersMock.mockResolvedValue([{ id: 'f1' }])
    const store = useFolderStore()
    await store.fetchFolders()
    expect(store.error).toBe('')
    expect(store.folders.length).toBe(1)
  })
  it('a quiet refresh leaves loading and error alone, and keeps the folders on failure', async () => {
    const store = useFolderStore()
    getFoldersMock.mockResolvedValue([{ id: 'f1' }])
    await store.fetchFolders()

    let release: (value: unknown) => void = () => {}
    getFoldersMock.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    const pending = store.fetchFolders({ quiet: true })
    expect(store.isLoading).toBe(false)
    release([{ id: 'f1' }, { id: 'f2' }])
    await pending
    expect(store.folders.length).toBe(2)

    vi.spyOn(console, 'error').mockImplementation(() => {})
    getFoldersMock.mockRejectedValueOnce(boom())
    await expect(store.fetchFolders({ quiet: true })).resolves.toBeUndefined()
    expect(store.error).toBe('')
    expect(store.folders.length).toBe(2)
  })
})

describe('analysisStore.fetchAnalyses', () => {
  it('returns [] and sets error (no throw) on failure', async () => {
    findAnalysesMock.mockRejectedValue(boom())
    const store = useAnalysisStore()
    await expect(store.fetchAnalyses({ analysisId: 'a1' })).resolves.toEqual([])
    expect(store.error).toBeTruthy()
  })
  it('returns analyses and leaves error clear on success', async () => {
    findAnalysesMock.mockResolvedValue([{ id: 'a1' }])
    const store = useAnalysisStore()
    const res = await store.fetchAnalyses({ analysisId: 'a1' })
    expect(res.length).toBe(1)
    expect(store.error).toBe('')
  })
})

describe('analysisStore.fetchAnalysisClasses', () => {
  it('returns [] and sets error (no throw) on failure', async () => {
    findAnalysisClassesMock.mockRejectedValue(boom())
    const store = useAnalysisStore()
    await expect(store.fetchAnalysisClasses({})).resolves.toEqual([])
    expect(store.error).toBeTruthy()
  })
  it('returns the classes and leaves error clear on success', async () => {
    findAnalysisClassesMock.mockResolvedValue([{ id: 'ac1' }])
    const store = useAnalysisStore()
    await expect(store.fetchAnalysisClasses({})).resolves.toEqual([{ id: 'ac1' }])
    expect(store.error).toBe('')
  })
})

describe('modelsStore.fetchModels', () => {
  it('returns [] and sets both error refs (no throw) on failure', async () => {
    getModelsMock.mockRejectedValue(boom())
    const store = useModelsStore()
    await expect(store.fetchModels({})).resolves.toEqual([])
    expect(store.error).toBeTruthy()
    expect(store.fetchModelsError).toBeTruthy()
  })
  it('returns models and leaves both error refs clear on success', async () => {
    getModelsMock.mockResolvedValue([{ id: 'm1' }])
    const store = useModelsStore()
    await expect(store.fetchModels({})).resolves.toEqual([{ id: 'm1' }])
    expect(store.error).toBe('')
    expect(store.fetchModelsError).toBe('')
  })
})

describe('modelsStore.fetchModules', () => {
  it('resolves and sets error (no throw) on failure', async () => {
    getModulesMock.mockRejectedValue(boom())
    const store = useModelsStore()
    await expect(store.fetchModules()).resolves.toBeUndefined()
    expect(store.error).toBeTruthy()
  })
  it('loads modules and leaves error clear on success', async () => {
    getModulesMock.mockResolvedValue([{ id: 'mod1' }])
    const store = useModelsStore()
    await store.fetchModules()
    expect(store.error).toBe('')
    expect(store.modules.length).toBe(1)
  })
  it('does not end the loading state of a model read that is still on its way', async () => {
    let release: (value: unknown) => void = () => {}
    getModelsMock.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    getModulesMock.mockResolvedValue([])
    const store = useModelsStore()
    const reading = store.fetchModels()
    await store.fetchModules()
    expect(store.isLoading).toBe(true)
    release([])
    await reading
    expect(store.isLoading).toBe(false)
  })
})
