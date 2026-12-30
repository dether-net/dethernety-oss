// frontend/lib/mitreText.js: MITRE's own texts and pages. Pure.

/** No description is as long as this; a text that is must not keep the page busy cleaning it. */
const LONGEST = 20_000

/** Strips tags, again for those a nested one leaves behind. The result is shown as text only. */
function stripTags(text) {
  for (let pass = 0, before = ''; pass < 10 && text !== before; pass++) {
    before = text
    text = text.replace(/<\/?[^<>]+>/g, '')
  }
  return text
}

/**
 * A MITRE description without its citation marks, link targets and stray tags. Empty when there is none. No pattern here
 * reads on past the next opening mark, so that an unclosed one costs nothing.
 */
export function plainDescription(text) {
  if (!text) return ''
  const own = text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text
  const words = own.replace(/\(Citation:[^()]*\)/g, '').replace(/\[([^[\]]+)\]\([^()]*\)/g, '$1')
  return stripTags(words)
    .replace(/[ \t]+/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/ ([.,;])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * The first paragraph of a MITRE description. The platform's MITRE data ends a paragraph with two or more spaces, but has
 * them inside a sentence too, so only those after a finished sentence count.
 */
export function firstParagraph(text) {
  const own = (text ?? '').slice(0, LONGEST).replace(/\(Citation:[^()]*\)/g, '')
  const end = /[.!?]["')]?(?=\s{2})/.exec(own)
  return plainDescription(end ? own.slice(0, end.index + end[0].length) : text)
}

/** The public page of an ATT&CK technique, or null for any other id. */
export function attackUrl(id) {
  const technique = /^T(\d{4})(?:\.(\d{3}))?$/.exec(id ?? '')
  return technique ? `https://attack.mitre.org/techniques/T${technique[1]}${technique[2] ? `/${technique[2]}` : ''}` : null
}
