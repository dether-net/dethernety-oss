import type { Folder } from '@dethernety/dt-core'

export interface FolderTreeRow {
  id: string
  name: string
  /** 0 for a folder in Home. */
  level: number
  /** Its folders from the top down, itself last: "Customers / Retail". */
  path: string
  /** The folders it is in, from the top down. */
  within: string[]
  hasChildren: boolean
}

/**
 * The folders as the rows of a tree: each under the folder it is in, by name within a level. `without` leaves out one
 * folder and all in it. A folder whose parent is not in the list stands at the top, so that it can be reached.
 */
export function folderTreeRows (folders: Folder[], without?: string): FolderTreeRow[] {
  const known = new Set(folders.map(folder => folder.id))
  const byParent = new Map<string, Folder[]>()
  for (const folder of folders) {
    if (!folder.id || folder.id === without) continue
    const parentId = folder.parentFolder?.id
    const key = parentId && known.has(parentId) ? parentId : ''
    byParent.set(key, [...(byParent.get(key) ?? []), folder])
  }
  const rows: FolderTreeRow[] = []
  const add = (parentId: string, within: string[], names: string[]) => {
    const inside = [...(byParent.get(parentId) ?? [])].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
    for (const folder of inside) {
      const id = folder.id as string
      const name = folder.name || 'Untitled folder'
      rows.push({
        id,
        name,
        level: within.length,
        path: [...names, name].join(' / '),
        within,
        hasChildren: byParent.has(id),
      })
      add(id, [...within, id], [...names, name])
    }
  }
  add('', [], [])
  return rows
}

/** A folder filter's choice of what is in Home itself, in no folder. */
export const HOME_ONLY = 'home'

/** How many of the items each folder holds, those in the folders inside it included. A folder with none is left out. */
export function countByFolder (rows: FolderTreeRow[], items: readonly { folderId?: string }[]): Map<string, number> {
  const byId = new Map(rows.map(row => [row.id, row]))
  const counts = new Map<string, number>()
  for (const { folderId } of items) {
    const row = folderId ? byId.get(folderId) : undefined
    if (!row) continue
    for (const id of [...row.within, row.id]) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** The folder a model or a control is in, by the content the folder list carries; null for Home. */
export function folderHolding (kind: 'model' | 'control', id: string, folders: Folder[]): string | null {
  const holder = folders.find(folder =>
    (kind === 'model' ? folder.models : folder.controls)?.some(item => item.id === id),
  )
  return holder?.id ?? null
}
