/**
 * interview_read's reply: a refusal carries the save's refusal and the backup's path when the read has them, so the
 * re-apply and the person get them.
 */
import { describe, it, expect, vi } from 'vitest'

const refusal = { code: 'PLATFORM_CHANGED_SINCE_SYNC', baseline: 'verified', revision: 'b'.repeat(64), changed_ids: ['P-API'], changes_total: 1 }
const results: unknown[] = []

vi.mock('../../interview/read/read.js', () => ({ runRead: async () => results.shift() }))
vi.mock('../../config.js', () => ({ getConfig: () => ({ baseUrl: 'https://platform-canary-3e1.example', debug: false }) }))

const { interviewReadTool } = await import('../interview-read.tool.js')
const run = (r: unknown) => {
  results.push(r)
  return interviewReadTool.execute({ directory_path: '/m' }, {} as never)
}

describe('interview_read refusals', () => {
  it('pass the save\'s refusal and the backup\'s path through', async () => {
    expect(await run({ ok: false, code: 'refusal_already_read', retryable: false, refusal, backup_path: '.dethereal/read-backup/save-1' }))
      .toEqual({ success: false, error: 'refusal_already_read', data: { retryable: false, refusal, backup_path: '.dethereal/read-backup/save-1' } })
    expect(await run({ ok: false, code: 'changed_since_backup', retryable: false, backup_path: '.dethereal/read-backup/save-1' }))
      .toEqual({ success: false, error: 'changed_since_backup', data: { retryable: false, backup_path: '.dethereal/read-backup/save-1' } })
  })

  it('carry nothing more when the read has nothing more', async () => {
    expect(await run({ ok: false, code: 'busy', retryable: true })).toEqual({ success: false, error: 'busy', data: { retryable: true } })
  })
})
