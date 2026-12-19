/**
 * DELETE_COMPONENT deletes the data flows into and out of the component, so it deletes their exposures and analyses
 * too, before any node goes: none is left with nothing to hang off. The live spec runs it on both engines
 * (dt-ws test/integration/element-delete.e2e-spec.ts).
 */
import { describe, it, expect } from 'vitest'
import { DELETE_COMPONENT } from '../dt-component-gql.js'

const body = (DELETE_COMPONENT.loc?.source.body ?? '').replace(/\s+/g, ' ')
const BY_FLOW =
  '{ dataFlow: { some: { OR: [ { source: { some: { id: { eq: $componentId }}}}, { target: { some: { id: { eq: $componentId }}}} ]}}}'

describe('DELETE_COMPONENT cascade', () => {
  it("deletes the exposures and analyses of the component and of each flow into or out of it", () => {
    for (const field of ['deleteExposures', 'deleteAnalyses']) {
      expect(body).toContain(`${field}(where: { OR: [ { element: { some: { id: { eq: $componentId }}}}, ${BY_FLOW} ]} )`)
    }
  })

  it('matches them before the flows and the component are deleted', () => {
    const order = ['deleteExposures', 'deleteAnalyses', 'deleteDataFlows', 'deleteComponents'].map((field) => body.indexOf(`${field}(`))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })
})
