/**
 * keepClasslessValues: the platform keeps no value of an element without a class, so the attributes written after a
 * pull or a push keep the local ones — and only where nothing on the platform can have replaced them.
 */
import { describe, it, expect } from 'vitest'
import type { ConsolidatedAttributesFile, SplitModel } from '@dethernety/dt-core'
import { describeKeptClasslessValues, keepClasslessValues } from '../classless-values.js'

const flowClass = { id: 'cls-https', name: 'HTTP(S) Request' }

const bag = (id: string, classData: { id: string; name: string } | undefined, attributes: Record<string, unknown>, elementType = 'dataFlow') =>
  ({ elementId: id, elementType, elementName: `old name of ${id}`, ...(classData ? { classData } : {}), attributes }) as never

function platformModel(
  attributes: ConsolidatedAttributesFile,
  flows: Array<{ id: string; name: string; classData?: { id: string; name: string } }> = [],
): Pick<SplitModel, 'structure' | 'dataFlows' | 'dataItems' | 'attributes'> {
  return {
    structure: {
      defaultBoundary: {
        id: 'b-root', name: 'Root',
        components: [{ id: 'c-app', name: 'App', type: 'PROCESS' }],
        boundaries: [],
      },
    } as never,
    dataFlows: flows.map((f) => ({ source: { id: 'c-app' }, target: { id: 'c-app' }, ...f })) as never,
    dataItems: [],
    attributes,
  }
}

describe('keepClasslessValues', () => {
  it('keeps a class-less element\'s values whole, without nulls, under the platform\'s name, and names them', () => {
    const platform = platformModel({}, [{ id: 'f-1', name: 'Pull transactions' }])
    const local = { dataFlows: { 'f-1': bag('f-1', undefined, { encryption_in_transit: 'TLS', auth_failure_mode: null, tags: [] }) } }
    const { attributes, kept } = keepClasslessValues(platform, local)
    expect(attributes.dataFlows!['f-1']).toEqual({
      elementId: 'f-1', elementType: 'dataFlow', elementName: 'Pull transactions', attributes: { encryption_in_transit: 'TLS', tags: [] },
    })
    expect(kept).toEqual([{ kind: 'dataFlows', id: 'f-1', name: 'Pull transactions', keys: ['encryption_in_transit', 'tags'] }])
  })

  it('leaves a bag already there as it is (a push\'s merge keeps the local one), and still names it', () => {
    const merged = bag('f-1', undefined, { encryption_in_transit: 'TLS', auth_failure_mode: null })
    const platform = platformModel({ dataFlows: { 'f-1': merged } }, [{ id: 'f-1', name: 'Pull transactions' }])
    const local = { dataFlows: { 'f-1': bag('f-1', undefined, { encryption_in_transit: 'TLS', auth_failure_mode: null }) } }
    const { attributes, kept } = keepClasslessValues(platform, local)
    expect(attributes.dataFlows!['f-1']).toBe(merged)
    expect(kept.map((k) => k.keys)).toEqual([['encryption_in_transit']])
  })

  it('after the platform gave the element a class, puts back only the keys its bag lacks, and the editor\'s value wins', () => {
    const platform = platformModel(
      { dataFlows: { 'f-1': bag('f-1', flowClass, { encryption_in_transit: 'mTLS' }) } },
      [{ id: 'f-1', name: 'Pull transactions', classData: flowClass }],
    )
    const local = { dataFlows: { 'f-1': bag('f-1', undefined, { encryption_in_transit: 'TLS', auth_failure_mode: 'deny' }) } }
    const { attributes, kept } = keepClasslessValues(platform, local)
    expect(attributes.dataFlows!['f-1']!.attributes).toEqual({ encryption_in_transit: 'mTLS', auth_failure_mode: 'deny' })
    expect(attributes.dataFlows!['f-1']!.classData).toEqual(flowClass)
    expect(kept).toEqual([{ kind: 'dataFlows', id: 'f-1', name: 'Pull transactions', keys: ['auth_failure_mode'], underClass: 'HTTP(S) Request' }])
  })

  it('treats a bag the push\'s merge kept, with no class, as no platform bag: all its values go under the new class', () => {
    const merged = bag('f-1', undefined, { encryption_in_transit: 'TLS' })
    const platform = platformModel({ dataFlows: { 'f-1': merged } }, [{ id: 'f-1', name: 'Pull transactions', classData: flowClass }])
    const local = { dataFlows: { 'f-1': bag('f-1', undefined, { encryption_in_transit: 'TLS' }) } }
    const { attributes, kept } = keepClasslessValues(platform, local)
    expect(attributes.dataFlows!['f-1']).toEqual({
      elementId: 'f-1', elementType: 'dataFlow', elementName: 'Pull transactions', classData: flowClass, attributes: { encryption_in_transit: 'TLS' },
    })
    expect(kept.map((k) => [k.keys, k.underClass])).toEqual([[['encryption_in_transit'], 'HTTP(S) Request']])
  })

  it('gives an element the platform classed with no bag a bag of the local values, under that class', () => {
    const platform = platformModel({}, [{ id: 'f-1', name: 'Pull transactions', classData: flowClass }])
    const local = { dataFlows: { 'f-1': bag('f-1', undefined, { encryption_in_transit: 'TLS' }) } }
    expect(keepClasslessValues(platform, local).attributes.dataFlows!['f-1']).toEqual({
      elementId: 'f-1', elementType: 'dataFlow', elementName: 'Pull transactions', classData: flowClass, attributes: { encryption_in_transit: 'TLS' },
    })
  })

  it('keeps nothing for a local file that names a class (the editor may have removed it), a gone element, or no values', () => {
    const platform = platformModel({}, [{ id: 'f-1', name: 'A' }, { id: 'f-3', name: 'C' }])
    const local = { dataFlows: {
      'f-1': bag('f-1', flowClass, { encryption_in_transit: 'TLS' }),
      'f-2': bag('f-2', undefined, { encryption_in_transit: 'TLS' }),
      'f-3': bag('f-3', undefined, { encryption_in_transit: null }),
    } }
    const { attributes, kept } = keepClasslessValues(platform, local)
    expect(attributes.dataFlows ?? {}).toEqual({})
    expect(kept).toEqual([])
  })

  it('covers components too, and changes neither input', () => {
    const platform = platformModel({})
    const local = { components: { 'c-app': bag('c-app', undefined, { monitoring_tools: [] }, 'component') } }
    const before = JSON.stringify({ platform, local })
    const { attributes } = keepClasslessValues(platform, local)
    expect(attributes.components!['c-app']!.attributes).toEqual({ monitoring_tools: [] })
    expect(JSON.stringify({ platform, local })).toBe(before)
  })
})

describe('describeKeptClasslessValues', () => {
  it('says a class-less element\'s values stay in the files, and a newly classed one\'s need a push', () => {
    const [none, classed] = describeKeptClasslessValues([
      { kind: 'dataFlows', id: 'f-1', name: 'Pull transactions', keys: ['encryption_in_transit'] },
      { kind: 'dataFlows', id: 'f-2', name: 'Send invoice', keys: ['auth_failure_mode'], underClass: 'HTTP(S) Request' },
    ])
    expect(none).toBe('"Pull transactions" has no class, so the platform keeps none of its values (encryption_in_transit); they stay in the model files until it has one.')
    expect(classed).toContain('"Send invoice" was given the class HTTP(S) Request on the platform')
    expect(classed).toContain('Push to keep them — a pull before that loses them.')
  })
})
