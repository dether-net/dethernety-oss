/**
 * The save's one race against a deadline: a value by the deadline, `Late` past it, and no call at all once it has
 * passed (a fetch after a long push must not reach the platform).
 */
import { describe, it, expect, vi } from 'vitest'
import { beforeDeadline, Late, within } from '../deadline.js'
import { fetchModel } from '../reexport.js'

describe('the deadline', () => {
  it('gives the value by the deadline, null values included, and passes a rejection on', async () => {
    expect(await beforeDeadline(async () => null, Date.now() + 1_000)).toBeNull()
    await expect(beforeDeadline(async () => { throw new Error('down') }, Date.now() + 1_000)).rejects.toThrow('down')
    expect(await within(Promise.resolve(3), Date.now() + 1_000)).toBe(3)
  })

  it('is Late when the deadline comes first, and null from within', async () => {
    await expect(beforeDeadline(() => new Promise(() => undefined), Date.now() + 20)).rejects.toBeInstanceOf(Late)
    expect(await within(new Promise(() => undefined), Date.now() + 20)).toBeNull()
  })

  it('makes no call once the deadline has passed', async () => {
    const call = vi.fn(async () => 1)
    await expect(beforeDeadline(call, Date.now() - 1)).rejects.toBeInstanceOf(Late)
    expect(call).not.toHaveBeenCalled()
    const exportModel = vi.fn(async () => null)
    expect(await fetchModel({ exportModel } as never, 'm-1', { deadline: Date.now() - 1 })).toBe('late')
    expect(exportModel).not.toHaveBeenCalled()
  })
})
