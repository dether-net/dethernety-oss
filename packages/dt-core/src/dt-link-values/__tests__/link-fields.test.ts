/**
 * The link-field rules every reader shares: how a link's parallel edges read as one value, when a value is missing, the
 * holder type a holder counts as, the text normalisation and the contributed key shape.
 */
import { describe, it, expect } from 'vitest'
import {
  aggregateLinkEdges,
  codePoints,
  CONTRIBUTED_KEY_PATTERN,
  FORBIDDEN_CONTRIBUTED_TEXT_CHARS,
  FORBIDDEN_DISPLAY_CHARS,
  LinkAttributeContribution,
  LINK_HOLDER_TYPES,
  linkHolderTypeOf,
  linkValueGap,
  linkValueIncomplete,
  normalizeLinkText,
  recordedAtKey,
} from '../link-fields.js'

const LEVEL = 'dtx_example_level'
const MODE = 'dtx_example_mode'
const NOTE = 'dtx_example_note'
const SIZE = 'dtx_example_size'

const contribution: LinkAttributeContribution = {
  target: 'dataItemHolder',
  label: 'Example',
  properties: {
    [LEVEL]: { type: 'string', title: 'Level', oneOf: [{ const: 'low', title: 'Low' }, { const: 'mid', title: 'Mid' }, { const: 'high', title: 'High' }] },
    [MODE]: { type: 'string', title: 'Mode', oneOf: [{ const: 'off', title: 'Off' }, { const: 'on', title: 'On' }] },
    [NOTE]: { type: 'string', title: 'Note', maxLength: 200 },
    [SIZE]: { type: 'integer', title: 'Size' },
  },
  columns: [LEVEL, MODE],
  shortLabels: { [LEVEL]: { low: 'Low', mid: 'Mid', high: 'High' }, [MODE]: { off: 'Off', on: 'On' } },
  gapHolderTypes: ['STORE', 'BOUNDARY'],
  weakestFirst: { [LEVEL]: ['low', 'mid', 'high'], [MODE]: ['off', 'on'] },
  incompleteWhen: [{ key: MODE, equals: ['off'], missing: NOTE, note: 'Say why it is off.' }],
}

const at = (key: string, time: string) => ({ [recordedAtKey(key)]: time })

/** Every order of a list (the cases use three edges at most). */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]]
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]))
}

/** The aggregate of `edges`, after checking every order of them gives the same one. */
function aggregate(edges: Record<string, unknown>[], contributions: LinkAttributeContribution[] = [contribution]) {
  const outputs = permutations(edges).map((order) => aggregateLinkEdges(order, contributions))
  for (const output of outputs) expect(output).toEqual(outputs[0])
  return outputs[0]
}

describe('aggregateLinkEdges', () => {
  it('reads edges that agree, holding a key or all lacking it, as that value with no conflict', () => {
    const out = aggregate([
      { [LEVEL]: 'mid', ...at(LEVEL, '2026-01-02T00:00:00Z') },
      { [LEVEL]: 'mid', ...at(LEVEL, '2026-01-03T00:00:00Z') },
    ])
    expect(out).toEqual({ values: { [LEVEL]: 'mid' }, recordedAt: { [LEVEL]: '2026-01-03T00:00:00Z' }, conflicts: {}, edgeCount: 2 })
  })

  it('shows the weakest recorded enum value, by the contribution\'s order', () => {
    const out = aggregate([
      { [LEVEL]: 'high', ...at(LEVEL, '2026-01-05T00:00:00Z') },
      { [LEVEL]: 'mid', ...at(LEVEL, '2026-01-01T00:00:00Z') },
      { [LEVEL]: 'high', ...at(LEVEL, '2026-01-04T00:00:00Z') },
    ])
    expect(out.values[LEVEL]).toBe('mid')
    expect(out.recordedAt[LEVEL]).toBe('2026-01-01T00:00:00Z')
    expect(out.conflicts[LEVEL]).toEqual({ recorded: ['mid', 'high'], missingOnSome: false })
  })

  it('shows a value one edge holds over an edge that lacks it, and flags it', () => {
    const out = aggregate([{ [LEVEL]: 'high', ...at(LEVEL, '2026-01-01T00:00:00Z') }, {}])
    expect(out.values[LEVEL]).toBe('high')
    expect(out.conflicts[LEVEL]).toEqual({ recorded: ['high'], missingOnSome: true })
  })

  it('skips a blank string like a lacking key, so a newer blank never shows over an older value', () => {
    const out = aggregate([
      { [NOTE]: 'real', ...at(NOTE, '2026-01-01T00:00:00Z') },
      { [NOTE]: '   ', ...at(NOTE, '2026-02-01T00:00:00Z') },
    ])
    expect(out.values[NOTE]).toBe('real')
    expect(out.recordedAt[NOTE]).toBe('2026-01-01T00:00:00Z')
    expect(out.conflicts[NOTE]).toEqual({ recorded: ['real'], missingOnSome: true })

    const allBlank = aggregate([{ [NOTE]: '' }, { [NOTE]: '\t' }])
    expect(allBlank).toEqual({ values: {}, recordedAt: {}, conflicts: {}, edgeCount: 2 })
  })

  it('decides each key on its own, when the weakest values sit on different edges', () => {
    const out = aggregate([
      { [LEVEL]: 'low', [MODE]: 'on' },
      { [LEVEL]: 'high', [MODE]: 'off' },
    ])
    expect(out.values).toEqual({ [LEVEL]: 'low', [MODE]: 'off' })
    expect(Object.keys(out.conflicts).sort()).toEqual([LEVEL, MODE].sort())
  })

  it('shows the latest recorded value of a non-enum key, and breaks a tie by code point', () => {
    const latest = aggregate([
      { [NOTE]: 'older', ...at(NOTE, '2026-01-01T00:00:00Z') },
      { [NOTE]: 'newer', ...at(NOTE, '2026-02-01T00:00:00Z') },
    ])
    expect(latest.values[NOTE]).toBe('newer')
    expect(latest.conflicts[NOTE].recorded).toEqual(['newer', 'older'])

    const tie = aggregate([
      { [NOTE]: 'b', ...at(NOTE, '2026-01-01T00:00:00Z') },
      { [NOTE]: 'a', ...at(NOTE, '2026-01-01T00:00:00Z') },
    ])
    expect(tie.values[NOTE]).toBe('a')
  })

  it('takes a value\'s time from the latest edge holding it', () => {
    const out = aggregate([
      { [NOTE]: 'x', ...at(NOTE, '2026-01-01T00:00:00Z') },
      { [NOTE]: 'y', ...at(NOTE, '2026-02-01T00:00:00Z') },
      { [NOTE]: 'x', ...at(NOTE, '2026-03-01T00:00:00Z') },
    ])
    expect(out.values[NOTE]).toBe('x')
    expect(out.recordedAt[NOTE]).toBe('2026-03-01T00:00:00Z')
  })

  it('counts a missing or non-string recorded time as the earliest', () => {
    const missing = aggregate([{ [NOTE]: 'a' }, { [NOTE]: 'b', ...at(NOTE, '2026-01-01T00:00:00Z') }])
    expect(missing.values[NOTE]).toBe('b')

    const notString = aggregate([{ [NOTE]: 'a', [recordedAtKey(NOTE)]: 99 }, { [NOTE]: 'b', ...at(NOTE, '2026-01-01T00:00:00Z') }])
    expect(notString.values[NOTE]).toBe('b')
    expect(notString.recordedAt[NOTE]).toBe('2026-01-01T00:00:00Z')
  })

  it('ranks a recorded value outside the enum before every listed one, so an unknown value never reads safer', () => {
    const overStrongest = aggregate([
      { [LEVEL]: 'high', ...at(LEVEL, '2026-02-01T00:00:00Z') },
      { [LEVEL]: 'rot13', ...at(LEVEL, '2026-01-01T00:00:00Z') },
    ])
    expect(overStrongest.values[LEVEL]).toBe('rot13')
    expect(overStrongest.recordedAt[LEVEL]).toBe('2026-01-01T00:00:00Z')
    expect(overStrongest.conflicts[LEVEL]).toEqual({ recorded: ['rot13', 'high'], missingOnSome: false })

    const overWeakest = aggregate([{ [LEVEL]: 'low' }, { [LEVEL]: 'rot13' }])
    expect(overWeakest.values[LEVEL]).toBe('rot13')
    expect(overWeakest.conflicts[LEVEL].recorded).toEqual(['rot13', 'low'])
  })

  it('orders two values outside the enum by time, the latest first', () => {
    const out = aggregate([
      { [LEVEL]: 'rot13', ...at(LEVEL, '2026-01-01T00:00:00Z') },
      { [LEVEL]: 'legacy', ...at(LEVEL, '2026-02-01T00:00:00Z') },
      { [LEVEL]: 'low', ...at(LEVEL, '2026-03-01T00:00:00Z') },
    ])
    expect(out.values[LEVEL]).toBe('legacy')
    expect(out.conflicts[LEVEL].recorded).toEqual(['legacy', 'rot13', 'low'])
  })

  it('counts a text that normalisation empties as missing, so it never shows over an older value', () => {
    const zeroWidth = String.fromCodePoint(0x200b, 0x200b)
    const out = aggregate([
      { [NOTE]: 'real', ...at(NOTE, '2026-01-01T00:00:00Z') },
      { [NOTE]: zeroWidth, ...at(NOTE, '2026-02-01T00:00:00Z') },
    ])
    expect(out.values[NOTE]).toBe('real')
    expect(out.conflicts[NOTE]).toEqual({ recorded: ['real'], missingOnSome: true })
  })

  it('reads a key no loaded contribution registers by the latest recorded value', () => {
    const other = 'dtx_gone_level'
    const out = aggregate([
      { [other]: 'low', ...at(other, '2026-02-01T00:00:00Z') },
      { [other]: 'high', ...at(other, '2026-01-01T00:00:00Z') },
    ])
    expect(out.values[other]).toBe('low')
    expect(out.conflicts[other]).toEqual({ recorded: ['low', 'high'], missingOnSome: false })
  })

  it('compares values as JSON, so a number and its text differ', () => {
    const out = aggregate([{ [SIZE]: 1 }, { [SIZE]: '1' }])
    expect(out.conflicts[SIZE].recorded).toHaveLength(2)
  })

  it('lists every disagreeing key, and never reads recorded times or other properties as values', () => {
    const out = aggregate([
      { [LEVEL]: 'low', [NOTE]: 'same', name: 'x', ...at(LEVEL, '2026-01-01T00:00:00Z') },
      { [LEVEL]: 'mid', [NOTE]: 'same', name: 'y' },
    ])
    expect(Object.keys(out.conflicts)).toEqual([LEVEL])
    expect(Object.keys(out.values).sort()).toEqual([LEVEL, NOTE].sort())
  })

  it('orders by code point, not by UTF-16 unit', () => {
    // U+FF21 sorts before U+1F600 by code point; by UTF-16 unit the astral character's high surrogate sorts first.
    const out = aggregate([{ [NOTE]: String.fromCodePoint(0x1f600) }, { [NOTE]: String.fromCodePoint(0xff21) }])
    expect(out.values[NOTE]).toBe(String.fromCodePoint(0xff21))
  })

  it('reads no edges as nothing', () => {
    expect(aggregateLinkEdges([], [contribution])).toEqual({ values: {}, recordedAt: {}, conflicts: {}, edgeCount: 0 })
  })
})

describe('linkValueGap', () => {
  it('lists the columns with no value on a gap holder type', () => {
    expect(linkValueGap({ [MODE]: 'on' }, 'STORE', contribution)).toEqual([LEVEL])
    expect(linkValueGap({ [LEVEL]: 'low', [MODE]: 'on' }, 'BOUNDARY', contribution)).toEqual([])
  })

  it('lists none on another holder type', () => {
    expect(linkValueGap({}, 'PROCESS', contribution)).toEqual([])
    expect(linkValueGap({}, null, contribution)).toEqual([])
  })

  it('never lists a conflicted key, since a value is shown for it', () => {
    const out = aggregateLinkEdges([{ [LEVEL]: 'low' }, {}], [contribution])
    expect(linkValueGap(out.values, 'STORE', contribution)).toEqual([MODE])
  })

  it('counts a blank value as missing', () => {
    expect(linkValueGap({ [LEVEL]: '', [MODE]: '   ' }, 'STORE', contribution)).toEqual([LEVEL, MODE])
  })

  it('counts a value that normalisation empties as missing', () => {
    expect(linkValueGap({ [LEVEL]: String.fromCodePoint(0x200b), [MODE]: 'on' }, 'STORE', contribution)).toEqual([LEVEL])
  })
})

describe('linkValueIncomplete', () => {
  const entry = { key: MODE, missing: NOTE, note: 'Say why it is off.' }

  it('names the entry a value meets while its other key is not recorded', () => {
    expect(linkValueIncomplete({ [MODE]: 'off' }, contribution)).toEqual([entry])
  })

  it('is met by no other value, and not once the other key is filled', () => {
    expect(linkValueIncomplete({ [MODE]: 'on' }, contribution)).toEqual([])
    expect(linkValueIncomplete({ [MODE]: 'off', [NOTE]: '  kept in memory  ' }, contribution)).toEqual([])
  })

  it.each([[''], ['   '], ['\t'], [String.fromCodePoint(0x200b, 0x20, 0xad)]])('counts %j in the other key as not recorded', (blank) => {
    expect(linkValueIncomplete({ [MODE]: 'off', [NOTE]: blank }, contribution)).toEqual([entry])
  })

  describe('an entry with no other key', () => {
    const own: LinkAttributeContribution = {
      ...contribution,
      incompleteWhen: [
        { key: LEVEL, equals: ['low'], note: 'Low is not settled.' },
        { key: MODE, equals: ['off'], missing: NOTE, note: 'Say why it is off.' },
      ],
    }

    it('is met whenever its key holds one of its values, and names no other key', () => {
      const met = linkValueIncomplete({ [LEVEL]: 'low', [NOTE]: 'filled' }, own)
      expect(met).toEqual([{ key: LEVEL, note: 'Low is not settled.' }])
      expect(met[0]).not.toHaveProperty('missing')
    })

    it('is not met by another value or a missing one', () => {
      expect(linkValueIncomplete({ [LEVEL]: 'mid' }, own)).toEqual([])
      expect(linkValueIncomplete({}, own)).toEqual([])
    })

    it('is met beside an entry that names another key, each by its own rule', () => {
      expect(linkValueIncomplete({ [LEVEL]: 'low', [MODE]: 'off' }, own)).toEqual([
        { key: LEVEL, note: 'Low is not settled.' },
        { key: MODE, missing: NOTE, note: 'Say why it is off.' },
      ])
      expect(linkValueIncomplete({ [LEVEL]: 'low', [MODE]: 'off', [NOTE]: 'why' }, own)).toEqual([{ key: LEVEL, note: 'Low is not settled.' }])
    })
  })
})

describe('LINK_HOLDER_TYPES', () => {
  it('lists the holder types in the order holders are listed: store, boundary, process, external entity', () => {
    expect(LINK_HOLDER_TYPES).toEqual(['STORE', 'BOUNDARY', 'PROCESS', 'EXTERNAL_ENTITY'])
  })
})

describe('linkHolderTypeOf', () => {
  it.each([
    ['STORE', 'STORE'],
    ['PROCESS', 'PROCESS'],
    ['EXTERNAL_ENTITY', 'EXTERNAL_ENTITY'],
    ['BOUNDARY', 'BOUNDARY'],
    ['SECURITY_BOUNDARY', 'BOUNDARY'],
    ['DATA_FLOW', null],
    ['DATA', null],
    ['CONTROL', null],
    ['QUEUE', null],
    [null, null],
    [undefined, null],
  ])('a component of type %j counts as %j', (componentType, expected) => {
    expect(linkHolderTypeOf({ isBoundaryNode: false, componentType })).toBe(expected)
  })

  it.each([[undefined], [null], ['STORE'], ['PROCESS'], ['DATA_FLOW']])('a boundary node with type %j is a boundary', (componentType) => {
    expect(linkHolderTypeOf({ isBoundaryNode: true, componentType })).toBe('BOUNDARY')
  })
})

describe('normalizeLinkText', () => {
  it.each([
    ['a\nb', 'a b'],
    ['a\r\nb', 'a b'],
    ['a\rb', 'a b'],
    ['a\tb', 'a b'],
    [`a${String.fromCodePoint(0x202e)}b`, 'ab'],
    [`a${String.fromCodePoint(0x200b)}b`, 'ab'],
    [`a${String.fromCharCode(0xd800)}b`, 'ab'],
    ['Plain text, kept.', 'Plain text, kept.'],
    [`kept ${String.fromCodePoint(0x1f600)} and ${String.fromCodePoint(0x200d)}`, `kept ${String.fromCodePoint(0x1f600)} and ${String.fromCodePoint(0x200d)}`],
  ])('%j becomes %j', (input, output) => {
    expect(normalizeLinkText(input)).toBe(output)
  })

  it('does not trim', () => {
    expect(normalizeLinkText('  a  ')).toBe('  a  ')
  })

  // Invisible characters that can pass for a blank or hide text.
  it.each([0xad, 0x34f, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x2800, 0x3164, 0xffa0, 0xfff9, 0xfffa, 0xfffb])(
    'removes code point %i',
    (codePoint) => {
      expect(normalizeLinkText(`a${String.fromCodePoint(codePoint)}b`)).toBe('ab')
    },
  )

  it('keeps the variation selectors emoji need', () => {
    const emoji = `${String.fromCodePoint(0x2764, 0xfe0f)} ${String.fromCodePoint(0x1f6e1, 0xfe0f)} ${String.fromCodePoint(0x845b, 0xfe00)}`
    expect(normalizeLinkText(emoji)).toBe(emoji)
  })
})

describe('the two character sets', () => {
  it('forbids in contributed text every character forbidden in typed text', () => {
    for (let codePoint = 0; codePoint <= 0x3000; codePoint++) {
      const text = String.fromCodePoint(codePoint)
      if (FORBIDDEN_DISPLAY_CHARS.test(text)) expect(FORBIDDEN_CONTRIBUTED_TEXT_CHARS.test(text)).toBe(true)
    }
    for (const codePoint of [0xfeff, 0xe0001, 0xe0100, 0xd800]) {
      expect(FORBIDDEN_CONTRIBUTED_TEXT_CHARS.test(String.fromCodePoint(codePoint))).toBe(true)
    }
  })

  it('leaves typed text as it was: the soft hyphen and the Hangul filler pass there', () => {
    expect(FORBIDDEN_DISPLAY_CHARS.test(String.fromCodePoint(0xad))).toBe(false)
    expect(FORBIDDEN_DISPLAY_CHARS.test(String.fromCodePoint(0x3164))).toBe(false)
  })
})

describe('codePoints', () => {
  it('counts a character outside the BMP once', () => {
    expect(codePoints(`a${String.fromCodePoint(0x1f600)}`)).toBe(2)
  })
})

describe('CONTRIBUTED_KEY_PATTERN', () => {
  it.each(['dtx_example_level', 'dtx_ab_x', 'dtx_example_a_b_2', `dtx_example_${'a'.repeat(64)}`])('accepts %s', (key) => {
    expect(CONTRIBUTED_KEY_PATTERN.test(key)).toBe(true)
  })

  it.each(['dtx_', 'dtx__level', 'dtx_example_', '__proto__', 'constructor', 'dtx_Example_level', 'dtx_e_level', 'dtx_1ab_level', `dtx_example_${'a'.repeat(65)}`, 'xdtx_example_level'])(
    'refuses %s',
    (key) => {
      expect(CONTRIBUTED_KEY_PATTERN.test(key)).toBe(false)
    },
  )

  it('is unchanged', () => {
    expect(CONTRIBUTED_KEY_PATTERN.source).toBe('^dtx_[a-z][a-z0-9]{1,15}_[a-z0-9_]{1,64}$')
    expect(CONTRIBUTED_KEY_PATTERN.flags).toBe('')
  })
})
