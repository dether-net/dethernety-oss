/**
 * The protection facts in model files: how a data item's `secrecy_period` / `secret_until` are read (a bad
 * value left out, the year winning over a period), the validator's warnings (never the value), and the round trip between
 * the monolithic and the split files.
 */
import { describe, it, expect } from 'vitest'
import { itemFactWrite, itemFactsOf } from '../protection-facts-file.js'
import { monolithicToSplit, splitToMonolithic, validateMonolithicModel, type MonolithicModel } from '../model.schema.js'

describe('itemFactsOf', () => {
  it.each([
    ['a period', { secrecy_period: 'up_to_5y' }, 'up_to_5y', null, []],
    ['a year', { secret_until: 2040 }, null, 2040, []],
    ['the bounds', { secret_until: 2000 }, null, 2000, []],
    ['nothing', {}, null, null, []],
    ['an unknown period', { secrecy_period: 'forever' }, null, null, ['secrecy_period']],
    ['a year below the range', { secret_until: 1999 }, null, null, ['secret_until']],
    ['a year above the range', { secret_until: 2101 }, null, null, ['secret_until']],
    ['a year that is not whole', { secret_until: 2030.5 }, null, null, ['secret_until']],
    ['a year given as text', { secret_until: '2040' }, null, null, ['secret_until']],
  ])('reads %s', (_name, item, secrecyPeriod, secretUntil, problems) => {
    const read = itemFactsOf(item as any)
    expect([read.secrecyPeriod, read.secretUntil]).toEqual([secrecyPeriod, secretUntil])
    expect(read.problems.map((p) => p.field)).toEqual(problems)
  })

  it('keeps the year and leaves the period out when a file gives both', () => {
    const read = itemFactsOf({ secrecy_period: 'up_to_1y', secret_until: 2050 } as any)
    expect([read.secrecyPeriod, read.secretUntil]).toEqual([null, 2050])
    expect(read.problems).toEqual([{ field: 'secrecy_period', code: 'SECRECY_PERIOD_AND_YEAR' }])
  })

  it('keeps a good period beside a bad year', () => {
    const read = itemFactsOf({ secrecy_period: 'up_to_1y', secret_until: 1800 } as any)
    expect([read.secrecyPeriod, read.secretUntil]).toEqual(['up_to_1y', null])
    expect(read.problems.map((p) => p.code)).toEqual(['INVALID_PROTECTION_FACT'])
  })
})

const model = (overrides: Partial<MonolithicModel> = {}): MonolithicModel =>
  ({
    id: 'm1',
    name: 'Shop',
    defaultBoundary: { id: 'b0', name: 'root', components: [{ id: 'c1', name: 'API' }, { id: 'c2', name: 'DB' }], boundaries: [] },
    dataFlows: [{ id: 'f1', name: 'Q', source: { id: 'c1' }, target: { id: 'c2' } }],
    dataItems: [{ id: 'd1', name: 'Cards', secrecy_period: 'up_to_5y' }, { id: 'd2', name: 'Deal', secret_until: 2040 }],
    ...overrides,
  }) as unknown as MonolithicModel

describe('validateMonolithicModel: the protection facts', () => {
  it('warns once per bad fact, naming the element and the field and never the value, and stays valid', () => {
    const result = validateMonolithicModel(
      model({
        dataItems: [
          { id: 'd1', name: 'Cards', secrecy_period: 'up_to_1y', secret_until: 2050 },
          { id: 'd2', name: 'Deal', secret_until: 1234 },
          { id: 'd3', name: 'Plan', secrecy_period: 'secret-value-x' },
        ] as any,
      }),
    )
    expect(result.valid).toBe(true)
    const facts = result.warnings.filter((w) => w.code === 'INVALID_PROTECTION_FACT' || w.code === 'SECRECY_PERIOD_AND_YEAR')
    expect(facts.map((w) => [w.code, w.elementId])).toEqual([
      ['SECRECY_PERIOD_AND_YEAR', 'd1'],
      ['INVALID_PROTECTION_FACT', 'd2'],
      ['INVALID_PROTECTION_FACT', 'd3'],
    ])
    const text = JSON.stringify(facts)
    expect(text).not.toContain('secret-value-x')
    expect(text).not.toContain('1234')
  })

  it('warns about nothing for good facts', () => {
    const result = validateMonolithicModel(model())
    expect(result.warnings.filter((w) => w.code === 'INVALID_PROTECTION_FACT' || w.code === 'SECRECY_PERIOD_AND_YEAR')).toEqual([])
  })
})

describe('the round trip of the protection facts', () => {
  it('carries an item\'s secrecy to the split files and back', () => {
    const split = monolithicToSplit(model())
    expect(split.dataItems.map((d) => [d.id, d.secrecy_period, d.secret_until])).toEqual([
      ['d1', 'up_to_5y', undefined],
      ['d2', undefined, 2040],
    ])
    const back = splitToMonolithic(split)
    expect(back.dataItems?.map((d) => [d.id, d.secrecy_period, d.secret_until])).toEqual([
      ['d1', 'up_to_5y', undefined],
      ['d2', undefined, 2040],
    ])
  })
})

describe('itemFactWrite: what an item\'s file facts write over what the platform holds', () => {
  const PERIOD = { secrecyPeriod: 'up_to_5y' as const, secretUntil: null }
  const YEAR = { secrecyPeriod: null, secretUntil: 2040 }
  const NONE = { secrecyPeriod: null, secretUntil: null }
  it.each([
    // [what, file, stored, write]
    ['a valid year, which clears a stored period', { secret_until: 2050 }, PERIOD, { secretUntil: 2050 }],
    ['a valid year beside a valid period: the year', { secrecy_period: 'up_to_1y', secret_until: 2050 }, PERIOD, { secretUntil: 2050 }],
    ['a valid period, which clears a stored year', { secrecy_period: 'up_to_1y' }, YEAR, { secrecyPeriod: 'up_to_1y' }],
    ['a valid period over a stored year when the year is bad', { secrecy_period: 'up_to_1y', secret_until: 1800 }, YEAR, { secrecyPeriod: 'up_to_1y' }],
    ['nothing, when a bad period keeps the stored period', { secrecy_period: 'forever' }, PERIOD, null],
    ['nothing, when a bad year keeps the stored year', { secret_until: 1800 }, YEAR, null],
    ['nothing, when both are bad', { secrecy_period: 'forever', secret_until: 1800 }, YEAR, null],
    ['a clear of a stored year when the bad period has no stored one to keep', { secrecy_period: 'forever' }, YEAR, NONE],
    ['a clear when the file gives none', {}, PERIOD, NONE],
    ['a clear when the file gives null', { secrecy_period: null, secret_until: null }, YEAR, NONE],
    ['nothing when the facts already match', { secret_until: 2040 }, YEAR, null],
    ['nothing for a new item given none', { secrecy_period: null }, undefined, null],
    ['a period for a new item', { secrecy_period: 'not_secret' }, undefined, { secrecyPeriod: 'not_secret' }],
  ])('writes %s', (_what, file, stored, write) => {
    expect(itemFactWrite(file, stored).write).toEqual(write)
  })

  it('reports the problems, never acting on the period dropped for a year', () => {
    const { write, problems } = itemFactWrite({ secrecy_period: 'up_to_1y', secret_until: 2050 }, PERIOD)
    expect(write).toEqual({ secretUntil: 2050 })
    expect(problems).toEqual([{ field: 'secrecy_period', code: 'SECRECY_PERIOD_AND_YEAR' }])
  })
})
