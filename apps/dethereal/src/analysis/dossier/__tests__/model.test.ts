import { afterEach, describe, expect, it } from 'vitest'
import { captureFacts, modelFacts, recordedFacts } from '../facts.js'
import { countsOf, holdersOf, hopOrder, indexExposures, TECHNIQUE_ID, topTechniques } from '../exposures.js'
import { caseOf, customOf } from '../cases.js'
import { clearShown, recordShown, shownTerms } from '../kg-shown.js'
import { FACT_CATEGORIES } from '../../findings/schema.js'
import { exposureList, exposureRows, row, splitModel, splitWithOutside } from './fixtures.js'

describe('element facts from one export', () => {
  const facts = modelFacts(splitModel())

  it('reads every kind, with its class, parent and crown-jewel mark', () => {
    expect([...facts.keys()].sort()).toEqual(['app', 'd1', 'd2', 'db', 'dmz', 'f1', 'gw', 'he1', 'internal', 'root'])
    expect(facts.get('db')).toMatchObject({ kind: 'component', className: 'Relational Database', crownJewel: true, parentBoundaryId: 'internal' })
    expect(facts.get('dmz')).toMatchObject({ kind: 'boundary', parentBoundaryId: 'root', controls: ['ctl-waf'] })
    expect(facts.get('d1')).toMatchObject({ kind: 'data_item', sensitivities: ['confidential'] })
  })

  it('marks an external entity, and nothing else', () => {
    const outside = modelFacts(splitWithOutside())
    expect([...outside.values()].filter((e) => e.external).map((e) => e.id).sort()).toEqual(['ext', 'partner'])
    expect(outside.get('ext')).toMatchObject({ kind: 'component', parentBoundaryId: 'root' })
  })

  it('keeps real monitoring tools only, and no stand-in value', () => {
    expect(facts.get('gw')).toMatchObject({ monitoring: ['Datadog', 'Splunk'], authentication: 'oauth2', controls: ['ctl-a', 'ctl-b'] })
    expect(facts.get('app')).toMatchObject({ monitoring: [], encryptionAtRest: null })
  })

  it("gives a flow its ends, its encryption and authentication, and its data items' sensitivities", () => {
    expect(facts.get('f1')).toMatchObject({ kind: 'flow', hiddenEdge: false, sourceId: 'gw', targetId: 'app', encryptionInTransit: 'TLS 1.3', authentication: null, sensitivities: ['confidential'] })
    expect(facts.get('he1')).toMatchObject({ kind: 'flow', hiddenEdge: true })
  })

  it('records all five categories for every kind, the stale mark left out', () => {
    const rows = exposureRows()
    for (const e of facts.values()) {
      const recorded = recordedFacts(e, rows.filter((r) => r.element.id === e.id))
      expect(Object.keys(recorded.values).sort()).toEqual([...FACT_CATEGORIES].sort())
    }
    expect(recordedFacts(facts.get('he1')!, []).kind).toBe('hidden_flow')
    expect(recordedFacts(facts.get('f1')!, []).values.structure).toEqual({ class_id: 'cls-https', parent_boundary_id: null, crown_jewel: false, source_id: 'gw', target_id: 'app', sensitivities: ['confidential'] })
    const stale = rows.filter((r) => r.element.id === 'gw')
    const fresh = stale.map((r) => ({ ...r, stale: false }))
    expect(recordedFacts(facts.get('gw')!, stale)).toEqual(recordedFacts(facts.get('gw')!, [...fresh].reverse()))
  })

  it("records a data item's own sensitivity and a flow's data items' in the structure, and none for other kinds", () => {
    expect(recordedFacts(facts.get('d1')!, []).values.structure).toMatchObject({ sensitivities: ['confidential'] })
    // A stand-in sensitivity is not recorded, so it reads as none.
    expect(recordedFacts(facts.get('d2')!, []).values.structure).toMatchObject({ sensitivities: [] })
    expect(recordedFacts(facts.get('gw')!, []).values.structure).not.toHaveProperty('sensitivities')
    expect(recordedFacts(facts.get('gw')!, []).values.structure).toEqual(recordedFacts(facts.get('gw')!, []).values.structure)
  })
})

describe('the facts a result is computed on', () => {
  const facts = modelFacts(splitModel())
  const index = indexExposures(exposureList())

  it('records each id as a finding records it, from the same export and exposure read', () => {
    const held = captureFacts(facts, index, ['gw', 'f1', 'd1'])
    expect(held.unread).toEqual([])
    expect(Object.keys(held.byId)).toEqual(['gw', 'f1', 'd1'])
    for (const id of ['gw', 'f1', 'd1']) expect(held.byId[id]).toEqual(recordedFacts(facts.get(id)!, index.byElement.get(id) ?? []))
  })

  it('marks the exposures unread when the exposure read failed, and keeps the rest', () => {
    const held = captureFacts(facts, null, ['gw'])
    expect(held.unread).toEqual(['exposures'])
    expect(held.byId.gw?.values.exposures).toBeNull()
    expect(held.byId.gw?.values.controls).toEqual(['ctl-a', 'ctl-b'])
  })

  it('leaves out an id the model does not hold, so it reads as changed', () => {
    expect(Object.keys(captureFacts(facts, index, ['gw', 'gone', 'gw']).byId)).toEqual(['gw'])
  })
})

describe('exposures per element and per technique', () => {
  const index = indexExposures(exposureList())

  it('counts by lifecycle with stale as an overlay', () => {
    expect(countsOf(index.byElement.get('gw')!)).toEqual({ pending: 1, confirmed: 3, disposed: 1, stale: 1 })
  })

  it('names the live techniques most frequent first, then by id', () => {
    expect(topTechniques(index.byElement.get('gw')!, 2)).toEqual(['T1190', 'T1040'])
    expect(topTechniques(index.byElement.get('gw')!, 10)).not.toContain('T1078')
  })

  it('finds the holders of a technique, sub-techniques included, live exposures only', () => {
    expect(holdersOf(index, 'T1040').map((h) => h.element.id)).toEqual(['gw', 'f1'])
    expect(holdersOf(index, 't1557').map((h) => [h.element.id, h.rows.map((r) => r.id)])).toEqual([['gw', ['x-pend']], ['app', ['x-copy']]])
    expect(holdersOf(index, 'T1078').map((h) => h.element.id)).toEqual(['he1'])
    expect(holdersOf(index, 'T9999')).toEqual([])
    for (const ok of ['T1040', 't1557.002', 'AML.T0051']) expect(TECHNIQUE_ID.test(ok), ok).toBe(true)
    for (const bad of ['T104', 'T1040.1', '1040', 'T1040 ']) expect(TECHNIQUE_ID.test(bad), bad).toBe(false)
  })

  it('lists a hop pending first, then confirmed, then disposed', () => {
    expect(hopOrder(index.byElement.get('gw')!).map((r) => r.lifecycle)).toEqual(['pending', 'confirmed', 'confirmed', 'confirmed', 'disposed'])
  })
})

describe('the disposition case, first match wins', () => {
  const rows = exposureRows()
  const by = (id: string) => rows.find((r) => r.id === id)!

  it('row 1 for every exposure when there is no local copy', () => {
    for (const r of rows) expect(caseOf(r, rows, false).row).toBe(1)
    expect(caseOf(by('x-pend'), rows, false).says).toContain('/dethereal:sync pull')
  })

  it('row 2 for a stale one, before its lifecycle', () => {
    expect(caseOf(by('x-stale'), rows, true)).toEqual({ row: 2, says: '`/dethereal:triage --stale` re-affirms or clears it.' })
  })

  it('row 3 for a pending platform exposure, naming the element triage files it under', () => {
    const c = caseOf(by('x-flow'), rows, true)
    expect(c.row).toBe(3)
    expect(c.says).toContain('`/dethereal:triage --element f1`')
  })

  it("row 4 for confirmed, disposed and a person's own, pending or not", () => {
    for (const id of ['x-conf', 'x-fp', 'x-user']) {
      const c = caseOf(by(id), rows, true)
      expect(c.row, id).toBe(4)
      expect(c.says).toContain(`/dethereal:triage --revisit ${id}`)
      expect(c.copyOf).toBeUndefined()
    }
    const ownPending = row({ id: 'x-own', createdBy: 'USER' })
    expect(caseOf(ownPending, [...rows, ownPending], true).row).toBe(4)
  })

  it('row 4 with its own line for the live copy of a superseded exposure', () => {
    const c = caseOf(by('x-copy'), rows, true)
    expect(c).toMatchObject({ row: 4, copyOf: 'x-copy is the live copy of x-sup; disposing it leaves neither live.' })
    expect(customOf(by('x-copy'))).toBe('Outdated TLS')
    expect(customOf({ ...by('x-copy'), createdBy: 'SYSTEM' })).toBeNull()
    const orphan = caseOf(by('x-copy'), rows.filter((r) => r.id !== 'x-sup'), true)
    expect(orphan.copyOf).toBe("x-copy is the live copy of 'Outdated TLS'; disposing it leaves neither live.")
  })

  it('row 5 for a superseded one, naming its copy', () => {
    expect(caseOf(by('x-sup'), rows, true)).toEqual({ row: 5, says: 'Its live copy replaces it; work on the copy (x-copy).' })
    expect(caseOf(by('x-sup'), rows.filter((r) => r.id !== 'x-copy'), true).says).toContain('not found')
  })

  it('never a supersede-copy line or row 4 for a superseded copy of a person', () => {
    const supersededOwn = row({ id: 'x-own-sup', createdBy: 'USER', lifecycle: 'disposed', dispositionKind: 'SUPERSEDED' })
    expect(caseOf(supersededOwn, [...rows, supersededOwn], true).row).toBe(5)
  })
})

describe('the knowledge-graph terms shown', () => {
  afterEach(() => clearShown())

  it('keeps them per model, in memory, as copies', () => {
    recordShown('m1', { threatNames: ['Credential stuffing'], conditionKeys: ['kg_internal_flag'], exposureNames: ['Weak session', ' '] })
    recordShown('m1', { threatNames: ['Session hijack'] })
    const shown = shownTerms('m1')
    expect([...shown.threatNames]).toEqual(['Credential stuffing', 'Session hijack'])
    expect([...shown.exposureNames]).toEqual(['Weak session'])
    ;(shown.threatNames as Set<string>).add('changed')
    expect(shownTerms('m1').threatNames.has('changed')).toBe(false)
    expect(shownTerms('m2').threatNames.size).toBe(0)
  })
})
