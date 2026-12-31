/**
 * A MITRE description as plain text. The data keeps the source's markup: citation marks, markdown links, `<code>`
 * tags and backticks, which would show as they are written.
 */
export function plainMitreText(text: string | null | undefined): string {
  return (text ?? '')
    // ATLAS cites as [[key]].
    .replace(/\s*\[\[[^\]]*\]\]/g, '')
    // Either may have a pair of brackets of its own.
    .replace(/\s*\(Citation:(?:[^()]|\([^()]*\))*\)/g, '')
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, '$1')
    .replace(/<\/?code>|`/g, '')
    .trim()
}

/**
 * A MITRE description as paragraphs and bullet lists, a list as an array of its items. The data has its line breaks as
 * spaces: a paragraph's end as two or more, the end of a list's item as one before the next one's asterisk or dash. A
 * list starts a block, or follows a colon in one. Marks of headings and emphasis are left out. Some breaks stand in the
 * middle of a sentence: after a comma, or before a small letter where nothing ended. They are no paragraph's end.
 */
export function mitreBlocks(text: string | null | undefined): (string | string[])[] {
  return plainMitreText(text)
    .replaceAll('**', '')
    .replace(/(^|\s)\*([A-Z][^*]*)\*(?=[\s:.,]|$)/g, '$1$2')
    .replace(/,\s{2,}/g, ', ')
    .replace(/([^\s.:!?])\s{2,}(?=[a-z(])/g, '$1 ')
    .split(/\s{2,}/)
    .map(block => block.replace(/^#+ /, ''))
    .filter(Boolean)
    .flatMap(block => {
      const list = /(?:^|: )([*-]) /.exec(block)
      if (!list) return [block]
      const before = block.slice(0, list.index + 1)
      const items = block.slice(list.index + list[0].length).split(` ${list[1]} `)
      return list.index > 0 ? [before, items] : [items]
    })
}

/** A MITRE description as one running text, a list as its items after each other. */
export function mitreSummary(text: string | null | undefined): string {
  return mitreBlocks(text).map(block => (Array.isArray(block) ? block.join('; ') : block)).join(' ')
}
