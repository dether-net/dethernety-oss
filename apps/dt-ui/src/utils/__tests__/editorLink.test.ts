import { describe, it, expect } from 'vitest'
import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
import { createMemoryHistory, createRouter } from 'vue-router'
import {
  dataItemLocation, isSettingsTabShown, linkValuesLocation, resolveBackLink, resolveDataLink,
  resolveEditorLink, resolveHoldingsLink, resolveItemLink, resolveLinkedDataItem, SETTINGS_TABS,
} from '../editorLink'

const node = (id: string, type: string, parentId = '', dataItems: string[] = []): Node =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, dataItems }, parentId }) as Node
const edge = (id: string, source: string, target: string): Edge => ({ id, source, target }) as Edge

const ROOT = node('root', 'BOUNDARY')
const model = () => ({
  nodes: [node('web', 'PROCESS', 'dmz'), node('db', 'STORE', 'dmz'), node('dmz', 'BOUNDARY')],
  edges: [edge('f1', 'web', 'db')],
  defaultBoundary: ROOT,
  defaultBoundaryId: 'root',
})

describe('isSettingsTabShown', () => {
  it('shows every tab but Zoning for every element', () => {
    for (const item of [node('web', 'PROCESS'), node('dmz', 'BOUNDARY'), edge('f1', 'a', 'b'), ROOT]) {
      for (const tab of SETTINGS_TABS.filter(t => t !== 'zoning')) expect(isSettingsTabShown(tab, item, 'root')).toBe(true)
    }
  })

  it('shows Zoning only for a boundary that is not the default one', () => {
    expect(isSettingsTabShown('zoning', node('dmz', 'BOUNDARY'), 'root')).toBe(true)
    expect(isSettingsTabShown('zoning', ROOT, 'root')).toBe(false)
    expect(isSettingsTabShown('zoning', node('web', 'PROCESS'), 'root')).toBe(false)
    expect(isSettingsTabShown('zoning', edge('f1', 'a', 'b'), 'root')).toBe(false)
    expect(isSettingsTabShown('zoning', null, 'root')).toBe(false)
  })
})

describe('resolveEditorLink', () => {
  it('finds a component and frames it', () => {
    expect(resolveEditorLink({ element: 'web' }, model())).toMatchObject({ kind: 'node', focusNodeIds: ['web'], tab: null })
    expect(resolveEditorLink({ element: 'web' }, model())?.item.id).toBe('web')
  })

  it('finds a boundary', () => {
    expect(resolveEditorLink({ element: 'dmz' }, model())).toMatchObject({ kind: 'node', focusNodeIds: ['dmz'] })
  })

  it('finds a data flow and frames its two endpoints', () => {
    expect(resolveEditorLink({ element: 'f1' }, model())).toMatchObject({ kind: 'edge', focusNodeIds: ['web', 'db'] })
  })

  it('finds the default boundary through the loaded model’s id, with nothing extra to frame', () => {
    expect(resolveEditorLink({ element: 'root' }, model())).toMatchObject({ kind: 'default-boundary', focusNodeIds: [] })
  })

  it('never selects a root boundary left over from an earlier model', () => {
    // a failed load clears defaultBoundaryId but leaves the last root object in the store
    expect(resolveEditorLink({ element: 'root' }, { ...model(), defaultBoundaryId: '' })).toBeNull()
    expect(resolveEditorLink({ element: 'root' }, { ...model(), defaultBoundaryId: undefined })).toBeNull()
    expect(resolveEditorLink({ element: 'root' }, { ...model(), defaultBoundaryId: 'other-root' })).toBeNull()
  })

  it('keeps each of the six tabs the element shows', () => {
    for (const tab of SETTINGS_TABS) {
      expect(resolveEditorLink({ element: 'dmz', tab }, model())?.tab).toBe(tab)
      expect(resolveEditorLink({ element: 'web', tab }, model())?.tab).toBe(tab === 'zoning' ? null : tab)
    }
  })

  it('drops an unknown tab, and a tab the element does not show: the link then only selects', () => {
    expect(resolveEditorLink({ element: 'web', tab: 'history' }, model())).toMatchObject({ kind: 'node', tab: null })
    expect(resolveEditorLink({ element: 'web', tab: 'zoning' }, model())).toMatchObject({ kind: 'node', tab: null })
    expect(resolveEditorLink({ element: 'f1', tab: 'zoning' }, model())).toMatchObject({ kind: 'edge', tab: null })
    expect(resolveEditorLink({ element: 'root', tab: 'zoning' }, model())).toMatchObject({ kind: 'default-boundary', tab: null })
    expect(resolveEditorLink({ element: 'web', tab: 'General' }, model())?.tab).toBeNull()
  })

  it('resolves nothing for an id that is not in the loaded model', () => {
    for (const element of ['other-model-element', 'a-data-item', '', 'WEB', ' web']) {
      expect(resolveEditorLink({ element, tab: 'general' }, model())).toBeNull()
    }
    expect(resolveEditorLink({}, model())).toBeNull()
    expect(resolveEditorLink({ element: 'web' }, { nodes: [], edges: [], defaultBoundary: null, defaultBoundaryId: undefined })).toBeNull()
  })

  it('takes only one plain string per parameter', () => {
    expect(resolveEditorLink({ element: ['web', 'db'] }, model())).toBeNull()
    expect(resolveEditorLink({ element: null }, model())).toBeNull()
    expect(resolveEditorLink({ element: 42 }, model())).toBeNull()
    expect(resolveEditorLink({ element: 'web', tab: ['exposures'] }, model())?.tab).toBeNull()
    expect(resolveEditorLink({ element: 'web', tab: null }, model())?.tab).toBeNull()
  })

  it('treats hostile strings as plain ids that match nothing', () => {
    for (const element of ['"><img src=x onerror=alert(1)>', '__proto__', 'constructor', 'toString', '../../etc']) {
      expect(() => resolveEditorLink({ element, tab: '__proto__' }, model())).not.toThrow()
      expect(resolveEditorLink({ element, tab: '__proto__' }, model())).toBeNull()
    }
    for (const tab of ['__proto__', 'constructor', 'toString']) {
      expect(resolveEditorLink({ element: 'web', tab }, model())?.tab).toBeNull()
    }
  })
})

describe('resolveLinkedDataItem: a link to a data item, which is no canvas element', () => {
  const items = [{ id: 'card', name: 'Card' }, { id: 'mail', name: '  ' }]

  it('finds a data item of the loaded model, by the model’s own name', () => {
    expect(resolveEditorLink({ element: 'card' }, model())).toBeNull()
    const withTab: { element: string, tab: string } = { element: 'card', tab: 'exposures' }
    expect(resolveLinkedDataItem(withTab, items)).toEqual({ id: 'card', name: 'Card', tab: 'exposures' })
    expect(resolveLinkedDataItem({ element: 'mail' }, items)).toEqual({ id: 'mail', name: null, tab: null })
  })

  it('asks for the item dialog\'s Exposures tab only, as one plain value; any other tab is the dialog\'s default', () => {
    const tabOf = (tab: unknown) => resolveLinkedDataItem({ element: 'card', tab }, items)?.tab
    expect(tabOf('exposures')).toBe('exposures')
    expect(tabOf('general')).toBeNull()
    expect(tabOf('controls')).toBeNull()
    expect(tabOf(['exposures', 'exposures'])).toBeNull()
    expect(tabOf(undefined)).toBeNull()
  })

  it('finds nothing for another id, no element, a repeated parameter or no items', () => {
    expect(resolveLinkedDataItem({ element: 'elsewhere' }, items)).toBeNull()
    expect(resolveLinkedDataItem({}, items)).toBeNull()
    expect(resolveLinkedDataItem({ element: ['card', 'card'] }, items)).toBeNull()
    expect(resolveLinkedDataItem({ element: 'card' }, undefined)).toBeNull()
  })
})

/** A model whose store holds two data items, one store holding both, and a process holding none. */
const linkModel = () => ({
  nodes: [node('db', 'STORE', 'dmz', ['card', 'mail']), node('web', 'PROCESS', 'dmz'), node('dmz', 'BOUNDARY')],
  edges: [edge('f1', 'web', 'db')],
  defaultBoundary: ROOT,
  defaultBoundaryId: 'root',
})
const target = (query: Record<string, unknown>) => resolveEditorLink(query, linkModel())!

describe('resolveDataLink: where a holder’s Data tab lands', () => {
  it('takes the Own filter and nothing else', () => {
    expect(resolveDataLink({ dataFilter: 'own' }, target({ element: 'db' }))).toMatchObject({ holderId: 'db', filter: 'own' })
    for (const dataFilter of ['all', 'related', 'OWN', ['own'], 42]) {
      expect(resolveDataLink({ dataFilter }, target({ element: 'db' }))).toBeNull()
    }
  })

  it('lands on an item only when the holder holds it, and says when it does not', () => {
    expect(resolveDataLink({ dataItem: 'mail' }, target({ element: 'db' }))).toMatchObject({ holderId: 'db', itemId: 'mail', missingItem: false })
    expect(resolveDataLink({ dataItem: 'gone' }, target({ element: 'db' }))).toMatchObject({ itemId: undefined, missingItem: true })
    expect(resolveDataLink({ dataItem: 'card' }, target({ element: 'web' }))).toMatchObject({ holderId: 'web', itemId: undefined, missingItem: true })
  })

  it('opens the expanded view on an item, or filtered, only with the Data tab', () => {
    expect(resolveDataLink({ linkItem: 'card' }, target({ element: 'db', tab: 'data' })))
      .toMatchObject({ itemId: 'card', linkItem: 'card', missingItem: false })
    expect(resolveDataLink({ linkFilter: 'not-recorded' }, target({ element: 'db', tab: 'data' })))
      .toMatchObject({ linkFilter: 'not-recorded' })
    expect(resolveDataLink({ linkItem: 'card' }, target({ element: 'db' }))).toBeNull()
    expect(resolveDataLink({ linkFilter: 'not-recorded' }, target({ element: 'db', tab: 'general' }))).toBeNull()
    expect(resolveDataLink({ linkFilter: 'all' }, target({ element: 'db', tab: 'data' }))).toBeNull()
    expect(resolveDataLink({ linkItem: 'gone' }, target({ element: 'db', tab: 'data' })))
      .toMatchObject({ linkItem: undefined, missingItem: true })
  })

  it('asks nothing of a data flow, or of a link with no data parameter', () => {
    expect(resolveDataLink({ dataFilter: 'own', dataItem: 'card' }, target({ element: 'f1', tab: 'data' }))).toBeNull()
    expect(resolveDataLink({}, target({ element: 'db', tab: 'data' }))).toBeNull()
  })

  it('names the holder by the element found, and takes one plain string per parameter', () => {
    const link = resolveDataLink({ dataItem: ['card'], linkItem: '__proto__', dataFilter: 'own' }, target({ element: 'db', tab: 'data' }))
    expect(link).toMatchObject({ holderId: 'db', filter: 'own', itemId: undefined, linkItem: undefined, missingItem: true })
    for (const hostile of ['"><img src=x>', 'constructor', 'toString', '']) {
      expect(() => resolveDataLink({ dataItem: hostile }, target({ element: 'db' }))).not.toThrow()
    }
  })
})

describe('resolveHoldingsLink: the Data holdings view', () => {
  it('opens the view only with no element, with a filter and a grouping from their sets', () => {
    expect(resolveHoldingsLink({ view: 'links' })).toEqual({ filter: undefined, group: undefined })
    expect(resolveHoldingsLink({ view: 'links', linkFilter: 'not-recorded', group: 'item' })).toEqual({ filter: 'not-recorded', group: 'item' })
    expect(resolveHoldingsLink({ view: 'links', linkFilter: 'all', group: 'zone' })).toEqual({ filter: undefined, group: undefined })
    expect(resolveHoldingsLink({ view: 'links', element: 'db' })).toBeNull()
    expect(resolveHoldingsLink({ view: 'general' })).toBeNull()
    expect(resolveHoldingsLink({ view: ['links'] })).toBeNull()
  })

  it('takes no longer the model dialog’s tab', () => {
    expect(resolveHoldingsLink({ modelTab: 'links' } as any)).toBeNull()
  })
})

const router = () => createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', name: 'home', component: {} },
    { path: '/dataflow', name: 'dataflow', component: {} },
    { path: '/browser', name: 'browser', component: {} },
    { path: '/analysisresults', name: 'analysisresults', component: {} },
    { path: '/modules', name: 'modules', component: {} },
    { path: '/login', name: 'login', component: {} },
  ],
})

describe('resolveBackLink: the way back to a module’s view', () => {
  const resolve = (to: any) => router().resolve(to)

  it('takes a path to an analysis result or the modules page, by the route found, without its hash', () => {
    expect(resolveBackLink('/analysisresults?id=a1&tab=at-rest#copies', resolve)).toEqual({
      to: { name: 'analysisresults', query: { id: 'a1', tab: 'at-rest' } },
      path: '/analysisresults?id=a1&tab=at-rest',
      title: 'Analysis Results',
    })
    expect(resolveBackLink('/modules', resolve)).toEqual({ to: { name: 'modules', query: {} }, path: '/modules', title: 'Modules' })
  })

  it('refuses anything else', () => {
    const refused = [
      'https://evil.example/analysisresults', '//evil.example/analysisresults', '/\\evil.example', '/analysisresults\n',
      '/analysisresults\u0000', '/dataflow?id=m1', '/browser', '/login', '/', '/nowhere', '/%2F%2Fevil.example',
      'analysisresults', '', `/analysisresults?id=${'a'.repeat(2048)}`, ['/modules'], 42, null, undefined,
    ]
    for (const value of refused) expect(resolveBackLink(value, resolve)).toBeNull()
  })

  it('gives nothing when the router cannot resolve it', () => {
    expect(resolveBackLink('/modules', () => { throw new Error('no') })).toBeNull()
  })
})

describe('linkValuesLocation: a module’s link into the editor', () => {
  const resolve = (to: any) => router().resolve(to)

  it('opens a holder’s Data tab, Own, and lands on an item with the expanded view open on it', () => {
    expect(linkValuesLocation({ modelId: 'm1', holderId: 'db' }, resolve)).toEqual({
      path: '/dataflow', query: { id: 'm1', element: 'db', tab: 'data', dataFilter: 'own' },
    })
    expect(linkValuesLocation({ modelId: 'm1', holderId: 'db', dataItemId: 'card', filter: 'not-recorded' }, resolve)).toEqual({
      path: '/dataflow', query: { id: 'm1', element: 'db', tab: 'data', dataFilter: 'own', dataItem: 'card', linkItem: 'card' },
    })
    expect(linkValuesLocation({ modelId: 'm1', holderId: 'db', filter: 'not-recorded' }, resolve)?.query)
      .toMatchObject({ linkFilter: 'not-recorded' })
  })

  it('opens the Data holdings view without a holder, with its filter, grouping and way back', () => {
    expect(linkValuesLocation({ modelId: 'm1', filter: 'not-recorded', group: 'item', back: '/analysisresults?id=a1' }, resolve)).toEqual({
      path: '/dataflow', query: { id: 'm1', view: 'links', linkFilter: 'not-recorded', group: 'item', back: '/analysisresults?id=a1' },
    })
    expect(linkValuesLocation({ modelId: 'm1', group: 'zone' } as any, resolve)).toEqual({ path: '/dataflow', query: { id: 'm1', view: 'links' } })
  })

  it('keeps a way back only when the editor would take it, and leaves out what is not a plain choice', () => {
    expect(linkValuesLocation({ modelId: 'm1', holderId: 'db', back: '/analysisresults?id=a1' }, resolve)?.query)
      .toMatchObject({ back: '/analysisresults?id=a1' })
    const loose = linkValuesLocation({ modelId: 'm1', holderId: 'db', back: '//evil', filter: 'all', group: 'zone', dataItemId: '' } as any, resolve)
    expect(loose).toEqual({ path: '/dataflow', query: { id: 'm1', element: 'db', tab: 'data', dataFilter: 'own' } })
    expect(linkValuesLocation({ modelId: '' }, resolve)).toBeNull()
    expect(linkValuesLocation({ modelId: ['m1'] } as any, resolve)).toBeNull()
  })
})

describe('resolveItemLink: a data item’s dialog', () => {
  const items = [{ id: 'card', name: 'Card' }, { id: 'mail' }]

  it('opens an item the loaded model has, with no element', () => {
    expect(resolveItemLink({ view: 'item', dataItem: 'card' }, items)).toEqual({ item: items[0] })
  })

  it('says an item the model does not have, or a malformed one, is missing', () => {
    expect(resolveItemLink({ view: 'item', dataItem: 'gone' }, items)).toEqual({ item: null })
    expect(resolveItemLink({ view: 'item', dataItem: ['card'] }, items)).toEqual({ item: null })
    expect(resolveItemLink({ view: 'item', dataItem: '' }, items)).toEqual({ item: null })
    expect(resolveItemLink({ view: 'item' }, items)).toEqual({ item: null })
  })

  it('is no item link with an element, or another view', () => {
    expect(resolveItemLink({ view: 'item', dataItem: 'card', element: 'db' }, items)).toBeNull()
    expect(resolveItemLink({ view: 'links', dataItem: 'card' }, items)).toBeNull()
    expect(resolveItemLink({ dataItem: 'card' }, items)).toBeNull()
    expect(resolveItemLink({ view: ['item'], dataItem: 'card' }, items)).toBeNull()
  })
})

describe('dataItemLocation: a module’s link to a data item’s dialog', () => {
  const resolve = (to: any) => router().resolve(to)

  it('opens the model on the item’s dialog, with the way back', () => {
    expect(dataItemLocation({ modelId: 'm1', dataItemId: 'card' }, resolve)).toEqual({
      path: '/dataflow', query: { id: 'm1', view: 'item', dataItem: 'card' },
    })
    expect(dataItemLocation({ modelId: 'm1', dataItemId: 'card', back: '/analysisresults?id=a1' }, resolve)?.query)
      .toEqual({ id: 'm1', view: 'item', dataItem: 'card', back: '/analysisresults?id=a1' })
  })

  it('carries only ids and a way back the editor would take', () => {
    expect(dataItemLocation({ modelId: 'm1', dataItemId: 'card', back: '//evil', secrecyPeriod: 'over_25y' } as any, resolve))
      .toEqual({ path: '/dataflow', query: { id: 'm1', view: 'item', dataItem: 'card' } })
  })

  it('is null without a model or an item', () => {
    expect(dataItemLocation({ modelId: '', dataItemId: 'card' }, resolve)).toBeNull()
    expect(dataItemLocation({ modelId: 'm1', dataItemId: '' }, resolve)).toBeNull()
    expect(dataItemLocation({ modelId: 'm1', dataItemId: ['card'] } as any, resolve)).toBeNull()
    expect(dataItemLocation(undefined as any, resolve)).toBeNull()
  })
})
