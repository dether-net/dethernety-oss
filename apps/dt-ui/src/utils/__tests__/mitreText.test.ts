import { describe, expect, it } from 'vitest'
import { mitreBlocks, mitreSummary, plainMitreText } from '../mitreText'

describe('a MITRE description as plain text', () => {
  it('leaves out citation marks and tags, and keeps a link\'s words', () => {
    expect(plainMitreText('Uses [SQL](https://example.org/T1) via <code>curl</code> or `wget`.(Citation: Some Vendor 2020) Then (more).'))
      .toBe('Uses SQL via curl or wget. Then (more).')
  })

  it('leaves no piece of a mark or an address with brackets of its own', () => {
    expect(plainMitreText('One.(Citation: Vendor (2020) report) Two [link](https://example.org/a_(b)).')).toBe('One. Two link.')
  })

  it('leaves out the citation marks of ATLAS', () => {
    expect(plainMitreText('Poisoned servers [[koi]]. Listed [[mcp-hub]][[other-hub]], and more.')).toBe('Poisoned servers. Listed, and more.')
  })

  it('is empty without a text', () => {
    expect(plainMitreText(null)).toBe('')
  })
})

describe('a MITRE description as one running text', () => {
  it('has a list as its items after each other, without marks', () => {
    expect(mitreSummary('One, including:  * a * b  Two.')).toBe('One, including: a; b Two.')
    expect(mitreSummary(null)).toBe('')
  })
})

describe('a MITRE description in blocks', () => {
  it('has its paragraphs and its bullet lists back', () => {
    expect(mitreBlocks('One.(Citation: A)  Two, **bold**:  * a * b  Three.')).toEqual(['One.', 'Two, bold:', ['a', 'b'], 'Three.'])
  })

  it('has a list with dashes, also after a colon, without the marks of headings and emphasis', () => {
    expect(mitreBlocks('### Backups  - Keep them. - Test them.  Restore: - Use Case: Fast. - *Tools*: Any  *Tools*:'))
      .toEqual(['Backups', ['Keep them.', 'Test them.'], 'Restore:', ['Use Case: Fast.', 'Tools: Any'], 'Tools:'])
  })

  it('does not end a paragraph in the middle of a sentence', () => {
    expect(mitreBlocks('Files for `diantz` or  makecab, Empire,  PoshC2 and the profile  (profile.ps1) are used.  They run:  cmd /c x'))
      .toEqual(['Files for diantz or makecab, Empire, PoshC2 and the profile (profile.ps1) are used.', 'They run:', 'cmd /c x'])
  })

  it('keeps an asterisk and a dash within a paragraph', () => {
    expect(mitreBlocks('Runs 2 * 3 - or *.exe, *.dll.')).toEqual(['Runs 2 * 3 - or *.exe, *.dll.'])
  })

  it('is empty without a text', () => {
    expect(mitreBlocks(undefined)).toEqual([])
  })
})
