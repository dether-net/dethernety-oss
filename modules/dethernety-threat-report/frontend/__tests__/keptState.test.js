// What outlives the report's component: the decisions made on it, and the tabs over a trip to the editor.
import { describe, expect, it } from 'vitest'
import { useThreatReportState } from '../composables/useThreatReportState.js'

describe('what outlives the component', () => {
  it('decisions stay with their report, and go when it is made again or another one is opened', () => {
    const { edited, deleted, keepEditsOf, holdsEditsOf } = useThreatReportState()
    keepEditsOf('a 1')
    edited.set('e', {})
    deleted.add('d')
    keepEditsOf('a 1')
    expect(edited.size).toBe(1)
    expect(deleted.size).toBe(1)
    keepEditsOf('a 2')
    // An answer that was asked for on the one before no longer counts here.
    expect(holdsEditsOf('a 1')).toBe(false)
    expect(holdsEditsOf('a 2')).toBe(true)
    expect(edited.size).toBe(0)
    expect(deleted.size).toBe(0)
  })

  it('the tabs come back from the editor once, as they were, and only to the same analysis', () => {
    const { leaveWith, comeBack } = useThreatReportState()
    const routes = { mode: 'from', root: 'x' }
    leaveWith('a', { reachability: routes })
    routes.mode = 'jewels'
    expect(comeBack('a')).toEqual({ reachability: { mode: 'from', root: 'x' } })
    expect(comeBack('a')).toBeNull()
    leaveWith('a', {})
    expect(comeBack('b')).toBeNull()
  })
})
