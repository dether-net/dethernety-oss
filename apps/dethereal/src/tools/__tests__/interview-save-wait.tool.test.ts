/**
 * interview_save_wait as served: an auto tool that never asks, takes only the folder and the save id, needs no platform
 * client, and only waits (the wait itself: save.test.ts).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { TOOL_MANIFEST } from '../manifest.js'

describe('interview_save_wait', () => {
  afterEach(() => vi.resetModules())

  it('is served as an auto tool that needs no person, with only the folder and the save id', async () => {
    const { allTools, clientFreeTools, clientDependentTools, needsDataControls, interviewSaveWaitTool } = await import('../index.js')
    expect(allTools).toContain(interviewSaveWaitTool)
    expect(clientFreeTools).toContain(interviewSaveWaitTool)
    expect(clientDependentTools).not.toContain(interviewSaveWaitTool)
    expect(needsDataControls(interviewSaveWaitTool, { directory_path: '/m', save_id: 's' })).toBe(false)
    const entry = TOOL_MANIFEST.find((t) => t.name === 'interview_save_wait')!
    expect(entry).toMatchObject({ approval: 'auto', status: 'conformant' })
    expect(entry).not.toHaveProperty('requiresUser')
    expect(Object.keys(interviewSaveWaitTool.inputSchema.shape).sort()).toEqual(Object.keys(entry.inputs).sort())
    // Nothing a save takes: no deletions, folder, reimport or wait.
    expect(Object.keys(entry.inputs).sort()).toEqual(['directory_path', 'save_id'])
  }, 30_000) // loads every tool

  it('refuses any other input, and only waits, by the sign-in it is called under', async () => {
    const calls: unknown[][] = []
    vi.doMock('../../interview/save/steps.js', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../interview/save/steps.js')>()),
      runSave: async () => { throw new Error('a wait never saves') },
      waitSave: async (...args: unknown[]) => { calls.push(args); return { kind: 'refused', code: 'save_not_running' } },
    }))
    vi.doMock('../../utils/path-confinement.js', () => ({ validatePathConfinement: async (p: string) => p }))
    try {
      const { interviewSaveWaitTool } = await import('../interview-save-wait.tool.js')
      for (const extra of [{ deletions: 0 }, { wait: true }, { reimport: true }, { new_folder_name: 'x' }]) {
        const r = await interviewSaveWaitTool.run({ directory_path: '/m', save_id: 's-1', ...extra }, {} as never)
        expect(r.success, JSON.stringify(extra)).toBe(false)
      }
      expect(calls).toEqual([])
      const r = await interviewSaveWaitTool.run({ directory_path: '/m', save_id: 's-1' }, {} as never)
      expect(r).toMatchObject({ success: false, error: 'save_not_running' })
      // No session token: no sign-in to match the running save's.
      expect(calls).toEqual([['/m', 's-1', null]])
    } finally {
      vi.doUnmock('../../interview/save/steps.js')
      vi.doUnmock('../../utils/path-confinement.js')
    }
  })

  it('answers a run the journal refused over another sign-in as interview_save does', async () => {
    const { InterviewJournalError } = await import('../../interview/record/journal.js')
    vi.doMock('../../interview/save/steps.js', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../interview/save/steps.js')>()),
      waitSave: async () => { throw new InterviewJournalError() },
    }))
    vi.doMock('../../utils/path-confinement.js', () => ({ validatePathConfinement: async (p: string) => p }))
    try {
      const { interviewSaveWaitTool } = await import('../interview-save-wait.tool.js')
      expect(await interviewSaveWaitTool.run({ directory_path: '/m', save_id: 's-1' }, {} as never)).toMatchObject({ success: false, error: 'other_sign_in' })
    } finally {
      vi.doUnmock('../../interview/save/steps.js')
      vi.doUnmock('../../utils/path-confinement.js')
    }
  })
})
