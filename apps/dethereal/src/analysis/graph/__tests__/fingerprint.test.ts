import { afterEach, describe, expect, it } from 'vitest'
import { currentFingerprint } from '../fingerprint.js'
import { BUSY_RETRY_MS } from '../run.js'
import { resetGraphPort, setGraphPort } from '../ports.js'
import { StubGraphPort } from '../stub.js'
import { FINGERPRINT, reachAnswer } from './fixtures.js'

const NO_WAIT = { sleep: async () => {} }

afterEach(() => resetGraphPort())

describe('the current fingerprint', () => {
  it('is the answer\'s own fingerprint, contract and module version, from the cheapest reach', async () => {
    const stub = new StubGraphPort({ reach: [{ status: 'ok', result: { ...reachAnswer(), moduleVersion: '0.2.0' } }] })
    setGraphPort(stub)
    expect(await currentFingerprint('model-1')).toEqual({ rg1: FINGERPRINT, contract: 1, moduleVersion: '0.2.0' })
    expect(stub.calls).toEqual([{ method: 'reach', modelId: 'model-1', args: { contract: 1, origins: { kind: 'external' }, maxHops: 1, limit: 1 } }])
  })

  it('is null when it can\'t be told: no module, another contract, a refusal or a bad answer', async () => {
    for (const answer of [
      { status: 'module_not_loaded' },
      { status: 'incompatible', contract: 2, moduleVersion: '9.0.0' },
      { status: 'refused', code: 'busy' },
      { status: 'refused', code: 'bad_answer', detail: 'keys' },
    ] as const) {
      setGraphPort(new StubGraphPort({ reach: [answer] }))
      expect(await currentFingerprint('model-1', NO_WAIT), answer.status).toBeNull()
    }
  })

  it('asks once more after "busy", as every graph query does', async () => {
    const stub = new StubGraphPort({ reach: [{ status: 'refused', code: 'busy' }, { status: 'ok', result: reachAnswer() }] })
    setGraphPort(stub)
    const waits: number[] = []
    expect(await currentFingerprint('model-1', { sleep: async (ms) => { waits.push(ms) } })).toMatchObject({ rg1: FINGERPRINT })
    expect(stub.calls).toHaveLength(2)
    expect(waits).toEqual([BUSY_RETRY_MS])
  })

  it('is null when no answer comes in time', async () => {
    setGraphPort(new StubGraphPort({ reach: [() => new Promise(() => {})] }))
    expect(await currentFingerprint('model-1', { timeoutMs: 5 })).toBeNull()
  })

  it('is null when the answer describes another model', async () => {
    setGraphPort(new StubGraphPort({ reach: [{ status: 'ok', result: { ...reachAnswer(), modelId: 'model-2' } }] }))
    expect(await currentFingerprint('model-1')).toBeNull()
  })

  it('waits its turn in the serial queue: never two graph calls at once', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const stub = new StubGraphPort({ reach: [async () => { await gate; return { status: 'ok', result: reachAnswer() } }] })
    setGraphPort(stub)
    const both = Promise.all([currentFingerprint('model-1'), currentFingerprint('model-1')])
    await new Promise((r) => setTimeout(r, 0))
    release()
    expect((await both).map((f) => f?.rg1)).toEqual([FINGERPRINT, FINGERPRINT])
    expect(stub.maxInFlight).toBe(1)
  })
})
