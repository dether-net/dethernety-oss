import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRiskDialogStore } from '../riskDialogStore'

beforeEach(() => setActivePinia(createPinia()))

const subject = { kind: 'model' as const, modelId: 'm-1' }

describe('riskDialogStore', () => {
  it('resolves open with what close passes', async () => {
    const store = useRiskDialogStore()
    const opened = store.open({ mode: 'add', subject })
    expect(store.show).toBe(true)
    store.close({ created: true, riskId: 'r-1' })
    expect(await opened).toEqual({ created: true, riskId: 'r-1' })
    expect(store.show).toBe(false)
  })

  it('settles a pending open as null when another opens', async () => {
    const store = useRiskDialogStore()
    const first = store.open({ mode: 'add', subject })
    const second = store.open({ mode: 'add', subject: { ...subject, modelId: 'm-2' } })
    expect(await first).toBeNull()
    expect(store.openCount).toBe(2)
    store.close()
    expect(await second).toBeNull()
  })
})
