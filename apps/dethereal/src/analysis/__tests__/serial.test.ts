import { describe, expect, it } from 'vitest'
import { SerialQueue } from '../serial.js'

/** A promise and the functions that settle it. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('the serial queue', () => {
  it('runs two concurrent calls one after the other, in the order they came', async () => {
    const queue = new SerialQueue()
    const order: string[] = []
    const first = deferred<string>()
    const a = queue.run(async () => { order.push('a start'); const v = await first.promise; order.push('a end'); return v })
    const b = queue.run(async () => { order.push('b start'); return 'b' })
    await tick()
    expect(order).toEqual(['a start'])
    expect(queue.inFlight).toBe(true)
    first.resolve('a')
    expect(await a).toBe('a')
    expect(await b).toBe('b')
    expect(order).toEqual(['a start', 'a end', 'b start'])
    expect(queue.inFlight).toBe(false)
  })

  it('releases the slot when a call rejects, and passes the rejection to its caller only', async () => {
    const queue = new SerialQueue()
    const failing = queue.run(async () => { throw new Error('read failed') })
    const next = queue.run(async () => 'next')
    await expect(failing).rejects.toThrow('read failed')
    expect(await next).toBe('next')
    expect(queue.inFlight).toBe(false)
  })

  it('releases the slot when a call throws before it returns a promise', async () => {
    const queue = new SerialQueue()
    const failing = queue.run((() => { throw new Error('sync') }) as () => Promise<never>)
    await expect(failing).rejects.toThrow('sync')
    expect(await queue.run(async () => 1)).toBe(1)
  })

  it('keeps a FIFO order over many waiting calls', async () => {
    const queue = new SerialQueue()
    const order: number[] = []
    const gate = deferred<void>()
    const first = queue.run(async () => { await gate.promise; order.push(0) })
    const rest = [1, 2, 3, 4].map((n) => queue.run(async () => { order.push(n) }))
    gate.resolve()
    await Promise.all([first, ...rest])
    expect(order).toEqual([0, 1, 2, 3, 4])
  })
})
