/**
 * keepEmptyLists: an older platform editor's save drops an empty list, so the attributes written after a pull or a
 * push put back each `[]` the local files held — and only those, only where nothing on the platform can have replaced
 * them.
 */
import { describe, it, expect } from 'vitest'
import type { ConsolidatedAttributesFile, SplitModel } from '@dethernety/dt-core'
import { keepEmptyLists } from '../empty-lists.js'

const mysql = { id: 'cls-mysql', name: 'MySQL' }
const app = { id: 'cls-app', name: 'Application Service' }

const bag = (id: string, classData: { id: string; name: string } | undefined, attributes: Record<string, unknown>, elementType = 'component') =>
  ({ elementId: id, elementType, elementName: id, ...(classData ? { classData } : {}), attributes }) as never

function platformModel(attributes: ConsolidatedAttributesFile): Pick<SplitModel, 'structure' | 'dataFlows' | 'dataItems' | 'attributes'> {
  return {
    structure: {
      defaultBoundary: {
        id: 'b-root', name: 'Root',
        boundaries: [{ id: 'b-wh', name: 'Warehouse', classData: { id: 'cls-net', name: 'Network' }, components: [
          { id: 'c-db', name: 'Warehouse database', type: 'STORE', classData: mysql },
          { id: 'c-wms', name: 'Warehouse management system', type: 'PROCESS', classData: app },
          { id: 'c-swapped', name: 'Swapped', type: 'PROCESS', classData: { id: 'cls-other', name: 'Other' } },
          { id: 'c-unclassified', name: 'Unclassified', type: 'PROCESS' },
        ] }],
        components: [],
      },
    } as never,
    dataFlows: [{ id: 'f-1', name: 'Order import', source: { id: 'c-wms' }, target: { id: 'c-db' }, classData: { id: 'cls-flow', name: 'Flow' } }] as never,
    dataItems: [],
    attributes,
  }
}

describe('keepEmptyLists', () => {
  it('puts back an empty list the platform bag lacks, beside the platform values', () => {
    const platform = platformModel({ components: { 'c-db': bag('c-db', mysql, { audit_logging_enabled: true }) } })
    const local = { components: { 'c-db': bag('c-db', mysql, { audit_logging_enabled: true, monitoring_tools: [], authentication_type: null }) } }
    const { attributes } = keepEmptyLists(platform, local)
    expect(attributes.components!['c-db']!.attributes).toEqual({ audit_logging_enabled: true, monitoring_tools: [] })
  })

  it('gives an element the platform returned with no bag a bag of only its empty lists, with the platform class', () => {
    const platform = platformModel({ components: {} })
    const local = { components: { 'c-wms': bag('c-wms', app, { monitoring_tools: [], authentication_type: null, encryption_at_rest: null }) } }
    const { attributes } = keepEmptyLists(platform, local)
    expect(attributes.components!['c-wms']).toEqual({
      elementId: 'c-wms', elementType: 'component', elementName: 'Warehouse management system', classData: app, attributes: { monitoring_tools: [] },
    })
  })

  it('lets a value the editor set win', () => {
    const platform = platformModel({ components: { 'c-db': bag('c-db', mysql, { monitoring_tools: ['Splunk'] }) } })
    const local = { components: { 'c-db': bag('c-db', mysql, { monitoring_tools: [] }) } }
    expect(keepEmptyLists(platform, local).attributes.components!['c-db']!.attributes).toEqual({ monitoring_tools: ['Splunk'] })
  })

  it('keeps nothing for an element the platform no longer has, whose class changed, or that has no class there', () => {
    const platform = platformModel({ components: {} })
    const local = { components: {
      'c-gone': bag('c-gone', mysql, { monitoring_tools: [] }),
      'c-swapped': bag('c-swapped', app, { monitoring_tools: [] }),
      'c-unclassified': bag('c-unclassified', app, { monitoring_tools: [] }),
    } }
    expect(keepEmptyLists(platform, local).attributes.components).toEqual({})
  })

  it('leaves a list the platform holds as the platform\'s, an empty one included', () => {
    // A push sends `[]` and clears an earlier list, so a list the platform holds is what an editor or a push left.
    const platform = platformModel({ components: { 'c-db': bag('c-db', mysql, { monitoring_tools: ['Splunk'] }), 'c-wms': bag('c-wms', app, { monitoring_tools: [] }) } })
    const local = { components: { 'c-db': bag('c-db', mysql, { monitoring_tools: [] }), 'c-wms': bag('c-wms', app, { monitoring_tools: [] }) } }
    const { attributes } = keepEmptyLists(platform, local)
    expect(attributes.components!['c-db']!.attributes).toEqual({ monitoring_tools: ['Splunk'] })
    expect(attributes.components!['c-wms']!.attributes).toEqual({ monitoring_tools: [] })
  })

  it('matches a class the platform knows under another id by its name and module, as a push resolves it', () => {
    const platform = platformModel({ components: {} })
    const local = { components: { 'c-db': bag('c-db', { id: 'cls-mysql-elsewhere', name: 'MySQL' }, { monitoring_tools: [] }) } }
    expect(keepEmptyLists(platform, local).attributes.components!['c-db']!.attributes).toEqual({ monitoring_tools: [] })
    const otherModule = { components: { 'c-db': bag('c-db', { id: 'cls-x', name: 'MySQL', module: { name: 'other' } } as never, { monitoring_tools: [] }) } }
    const platformWithModule = platformModel({ components: {} })
    ;(platformWithModule.structure.defaultBoundary.boundaries![0]!.components![0] as { classData: unknown }).classData = { ...mysql, module: { name: 'datastores' } }
    expect(keepEmptyLists(platformWithModule, otherModule).attributes.components).toEqual({})
  })

  it('keeps no null and no non-empty list: only an empty list is dropped by an older editor', () => {
    const platform = platformModel({ components: {} })
    const local = { components: { 'c-db': bag('c-db', mysql, { authentication_type: null, monitoring_tools: ['CloudWatch'] }) } }
    expect(keepEmptyLists(platform, local).attributes.components).toEqual({})
  })

  it('covers flows and boundaries too', () => {
    const platform = platformModel({})
    const local = {
      dataFlows: { 'f-1': bag('f-1', { id: 'cls-flow', name: 'Flow' }, { required_credentials: [] }, 'dataFlow') },
      boundaries: { 'b-wh': bag('b-wh', { id: 'cls-net', name: 'Network' }, { allowed_ports: [] }, 'boundary') },
    }
    const { attributes } = keepEmptyLists(platform, local)
    expect(attributes.dataFlows!['f-1']).toMatchObject({ elementType: 'dataFlow', attributes: { required_credentials: [] } })
    expect(attributes.boundaries!['b-wh']).toMatchObject({ elementType: 'boundary', attributes: { allowed_ports: [] } })
  })

  it('changes neither input', () => {
    const platformBag = bag('c-db', mysql, { audit_logging_enabled: true })
    const platform = platformModel({ components: { 'c-db': platformBag } })
    const before = JSON.stringify(platform)
    const local = { components: { 'c-db': bag('c-db', mysql, { monitoring_tools: [] }) } }
    const localBefore = JSON.stringify(local)
    keepEmptyLists(platform, local)
    expect(JSON.stringify(platform)).toBe(before)
    expect(JSON.stringify(local)).toBe(localBefore)
  })
})
