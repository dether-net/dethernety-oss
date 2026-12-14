/**
 * Model, platform and file text as the analysis shows it: on one line, with nothing invisible, and never able to
 * close the fence around it.
 *
 * - Line breaks, including the line and paragraph separators, become one space each.
 * - Control, format (bidi overrides, zero-width characters), default-ignorable, private-use, unassigned and lone
 *   surrogate code points become `?`.
 * - A combining mark with nothing before it to combine with, and every mark after the second in a run, become `?`,
 *   so a stack of marks can't spill over the lines around it.
 * - Every backtick becomes `'`: the tool's fence is three backticks, so nothing inside can end it early.
 *
 * Visible letters, CJK and emoji are kept as they are; their width is counted by `width.ts`. Ids, which are shown
 * outside names, are kept to printable ASCII by `asciiId`.
 */

const LINE_BREAK = /\r\n|[\r\n\p{Zl}\p{Zp}]/gu
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Co}\p{Cn}\p{Cs}]/gu
const MARK = /\p{M}/u

export function neutral(text: string): string {
  const flat = text.replace(LINE_BREAK, ' ').replace(INVISIBLE, '?').replace(/`/g, "'")
  let out = ''
  let run = 0
  let base = false
  for (const ch of flat) {
    if (MARK.test(ch)) {
      run++
      out += base && run <= 2 ? ch : '?'
      continue
    }
    run = 0
    base = ch !== ' '
    out += ch
  }
  return out
}

/** An id as it may be shown: printable ASCII only, anything else as `?`. */
export function asciiId(id: string): string {
  return Array.from(id, (c) => (c >= '!' && c <= '~' && c !== '`' ? c : '?')).join('')
}
