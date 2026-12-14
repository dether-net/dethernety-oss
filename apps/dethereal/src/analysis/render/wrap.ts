/**
 * Wrapping at word boundaries. An over-long line goes on under its own indent plus two columns; a word wider than the
 * room left is cut where the line ends. Widths are display widths (`width.ts`).
 */

import { headToWidth, widthOf } from './width.js'

/** Every rendered line fits in this many columns. */
export const COLUMNS = 80
const HANG = 2

/** One logical line as display lines, each within `columns`. */
export function wrapLine(line: string, columns = COLUMNS): string[] {
  if (widthOf(line) <= columns) return [line]
  const indent = /^ */.exec(line)?.[0] ?? ''
  const hang = ' '.repeat(Math.max(0, Math.min(indent.length + HANG, columns - 20)))
  const out: string[] = []
  let current = line
  while (widthOf(current) > columns) {
    const lead = out.length === 0 ? indent.length : hang.length
    // At least one code point per piece, so a character wider than the room can't stall the loop.
    const head = headToWidth(current, columns) || (Array.from(current)[0] ?? '')
    // A break at the space right after the head, or at the last space inside it past the indent.
    let at = current[head.length] === ' ' ? head.length : head.lastIndexOf(' ')
    if (at <= lead) at = head.length
    const piece = current.slice(0, at).trimEnd()
    out.push(piece)
    current = hang + current.slice(at).trimStart()
  }
  if (current.trim()) out.push(current)
  return out
}

/** Several logical lines, each wrapped. */
export function wrapLines(lines: string[], columns = COLUMNS): string[] {
  return lines.flatMap((line) => wrapLine(line, columns))
}
