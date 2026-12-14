import { describe, expect, it } from 'vitest'

import cellSource from '../LinkValueCell.vue?raw'

// The test DOM computes no layout, so these cases read the component's own stylesheet.
const style = cellSource.slice(cellSource.indexOf('<style'))
const rule = (selector: string): string => {
  const escaped = selector.replace(/[.-]/g, m => `\\${m}`)
  // The rule starts a block: after the previous rule or a comment.
  return new RegExp(`(?:^|\\}|\\*/)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(style)?.[1] ?? ''
}
const px = (value: string): number[] => value.trim().split(/\s+/).map(v => Number.parseFloat(v))
const declared = (body: string, property: string): string => new RegExp(`(?:^|;|\\s)${property}:\\s*([^;]+);`).exec(body)?.[1] ?? ''

describe('the cell’s lines', () => {
  it('draws an empty optional cell with a thin dashed border in a neutral colour, never the warning colour', () => {
    const border = declared(rule('.link-cell--dashed'), 'border')
    expect(border).toMatch(/^1px dashed rgba\(var\(--v-theme-on-surface\), [\d.]+\)$/)
    expect(border).not.toMatch(/warning/)
  })

  it('takes the border out of the padding, so a dashed cell is the size of any other', () => {
    const [baseY, baseX] = px(declared(rule('.link-cell--button'), 'padding'))
    const [y, x] = px(declared(rule('.link-cell--dashed'), 'padding'))
    const width = Number.parseFloat(declared(rule('.link-cell--dashed'), 'border'))
    expect(width).toBeGreaterThan(0)
    expect([y + width, x + width]).toEqual([baseY, baseX])
  })

  it('keeps the gap’s ring solid and in the warning colour', () => {
    expect(declared(rule('.link-cell--ring'), 'box-shadow')).toBe('inset 0 0 0 1px rgb(var(--v-theme-warning))')
  })
})
