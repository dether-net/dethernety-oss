/**
 * The server's end: stdin closed, SIGTERM or SIGINT, whichever comes first, shuts it down once, exiting only after
 * every stop has settled (a failing one included).
 */
import { describe, it, expect } from 'vitest'
import { EventEmitter } from 'node:events'
import { installShutdown } from '../shutdown.js'

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

describe('installShutdown', () => {
  it('shuts down once, whichever trigger comes first', async () => {
    for (const first of ['end', 'close', 'SIGTERM', 'SIGINT']) {
      const stdin = new EventEmitter()
      const signals = new EventEmitter()
      const exits: number[] = []
      let stops = 0
      installShutdown({ stop: [async () => { stops++ }], exit: (c) => exits.push(c), stdin, signals })
      const emit = (e: string) => (e.startsWith('SIG') ? signals : stdin).emit(e)
      emit(first)
      for (const e of ['end', 'close', 'SIGTERM', 'SIGINT']) emit(e)
      await settle()
      expect({ first, stops, exits }).toEqual({ first, stops: 1, exits: [first === 'SIGTERM' ? 143 : first === 'SIGINT' ? 130 : 0] })
    }
  })

  it('exits only once every stop has settled, a failing one included', async () => {
    const signals = new EventEmitter()
    const exits: number[] = []
    let release!: () => void
    const slow = new Promise<void>((resolve) => { release = resolve })
    installShutdown({ stop: [async () => { throw new Error('a stop that fails') }, () => slow], exit: (c) => exits.push(c), signals })
    signals.emit('SIGTERM')
    await settle()
    expect(exits).toEqual([])
    release()
    await settle()
    expect(exits).toEqual([143])
  })
})
