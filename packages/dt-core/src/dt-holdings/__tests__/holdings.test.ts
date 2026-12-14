/**
 * The holdings reader: which holders hold each item, and the flow ends that send or receive an item they are not
 * linked to. Pure: every case is built from plain input.
 */
import { describe, it, expect } from 'vitest'
import {
  compareByClassification,
  readHoldings,
  type HoldingsInput,
  type HoldingsItem,
} from '../holdings.js'

const ROOT = 'root'

const input = (over: Partial<HoldingsInput>): HoldingsInput => ({
  rootBoundaryId: ROOT,
  complete: true,
  holders: [],
  flows: [],
  links: [],
  items: [],
  ...over,
})

/** A reading that must be ready. */
const read = (over: Partial<HoldingsInput>) => {
  const reading = readHoldings(input(over))
  if (!reading.ready) throw new Error('expected a ready reading')
  return reading
}

const store = (id: string, parentId = '') => ({ id, type: 'STORE' as const, parentId })
const proc = (id: string, parentId = '') => ({ id, type: 'PROCESS' as const, parentId })
const ext = (id: string, parentId = '') => ({ id, type: 'EXTERNAL_ENTITY' as const, parentId })
const bound = (id: string, parentId = '') => ({ id, type: 'BOUNDARY' as const, parentId })
const flow = (id: string, source: string | string[], target: string | string[], itemIds: string[]) => ({
  id,
  sourceIds: Array.isArray(source) ? source : [source],
  targetIds: Array.isArray(target) ? target : [target],
  itemIds,
})
const item = (id: string, over: Partial<HoldingsItem> = {}): HoldingsItem => ({
  id,
  sensitivity: null,
  isCredential: false,
  regulatoryFlags: [],
  ...over,
})
const link = (holderId: string, itemId: string) => ({ holderId, itemId })

const holderIdsOf = (reading: ReturnType<typeof read>, itemId: string): string[] =>
  (reading.holdersByItem.get(itemId) ?? []).map((h) => h.holderId)
const hintPairs = (reading: ReturnType<typeof read>): [string, string][] =>
  reading.hints.map((h) => [h.holderId, h.itemId])

describe('placement: the walk from a holder up to the root', () => {
  it('places a holder whose parent is empty or the root itself', () => {
    const r = read({ holders: [store('a', ''), store('b', ROOT)], items: [item('d')], links: [link('a', 'd'), link('b', 'd')] })
    expect(holderIdsOf(r, 'd')).toEqual(['a', 'b'])
  })

  it('places a holder under a chain of nested boundaries', () => {
    // The leaf first, so its walk climbs the whole chain rather than meeting boundaries already placed.
    const r = read({
      holders: [store('s', 'b2'), bound('b2', 'b1'), bound('b1')],
      items: [item('d')],
      links: [link('s', 'd')],
    })
    expect(holderIdsOf(r, 'd')).toEqual(['s'])
  })

  it('ends a parent cycle with the holder unplaced: its links and flow ends drop', () => {
    const r = read({
      holders: [bound('x', 'y'), bound('y', 'x'), store('s', 'x'), proc('p')],
      items: [item('d')],
      links: [link('s', 'd'), link('x', 'd')],
      flows: [flow('f', 's', 'p', ['d'])],
    })
    expect(r.holdersByItem.has('d')).toBe(false)
    expect(hintPairs(r)).toEqual([['p', 'd']])
  })

  it('leaves a holder whose parent is a component unplaced, though that component is placed', () => {
    const r = read({
      holders: [proc('p'), store('s', 'p')],
      items: [item('d')],
      links: [link('p', 'd'), link('s', 'd')],
    })
    expect(holderIdsOf(r, 'd')).toEqual(['p'])
  })

  it('leaves a holder whose parent is not in the input unplaced', () => {
    const r = read({
      holders: [store('s', 'gone'), proc('p')],
      items: [item('d')],
      links: [link('s', 'd')],
      flows: [flow('f', 'p', 's', ['d'])],
    })
    expect(r.holdersByItem.has('d')).toBe(false)
    expect(hintPairs(r)).toEqual([['p', 'd']])
  })
})

describe('links joined to the holder input', () => {
  it('drops a link whose holder is not in the input, and reads a repeated link as one pair', () => {
    const r = read({ holders: [store('s')], items: [item('d')], links: [link('s', 'd'), link('s', 'd'), link('ghost', 'd')] })
    expect(r.holdersByItem.get('d')).toHaveLength(1)
    expect(holderIdsOf(r, 'd')).toEqual(['s'])
  })

  it('never takes a flow as a holder: a link naming a flow is dropped and the flow only gives hints', () => {
    const r = read({
      holders: [proc('p'), proc('q')],
      items: [item('d')],
      flows: [flow('f', 'p', 'q', ['d'])],
      links: [link('f', 'd')],
    })
    expect(r.holdersByItem.has('d')).toBe(false)
    expect(hintPairs(r)).toEqual([['p', 'd'], ['q', 'd']])
  })

  it('drops a link to an item not in the input', () => {
    const r = read({ holders: [store('s')], items: [item('d')], links: [link('s', 'nope')] })
    expect(r.holdersByItem.has('nope')).toBe(false)
    expect(r.holdersByItem.size).toBe(0)
  })
})

describe('hints: flow ends not linked to an item the flow carries', () => {
  it('names the receiver of a flow, and the sender of each component type', () => {
    const r = read({
      holders: [store('s1'), proc('p1'), ext('e1'), proc('r')],
      items: [item('d')],
      links: [link('r', 'd')],
      flows: [flow('f1', 's1', 'r', ['d']), flow('f2', 'p1', 'r', ['d']), flow('f3', 'e1', 'r', ['d'])],
    })
    expect(r.hints).toEqual([
      { holderId: 'e1', holderType: 'EXTERNAL_ENTITY', itemId: 'd', via: [{ flowId: 'f3', role: 'sends' }] },
      { holderId: 'p1', holderType: 'PROCESS', itemId: 'd', via: [{ flowId: 'f2', role: 'sends' }] },
      { holderId: 's1', holderType: 'STORE', itemId: 'd', via: [{ flowId: 'f1', role: 'sends' }] },
    ])
  })

  it('gives an unlinked receiver a receives hint', () => {
    const r = read({ holders: [proc('p'), store('s')], items: [item('d')], links: [link('p', 'd')], flows: [flow('f', 'p', 's', ['d'])] })
    expect(r.hints).toEqual([{ holderId: 's', holderType: 'STORE', itemId: 'd', via: [{ flowId: 'f', role: 'receives' }] }])
  })

  it('gives a self-loop both roles, receives first', () => {
    const r = read({ holders: [store('s')], items: [item('d')], flows: [flow('f', 's', 's', ['d'])] })
    expect(r.hints).toEqual([
      { holderId: 's', holderType: 'STORE', itemId: 'd', via: [{ flowId: 'f', role: 'receives' }, { flowId: 'f', role: 'sends' }] },
    ])
  })

  it('takes only an end’s own link: a boundary around it holding the item does not stop the hint', () => {
    const r = read({
      holders: [bound('b'), proc('p', 'b'), proc('q', 'b')],
      items: [item('d')],
      links: [link('b', 'd'), link('p', 'd')],
      flows: [flow('f', 'p', 'q', ['d'])],
    })
    expect(hintPairs(r)).toEqual([['q', 'd']])
  })

  it('makes no hint at a boundary end or an end not in the input', () => {
    const r = read({ holders: [bound('b')], items: [item('d')], flows: [flow('f', 'b', 'ghost', ['d'])] })
    expect(r.hints).toEqual([])
  })

  it('applies the item filter to hints only, never to holdings', () => {
    const r = read({
      holders: [proc('p'), proc('q')],
      items: [item('d1'), item('d2')],
      links: [link('p', 'd2')],
      flows: [flow('f', 'p', 'q', ['d1', 'd2'])],
      hintItemFilter: (id) => id === 'd1',
    })
    expect(hintPairs(r)).toEqual([['p', 'd1'], ['q', 'd1']])
    expect(holderIdsOf(r, 'd2')).toEqual(['p'])
  })

  it('merges two flows to one holder into one hint, its flows in id order', () => {
    const r = read({
      holders: [proc('p'), proc('r'), proc('q')],
      items: [item('d')],
      links: [link('p', 'd'), link('r', 'd')],
      flows: [flow('f2', 'p', 'q', ['d']), flow('f1', 'r', 'q', ['d'])],
    })
    expect(r.hints).toEqual([
      { holderId: 'q', holderType: 'PROCESS', itemId: 'd', via: [{ flowId: 'f1', role: 'receives' }, { flowId: 'f2', role: 'receives' }] },
    ])
  })
})

describe('the holders of an item', () => {
  it('lists stores, boundaries, processes, then external entities, each by id in code-unit order; the root is a boundary', () => {
    const r = read({
      holders: [ext('a'), proc('b'), bound('c'), store('d'), store('Z'), bound(ROOT)],
      items: [item('i')],
      links: ['a', 'b', 'c', 'd', 'Z', ROOT].map((h) => link(h, 'i')),
    })
    expect(holderIdsOf(r, 'i')).toEqual(['Z', 'd', 'c', ROOT, 'b', 'a'])
    expect(r.holdersByItem.get('i')?.find((h) => h.holderId === ROOT)?.holderType).toBe('BOUNDARY')
  })

  it('gives each linked component the flows carrying the item in and out; a boundary none', () => {
    const r = read({
      holders: [store('s'), proc('p'), proc('q'), bound('b')],
      items: [item('d'), item('x')],
      links: [link('s', 'd'), link('b', 'd'), link('p', 'd'), link('q', 'd')],
      flows: [
        flow('f1', 'p', 's', ['d']),
        flow('f2', 'q', 's', ['d']),
        flow('f3', 's', 'p', ['d']),
        flow('f4', 'p', 's', ['x']),
      ],
    })
    const s = r.holdersByItem.get('d')?.find((h) => h.holderId === 's')
    const b = r.holdersByItem.get('d')?.find((h) => h.holderId === 'b')
    expect(s).toEqual({ holderId: 's', holderType: 'STORE', inFlowIds: ['f1', 'f2'], outFlowIds: ['f3'] })
    expect(b).toEqual({ holderId: 'b', holderType: 'BOUNDARY', inFlowIds: [], outFlowIds: [] })
  })
})

describe('the order of the reading', () => {
  it('sorts hints by holder, then item, whatever order the flows and items come in', () => {
    const r = read({
      holders: [proc('src'), proc('b'), proc('a')],
      items: [item('y'), item('x')],
      links: [link('src', 'x'), link('src', 'y')],
      flows: [flow('f2', 'src', 'b', ['y', 'x']), flow('f1', 'src', 'a', ['y', 'x'])],
    })
    expect(hintPairs(r)).toEqual([['a', 'x'], ['a', 'y'], ['b', 'x'], ['b', 'y']])
  })

  it('keys the holders of each item by item id, whatever order the links come in', () => {
    const r = read({ holders: [store('s')], items: [item('a'), item('b')], links: [link('s', 'b'), link('s', 'a')] })
    expect([...r.holdersByItem.keys()]).toEqual(['a', 'b'])
  })

  it('lists a holder’s in and out flows by flow id, whatever order the flows come in', () => {
    const r = read({
      holders: [store('s'), proc('p'), proc('q')],
      items: [item('d')],
      links: [link('s', 'd')],
      flows: [
        flow('f2', 'p', 's', ['d']),
        flow('f1', 'q', 's', ['d']),
        flow('g2', 's', 'p', ['d']),
        flow('g1', 's', 'q', ['d']),
      ],
    })
    expect(r.holdersByItem.get('d')).toEqual([{ holderId: 's', holderType: 'STORE', inFlowIds: ['f1', 'f2'], outFlowIds: ['g1', 'g2'] }])
  })
})

describe('flows that carry no item', () => {
  it('counts a flow with a placed end and no item of the input, never one with no placed end', () => {
    const r = read({
      holders: [proc('p'), proc('q')],
      items: [item('d')],
      flows: [flow('f', 'p', 'q', []), flow('g', 'ghost1', 'ghost2', []), flow('h', 'p', 'q', ['unknown']), flow('k', 'p', 'q', ['d'])],
    })
    expect(r.flowsWithoutItems).toBe(2)
  })
})

describe('readiness', () => {
  it('reads nothing while the caller’s topology or links are partly loaded', () => {
    const reading = readHoldings(input({
      complete: false,
      holders: [proc('p'), proc('q')],
      items: [item('d')],
      flows: [flow('f', 'p', 'q', ['d'])],
    }))
    expect(reading).toEqual({ ready: false })
  })
})

describe('ids that name object properties', () => {
  it('reads them as plain ids', () => {
    const r = read({
      holders: [proc('__proto__'), proc('constructor')],
      items: [item('__proto__'), item('toString')],
      links: [link('constructor', 'toString')],
      flows: [flow('f', 'constructor', '__proto__', ['__proto__'])],
    })
    expect(holderIdsOf(r, 'toString')).toEqual(['constructor'])
    expect(hintPairs(r)).toEqual([['__proto__', '__proto__'], ['constructor', '__proto__']])
  })
})

describe('compareByClassification', () => {
  const credential = item('credential', { sensitivity: 'PUBLIC', isCredential: true })
  const flagged = item('flagged', { sensitivity: 'PUBLIC', regulatoryFlags: ['GDPR'] })
  const restricted = item('restricted', { sensitivity: 'RESTRICTED' })
  const confidential = item('confidential', { sensitivity: 'CONFIDENTIAL' })
  const internal = item('internal', { sensitivity: 'INTERNAL' })
  const unclassified = item('unclassified')
  const unknown = item('unknown', { sensitivity: 'SOMETHING_ELSE' })
  const pub = item('public', { sensitivity: 'PUBLIC' })

  it('puts a credential or a regulatory flag first, then sensitivity high to low, unclassified above public', () => {
    const sorted = [pub, unknown, unclassified, internal, confidential, restricted, flagged, credential].sort(compareByClassification)
    expect(sorted.map((i) => i.id)).toEqual([
      'flagged', 'credential', 'restricted', 'confidential', 'internal', 'unknown', 'unclassified', 'public',
    ])
  })

  it('gives equal ranks 0, so a stable sort keeps the caller’s order', () => {
    expect(compareByClassification(credential, flagged)).toBe(0)
    expect(compareByClassification(unclassified, unknown)).toBe(0)
  })

  it('does not rank an item whose credential flag was null (mapped to false) as a credential', () => {
    const fromNull = item('n', { sensitivity: 'PUBLIC', isCredential: false })
    expect(compareByClassification(fromNull, internal)).toBeGreaterThan(0)
  })

  it('ranks an item whose regulatory flags were null (mapped to []) by its sensitivity alone', () => {
    const fromNull = item('n', { sensitivity: 'CONFIDENTIAL', regulatoryFlags: [] })
    expect(compareByClassification(restricted, fromNull)).toBeLessThan(0)
    expect(compareByClassification(fromNull, internal)).toBeLessThan(0)
  })
})

/**
 * A caller's own copy rule on top of the reader: an item filter, then only receivers and the senders that are stores,
 * one pair per holder and item. The reader's order is the caller's.
 */
describe('a caller narrowing the hints to receivers and sending stores', () => {
  const KEEP = new Set(['d_keep'])
  const narrowed = (over: Partial<HoldingsInput>) =>
    read({ ...over, hintItemFilter: (id) => KEEP.has(id) }).hints
      .filter((h) => h.via.some((v) => v.role === 'receives' || h.holderType === 'STORE'))
      .map((h) => ({ componentId: h.holderId, dataId: h.itemId }))
  const items = [item('d_keep'), item('d_other'), item('d_none')]

  it('goes on an unlinked receiver of any type, and only for the kept items', () => {
    expect(narrowed({
      holders: [proc('api'), proc('worker'), ext('partner')],
      items,
      flows: [flow('f1', 'api', 'worker', ['d_keep', 'd_other', 'd_none']), flow('f2', 'api', 'partner', ['d_keep'])],
    })).toEqual([
      { componentId: 'partner', dataId: 'd_keep' },
      { componentId: 'worker', dataId: 'd_keep' },
    ])
  })

  it('skips a receiver that is linked to the item', () => {
    expect(narrowed({
      holders: [proc('api'), proc('worker')],
      items,
      flows: [flow('f1', 'api', 'worker', ['d_keep'])],
      links: [link('worker', 'd_keep')],
    })).toEqual([])
  })

  it('goes on both ends when a store sends and neither is linked', () => {
    expect(narrowed({
      holders: [store('db'), proc('api')],
      items,
      flows: [flow('f1', 'db', 'api', ['d_keep'])],
    })).toEqual([
      { componentId: 'api', dataId: 'd_keep' },
      { componentId: 'db', dataId: 'd_keep' },
    ])
  })

  it('never goes on a sending process or external entity', () => {
    expect(narrowed({
      holders: [proc('api'), ext('user'), store('db')],
      items,
      flows: [flow('f1', 'api', 'db', ['d_keep']), flow('f2', 'user', 'db', ['d_keep'])],
      links: [link('db', 'd_keep')],
    })).toEqual([])
  })

  it('skips a sending store that is linked', () => {
    expect(narrowed({
      holders: [store('db'), proc('api')],
      items,
      flows: [flow('f1', 'db', 'api', ['d_keep'])],
      links: [link('db', 'd_keep'), link('api', 'd_keep')],
    })).toEqual([])
  })

  it('names a store that both sends and receives the item once', () => {
    expect(narrowed({
      holders: [store('db'), proc('api')],
      items,
      flows: [flow('f1', 'db', 'api', ['d_keep']), flow('f2', 'api', 'db', ['d_keep'])],
      links: [link('api', 'd_keep')],
    })).toEqual([{ componentId: 'db', dataId: 'd_keep' }])
  })

  it('reads component ids that name object properties as ids, from a flow with two receivers', () => {
    expect(narrowed({
      holders: [proc('api'), proc('constructor'), proc('__proto__')],
      items,
      flows: [flow('f1', 'api', ['constructor', '__proto__'], ['d_keep'])],
    })).toEqual([
      { componentId: '__proto__', dataId: 'd_keep' },
      { componentId: 'constructor', dataId: 'd_keep' },
    ])
  })
})
