import { describe, expect, it } from 'vitest'
import { actorLabel, actorsTitle } from '../riskActor'

const SUB = 'f304c8f2-f0b1-4c39-9a2e-5d1b7e0c6a11'

describe('actorLabel', () => {
  it('names the signed-in user "you"', () => {
    expect(actorLabel(SUB, SUB)).toEqual({ text: 'you', full: null })
  })

  it('names anyone else by the start of their id, the whole id kept for the tooltip', () => {
    expect(actorLabel(SUB, 'someone-else')).toEqual({ text: 'f304c8f2…', full: SUB })
    expect(actorLabel(SUB, null)).toEqual({ text: 'f304c8f2…', full: SUB })
  })

  it('keeps a short id whole, and says "someone" when none is stored', () => {
    expect(actorLabel('user-a', SUB)).toEqual({ text: 'user-a', full: null })
    expect(actorLabel(null, SUB)).toEqual({ text: 'someone', full: null })
    expect(actorLabel('', SUB)).toEqual({ text: 'someone', full: null })
  })
})

describe('actorsTitle', () => {
  it('lists each cut id once, and is null when none was cut', () => {
    const other = actorLabel(SUB, null)
    expect(actorsTitle(other, other, actorLabel('user-a', null))).toBe(SUB)
    expect(actorsTitle(actorLabel(SUB, SUB), actorLabel('user-a', null))).toBeNull()
  })
})
