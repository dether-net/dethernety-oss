import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useMitreDialogStore } from '../mitreDialogStore'

beforeEach(() => setActivePinia(createPinia()))

describe('mitreDialogStore', () => {
  it('holds the entry while open, and settles on close', async () => {
    const store = useMitreDialogStore()
    const opened = store.open({ kind: 'technique', mitreId: 'T1606' })
    expect(store.entry).toEqual({ kind: 'technique', mitreId: 'T1606' })
    store.close()
    await opened
    expect(store.entry).toBeNull()
  })

  it('settles a pending open when another entry takes its place', async () => {
    const store = useMitreDialogStore()
    const first = store.open({ kind: 'technique', mitreId: 'T1606' })
    const second = store.open({ kind: 'mitigation', mitreId: 'M1036' })
    await first
    expect(store.entry).toEqual({ kind: 'mitigation', mitreId: 'M1036' })
    expect(store.openCount).toBe(2)
    store.close()
    await second
  })
})
