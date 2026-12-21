/**
 * The platform's own protection facts: how long a data item must stay secret, with the values and the guide texts. The
 * text rules are the ones a contribution's text must pass, so the descriptors hold to the same limits as anything a
 * module contributes.
 */
import { describe, it, expect } from 'vitest'
import { FORBIDDEN_CONTRIBUTED_TEXT_CHARS, codePoints, normalizeLinkText } from '../link-fields.js'
import * as facts from '../protection-facts.js'
import { SECRECY_PERIOD_FACT, SECRET_UNTIL_FACT } from '../protection-facts.js'

const FACTS = [SECRECY_PERIOD_FACT, SECRET_UNTIL_FACT]

/** Every string anywhere under a value, with where it was found. */
function strings(value: unknown, at = ''): [string, string][] {
  if (typeof value === 'string') return [[at, value]]
  if (Array.isArray(value)) return value.flatMap((item, i) => strings(item, `${at}[${i}]`))
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, `${at}.${k}`))
  return []
}

describe('the data item facts', () => {
  it('are the only ones: a copy and a connection are asked by modules and classes', () => {
    expect(Object.keys(facts).sort()).toEqual(['SECRECY_PERIOD_FACT', 'SECRET_UNTIL_FACT'])
  })

  it('records the secrecy on the data item, with not secret first', () => {
    expect(SECRECY_PERIOD_FACT).toMatchObject({ field: 'secrecyPeriod', fileKey: 'secrecy_period' })
    expect(SECRECY_PERIOD_FACT.values.map((v) => v.value)).toEqual(['not_secret', 'up_to_1y', 'up_to_5y', 'up_to_10y', 'up_to_25y', 'over_25y'])
    expect(SECRET_UNTIL_FACT).toMatchObject({ field: 'secretUntil', fileKey: 'secret_until', minimum: 2000, maximum: 2100 })
  })

  it('gives each fact a guide entry under its field name', () => {
    for (const fact of FACTS) expect((fact.guide as { option_name: string }).option_name).toBe(fact.field)
  })
})

describe('the text', () => {
  it('is shown as written: normalised, and with no character contributed text may not hold', () => {
    for (const [at, text] of strings(FACTS)) {
      expect(normalizeLinkText(text), at).toBe(text)
      expect(FORBIDDEN_CONTRIBUTED_TEXT_CHARS.test(text), at).toBe(false)
      expect(text.trim().length > 0, at).toBe(true)
    }
  })

  it('keeps to the lengths a contribution\'s text is held to', () => {
    const within = (text: string, max: number, at: string) => expect(codePoints(text), at).toBeLessThanOrEqual(max)
    for (const fact of FACTS) {
      within(fact.title, 120, `${fact.field} title`)
      within(fact.description, 200, `${fact.field} description`)
      for (const [at, text] of strings(fact.guide)) within(text, 2000, `${fact.field} guide${at}`)
    }
    for (const { title } of SECRECY_PERIOD_FACT.values) within(title, 200, 'period option')
  })
})

describe('freezing', () => {
  it('lets nothing change the descriptors, at any depth', () => {
    const attempts: (() => void)[] = [
      () => ((SECRET_UNTIL_FACT as { title: string }).title = 'x'),
      () => ((SECRECY_PERIOD_FACT.values[0] as { title: string }).title = 'x'),
    ]
    for (const attempt of attempts) expect(attempt).toThrow(TypeError)
  })
})
