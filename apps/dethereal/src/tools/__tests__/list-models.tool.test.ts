import { describe, it, expect, vi } from 'vitest'
import { listModelsTool } from '../list-models.tool.js'

describe('ListModelsTool', () => {
  it('should have the correct tool name', () => {
    expect(listModelsTool.name).toBe('list_models')
  })

  it('should require a client', () => {
    expect(listModelsTool.requiresClient).toBe(true)
  })

  it('should accept empty input', () => {
    const result = listModelsTool.inputSchema.safeParse({})
    expect(result.success).toBe(true)
  })

  it('should accept folder_id and name filters', () => {
    const result = listModelsTool.inputSchema.safeParse({
      folder_id: 'folder-123',
      name: 'test'
    })
    expect(result.success).toBe(true)
  })
})

describe('list_models: the folder filter', () => {
  const run = async (folder_id: string, folders: Array<{ id: string }> = [{ id: 'f-1' }]) => {
    const query = vi.fn(async () => ({ data: { folders: folders.map((f) => ({ ...f, name: 'F', parentFolder: [] })), models: [{ id: 'm-1', name: 'M' }] } }))
    const res = await listModelsTool.run({ folder_id }, { debug: false, apolloClient: { query } as never })
    return { res, query }
  }

  it('a malformed folder id is not found, with no platform call', async () => {
    const { res, query } = await run('a/b')
    expect(res.success).toBe(false)
    expect(res.data).toEqual({ code: 'folder_not_found' })
    expect(query).not.toHaveBeenCalled()
  })

  it('an id naming no folder is not found, rather than an empty list', async () => {
    const { res } = await run('f-gone')
    expect(res.success).toBe(false)
    expect(res.data).toEqual({ code: 'folder_not_found' })
  })

  it('a known folder lists its models, and an empty id means no filter', async () => {
    expect((await run('f-1')).res.success).toBe(true)
    const { res, query } = await run('')
    expect(res.success).toBe(true)
    expect(query).toHaveBeenCalledTimes(1)
  })
})
