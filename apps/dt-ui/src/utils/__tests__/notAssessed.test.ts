import { describe, expect, it } from 'vitest'
import { notAssessedOf } from '../notAssessed'

/** What no check has looked at on an element, so an empty list of findings is not read as a clean one. */

const node = (type: string, dataItems: string[] = []) => ({ id: 'X', type, position: { x: 0, y: 0 }, data: { label: 'X', dataItems } }) as any
const into = (target: string) => [{ id: 'F', source: 'A', target, data: {} }] as any
const texts = (...args: Parameters<typeof notAssessedOf>) => notAssessedOf(...args).map(line => line.text)

const DATA = 'Stored data is not assessed: no data item is linked to this store.'
const FLOWS = 'Connections are not assessed: no flow leads to this element.'
const CLASS = 'Not assessed: no class found.'

describe('what is not assessed', () => {
  it('is a store\'s data while no item is linked, with the way to link one', () => {
    expect(notAssessedOf(node('STORE'), { edges: into('X'), hasClass: true })).toEqual([{ text: DATA, linkData: true }])
    expect(texts(node('STORE', ['d1']), { edges: into('X'), hasClass: true })).toEqual([])
  })

  it('is the connections of a process or a store that no flow leads to; one that leaves it is not enough', () => {
    const out = [{ id: 'F', source: 'X', target: 'B', data: {} }] as any
    expect(texts(node('PROCESS'), { edges: out, hasClass: true })).toEqual([FLOWS])
    expect(texts(node('STORE', ['d1']), { edges: [], hasClass: true })).toEqual([FLOWS])
  })

  it('is neither for a boundary or an external entity: that is normal for them', () => {
    expect(texts(node('BOUNDARY'), { edges: [], hasClass: true })).toEqual([])
    expect(texts(node('EXTERNAL_ENTITY'), { edges: [], hasClass: true })).toEqual([])
  })

  it('is an element or a flow with no class; not while its class is not known', () => {
    expect(texts(node('BOUNDARY'), { edges: [], hasClass: false })).toEqual([CLASS])
    expect(texts(into('X')[0], { edges: [], hasClass: false })).toEqual([CLASS])
    expect(texts(into('X')[0], { edges: [], hasClass: null })).toEqual([])
  })

  it('is nothing without an element', () => {
    expect(notAssessedOf(null, { edges: [], hasClass: false })).toEqual([])
  })
})
