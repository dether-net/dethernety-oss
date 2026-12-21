import { describe, expect, it } from 'vitest'
import file from '../../../../../modules/dethernety-general/data/dethernety-general/link-fields.json?raw'
import { linkValueIncomplete, type LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
import { bulkFollowUps, countingValues } from '../linkEdits'
import { fieldChoices } from '../linkLabels'
import { fillEmpty, summariseAnswers, summaryText, type Copy } from '../holderAnswers'

/**
 * The questions the general module ships, read from its own file: the shape the holding views rely on, so a change of the
 * file that they would show or count wrongly fails here.
 */

const contribution = JSON.parse(file).linkContributions[0] as LinkAttributeContribution
const contributions = [contribution]
const [first] = contribution.columns
const answers = fieldChoices(contribution, first).map(({ value }) => value)

describe('the general module\'s questions on a holding', () => {
  it('have one column, the question that is always asked: an empty column is a gap whatever its rule says', () => {
    expect(contribution.columns).toHaveLength(1)
    expect(contribution.showWhen).not.toHaveProperty(first)
  })

  it('are complete once every question an answer asks is answered, and say each one that is not', () => {
    expect(answers.length).toBeGreaterThan(1)
    for (const answer of answers.filter(value => value !== 'unknown')) {
      const asked = bulkFollowUps(contribution, first, answer)
      const missing = linkValueIncomplete({ [first]: answer }, contribution).map(entry => entry.missing)
      expect(missing.sort(), answer).toEqual([...asked].sort())
      const all = Object.fromEntries(asked.map(key => [key, fieldChoices(contribution, key).find(({ value }) => value !== 'unknown')!.value]))
      expect(linkValueIncomplete({ [first]: answer, ...all }, contribution), answer).toEqual([])
      expect(countingValues({ [first]: answer, ...all }, contributions)).toEqual({ [first]: answer, ...all })
    }
  })

  it('fill an empty copy with an answer and its follow-ups, and are summed up by their full titles', () => {
    const copies: Copy[] = ['a', 'b'].map(itemId => ({ itemId, name: itemId, stored: { values: {} }, edits: { values: {}, heals: [], hidden: {} } }))
    // One whose short label, for the table, is not its title.
    const chosen = fieldChoices(contribution, first).find(({ value, subtitle }) => !!subtitle && bulkFollowUps(contribution, first, value).length > 0)!.value
    const followUps = Object.fromEntries(bulkFollowUps(contribution, first, chosen).map(key => [key, fieldChoices(contribution, key)[0].value]))
    const filled = fillEmpty({ contributions, contribution, key: first, copies, chosen, followUps })
    expect(filled.map(({ next }) => next.values)).toEqual([{ [first]: chosen, ...followUps }, { [first]: chosen, ...followUps }])
    const title = (contribution.properties[first] as { oneOf: { const: string, title: string }[] }).oneOf.find(option => option.const === chosen)!.title
    expect(summaryText(contribution, first, summariseAnswers(contributions, contribution, first, filled.map(({ copy, next }) => ({ ...copy, edits: next })))))
      .toBe(`Encryption at rest: ${title} on all 2 items`)
  })
})
