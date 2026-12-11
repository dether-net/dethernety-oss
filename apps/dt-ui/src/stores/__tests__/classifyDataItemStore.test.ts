import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

/**
 * The classify-a-data-item store: what open() shows, and how each open's promise settles — on its own, through a
 * supersede, a close or a write, and never through another open's write.
 */

const flow = {
  modelId: 'M1' as string | null,
  items: [] as Array<{ id: string, name: string, description?: string, dataClass?: { id: string, name: string } | null }>,
}
vi.mock('@/stores/flowStore', () => ({
  useFlowStore: () => ({
    get modelId () { return flow.modelId },
    getDataItem: ({ dataItemId }: { dataItemId: string }) => flow.items.find(item => item.id === dataItemId),
  }),
}))

import { useClassifyDataItemStore } from '../classifyDataItemStore'

const RESULT = { dataItemId: 'd1', classId: 'c2', className: 'Card data' }

// A promise's state, read without waiting on it.
const peek = async <T>(promise: Promise<T>) => {
  let state: { settled: false } | { settled: true, value: T } = { settled: false }
  promise.then(value => { state = { settled: true, value } })
  await Promise.resolve()
  await Promise.resolve()
  return state
}

let store: ReturnType<typeof useClassifyDataItemStore>

beforeEach(() => {
  setActivePinia(createPinia())
  flow.modelId = 'M1'
  flow.items = []
  store = useClassifyDataItemStore()
})

describe('what open() shows', () => {
  it('takes the caller\'s name, description and model when the editor does not hold the item, the class unknown', () => {
    void store.open({ dataItemId: 'd9', name: 'Keys', description: 'Signing keys', modelId: 'M7' })
    expect(store.target).toMatchObject({
      dataItemId: 'd9', name: 'Keys', description: 'Signing keys', modelId: 'M7', known: false, currentClassId: null,
    })
    expect(store.show).toBe(true)
  })

  it('takes no model when neither the editor holds the item nor the caller names one', () => {
    void store.open({ dataItemId: 'd9' })
    expect(store.target?.modelId).toBeUndefined()
    expect(store.target?.name).toBe('')
  })

  it('takes the editor\'s copy when it holds the item: its name, description, class and model win', () => {
    flow.items = [{ id: 'd1', name: 'Card', description: 'Card numbers', dataClass: { id: 'c1', name: 'Payment card' } }]
    void store.open({ dataItemId: 'd1', name: 'Old name', description: 'Old', modelId: 'M7' })
    expect(store.target).toMatchObject({
      dataItemId: 'd1', name: 'Card', description: 'Card numbers', modelId: 'M1',
      known: true, currentClassId: 'c1', currentClassName: 'Payment card',
    })
  })

  it('knows an item the editor holds with no class has none', () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    void store.open({ dataItemId: 'd1' })
    expect(store.target).toMatchObject({ known: true, currentClassId: null })
  })

  it('takes only strings from the optional arguments', () => {
    void store.open({ dataItemId: 'd9', name: 5, description: {}, modelId: 7 } as unknown as { dataItemId: string })
    expect(store.target).toMatchObject({ name: '', description: '', modelId: undefined })
  })

  it('reads a waiting open\'s item when it takes the dialog, not when it was made', async () => {
    flow.items = [{ id: 'd1', name: 'Card', dataClass: null }]
    const first = store.open({ dataItemId: 'd1' })
    const token = store.target!.token
    store.beginWrite(token)
    void store.open({ dataItemId: 'd1' })
    flow.items = [{ id: 'd1', name: 'Card', dataClass: { id: 'c2', name: 'Card data' } }]
    store.endWrite(token, RESULT)
    await first
    expect(store.target).toMatchObject({ dataItemId: 'd1', known: true, currentClassId: 'c2', currentClassName: 'Card data' })
  })

  it('rejects an empty data item id, and shows nothing', async () => {
    await expect(store.open({ dataItemId: '' })).rejects.toThrow(/dataItemId/)
    await expect(store.open({ dataItemId: undefined as unknown as string })).rejects.toThrow(/dataItemId/)
    expect(store.show).toBe(false)
  })
})

describe('how an open settles', () => {
  it('settles with null on a close, and hides the dialog', async () => {
    const first = store.open({ dataItemId: 'd1' })
    store.close(store.target!.token)
    expect(await first).toBeNull()
    expect(store.show).toBe(false)
  })

  it('resolves a superseded open with null, and shows the new one', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const second = store.open({ dataItemId: 'd2' })
    expect(await first).toBeNull()
    expect(store.target?.dataItemId).toBe('d2')
    expect((await peek(second)).settled).toBe(false)
  })

  it('ignores a close or a write for a token that is not shown', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const firstToken = store.target!.token
    const second = store.open({ dataItemId: 'd2' })
    await first
    store.close(firstToken)
    expect(store.beginWrite(firstToken)).toBe(false)
    expect(store.target?.dataItemId).toBe('d2')
    expect((await peek(second)).settled).toBe(false)
  })

  it('resolves with the result when its write succeeds, and hides the dialog', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const token = store.target!.token
    expect(store.beginWrite(token)).toBe(true)
    expect(store.writing).toBe(true)
    store.endWrite(token, RESULT)
    expect(await first).toEqual(RESULT)
    expect(store.writing).toBe(false)
    expect(store.show).toBe(false)
  })

  it('stays open and unsettled after a failed write, ready for another try', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const token = store.target!.token
    store.beginWrite(token)
    store.endWrite(token, null)
    expect((await peek(first)).settled).toBe(false)
    expect(store.show).toBe(true)
    expect(store.writing).toBe(false)
    expect(store.beginWrite(token)).toBe(true)
  })
})

describe('a write in flight', () => {
  it('waits for the write on a close (Esc), then resolves with its real result', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const token = store.target!.token
    store.beginWrite(token)
    store.close(token)
    expect((await peek(first)).settled).toBe(false)
    expect(store.show).toBe(true)
    store.endWrite(token, RESULT)
    expect(await first).toEqual(RESULT)
    expect(store.show).toBe(false)
  })

  it('resolves with null when the write fails after a close was asked', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const token = store.target!.token
    store.beginWrite(token)
    store.close(token)
    store.endWrite(token, null)
    expect(await first).toBeNull()
    expect(store.show).toBe(false)
  })

  it('waits for the write on a supersede, resolves the first with its result, then shows the second', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const token = store.target!.token
    store.beginWrite(token)
    const second = store.open({ dataItemId: 'd2' })
    expect((await peek(first)).settled).toBe(false)
    expect(store.target?.dataItemId).toBe('d1')
    store.endWrite(token, RESULT)
    expect(await first).toEqual(RESULT)
    expect(store.target?.dataItemId).toBe('d2')
    expect(store.show).toBe(true)
    expect((await peek(second)).settled).toBe(false)
  })

  it('settles two overlapping calls each with its own outcome: the first\'s write never settles the second', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const firstToken = store.target!.token
    store.beginWrite(firstToken)
    const second = store.open({ dataItemId: 'd2' })
    const third = store.open({ dataItemId: 'd3' })
    // The second was waiting behind the write, and the third supersedes it.
    expect(await second).toBeNull()
    store.endWrite(firstToken, RESULT)
    expect(await first).toEqual(RESULT)
    expect(store.target?.dataItemId).toBe('d3')
    const thirdToken = store.target!.token
    store.endWrite(firstToken, { ...RESULT, classId: 'stale' })
    expect((await peek(third)).settled).toBe(false)
    store.close(thirdToken)
    expect(await third).toBeNull()
  })

  it('closes everything on closeAll: the shown one after its write, a waiting one at once', async () => {
    const first = store.open({ dataItemId: 'd1' })
    const token = store.target!.token
    store.beginWrite(token)
    const second = store.open({ dataItemId: 'd2' })
    store.closeAll()
    expect(await second).toBeNull()
    expect((await peek(first)).settled).toBe(false)
    store.endWrite(token, RESULT)
    expect(await first).toEqual(RESULT)
    expect(store.show).toBe(false)
  })

  it('closes the shown one at once on closeAll with no write', async () => {
    const first = store.open({ dataItemId: 'd1' })
    store.closeAll()
    expect(await first).toBeNull()
    expect(store.show).toBe(false)
  })
})
