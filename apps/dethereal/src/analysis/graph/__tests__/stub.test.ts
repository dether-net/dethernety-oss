import { describe, expect, it } from 'vitest'
import { StubGraphPort } from '../stub.js'
import { MODEL_ID, reachAnswer, routesAnswer } from './fixtures.js'

const ext = { kind: 'external' } as const
const jewels = { kind: 'jewels' } as const

describe('the stub graph port', () => {
  it('answers each method from its script in order, then repeats the last answer', async () => {
    const port = new StubGraphPort({ routes: [{ status: 'refused', code: 'busy' }, { status: 'ok', result: routesAnswer() }] })
    expect(await port.routes(MODEL_ID, { contract: 1, origins: ext, targets: jewels })).toEqual({ status: 'refused', code: 'busy' })
    expect((await port.routes(MODEL_ID, { contract: 1, origins: ext, targets: jewels })).status).toBe('ok')
    expect((await port.routes(MODEL_ID, { contract: 1, origins: ext, targets: jewels })).status).toBe('ok')
  })

  it('answers module_not_loaded for a method with no script, and for available() unless scripted', async () => {
    const port = new StubGraphPort()
    expect(await port.reach(MODEL_ID, { contract: 1, origins: ext })).toEqual({ status: 'module_not_loaded' })
    expect(await port.chokePoints(MODEL_ID, { contract: 1, origins: ext, targets: jewels })).toEqual({ status: 'module_not_loaded' })
    expect(await port.available()).toEqual({ status: 'module_not_loaded' })
    expect(await new StubGraphPort({ available: { status: 'loaded', contract: 1, moduleVersion: '0.1.0' } }).available())
      .toEqual({ status: 'loaded', contract: 1, moduleVersion: '0.1.0' })
  })

  it('records every call with the model asked about and a copy of its arguments', async () => {
    const port = new StubGraphPort({ reach: [{ status: 'ok', result: reachAnswer() }] })
    const args = { contract: 1 as const, origins: { kind: 'nodes' as const, ids: ['gw'] }, limit: 10 }
    await port.reach(MODEL_ID, args)
    args.origins.ids.push('db')
    await port.available()
    expect(port.calls).toEqual([
      { method: 'reach', modelId: MODEL_ID, args: { contract: 1, origins: { kind: 'nodes', ids: ['gw'] }, limit: 10 } },
      { method: 'available' },
    ])
  })

  it('hands out a copy of each answer, so a caller cannot change the script', async () => {
    const port = new StubGraphPort({ reach: [{ status: 'ok', result: reachAnswer() }] })
    const first = await port.reach(MODEL_ID, { contract: 1, origins: ext })
    if (first.status === 'ok') first.result.origins.push('changed')
    const second = await port.reach(MODEL_ID, { contract: 1, origins: ext })
    expect(second.status === 'ok' && second.result.origins).toEqual(['ext'])
  })

  it('counts how many calls ran at once', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const port = new StubGraphPort({ reach: [async () => { await gate; return { status: 'ok', result: reachAnswer() } }] })
    const both = Promise.all([port.reach(MODEL_ID, { contract: 1, origins: ext }), port.reach(MODEL_ID, { contract: 1, origins: ext })])
    await new Promise((r) => setTimeout(r, 0))
    release()
    await both
    expect(port.maxInFlight).toBe(2)
  })
})
