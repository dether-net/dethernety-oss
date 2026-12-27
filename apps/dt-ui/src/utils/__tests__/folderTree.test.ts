import { describe, expect, it } from 'vitest'
import type { Folder } from '@dethernety/dt-core'
import { countByFolder, folderHolding, folderTreeRows } from '../folderTree'

const folder = (id: string, name: string, parent?: string, content: Partial<Folder> = {}) =>
  ({ id, name, parentFolder: parent ? { id: parent } : undefined, ...content }) as Folder

const FOLDERS = [
  folder('t', 'test'),
  folder('p', 'Payments', 'c'),
  folder('c', 'Customers'),
  folder('r', 'Retail', 'c'),
  folder('eu', 'EU', 'r'),
]

describe('folderTreeRows', () => {
  it('puts each folder under the one it is in, by name', () => {
    expect(folderTreeRows(FOLDERS).map(row => [row.level, row.path, row.hasChildren])).toEqual([
      [0, 'Customers', true],
      [1, 'Customers / Payments', false],
      [1, 'Customers / Retail', true],
      [2, 'Customers / Retail / EU', false],
      [0, 'test', false],
    ])
    expect(folderTreeRows(FOLDERS).find(row => row.id === 'eu')?.within).toEqual(['c', 'r'])
  })

  it('leaves out a folder and all in it, and then its parent has nothing to open', () => {
    const rows = folderTreeRows([folder('c', 'Customers'), folder('r', 'Retail', 'c'), folder('eu', 'EU', 'r')], 'r')
    expect(rows.map(row => [row.id, row.hasChildren])).toEqual([['c', false]])
  })

  it('puts a folder at the top when its parent is not in the list', () => {
    expect(folderTreeRows([folder('a', 'Lost', 'gone')]).map(row => [row.id, row.level])).toEqual([['a', 0]])
  })

  it('ends on folders that are in each other', () => {
    expect(folderTreeRows([folder('a', 'A', 'b'), folder('b', 'B', 'a'), folder('c', 'C')]).map(row => row.id)).toEqual(['c'])
  })
})

describe('countByFolder', () => {
  it('counts what is in a folder and in those inside it, and leaves out the empty ones', () => {
    const items = [{ folderId: 'eu' }, { folderId: 'r' }, { folderId: 'c' }, {}, { folderId: 'gone' }]
    expect(Object.fromEntries(countByFolder(folderTreeRows(FOLDERS), items))).toEqual({ c: 3, r: 2, eu: 1 })
  })
})

describe('folderHolding', () => {
  const folders = [
    folder('c', 'Customers', undefined, { models: [{ id: 'm1' }], controls: [{ id: 'k1' }] } as Partial<Folder>),
    folder('t', 'test'),
  ]
  it('finds the folder of a model and of a control, each in its own list', () => {
    expect(folderHolding('model', 'm1', folders)).toBe('c')
    expect(folderHolding('control', 'k1', folders)).toBe('c')
    expect(folderHolding('control', 'm1', folders)).toBeNull()
  })
  it('is null for what no folder holds: it is in Home', () => {
    expect(folderHolding('model', 'm9', folders)).toBeNull()
  })
})
