import { describe, expect, it } from 'vitest'
import { emptyRecord, validateRecord, type Fact, type InterviewRecord, type RecordValue } from '../../record/schema.js'
import type { InterviewTx } from '../../record/transaction.js'
import { applyFills, computeFills, conceptRowsOf } from '../fill.js'
import { factModel } from '../model-view.js'
import { computeWeakest, placementRefusal, placesOf, resetPlacements } from '../weakest.js'

const GENERAL = { name: 'dethernety-general' }
const PERSONAL = { id: 'k-personal', name: 'Customer & Personal Data', module: GENERAL }
const DB = { id: 'k-db', name: 'Relational Database', category: 'Data Storage', module: GENERAL }
const APP = { id: 'k-app', name: 'Application Service', category: 'Application Processing', module: GENERAL }
const comp = (id: string, type: string, classData: object, extra: object = {}) => ({ id, name: id, type, positionX: 0, positionY: 0, classData, ...extra })
const flow = (id: string, s: string, t: string, extra: object = {}) => ({ id, name: id, source: { id: s }, target: { id: t }, ...extra })

/** An orders item kept in the orders DB and carried on the API's query to it; more carriers as given. */
function model(over: { components?: unknown[]; boundaries?: unknown[]; flows?: unknown[]; dbCarries?: boolean; item?: object } = {}) {
  return factModel(
    { defaultBoundary: { id: 'root', components: [
      comp('api', 'PROCESS', APP),
      comp('db', 'STORE', DB, over.dbCarries === false ? {} : { dataItemIds: ['d-orders'] }),
      ...(over.components ?? []),
    ], boundaries: over.boundaries ?? [] } },
    [flow('f-q', 'api', 'db', { dataItemIds: ['d-orders'] }), ...((over.flows as never[]) ?? [])],
    undefined,
    [{ id: 'd-orders', name: 'Orders', classData: PERSONAL, ...(over.item ?? {}) }],
  )
}

const kms: Fact = {
  id: 'f_kms', kind: 'at_rest', words: 'encrypted with KMS', certainty: 'seen', state: 'confirmed',
  confirmed: [{ elementId: 'db', how: 'named' }], shown: ['db'], exceptions: [], likely_different: [],
}
const fromKms: RecordValue = { basis: 'fact', source: 'fact:f_kms', value: true, written_by_server: true }

/** A record whose at-rest fact fills the orders DB, and whose placement of the orders item is confirmed over `m`. */
function record(m = model(), over: Partial<InterviewRecord> = {}): InterviewRecord {
  const places = placesOf(m, 'd-orders')!
  return { ...emptyRecord(), facts: [kms], values: { db: { encrypted_at_rest: fromKms } }, placements: { 'd-orders': { places } }, ...over }
}
const none = () => false
/** The fills and the weakest copy over a model, each element's class read for its concept rows. */
const fillsOf = (r: InterviewRecord, m: ReturnType<typeof model>) => computeFills(r, m, none, undefined, conceptRowsOf(m))
const weakestOf = (r: InterviewRecord, m: ReturnType<typeof model>) => computeWeakest(r, m, fillsOf(r, m), undefined, conceptRowsOf(m))
const weakest = (r: InterviewRecord, m = model()) => new Map([...weakestOf(r, m)].map(([, f]) => [f.key, f.value]))

describe('the weakest copy', () => {
  it('fills a field every place holds, from the fact that literally answers it', () => {
    const w = weakest(record())
    expect(w.get('encrypted_at_rest')).toBe(true)
    expect(w.get('keys_managed_in_hsm_or_kms')).toBe(true)
    // The flow holds no transit fact: a flows field stays not assessed.
    expect(w.has('hsts_enforced')).toBe(false)
  })

  it('fills no field the item\'s class no longer asks: a stored copy\'s protection is then the holding\'s', () => {
    const r = record()
    const m = model()
    const asked = (fields: string[]) => new Map([...computeWeakest(r, m, fillsOf(r, m), undefined, conceptRowsOf(m), (id) => (id === PERSONAL.id ? fields : undefined))].map(([, f]) => [f.key, f.value]))
    expect(asked(['encrypted_at_rest']).get('encrypted_at_rest')).toBe(true)
    expect(asked(['encrypted_at_rest']).has('keys_managed_in_hsm_or_kms')).toBe(false)
    expect(asked([]).size).toBe(0)
  })

  it('fills nothing without a confirmed placement, or once its places changed', () => {
    expect(weakest(record(model(), { placements: undefined })).size).toBe(0)
    const grown = model({ components: [comp('backup', 'STORE', DB, { dataItemIds: ['d-orders'] })] })
    expect(weakest(record(), grown).size).toBe(0)
    expect(resetPlacements(record(), grown)).toMatchObject({ reset: ['d-orders'] })
  })

  it('fills nothing when a place no longer holds the fill: edited, quarantined, or another basis', () => {
    for (const v of [{ ...fromKms, edited: true as const }, { ...fromKms, quarantined: true as const }, { ...fromKms, basis: 'change_set', source: 'change_set' }]) {
      expect(weakest(record(model(), { values: { db: { encrypted_at_rest: v } } })).size, JSON.stringify(v)).toBe(0)
    }
  })

  it('fills nothing where a place was answered "no" or "don\'t know", or its class has no field the fact answers', () => {
    const answered = (value: boolean | null) => ({ db: { encrypted_at_rest: { basis: 'person', source: 'answer:t-3', value, written_by_server: true } as RecordValue } })
    expect(weakest(record(model(), { values: answered(false) })).size).toBe(0)
    expect(weakest(record(model(), { values: { db: { encrypted_at_rest: { basis: 'cleared', source: 'turn', value: null, written_by_server: true, was_sha256: 'a'.repeat(64) } } } })).size).toBe(0)
    // A store of a class with no at-rest field: never holding by default.
    const plain = model({ components: [comp('copy', 'STORE', APP, { dataItemIds: ['d-orders'] })] })
    expect(weakest(record(plain, { values: { db: { encrypted_at_rest: fromKms }, copy: { encrypted_at_rest: fromKms } }, facts: [{ ...kms, confirmed: [{ elementId: 'db', how: 'named' }, { elementId: 'copy', how: 'named' }] }] }), plain).size).toBe(0)
  })

  it('fills nothing when a store holding the item has no such fact', () => {
    const m = model({ components: [comp('copy', 'STORE', DB, { dataItemIds: ['d-orders'] })] })
    expect(weakest(record(m), m).size).toBe(0)
  })

  it('fills no stores field when a boundary or an outside party keeps the item, and ignores a process holding it', () => {
    const inBoundary = model({ boundaries: [{ id: 'b-backups', name: 'Backups', components: [], dataItemIds: ['d-orders'] }] })
    expect(weakest(record(inBoundary), inBoundary).size).toBe(0)
    const atVendor = model({ components: [comp('vendor', 'EXTERNAL_ENTITY', { id: 'k-x', name: 'Third-Party Service', category: 'External Services' }, { dataItemIds: ['d-orders'] })] })
    expect(weakest(record(atVendor), atVendor).size).toBe(0)
    const inProcess = model({ components: [comp('worker', 'PROCESS', APP, { dataItemIds: ['d-orders'] })] })
    expect(weakest(record(inProcess), inProcess).get('encrypted_at_rest')).toBe(true)
  })

  it('never takes zero places as holding', () => {
    const onlyFlow = model({ dbCarries: false })
    expect(weakest(record(onlyFlow), onlyFlow).size).toBe(0)
  })

  it('fills nothing for a class it can\'t key: no module', () => {
    const bare = model({ item: { classData: { id: 'k-personal', name: 'Customer & Personal Data' } } })
    expect(weakest(record(bare), bare).size).toBe(0)
  })

})

describe('the model\'s ids', () => {
  it('share one space with the data items: an item one case apart from an element makes the model unreadable', () => {
    const m = factModel({ defaultBoundary: { id: 'root', components: [comp('db', 'STORE', DB, { dataItemIds: ['DB'] })] } }, [], undefined, [{ id: 'DB', name: 'Orders', classData: PERSONAL }])
    expect(m.unreadable).toBe(true)
    expect(placesOf(m, 'DB')).toBeNull()
  })

  it('keep every placement while the model can\'t be read: nothing is reset, and nothing filled', () => {
    const r = record()
    const broken = factModel({ defaultBoundary: { id: 'root', components: [comp('db', 'STORE', DB, { dataItemIds: ['d-orders'] }), comp('db2', 'STORE', { ...DB, category: 'Other' })] } }, [], undefined, [{ id: 'd-orders', name: 'Orders', classData: PERSONAL }])
    expect(broken.unreadable).toBe(true)
    expect(resetPlacements(r, broken)).toEqual({ record: r, reset: [] })
    expect(weakest(r, broken).size).toBe(0)
  })
})

describe('a placement', () => {
  it('is confirmed over the parts the person was shown: the flows between them are the model\'s, named or not', () => {
    const m = model()
    expect(placementRefusal(m, 'd-orders', ['db'])).toBeNull()
    expect(placementRefusal(m, 'd-orders', ['DB', 'f-q'])).toBeNull()
    // A part not shown, or one shown that no longer keeps it: said, by id.
    expect(placementRefusal(m, 'd-orders', [])).toEqual({ code: 'placement_changed', added: ['db'] })
    expect(placementRefusal(m, 'd-orders', ['db', 'api'])).toEqual({ code: 'placement_changed', gone: ['api'] })
    expect(placementRefusal(m, 'd-nope', ['db'])).toEqual({ code: 'unknown_data_item' })
    const nowhere = factModel({ defaultBoundary: { id: 'root', components: [comp('db', 'STORE', DB)] } }, [], undefined, [{ id: 'd-orders', name: 'Orders', classData: PERSONAL }])
    expect(placementRefusal(nowhere, 'd-orders', [])).toEqual({ code: 'no_places' })
    // Only travelling, kept nowhere: where it is kept is asked first.
    const travelling = factModel(
      { defaultBoundary: { id: 'root', components: [comp('api', 'PROCESS', APP), comp('db', 'STORE', DB)] } },
      [flow('f-q', 'api', 'db', { dataItemIds: ['d-orders'] })], undefined, [{ id: 'd-orders', name: 'Orders', classData: PERSONAL }],
    )
    expect(placementRefusal(travelling, 'd-orders', ['f-q'])).toEqual({ code: 'no_places' })
  })

  it('records a component\'s type and a flow\'s ends, so a retype or a rewire resets it', () => {
    expect(placesOf(model(), 'd-orders')).toEqual(['component:db:STORE', 'flow:f-q:api:db'])
    const retyped = factModel(
      { defaultBoundary: { id: 'root', components: [comp('api', 'PROCESS', APP), comp('db', 'PROCESS', DB, { dataItemIds: ['d-orders'] })] } },
      [flow('f-q', 'api', 'db', { dataItemIds: ['d-orders'] })], undefined, [{ id: 'd-orders', name: 'Orders', classData: PERSONAL }],
    )
    expect(resetPlacements(record(), retyped).reset).toEqual(['d-orders'])
    validateRecord(JSON.parse(JSON.stringify(resetPlacements(record(), retyped).record)))
  })
})

describe('the weakest copy\'s writes', () => {
  /** A transaction over files in memory: the data item's file absent unless given. */
  function memTx(files: Record<string, Record<string, unknown>>) {
    const disk = new Map(Object.entries(files).map(([rel, attributes]) => [rel, JSON.stringify({ attributes })]))
    const staged = new Map<string, string>()
    return {
      tx: {
        stagedContent: (rel: string) => staged.get(rel),
        read: async (rel: string) => (disk.has(rel) ? Buffer.from(disk.get(rel)!) : null),
        stage: (rel: string, content: string) => void staged.set(rel, content),
        restage: (rel: string, content: string) => void staged.set(rel, content),
      } as unknown as InterviewTx,
      text: (rel: string) => JSON.parse(staged.get(rel) ?? disk.get(rel)!),
    }
  }
  const REL = 'attributes/dataItems/d-orders.json'

  it('begins the item\'s file, writes basis weakest_copy, and clears it once no longer true of every place', async () => {
    const m = model()
    const r = record()
    const { tx, text } = memTx({})
    const out = await applyFills(tx, r, m, weakestOf(r, m), 'weakest')
    expect(text(REL)).toMatchObject({ elementId: 'd-orders', elementType: 'dataItem', attributes: { encrypted_at_rest: true } })
    expect(out.record.values['d-orders']!.encrypted_at_rest).toEqual({ basis: 'weakest_copy', value: true, source: 'weakest_copy', written_by_server: true })
    expect(out.unpushed).toEqual([{ element: 'data_item:d-orders', class: 'attributes' }])
    validateRecord(JSON.parse(JSON.stringify(out.record)))
    // The fact retracted: no place holds it now, and the value goes.
    const after = { ...out.record, facts: [{ ...kms, state: 'retracted' as const, confirmed: [], shown: [] }] }
    const second = memTx({ [REL]: text(REL).attributes })
    const cleared = await applyFills(second.tx, after, m, weakestOf(after, m), 'weakest')
    expect(cleared.cleared.map((c) => c.key).sort()).toEqual(['encrypted_at_rest', 'keys_managed_in_hsm_or_kms'])
    expect(second.text(REL).attributes.encrypted_at_rest).toBeNull()
  })

  it('never overwrites an editor\'s or the change set\'s value on the item', async () => {
    const m = model()
    const r = record(m, { values: { db: { encrypted_at_rest: fromKms }, 'd-orders': { encrypted_at_rest: { basis: 'change_set', source: 'change_set', value: false, written_by_server: true } } } })
    const { tx } = memTx({ [REL]: { encrypted_at_rest: false } })
    const out = await applyFills(tx, r, m, weakestOf(r, m), 'weakest')
    expect(out.kept).toEqual(expect.arrayContaining([{ elementId: 'd-orders', key: 'encrypted_at_rest' }]))
  })
})
