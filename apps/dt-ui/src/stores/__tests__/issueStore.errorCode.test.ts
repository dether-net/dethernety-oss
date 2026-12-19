/**
 * issueStore tells an authorization refusal apart by its code, since production masks the message.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const findIssuesMock = vi.fn()

vi.mock('@dethernety/dt-core', () => ({
  DtIssue: class { findIssues = findIssuesMock },
  DtClass: class {},
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

let useIssueStore: typeof import('../issueStore').useIssueStore

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setActivePinia(createPinia())
  useIssueStore = (await import('../issueStore')).useIssueStore
})

describe('issueStore error codes', () => {
  it('reads FORBIDDEN from a request error with a masked message', async () => {
    findIssuesMock.mockRejectedValueOnce(Object.assign(new Error('Internal server error'), { code: 'FORBIDDEN' }))
    const store = useIssueStore()
    await expect(store.fetchIssues({})).rejects.toThrow()
    expect(store.error).toBe("You don't have permission to fetch issues")
  })

  it('reads UNAUTHENTICATED from a GraphQL error list', async () => {
    findIssuesMock.mockRejectedValueOnce(Object.assign(new Error('Internal server error'), { errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] }))
    const store = useIssueStore()
    await expect(store.fetchIssues({})).rejects.toThrow()
    expect(store.error).toBe('Please log in again')
  })
})
