/**
 * list_folders: the platform's folders through one light query, filtered and capped, with sanitised names and paths,
 * the remembered folder from the full list, and exact and near matches for a name. It writes nothing.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { print } from 'graphql'
import type { ToolContext } from '../base-tool.js'
import {
  listFoldersTool,
  sanitiseFolderName,
  matchKey,
  boundedDistance,
  folderPath,
  folderChoiceFromInputs,
  materialiseFolder,
  LIST_FOLDERS,
  type PlatformFolder,
} from '../list-folders.tool.js'
import { rememberFolder } from '../../utils/platform-settings.js'
import { getConfig } from '../../config.js'

type Raw = { id: string; name: string; parentFolder: Array<{ id: string }> }
const raw = (id: string, name: string, parent?: string): Raw => ({ id, name, parentFolder: parent ? [{ id: parent }] : [] })

function client(folders: Raw[] | Error) {
  const query = vi.fn(async () => {
    if (folders instanceof Error) throw folders
    return { data: { folders } }
  })
  const mutate = vi.fn()
  return { ctx: { debug: false, apolloClient: { query, mutate } as never } as ToolContext, query, mutate }
}

const FOLDERS: Raw[] = [
  raw('f-team', 'Team'),
  raw('f-pay', 'Payments', 'f-team'),
  raw('f-pay2', 'payments ', 'f-team'),
  raw('f-ops', 'Ops'),
  raw('f-web', 'Web\u{202E}shop\u{200B}', 'f-ops'),
]

describe('list_folders', () => {
  let home: string
  let savedHome: string | undefined
  beforeEach(async () => {
    savedHome = process.env.HOME
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'dethereal-folders-'))
    process.env.HOME = home
  })
  afterEach(async () => {
    process.env.HOME = savedHome
    await fs.rm(home, { recursive: true, force: true })
  })

  it('is auto-shaped: a name filter and a limit only', () => {
    expect(Object.keys(listFoldersTool.inputSchema.shape).sort()).toEqual(['limit', 'name'])
    expect(listFoldersTool.inputSchema.safeParse({ limit: 0 }).success).toBe(false)
    expect(listFoldersTool.inputSchema.safeParse({ limit: 101 }).success).toBe(false)
    expect(listFoldersTool.inputSchema.safeParse({ name: 'x'.repeat(1001) }).success).toBe(false)
  })

  it('lists every folder with its path, sorted, with total and truncated', async () => {
    const { ctx, query } = client(FOLDERS)
    const res = await listFoldersTool.run({}, ctx)
    expect(res.success).toBe(true)
    expect(res.data!.total).toBe(5)
    expect(res.data!.truncated).toBe(false)
    expect(res.data!.folders.map((f) => f.path)).toEqual(['Ops', 'Ops / Webshop', 'Team', 'Team / Payments', 'Team / payments'])
    expect(res.data!.folders.find((f) => f.id === 'f-pay')).toEqual({ id: 'f-pay', name: 'Payments', parent_id: 'f-team', path: 'Team / Payments' })
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('the query document carries no user text, and is not cached', async () => {
    const { ctx, query } = client(FOLDERS)
    await listFoldersTool.run({ name: 'Pay"} mutation { x }' }, ctx)
    const call = query.mock.calls[0] as unknown as [{ query: unknown; variables?: unknown; fetchPolicy: string }]
    expect(print(call[0].query as never)).toBe(print(LIST_FOLDERS))
    expect(call[0].variables).toBeUndefined()
    expect(call[0].fetchPolicy).toBe('no-cache')
  })

  it('filters by name (case and spaces ignored) and applies the limit', async () => {
    const { ctx } = client(FOLDERS)
    const res = await listFoldersTool.run({ name: 'PAY MENTS', limit: 1 }, ctx)
    expect(res.data!.total).toBe(2)
    expect(res.data!.truncated).toBe(true)
    expect(res.data!.folders).toHaveLength(1)
  })

  it('gives exact matches case-sensitively, and the near ones beside them', async () => {
    const { ctx } = client(FOLDERS)
    const exact = await listFoldersTool.run({ name: 'Payments' }, ctx)
    expect(exact.data!.exact!.map((f) => f.id)).toEqual(['f-pay'])
    expect(exact.data!.exact_total).toBe(1)
    expect(exact.data!.nearest!.map((f) => f.id)).toEqual(['f-pay2'])
    const near = await listFoldersTool.run({ name: 'Paymants' }, ctx)
    expect(near.data!.exact).toEqual([])
    expect(near.data!.nearest!.map((f) => f.id).sort()).toEqual(['f-pay', 'f-pay2'])
  })

  it('never calls a name sanitising changes an exact match', async () => {
    const { ctx } = client(FOLDERS)
    const res = await listFoldersTool.run({ name: 'Webshop' }, ctx)
    expect(res.data!.exact).toEqual([])
    expect(res.data!.nearest!.map((f) => f.id)).toEqual(['f-web'])
  })

  it('shows names sanitised: no control, bidi, zero-width or tag characters, capped', async () => {
    const long = 'L'.repeat(200)
    const { ctx } = client([raw('f-1', 'A\u0007b\u{202E}c\u{2066}d\u{200B}e\u{E0041}f\u{FEFF}g'), raw('f-2', long)])
    const res = await listFoldersTool.run({}, ctx)
    expect(res.data!.folders.find((f) => f.id === 'f-1')!.name).toBe('Abcdefg')
    const capped = res.data!.folders.find((f) => f.id === 'f-2')!.name
    expect([...capped]).toHaveLength(121)
    expect(capped.endsWith('…')).toBe(true)
  })

  it('reports the remembered folder from the full list, with the platform\'s name', async () => {
    await rememberFolder(getConfig().baseUrl, 'f-pay')
    const { ctx } = client(FOLDERS)
    const res = await listFoldersTool.run({ name: 'Ops' }, ctx)
    expect(res.data!.remembered).toEqual({ id: 'f-pay', name: 'Payments', parent_id: 'f-team', path: 'Team / Payments' })
  })

  it('a remembered folder that is gone is reported, and nothing is written', async () => {
    await rememberFolder(getConfig().baseUrl, 'f-deleted')
    const file = path.join(home, '.dethernety', 'platform-settings.json')
    const before = await fs.readFile(file, 'utf8')
    const { ctx } = client(FOLDERS)
    const res = await listFoldersTool.run({}, ctx)
    expect(res.data!.remembered).toBeNull()
    expect(res.data!.remembered_gone).toBe(true)
    expect(await fs.readFile(file, 'utf8')).toBe(before)
  })

  it('another platform\'s remembered folder is not this one\'s', async () => {
    await rememberFolder('https://other.example.com', 'f-pay')
    const { ctx } = client(FOLDERS)
    const res = await listFoldersTool.run({}, ctx)
    expect(res.data!.remembered).toBeNull()
    expect(res.data!.remembered_gone).toBeUndefined()
  })

  it('writes nothing, and creates no settings folder', async () => {
    const { ctx, mutate } = client(FOLDERS)
    await listFoldersTool.run({ name: 'x' }, ctx)
    expect(mutate).not.toHaveBeenCalled()
    await expect(fs.lstat(path.join(home, '.dethernety'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('caps the exact list, with its total', async () => {
    const { ctx } = client(Array.from({ length: 14 }, (_, i) => raw(`d-${i}`, 'Dup')))
    const res = await listFoldersTool.run({ name: 'Dup' }, ctx)
    expect(res.data!.exact).toHaveLength(10)
    expect(res.data!.exact_total).toBe(14)
  })

  it('refuses a filter longer than a folder name can be', async () => {
    const { ctx, query } = client(FOLDERS)
    const res = await listFoldersTool.run({ name: 'x'.repeat(121) }, ctx)
    expect(res.data).toEqual({ code: 'folder_name_invalid' })
    expect(query).not.toHaveBeenCalled()
  })

  it('says why the remembered folder could not be read', async () => {
    const dir = path.join(home, '.dethernety')
    await fs.mkdir(dir, { mode: 0o700 })
    await fs.writeFile(path.join(dir, 'platform-settings.json'), '{ nope', { mode: 0o600 })
    const { ctx } = client(FOLDERS)
    const res = await listFoldersTool.run({}, ctx)
    expect(res.data!.remembered).toBeNull()
    expect(res.data!.remembered_problem).toBe('settings_unreadable')
  })

  it('a platform error is a coded refusal', async () => {
    const err = Object.assign(new Error('nope'), { graphQLErrors: [{ message: 'nope', extensions: { code: 'UNAUTHENTICATED' } }] })
    const { ctx } = client(err)
    const res = await listFoldersTool.run({}, ctx)
    expect(res.success).toBe(false)
    expect(res.data).toEqual({ code: 'folders_unavailable' })
  })

  it('drops entries that are not platform folders', async () => {
    const { ctx } = client([raw('f-1', 'One'), { id: '../x', name: 'Bad', parentFolder: [] } as Raw, { name: 'No id' } as never])
    const res = await listFoldersTool.run({}, ctx)
    expect(res.data!.folders.map((f) => f.id)).toEqual(['f-1'])
  })
})

describe('the folder helpers', () => {
  it('sanitises: NFC, invisible and control characters, whitespace', () => {
    expect(sanitiseFolderName('  Cafe\u{301} \t Team\u{200D}\u{AD}\u{FE0F} ')).toBe('Café Team')
    expect(sanitiseFolderName('\u{202E}\u{2066}\u{61C}')).toBe('')
    expect(sanitiseFolderName('a\uD800b')).toBe('ab')
    expect(sanitiseFolderName('x\u{3164}y\u{115F}z')).toBe('xyz')
  })

  it('strips every default-ignorable character', () => {
    for (const cp of [0x34f, 0x17b4, 0x17b5, 0x180b, 0x180f, 0x2065, 0xfff0, 0xe0080, 0xe0fff]) {
      expect(sanitiseFolderName(`Pro${String.fromCodePoint(cp)}d`)).toBe('Prod')
    }
  })

  it('is idempotent: stripping never leaves a name that is not NFC', () => {
    const once = sanitiseFolderName('e\u{200B}\u{301}')
    expect(once).toBe('\u{E9}')
    expect(sanitiseFolderName(once)).toBe(once)
  })

  it('matches ignoring case and whitespace, non-locale', () => {
    expect(matchKey(' Pay Ments ')).toBe('payments')
    expect(matchKey('I')).toBe('i')
  })

  it('bounds the edit distance', () => {
    expect(boundedDistance('payments', 'paymants', 2)).toBe(1)
    expect(boundedDistance('payments', 'pay', 2)).toBe(3)
    expect(boundedDistance('abcd', 'wxyz', 2)).toBe(3)
    expect(boundedDistance('', '', 2)).toBe(0)
  })

  it('builds paths depth-capped, loop-safe and length-capped', () => {
    const chain: PlatformFolder[] = Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, name: `N${i}`, ...(i > 0 ? { parentId: `c${i - 1}` } : {}) }))
    const byId = new Map(chain.map((f) => [f.id, f]))
    expect(folderPath(chain[11]!, byId)).toBe('… / N4 / N5 / N6 / N7 / N8 / N9 / N10 / N11')
    const loop: PlatformFolder[] = [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }]
    const loopMap = new Map(loop.map((f) => [f.id, f]))
    expect(folderPath(loop[0]!, loopMap)).toBe('… / B / A')
    const orphan: PlatformFolder = { id: 'o', name: 'Orphan', parentId: 'missing' }
    expect(folderPath(orphan, new Map([['o', orphan]]))).toBe('… / Orphan')
    const wide: PlatformFolder[] = Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, name: 'W'.repeat(100), ...(i > 0 ? { parentId: `w${i - 1}` } : {}) }))
    const p = folderPath(wide[4]!, new Map(wide.map((f) => [f.id, f])))
    expect([...p]).toHaveLength(240)
    expect(p.startsWith('…')).toBe(true)
  })

  describe('the first-push inputs', () => {
    const ok = (input: Record<string, string>) => folderChoiceFromInputs(input)
    it('no input, or empty strings, is the top level', () => {
      expect(ok({})).toEqual({ choice: null })
      expect(ok({ folder_id: '', folder_name: '', new_folder_name: '', parent_folder_id: '' })).toEqual({ choice: null })
    })
    it('an existing folder needs its name', () => {
      expect(ok({ folder_id: 'f-1', folder_name: 'One' })).toEqual({ choice: { id: 'f-1', name: 'One' } })
      expect(ok({ folder_id: 'f-1' })).toMatchObject({ refusal: { code: 'folder_input_conflict' } })
      expect(ok({ folder_name: 'One' })).toMatchObject({ refusal: { code: 'folder_input_conflict' } })
    })
    it('refuses the conflicts', () => {
      expect(ok({ folder_id: 'f-1', folder_name: 'One', new_folder_name: 'Two' })).toMatchObject({ refusal: { code: 'folder_input_conflict' } })
      expect(ok({ parent_folder_id: 'f-1' })).toMatchObject({ refusal: { code: 'folder_input_conflict' } })
    })
    it('checks the ids\' charset', () => {
      expect(ok({ folder_id: 'a b', folder_name: 'x' })).toMatchObject({ refusal: { code: 'folder_id_invalid' } })
      expect(ok({ new_folder_name: 'x', parent_folder_id: '../p' })).toMatchObject({ refusal: { code: 'parent_folder_id_invalid' } })
    })
    it('sanitises a new name, refusing an empty or overlong one', () => {
      expect(ok({ new_folder_name: ' New\u{202E}  Team ', parent_folder_id: 'f-1' })).toEqual({ choice: { newName: 'New Team', parentId: 'f-1' } })
      expect(ok({ new_folder_name: '\u{200B}\u0007' })).toMatchObject({ refusal: { code: 'folder_name_invalid' } })
      expect(ok({ new_folder_name: 'x'.repeat(121) })).toMatchObject({ refusal: { code: 'folder_name_invalid' } })
      expect(ok({ new_folder_name: 'x'.repeat(120) })).toMatchObject({ choice: { newName: 'x'.repeat(120) } })
    })
  })
})

describe('a new folder is made only for a valid model', () => {
  it('a model the import would refuse as invalid makes no folder', async () => {
    const mutate = vi.fn()
    const model = { manifest: { model: { name: 'M' } }, structure: { defaultBoundary: { id: 'b', name: 'B', components: [], boundaries: [] } }, dataFlows: [{ id: 'f', name: 'F', source: { id: 'nowhere' }, target: { id: 'nowhere-2' } }], dataItems: [], attributes: {} }
    const res = await materialiseFolder({ mutate } as never, { create: { name: 'New' }, nearest: [] }, model as never)
    expect(res).toMatchObject({ refusal: { code: 'model_invalid' } })
    expect(mutate).not.toHaveBeenCalled()
  })
})
