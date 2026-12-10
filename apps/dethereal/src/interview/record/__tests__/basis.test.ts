import { describe, expect, it } from 'vitest'
import { BASES, BASIS_SOURCE, basisSourceValid } from '../basis.js'

describe('the basis and its source', () => {
  it('pairs each basis with its source, and nothing else', () => {
    const good: Array<[string, string]> = [
      ['person', 'turn:t-7'], ['fact', 'fact:f_abc'], ['library', 'library:m-1'], ['provider_default', 'provider:aws-s3'],
      ['weakest_copy', 'weakest_copy'], ['change_set', 'change_set'], ['cleared', 'turn'],
    ]
    expect(good.map(([b]) => b).sort()).toEqual([...BASES].sort())
    for (const [b, s] of good) expect(basisSourceValid(b, s), `${b} ${s}`).toBe(true)
    // A class-check answer is the person's word too, under its own source.
    expect(basisSourceValid('person', 'answer:t-7')).toBe(true)
    expect(basisSourceValid('person', 'answer:')).toBe(false)
    expect(basisSourceValid('fact', 'answer:t-7')).toBe(false)
    const bad: Array<[string, string]> = [
      ['person', 'turn:'], ['person', 'fact:f'], ['fact', 'turn:t'], ['cleared', 'turn:t'], ['change_set', 'turn'], ['default', 'provider:x'],
      ['fact', 'fact:a b'], ['library', 'library:x/y'], ['weakest_copy', 'weakest_copy:x'], ['provider_default', 'provider:'],
    ]
    for (const [b, s] of bad) expect(basisSourceValid(b, s), `${b} ${s}`).toBe(false)
    expect(Object.keys(BASIS_SOURCE).sort()).toEqual([...BASES].sort())
  })
})
