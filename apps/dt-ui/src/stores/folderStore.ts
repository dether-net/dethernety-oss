import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { DtFolder, Folder, type ContentIndex } from '@dethernety/dt-core'
import apolloClient from '@/plugins/apolloClient'

export const useFolderStore = defineStore('folder', () => {
  const folders = ref<Folder[]>([])
  const dtFolder = new DtFolder(apolloClient)
  const selectedFolder = ref<Folder | undefined>(undefined)
  
  // Error and loading state management
  const isLoading = ref(false)
  const error = ref<string>('')
  // Why the last loud read of the folder list failed; `error` also takes the failures of create, update and delete.
  const fetchFoldersError = ref<string>('')
  const operationLoading = ref<Record<string, boolean>>({})
  
  // Search functionality
  const searchQuery = ref('')

  // Helper function for API error handling
  const handleApiError = (error: Error, operation: string): string => {
    console.error(`Folder ${operation} error:`, error)
    
    if (error.message.includes('401')) return 'Please log in again'
    if (error.message.includes('403')) return 'Access denied to folders'
    if (error.message.includes('404')) return 'Folder not found'
    if (error.message.includes('network')) return 'Connection failed'
    if (error.message.includes('duplicate')) return 'Folder name already exists'
    
    return `Failed to ${operation} folder. Please try again.`
  }

  // Input validation
  const validateFolder = (folder: Folder): string[] => {
    const errors: string[] = []
    
    if (!folder.name?.trim()) {
      errors.push('Folder name is required')
    } else if (folder.name.trim().length > 100) {
      errors.push('Folder name must be less than 100 characters')
    }
    
    if (folder.description && folder.description.length > 500) {
      errors.push('Description must be less than 500 characters')
    }
    
    // Check for duplicate names (excluding current folder for updates)
    const duplicateExists = folders.value.some(existing => 
      existing.name?.toLowerCase() === folder.name?.toLowerCase() &&
      existing.id !== folder.id
    )
    
    if (duplicateExists) {
      errors.push('A folder with this name already exists')
    }
    
    return errors
  }

  // State synchronization helpers
  const syncFolderCreate = (newFolder: Folder) => {
    folders.value = [...folders.value, newFolder]
  }

  // Merged: an update need not name what the folder holds, and the Browser counts that on the folder's tile.
  const syncFolderUpdate = (updatedFolder: Folder) => {
    folders.value = folders.value.map(folder =>
      folder.id === updatedFolder.id ? { ...folder, ...updatedFolder } : folder
    )
  }

  const syncFolderDelete = (folderId: string) => {
    folders.value = folders.value.filter(folder => folder.id !== folderId)
    // Clear selection if deleted folder was selected
    if (selectedFolder.value?.id === folderId) {
      selectedFolder.value = undefined
    }
  }

  // A read of the list that overlaps a create, update or delete may hold the folders from before it, and would bring a
  // deleted folder back. It is dropped, and the list read again once no write is running. (Reads cannot overtake each
  // other: dt-core runs them one after another.)
  let writing = 0
  let writesEnded = 0
  let readAgain = false
  const startWrite = () => { writing++ }
  const endWrite = () => {
    writing--
    writesEnded++
    if (writing > 0 || !readAgain) return
    readAgain = false
    void fetchFolders({ quiet: true })
  }

  /**
   * `quiet`: a refresh in the background (the Browser search's, on each focus), which leaves the loading and error
   * state alone, so the page shows no loading placeholders for it; a failure keeps the folders as they were.
   */
  const fetchFolders = async ({ quiet = false }: { quiet?: boolean } = {}): Promise<void> => {
    const endedBefore = writesEnded
    try {
      if (!quiet) {
        isLoading.value = true
        error.value = ''
      }
      const results = await dtFolder.getFolders()
      fetchFoldersError.value = ''
      if (writing > 0) {
        readAgain = true
      } else if (writesEnded !== endedBefore) {
        await fetchFolders({ quiet: true })
      } else {
        folders.value = [...results]
      }
    } catch (err) {
      // Set error state and resolve (no re-throw): callers read folderStore.error
      // and surface it, rather than catching an unhandled rejection / aborting init.
      if (quiet) console.error('Folder refresh error:', err)
      else error.value = fetchFoldersError.value = handleApiError(err as Error, 'fetch')
    } finally {
      if (!quiet) isLoading.value = false
    }
  }

  /**
   * Every model and control across all folders (id, name, folder), for searches and choosers. Kept out of the store's
   * state: each caller holds what it last fetched. Resolves null when the fetch fails, with the reason logged.
   */
  const fetchContentIndex = async (): Promise<ContentIndex | null> => {
    try {
      return await dtFolder.getContentIndex()
    } catch (err) {
      console.error('Folder content index error:', err)
      return null
    }
  }

  const createFolder = async (folder: Folder): Promise<void> => {
    // Validate before API call
    const validationErrors = validateFolder(folder)
    if (validationErrors.length > 0) {
      error.value = validationErrors.join(', ')
      throw new Error(error.value)
    }

    const operationId = `create-${Date.now()}`

    startWrite()
    try {
      operationLoading.value[operationId] = true
      error.value = ''
      
      const result = await dtFolder.createFolder(folder)
      if (result) {
        // Consistent: always sync with server response
        syncFolderCreate(result)
      }
    } catch (err) {
      error.value = handleApiError(err as Error, 'create')
      throw err
    } finally {
      delete operationLoading.value[operationId]
      endWrite()
    }
  }

  const deleteFolder = async (folderId: string): Promise<void> => {
    const operationId = `delete-${folderId}`
    
    // Store original state for rollback
    const originalFolders = [...folders.value]
    const originalSelected = selectedFolder.value

    startWrite()
    try {
      operationLoading.value[operationId] = true
      error.value = ''
      
      // Optimistic update
      syncFolderDelete(folderId)
      
      // Confirm with server
      const result = await dtFolder.deleteFolder(folderId)
      if (!result) {
        throw new Error('Delete operation failed')
      }
    } catch (err) {
      // Rollback on failure, and a new read: another write may have ended since
      readAgain = true
      folders.value = originalFolders
      selectedFolder.value = originalSelected
      error.value = handleApiError(err as Error, 'delete')
      throw err
    } finally {
      delete operationLoading.value[operationId]
      endWrite()
    }
  }

  const updateFolder = async (folder: Folder): Promise<void> => {
    // Validate before API call
    const validationErrors = validateFolder(folder)
    if (validationErrors.length > 0) {
      error.value = validationErrors.join(', ')
      throw new Error(error.value)
    }

    const operationId = `update-${folder.id}`
    
    // Store original state for rollback
    const originalFolders = [...folders.value]

    startWrite()
    try {
      operationLoading.value[operationId] = true
      error.value = ''
      
      // Optimistic update
      syncFolderUpdate(folder)
      
      // Confirm with server
      const result = await dtFolder.updateFolder(folder)
      if (!result) {
        throw new Error('Update operation failed')
      }
    } catch (err) {
      // Rollback on failure, and a new read: another write may have ended since
      readAgain = true
      folders.value = originalFolders
      error.value = handleApiError(err as Error, 'update')
      throw err
    } finally {
      delete operationLoading.value[operationId]
      endWrite()
    }
  }

  // Computed property for filtered folders
  const filteredFolders = computed(() => {
    if (!searchQuery.value.trim()) return folders.value
    
    const query = searchQuery.value.toLowerCase()
    return folders.value.filter(folder => 
      folder.name?.toLowerCase().includes(query) ||
      folder.description?.toLowerCase().includes(query)
    )
  })

  // Computed properties for loading states
  const isCreating = computed(() => 
    Object.keys(operationLoading.value).some(key => key.startsWith('create-'))
  )
  
  const isDeleting = computed(() => 
    Object.keys(operationLoading.value).some(key => key.startsWith('delete-'))
  )
  
  const isUpdating = computed(() => 
    Object.keys(operationLoading.value).some(key => key.startsWith('update-'))
  )

  // Helper to check if specific folder operation is in progress
  const isFolderOperationLoading = (folderId: string, operation: 'delete' | 'update') => {
    return computed(() => operationLoading.value[`${operation}-${folderId}`] || false)
  }

  return {
    // State
    folders: filteredFolders, selectedFolder, searchQuery,
    
    // Loading states
    isLoading, isCreating, isDeleting, isUpdating, isFolderOperationLoading,
    
    // Error state
    error, fetchFoldersError,

    // Actions
    fetchFolders, fetchContentIndex, createFolder, deleteFolder, updateFolder,
    validateFolder,
  }
}, {
  persist: {
    pick: ['selectedFolder']
  }
})
