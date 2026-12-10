/**
 * interview_save as served: registered, its manifest entry served, its inputs as the workflow calls them, and the
 * developer build's fault hook reachable through it (and through nothing else).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TOOL_MANIFEST } from '../manifest.js'

const g = globalThis as { __DETHEREAL_DEV__?: boolean }

describe('interview_save', () => {
  afterEach(() => {
    delete g.__DETHEREAL_DEV__
    delete process.env.DETHEREAL_DEV_FAULT
    vi.resetModules()
  })

  it('is registered and served, with wait and without sign_off', async () => {
    const { allTools, interviewSaveTool } = await import('../index.js')
    expect(allTools.map((t) => t.name)).toContain('interview_save')
    const entry = TOOL_MANIFEST.find((t) => t.name === 'interview_save')!
    expect(entry).not.toHaveProperty('unserved')
    expect(entry.inputs).toHaveProperty('wait', 'boolean')
    expect(entry.inputs).not.toHaveProperty('sign_off')
    expect(Object.keys(interviewSaveTool.inputSchema.shape).sort()).toEqual(Object.keys(entry.inputs).sort())
  }, 30_000) // loads every tool

  it('takes an empty deletions_digest as none, and still refuses one that is not a digest', async () => {
    // A real-size run sent deletions_digest "" with deletions 0: refused at the input, it cost the person a second dialog.
    const { interviewSaveTool } = await import('../interview-save.tool.js')
    const parse = (d: string) => interviewSaveTool.inputSchema.safeParse({ directory_path: 'm', save_id: 's-1', deletions: 0, deletions_digest: d }).success
    expect(parse('')).toBe(true)
    expect(parse('0123456789abcdef')).toBe(true)
    for (const bad of ['0', 'ZZZZZZZZZZZZZZZZ', '0123456789abcdef0']) expect(parse(bad)).toBe(false)
  })

  it('gives the save the platform\'s settings to remember the folder a first import landed in', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-save-tool-'))
    const savedHome = process.env.HOME
    process.env.HOME = home
    try {
      let captured: { rememberFolder?: (id: string) => Promise<unknown> } = {}
      vi.doMock('../../interview/save/steps.js', async (importOriginal) => ({
        ...(await importOriginal<typeof import('../../interview/save/steps.js')>()),
        runSave: async (_input: unknown, deps: typeof captured) => {
          captured = deps
          return { kind: 'saving' }
        },
      }))
      vi.doMock('../../utils/path-confinement.js', () => ({ validatePathConfinement: async (p: string) => p }))
      const { interviewSaveTool } = await import('../interview-save.tool.js')
      const { getConfig } = await import('../../config.js')
      const { rememberedFolder } = await import('../../utils/platform-settings.js')
      await interviewSaveTool.execute({ directory_path: path.join(home, 'model'), save_id: 's-1', deletions: 0 } as never, { apolloClient: {} } as never)
      expect(await captured.rememberFolder!('f-team')).toEqual({ written: true })
      expect(await rememberedFolder(getConfig().baseUrl)).toEqual({ id: 'f-team' })
    } finally {
      vi.doUnmock('../../interview/save/steps.js')
      vi.doUnmock('../../utils/path-confinement.js')
      process.env.HOME = savedHome
      fs.rmSync(home, { recursive: true, force: true })
    }
  })

  it('answers the journal\'s refusal of a commit over another sign-in\'s save with its code', async () => {
    type Journal = typeof import('../../interview/record/journal.js')
    const cases: Array<[(j: Journal) => Error, string]> = [[(j) => new j.InterviewJournalError(), 'other_sign_in']]
    for (const [make, code] of cases) {
      vi.resetModules()
      // The error from the module the tool loads, so it is the class the tool knows.
      vi.doMock('../../interview/save/steps.js', async (importOriginal) => ({
        ...(await importOriginal<typeof import('../../interview/save/steps.js')>()),
        runSave: async () => { throw make(await import('../../interview/record/journal.js')) },
      }))
      vi.doMock('../../utils/path-confinement.js', () => ({ validatePathConfinement: async (p: string) => p }))
      const { interviewSaveTool } = await import('../interview-save.tool.js')
      const r = await interviewSaveTool.execute({ directory_path: '/m', save_id: 's-1', deletions: 0 } as never, { apolloClient: {} } as never)
      expect(r, code).toEqual({ success: false, error: code, data: { kind: 'refused', code } })
    }
    vi.doUnmock('../../interview/save/steps.js')
    vi.doUnmock('../../utils/path-confinement.js')
  }, 30_000)

  it('takes no fault without the developer build\'s define, whatever the environment says', async () => {
    process.env.DETHEREAL_DEV_FAULT = 'throw_at:pushing'
    const { devFault } = await import('../interview-save.tool.js')
    expect(await devFault()).toBeNull()
  })

  it('takes the environment\'s fault in a developer build', async () => {
    g.__DETHEREAL_DEV__ = true
    process.env.DETHEREAL_DEV_FAULT = 'throw_at:pushing'
    const { devFault } = await import('../interview-save.tool.js')
    const hook = await devFault()
    expect(hook).not.toBeNull()
    await expect(hook!.call('pushing', async () => 'ran', Date.now() + 1_000)).rejects.toThrow('injected fault')
  })
})
