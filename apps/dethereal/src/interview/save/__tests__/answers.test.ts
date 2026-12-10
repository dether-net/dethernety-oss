/**
 * Which elements a push need not write the answers of: those the platform holds as the same kind, bound to the same
 * class, with the same answers. Anything else, and anything unread, is written.
 */
import { describe, it, expect } from 'vitest'
import type { SplitModel } from '@dethernety/dt-core'
import { richExport } from '../../../tools/__tests__/fixtures/platform-export.js'
import { fingerprintSplitModel } from '../../../utils/platform-baseline.js'
import { classIdsOf, unchangedAnswers } from '../answers.js'
import type { LiveModel } from '../platform.js'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** The fixture with a class on its flow and its first data item, as the platform holds it. */
function model(): any {
  const m = clone(richExport()) as any
  m.dataFlows[0].classData = { id: 'cls-flow', name: 'Flow' }
  m.attributes.dataFlows['f-1'].classData = { id: 'cls-flow', name: 'Flow' }
  m.dataItems[0].classData = { id: 'cls-data', name: 'Data' }
  m.attributes.dataItems['d-1'].classData = { id: 'cls-data', name: 'Data' }
  return m
}

const liveOf = (m: SplitModel): LiveModel => ({ prints: fingerprintSplitModel(clone(m)), defaultBoundaryId: 'b-root', classes: classIdsOf(m) })
const sorted = (s: Set<string>) => [...s].sort()

describe('classIdsOf', () => {
  it('reads every element\'s class, null where it has none', () => {
    expect(Object.fromEntries(classIdsOf(model()))).toEqual({
      'b-root': null, 'b-dmz': 'cls-zone', 'c-web': 'cls-web', 'c-db': null, 'f-1': 'cls-flow', 'd-1': 'cls-data', 'd-2': null,
    })
  })
})

describe('unchangedAnswers', () => {
  it('names every element with a class whose class and answers the platform holds', () => {
    expect(sorted(unchangedAnswers(model(), liveOf(model())))).toEqual(['b-dmz', 'c-web', 'd-1', 'f-1'])
  })

  it('leaves out an element whose answer changed, a cleared one included', () => {
    const changed = model()
    changed.attributes.components['c-web'].attributes = { tls: false }
    changed.attributes.boundaries['b-dmz'].attributes = { ingress: 'waf', egress: null }
    expect(sorted(unchangedAnswers(changed, liveOf(model())))).toEqual(['d-1', 'f-1'])
  })

  it('leaves out a data item whose answers changed', () => {
    const changed = model()
    changed.attributes.dataItems['d-1'].attributes = { ...(changed.attributes.dataItems['d-1'].attributes ?? {}), retention: '30d' }
    expect(sorted(unchangedAnswers(changed, liveOf(model())))).toEqual(['b-dmz', 'c-web', 'f-1'])
  })

  it('leaves out an element whose class changed, even with the same answers', () => {
    const changed = model()
    changed.dataFlows[0].classData = { id: 'cls-other', name: 'Other' }
    expect(sorted(unchangedAnswers(changed, liveOf(model())))).toEqual(['b-dmz', 'c-web', 'd-1'])
  })

  it('leaves out a new element, and one whose class the platform does not show as the payload\'s', () => {
    const changed = model()
    changed.structure.defaultBoundary.components.push({ id: 'c-new', name: 'New', type: 'PROCESS', classData: { id: 'cls-web' } })
    const live = liveOf(model())
    const classes = new Map(live.classes)
    classes.set('b-dmz', null)
    expect(sorted(unchangedAnswers(changed, { ...live, classes }))).toEqual(['c-web', 'd-1', 'f-1'])
  })

  it('leaves out an element the platform holds as another kind', () => {
    const live = liveOf(model())
    const prints = { ...live.prints, 'c-web': { ...live.prints['c-web']!, k: 'flow' as const } }
    expect(sorted(unchangedAnswers(model(), { ...live, prints }))).toEqual(['b-dmz', 'd-1', 'f-1'])
  })

  it('names an element with a class and no answers on either side: its binding was evaluated when it was made', () => {
    const none = model()
    delete none.attributes.components['c-web']
    none.attributes.boundaries['b-dmz'].attributes = {}
    expect(sorted(unchangedAnswers(none, liveOf(none)))).toEqual(['b-dmz', 'c-web', 'd-1', 'f-1'])
  })

  it('names none without a live read, or without its classes, or for a payload it cannot print', () => {
    expect(unchangedAnswers(model(), null).size).toBe(0)
    expect(unchangedAnswers(model(), undefined).size).toBe(0)
    const { classes: _classes, ...withoutClasses } = liveOf(model())
    expect(unchangedAnswers(model(), withoutClasses).size).toBe(0)
    expect(unchangedAnswers({} as SplitModel, liveOf(model())).size).toBe(0)
  })
})
