/**
 * The offline shape check of the values a holder carries on its links to data items.
 */

import { describe, it, expect } from 'vitest'
import type { ModelStructure } from '@dethernety/dt-core'
import { linkValueIssues } from '../link-values.js'

const SECRET_TEXT = 'value-text-never-quoted'
/** A right-to-left override: text after it shows reversed. */
const RLO = String.fromCodePoint(0x202e)

function structure(web: Record<string, unknown>, root: Record<string, unknown> = {}): ModelStructure {
  return {
    defaultBoundary: {
      id: 'root',
      name: 'Root',
      ...root,
      boundaries: [],
      components: [{ id: 'web', name: 'Web', type: 'PROCESS', positionX: 0, positionY: 0, dataItemIds: ['d-1', 'd-2'], ...web }],
    },
  } as unknown as ModelStructure
}

describe('linkValueIssues', () => {
  it('accepts texts, numbers, booleans and nulls on listed data items, and holders without values', () => {
    expect(linkValueIssues(structure({}))).toEqual([])
    expect(linkValueIssues(structure({
      dataItemLinkValues: { 'd-1': { dtx_example_level: 'high', dtx_example_count: 3, dtx_example_flag: false, dtx_example_gone: null }, 'd-2': {} },
    }))).toEqual([])
  })

  it('reads dataItemIds as the change check does, ids as strings or as { id }, and names a list that is not one', () => {
    const values = { dataItemLinkValues: { 'd-1': { dtx_example_level: 'high' } } }
    expect(linkValueIssues(structure({ dataItemIds: [{ id: 'd-1' }], ...values }))).toEqual([])
    expect(linkValueIssues(structure({ dataItemIds: 'd-1', ...values }))).toEqual([
      { path: 'Web.dataItemIds', message: expect.stringMatching(/must be a list/) },
    ])
    expect(linkValueIssues(structure({ dataItemIds: undefined, ...values }))).toEqual([
      { path: 'Web.dataItemLinkValues.d-1', message: expect.stringMatching(/does not list/) },
    ])
  })

  it('refuses link values that are not an object, and an entry that is not one', () => {
    expect(linkValueIssues(structure({ dataItemLinkValues: ['d-1'] }))).toEqual([
      { path: 'Web.dataItemLinkValues', message: expect.stringMatching(/must be an object/) },
    ])
    expect(linkValueIssues(structure({ dataItemLinkValues: { 'd-1': SECRET_TEXT } }))).toEqual([
      { path: 'Web.dataItemLinkValues.d-1', message: expect.stringMatching(/data item d-1 must be an object/) },
    ])
  })

  it('refuses values for a data item the holder does not list', () => {
    const issues = linkValueIssues(structure({ dataItemLinkValues: { 'd-9': { dtx_example_level: 'high' } } }))
    expect(issues).toEqual([{ path: 'Web.dataItemLinkValues.d-9', message: expect.stringMatching(/d-9, which this holder's dataItemIds does not list/) }])
  })

  it('checks the default boundary as a holder too', () => {
    const issues = linkValueIssues(structure({}, { dataItemLinkValues: { 'd-1': { dtx_example_level: 'high' } } }))
    expect(issues).toEqual([{ path: 'Root.dataItemLinkValues.d-1', message: expect.stringMatching(/does not list/) }])
  })

  it('refuses a key that is not a contributed key, and a value that is a list or an object, never quoting the value', () => {
    const issues = linkValueIssues(structure({
      dataItemLinkValues: { 'd-1': { level: SECRET_TEXT, dtx_example_list: [SECRET_TEXT], dtx_example_obj: { a: SECRET_TEXT }, dtx_example_nan: Number.NaN } },
    }))
    expect(issues.map((i) => i.path)).toEqual([
      'Web.dataItemLinkValues.d-1.level',
      'Web.dataItemLinkValues.d-1.dtx_example_list',
      'Web.dataItemLinkValues.d-1.dtx_example_obj',
      'Web.dataItemLinkValues.d-1.dtx_example_nan',
    ])
    expect(issues[0]!.message).toMatch(/level is not a contributed key/)
    expect(issues[1]!.message).toMatch(/must be a text, a number, a boolean or null/)
    expect(JSON.stringify(issues)).not.toContain(SECRET_TEXT)
  })

  it('names an id or key that would hide text by a stand-in', () => {
    const issues = linkValueIssues(structure({ dataItemLinkValues: { [`d-${RLO}1`]: { dtx_example_level: 'high' } } }))
    expect(issues[0]!.path).toBe('Web.dataItemLinkValues.(unprintable)')
    expect(JSON.stringify(issues)).not.toContain(RLO)
  })
})
