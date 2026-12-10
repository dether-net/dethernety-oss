/**
 * The doctor's tool check: a server lists every served manifest tool (none marked `unserved`), or, with the settlement
 * off, exactly those without the settlement's tools. Any other list fails, the full manifest with unserved tools too.
 */
import { describe, it, expect } from 'vitest'
import { probeChecks } from '../index.js'
import { manifestToolNames, servedToolNames } from '../../../tools/manifest.js'
import { shippedToolNames } from '../../../utils/settlement-switch.js'

const toolsCheck = (tools: string[]) =>
  probeChecks('claude (user)', { started: true, tools }, servedToolNames()).find((c) => c.label === 'tools')

describe('the doctor\'s tool check', () => {
  it('accepts every served tool', () => {
    expect(toolsCheck([...servedToolNames()].reverse())).toMatchObject({ status: 'ok' })
  })

  it('fails a list with a tool the manifest marks unserved, while any is', () => {
    const unserved = manifestToolNames().filter((t) => !servedToolNames().includes(t))
    for (const t of unserved) expect(toolsCheck([...servedToolNames(), t]), t).toMatchObject({ status: 'fail' })
    if (!unserved.length) expect(toolsCheck(manifestToolNames())).toMatchObject({ status: 'ok' })
  })

  it('accepts the manifest without the settlement\'s tools, as a server with the settlement off lists it', () => {
    expect(shippedToolNames().length).toBeLessThan(servedToolNames().length)
    expect(toolsCheck(shippedToolNames())).toMatchObject({ status: 'ok' })
  })

  it('fails any other subset, and a list with a tool too many', () => {
    expect(toolsCheck(shippedToolNames().filter((t) => t !== 'model_state_prune'))).toMatchObject({ status: 'fail' })
    expect(toolsCheck(servedToolNames().filter((t) => t !== 'model_state_prune'))).toMatchObject({ status: 'fail' })
    expect(toolsCheck([...servedToolNames(), 'extra_tool'])).toMatchObject({ status: 'fail' })
  })
})
