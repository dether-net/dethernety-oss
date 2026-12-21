import { describe, expect, it } from 'vitest'
import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
import {
  COVER, PLACE, rich, RICH_REASON, RICH_REASON_CODE, RICH_STATE, sample, SPARE, STRENGTH,
} from '@/components/DataFlow/__tests__/linkValuesHarness'
import { clearedBy, fillEmpty, replaceDifferent, summariseAnswers, summaryText, type Copy } from '../holderAnswers'

/**
 * One holder's items answered at once: how they answer a question now, and what a fill of the empty ones and a replace
 * of the different ones change, each copy through the bulk set's own rule.
 */

const contribution = sample as unknown as LinkAttributeContribution
const contributions = [contribution]
const copy = (itemId: string, values: Record<string, unknown>, more: Partial<Copy> = {}): Copy =>
  ({ itemId, name: itemId.toUpperCase(), stored: { values }, edits: { values: {}, heals: [], hidden: {} }, ...more })
const text = (key: string, copies: Copy[]) => summaryText(contribution, key, summariseAnswers(contributions, contribution, key, copies))
const ask = (copies: Copy[], chosen: string, followUps: Record<string, string> = {}) =>
  ({ contributions, contribution, key: COVER, copies, chosen, followUps })
const values = (changes: { copy: Copy, next: { values: unknown } }[]) =>
  Object.fromEntries(changes.map(change => [change.copy.itemId, change.next.values]))

describe('the summary of a question', () => {
  it('says one answer on all, a mix by count, and nothing recorded', () => {
    expect(text(COVER, [copy('a', { [COVER]: 'outer' }), copy('b', { [COVER]: 'outer' })])).toBe('Cover: Outer on all 2 items')
    expect(text(COVER, [copy('a', { [COVER]: 'inner' }), copy('b', { [COVER]: 'outer' }), copy('c', { [COVER]: 'outer' }), copy('d', {})]))
      .toBe('Cover: Mixed: Outer 2 · Inner 1 · not recorded 1')
    expect(text(COVER, [copy('a', {}), copy('b', {})])).toBe('Cover: Not recorded on all 2 items')
  })

  it('counts a follow-up only where it is asked, and says on how many', () => {
    const copies = [copy('a', { [COVER]: 'outer', [STRENGTH]: 'weak' }), copy('b', { [COVER]: 'inner' }), copy('c', { [COVER]: 'absent', [STRENGTH]: 'strong' })]
    expect(text(STRENGTH, copies)).toBe('Strength, asked on 2 items: Mixed: Weak 1 · not recorded 1')
    expect(summariseAnswers(contributions, contribution, SPARE, [copys()]).total).toBe(0)
  })
  const copys = () => copy('a', { [COVER]: 'inner' })

  it('reads unsaved edits, and counts edges that disagree apart, never as empty', () => {
    const differing = copy('a', { [COVER]: 'none' }, { stored: { values: { [COVER]: 'none' }, conflicts: { [COVER]: { recorded: ['none', 'inner'] } } } })
    const edited = copy('b', {}, { edits: { values: { [COVER]: 'inner' }, heals: [], hidden: {} } })
    expect(text(COVER, [differing, edited])).toBe('Cover: Mixed: Inner 1 · recorded differently 1')
  })
})

describe('a copy recorded on some of its links only', () => {
  const partly = (values: Record<string, unknown>, key: string) =>
    copy('p', {}, { stored: { values, conflicts: { [key]: { recorded: [values[key]], missingOnSome: true } } } })

  it('is said apart, and a fill with its own answer completes it, the first one or a follow-up', () => {
    const first = partly({ [COVER]: 'outer' }, COVER)
    expect(text(COVER, [first, copy('b', { [COVER]: 'outer' })])).toBe('Cover: Mixed: Outer 1 · missing on some links 1')
    expect(fillEmpty(ask([first], 'outer'))[0].next).toMatchObject({ values: { [COVER]: 'outer' }, heals: [COVER] })
    const followUp = partly({ [COVER]: 'outer', [STRENGTH]: 'strong' }, STRENGTH)
    expect(fillEmpty(ask([followUp], 'outer', { [STRENGTH]: 'strong' }))[0].next).toMatchObject({ values: { [STRENGTH]: 'strong' }, heals: [STRENGTH] })
    expect(fillEmpty(ask([followUp], 'outer', { [STRENGTH]: 'weak' }))).toEqual([])
  })
})

it('offers nothing for an edit the link has taken meanwhile: a late save that landed', () => {
  const landed = copy('a', { [COVER]: 'outer' }, { edits: { values: { [COVER]: 'outer' }, heals: [], hidden: {} } })
  expect(fillEmpty(ask([landed], 'outer'))).toEqual([])
})

describe('a fill of the empty ones', () => {
  it('sets the answer and its follow-ups where nothing is recorded, and touches no other answer', () => {
    const copies = [copy('empty', {}), copy('other', { [COVER]: 'inner' })]
    expect(values(fillEmpty(ask(copies, 'outer', { [STRENGTH]: 'strong' })))).toEqual({ empty: { [COVER]: 'outer', [STRENGTH]: 'strong' } })
  })

  it('gives a follow-up only to a copy with the same first answer, and only where it is empty', () => {
    const copies = [
      copy('same', { [COVER]: 'outer', [PLACE]: 'near' }),
      copy('other', { [COVER]: 'inner' }),
    ]
    expect(values(fillEmpty(ask(copies, 'outer', { [STRENGTH]: 'strong', [PLACE]: 'far' })))).toEqual({ same: { [STRENGTH]: 'strong' } })
  })

  it('counts an answer left behind as empty, and never sends one that is not asked', () => {
    const left = copy('left', { [STRENGTH]: 'weak' })
    expect(values(fillEmpty(ask([left], 'outer', { [STRENGTH]: 'strong' })))).toEqual({ left: { [COVER]: 'outer', [STRENGTH]: 'strong' } })
    expect(values(fillEmpty(ask([left], 'absent', { [STRENGTH]: 'strong' })))).toEqual({ left: { [COVER]: 'absent' } })
  })

  it('leaves a copy whose edges disagree to a replace', () => {
    const differing = copy('a', {}, { stored: { values: { [COVER]: 'outer' }, conflicts: { [COVER]: { recorded: ['outer', 'inner'] } } } })
    const request = ask([differing], 'outer', { [STRENGTH]: 'strong' })
    expect(fillEmpty(request)).toEqual([])
    expect(values(replaceDifferent(request))).toEqual({ a: { [COVER]: 'outer', [STRENGTH]: 'strong' } })
  })
})

describe('a replace of the different ones', () => {
  it('names exactly the copies whose recorded answers differ, and sets the chosen ones there', () => {
    const copies = [
      copy('empty', {}),
      copy('same', { [COVER]: 'outer', [STRENGTH]: 'strong' }),
      copy('first', { [COVER]: 'none', [SPARE]: 'open' }),
      copy('follow', { [COVER]: 'outer', [STRENGTH]: 'weak' }),
    ]
    const changes = replaceDifferent(ask(copies, 'outer', { [STRENGTH]: 'strong' }))
    expect(changes.map(change => change.copy.name)).toEqual(['FIRST', 'FOLLOW'])
    expect(values(changes)).toEqual({ first: { [COVER]: 'outer', [STRENGTH]: 'strong' }, follow: { [STRENGTH]: 'strong' } })
  })

  it('says which follow-ups it clears, and on how many copies', () => {
    const copies = [copy('a', { [COVER]: 'outer', [STRENGTH]: 'weak', [SPARE]: 'open' }), copy('b', { [COVER]: 'inner', [STRENGTH]: 'weak' })]
    expect(clearedBy(contributions, COVER, replaceDifferent(ask(copies, 'none')))).toEqual([{ key: STRENGTH, count: 2 }])
  })

  it('says so of an answer only a link not shown was asked for, and of a reason once, its code with it', () => {
    const hidden = copy('a', {}, { stored: { values: { [COVER]: 'none', [STRENGTH]: 'strong' }, conflicts: { [COVER]: { recorded: ['none', 'inner'] } } } })
    expect(clearedBy(contributions, COVER, replaceDifferent(ask([hidden], 'absent')))).toEqual([{ key: STRENGTH, count: 1 }])
    const reasons = { ...rich, showWhen: { ...rich.showWhen, [RICH_REASON_CODE]: { key: RICH_STATE, equals: ['skip'] } } } as unknown as LinkAttributeContribution
    const reasoned = copy('b', { [RICH_STATE]: 'skip', [RICH_REASON]: 'Why', [RICH_REASON_CODE]: 'other' })
    const made = replaceDifferent({ contributions: [reasons], contribution: reasons, key: RICH_STATE, copies: [reasoned], chosen: 'on', followUps: {} })
    expect(clearedBy([reasons], RICH_STATE, made)).toEqual([{ key: RICH_REASON, count: 1 }])
  })
})
