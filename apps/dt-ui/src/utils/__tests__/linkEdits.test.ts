import { describe, expect, it } from 'vitest'
import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
import { commitLinkEdits, editsEqual, linkTextCode, planBulkEdit, sameLinkValue, setLinkKey } from '../linkEdits'
import type { ItemEdits } from '@/stores/linkValuesStore'
import { rich, RICH_LEVEL, RICH_REASON, RICH_REASON_CODE, RICH_STATE } from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * One link's edits after a change: the values, the heals, what a hide keeps and gives back, and the refusals. The
 * detail pane and bulk set both write through it, so a hide clears the same way in both.
 */

const contributions = [rich as unknown as LinkAttributeContribution]
const empty = (): ItemEdits => ({ values: {}, heals: [], hidden: {} })

describe('a hide', () => {
  it('clears a field the change hides, with its code, and keeps what the edits held for it', () => {
    const shown = { [RICH_STATE]: 'skip', [RICH_REASON]: 'Because', [RICH_REASON_CODE]: 'other' }
    const next = commitLinkEdits({
      contributions,
      shown,
      edits: empty(),
      values: { [RICH_STATE]: 'on' },
      heals: new Set(),
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'on', [RICH_REASON]: null, [RICH_REASON_CODE]: null })
    expect(next.hidden).toEqual({
      [RICH_REASON]: {
        keys: { [RICH_REASON]: { had: false, healed: false }, [RICH_REASON_CODE]: { had: false, healed: false } },
        control: { key: RICH_STATE, had: false },
      },
    })
  })

  it('keeps nothing when the hidden field holds no value', () => {
    const next = commitLinkEdits({
      contributions,
      shown: { [RICH_STATE]: 'skip' },
      edits: empty(),
      values: { [RICH_STATE]: 'on' },
      heals: new Set(),
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'on' })
    expect(next.hidden).toEqual({})
  })
})

describe('a re-show', () => {
  const held: ItemEdits = {
    values: { [RICH_STATE]: 'on', [RICH_REASON]: null, [RICH_REASON_CODE]: null },
    heals: [],
    hidden: {
      [RICH_REASON]: {
        keys: {
          [RICH_REASON]: { had: true, value: 'Typed', healed: true },
          [RICH_REASON_CODE]: { had: true, value: 'other', healed: false },
        },
        control: { key: RICH_STATE, had: false },
      },
    },
  }
  const shown = { [RICH_STATE]: 'skip', [RICH_REASON]: 'Because', [RICH_REASON_CODE]: 'other' }

  it('gives back what the edits held, heals included', () => {
    const next = commitLinkEdits({
      contributions,
      shown,
      edits: held,
      values: { [RICH_STATE]: 'skip', [RICH_REASON]: null, [RICH_REASON_CODE]: null },
      heals: new Set(),
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'skip', [RICH_REASON]: 'Typed', [RICH_REASON_CODE]: 'other' })
    expect(next.heals).toEqual([RICH_REASON])
    expect(next.hidden).toEqual({})
  })

  it('keeps a key the change sets itself over what it held', () => {
    const next = commitLinkEdits({
      contributions,
      shown,
      edits: held,
      values: { [RICH_STATE]: 'skip', [RICH_REASON]: 'From the bar', [RICH_REASON_CODE]: 'other' },
      heals: new Set(),
      explicit: [RICH_STATE, RICH_REASON, RICH_REASON_CODE],
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'skip', [RICH_REASON]: 'From the bar', [RICH_REASON_CODE]: 'other' })
    expect(next.heals).toEqual([])
    expect(next.hidden).toEqual({})
  })
})

describe('keys a change sets itself', () => {
  it('never land on a field the change hides', () => {
    const next = commitLinkEdits({
      contributions,
      shown: { [RICH_STATE]: 'skip' },
      edits: empty(),
      values: { [RICH_STATE]: 'on', [RICH_REASON]: 'From the bar', [RICH_REASON_CODE]: 'other' },
      heals: new Set(),
      explicit: [RICH_STATE, RICH_REASON, RICH_REASON_CODE],
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'on' })
  })
})

describe('keys a change sets on a field already hidden', () => {
  it('keep what the edits held', () => {
    const next = commitLinkEdits({
      contributions,
      shown: { [RICH_STATE]: 'on' },
      edits: { ...empty(), values: { [RICH_REASON]: 'held' } },
      values: { [RICH_STATE]: 'on', [RICH_REASON]: 'from the bar' },
      heals: new Set(),
      explicit: [RICH_REASON],
    })
    expect(next.values[RICH_REASON]).toBe('held')
  })
})

describe('one value-change rule', () => {
  it('reads text the same once normalised, and two missing values as the same', () => {
    expect(sameLinkValue(' a ', 'a')).toBe(true)
    expect(sameLinkValue(undefined, null)).toBe(true)
    expect(sameLinkValue('a', 'b')).toBe(false)
  })

  it('sets a key: equal and agreeing is no change, equal but disagreeing is a heal, a clear of nothing is nothing', () => {
    const values: Record<string, any> = { [RICH_LEVEL]: 'low' }
    const heals = new Set<string>()
    setLinkKey(values, heals, RICH_LEVEL, 'low', 'low', false)
    expect(values).toEqual({})
    setLinkKey(values, heals, RICH_LEVEL, 'low', 'low', true)
    expect(values).toEqual({ [RICH_LEVEL]: 'low' })
    expect([...heals]).toEqual([RICH_LEVEL])
    setLinkKey(values, heals, RICH_STATE, null, undefined, false)
    expect(values).not.toHaveProperty(RICH_STATE)
  })

  it('gives a text its template’s code, else the other code, and none for no text', () => {
    const suggestion = (rich as any).suggestions[RICH_REASON]
    expect(linkTextCode(suggestion, 'Handled upstream')).toBe('done')
    expect(linkTextCode(suggestion, 'Ours')).toBe('other')
    expect(linkTextCode(suggestion, '  ')).toBeNull()
  })

  it('compares edits whatever the order of their keys and heals', () => {
    expect(editsEqual(
      { values: { a: 1, b: 2 } as any, heals: ['x', 'y'], hidden: {} },
      { values: { b: 2, a: 1 } as any, heals: ['y', 'x'], hidden: {} },
    )).toBe(true)
    expect(editsEqual({ values: { a: 1 } as any, heals: [], hidden: {} }, { values: { a: 2 } as any, heals: [], hidden: {} })).toBe(false)
  })
})

describe('a bulk edit of one link', () => {
  const column = { key: RICH_STATE, contribution: rich as unknown as LinkAttributeContribution }

  it('heals a reason its edges disagree on, and gives it its code', () => {
    const next = planBulkEdit({
      contributions,
      saved: { [RICH_STATE]: 'skip', [RICH_REASON]: 'R', [RICH_REASON_CODE]: 'other' },
      edits: empty(),
      conflicts: { [RICH_REASON]: { recorded: ['R'], missingOnSome: true } },
      column,
      chosen: 'skip',
      reason: 'R',
    })
    expect(next.values).toEqual({ [RICH_REASON]: 'R' })
    expect(next.heals).toEqual([RICH_REASON])
  })

  it('keeps the recorded reason when none is typed', () => {
    const next = planBulkEdit({
      contributions,
      saved: { [RICH_STATE]: 'on', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' },
      edits: empty(),
      conflicts: {},
      column,
      chosen: 'skip',
      reason: null,
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'skip' })
    expect(next.values).not.toHaveProperty(RICH_REASON)
    expect(next.values).not.toHaveProperty(RICH_REASON_CODE)
  })

  it('clears a reason the value hides, with its code, by the hide rule', () => {
    const next = planBulkEdit({
      contributions,
      saved: { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' },
      edits: empty(),
      conflicts: {},
      column,
      chosen: 'on',
      reason: null,
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'on', [RICH_REASON]: null, [RICH_REASON_CODE]: null })
    expect(Object.keys(next.hidden)).toEqual([RICH_REASON])
  })

  it('sets a typed reason over one a hide held, as the change’s own keys', () => {
    const held: ItemEdits = {
      values: { [RICH_STATE]: 'on', [RICH_REASON]: null, [RICH_REASON_CODE]: null },
      heals: [],
      hidden: {
        [RICH_REASON]: {
          keys: {
            [RICH_REASON]: { had: true, value: 'Held', healed: false },
            [RICH_REASON_CODE]: { had: true, value: 'other', healed: false },
          },
          control: { key: RICH_STATE, had: false },
        },
      },
    }
    const next = planBulkEdit({
      contributions,
      saved: { [RICH_STATE]: 'skip', [RICH_REASON]: 'Ours', [RICH_REASON_CODE]: 'other' },
      edits: held,
      conflicts: {},
      column,
      chosen: 'skip',
      reason: 'Typed',
    })
    expect(next.values).toEqual({ [RICH_REASON]: 'Typed' })
    expect(next.hidden).toEqual({})
  })

  it('gives a template’s text its own code', () => {
    const next = planBulkEdit({
      contributions,
      saved: { [RICH_STATE]: 'on' },
      edits: empty(),
      conflicts: {},
      column,
      chosen: 'skip',
      reason: 'Handled upstream',
    })
    expect(next.values).toEqual({ [RICH_STATE]: 'skip', [RICH_REASON]: 'Handled upstream', [RICH_REASON_CODE]: 'done' })
  })
})

describe('the rest of the edits', () => {
  it('passes heals and refusals through, and takes the refusals it is given', () => {
    const edits: ItemEdits = { ...empty(), refusals: [{ index: 0, code: 'INVALID_VALUE', keys: [RICH_LEVEL] }] }
    const kept = commitLinkEdits({ contributions, shown: {}, edits, values: { [RICH_LEVEL]: 'high' }, heals: new Set([RICH_LEVEL]) })
    expect(kept.heals).toEqual([RICH_LEVEL])
    expect(kept.refusals).toEqual(edits.refusals)
    const replaced = commitLinkEdits({ contributions, shown: {}, edits, values: {}, heals: new Set(), refusals: [] })
    expect(replaced.refusals).toEqual([])
  })
})
