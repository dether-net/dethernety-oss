import { describe, expect, it } from 'vitest'

import windowSource from '../SettingsWindow.vue?raw'
import guideMenuSource from '../FactGuideMenu.vue?raw'
import overviewSource from '../LinkValuesOverview.vue?raw'
import backgroundSource from '../DataFlowBackground.vue?raw'
import tableSource from '../SettingsTabs/settingsTable.css?raw'
import dialogSource from '@/components/Dialogs/DataFlow/DataDialog.vue?raw'
import segmentedSource from '../SegmentedControl.vue?raw'

// The test DOM computes no layout, so these cases read the components' own stylesheets and templates.
const rule = (source: string, selector: string): string => {
  const style = source.slice(source.lastIndexOf('<style scoped>'))
  const at = style.indexOf(`  ${selector} {`)
  return at === -1 ? '' : style.slice(at).split('}')[0]
}

describe('the settings window\'s General tab', () => {
  it('scrolls inside the window\'s fixed height, as every other tab does: nothing in it can be cut off', () => {
    const height = /height: ([^;]+);/.exec(rule(windowSource, '.settings-window'))?.[1]
    expect(height).toBe('var(--settings-tab-height, 300px)')
    expect(rule(windowSource, '.settings-general')).toContain(`height: ${height};`)
    expect(rule(windowSource, '.settings-general')).toContain('overflow-y: auto;')
    expect(windowSource).toMatch(/<v-tabs-window-item value="general">\s*<div class="settings-general">\s*<SettingsGeneralTab/)
  })
})

describe('the Data dialog\'s pane', () => {
  it('keeps its height in one variable that grows with the window from its least height, and scrolls', () => {
    expect(rule(dialogSource, '.data-window')).toContain('--data-window-height: clamp(260pt, calc(100vh - 360px), 460px);')
    expect(rule(dialogSource, '.data-window')).toContain('height: var(--data-window-height);')
    expect(rule(dialogSource, '.data-window')).toContain('overflow-y: auto;')
  })

  it('gives the shared tabs and the Attributes form that one height, with no fixed one left', () => {
    expect(rule(dialogSource, '.data-window')).toContain('--settings-tab-height: var(--data-window-height);')
    expect(rule(dialogSource, '.attributes-form')).toContain('height: var(--data-window-height) !important;')
    const inner: Array<[string, number]> = [
      ['.attributes-form :deep(.json-forms)', 40],
      ['.attributes-form :deep(.v-col)', 50],
      ['.attributes-form :deep(.v-container)', 40]
    ]
    for (const [selector, less] of inner) {
      expect(rule(dialogSource, selector)).toContain(`max-height: calc(var(--data-window-height) - ${less}px) !important;`)
    }
    for (const selector of ['.attributes-form', ...inner.map(([s]) => s)]) {
      expect(rule(dialogSource, selector)).not.toMatch(/\b(310|270|260)px/)
    }
  })

  it('lets the General tab\'s class card reach the pane\'s foot, its description scrolling inside it', () => {
    expect(dialogSource).toMatch(/<v-tabs-window-item value="general">\s*<v-container class="data-general">\s*<v-row class="data-general-row">/)
    expect(dialogSource).toMatch(/<v-col class="data-general-class" cols="5">\s*<ClassPicker/)
    expect(rule(dialogSource, '.data-general')).toContain('min-height: var(--data-window-height);')
    expect(rule(dialogSource, '.data-general-row')).toContain('flex: 1 1 auto;')
    expect(rule(dialogSource, '.data-general-class')).toContain('flex-direction: column;')
    expect(rule(dialogSource, '.data-general-class :deep(.current-class-preview__box)')).toContain('max-height: none;')
    // Basis 0: the description's length adds nothing to the column's height, so a long one scrolls inside the card
    // instead of growing the row and scrolling the pane.
    expect(rule(dialogSource, '.data-general-class :deep(.current-class-preview__box)')).toContain('flex: 1 1 0;')
  })

  it('leaves a held item\'s Exposures table the room below its Show row, so the pane does not scroll', () => {
    expect(dialogSource).toMatch(/<v-tabs-window-item value="exposures" :class="\{ 'exposures-held': isHeld \}">/)
    // The Show row: the control's 30px buttons inside a 1px border top and bottom, and the row's 8px margin (mb-2).
    expect(segmentedSource).toMatch(/height: 30px;/)
    expect(segmentedSource).toMatch(/\.seg \{[^}]*border: thin solid/)
    expect(dialogSource).toMatch(/class="d-flex align-center ga-2 mb-2 exposures-show"/)
    expect(rule(dialogSource, '.exposures-held')).toContain('--settings-tab-height: calc(var(--data-window-height) - 40px);')
  })
})

describe('the settings window\'s place and size', () => {
  // This stylesheet's rules start at the line's start.
  const topRule = (source: string, selector: string): string => {
    const style = source.slice(source.lastIndexOf('<style scoped>'))
    const at = style.indexOf(`\n${selector} {`)
    return at === -1 ? '' : style.slice(at).split('}')[0]
  }
  it('starts right of the canvas tool buttons, and ends inside the page', () => {
    const left = Number(/left: (\d+)px;/.exec(topRule(backgroundSource, '.canvas-rail'))?.[1])
    const own = Number(/left: (\d+)px;/.exec(topRule(backgroundSource, '.settings-container'))?.[1])
    // The rail's buttons are 40px wide, from the rail's left.
    expect(own).toBeGreaterThanOrEqual(left + 40 + 8)
    expect(topRule(backgroundSource, '.settings-container')).toContain(`width: min(900pt, calc(100vw - ${own + 20}px));`)
  })

  it('has a fixed height of 330px, and its tabs and form take theirs from that one height', () => {
    expect(topRule(backgroundSource, '.settings-panel-content')).toContain('--settings-panel-height: 330px;')
    expect(topRule(backgroundSource, '.settings-panel-content')).toContain('--settings-tab-height: calc(var(--settings-panel-height) - 30px);')
    expect(topRule(backgroundSource, '.settings-panel-content')).not.toMatch(/clamp|vh/)
    expect(topRule(backgroundSource, '.settings-panel-content')).toContain('height: var(--settings-panel-height);')
    expect(topRule(backgroundSource, '.settings-panel-content')).toContain('overflow-x: hidden;')
    for (const selector of ['.settings-window', '.settings-general', '.attributes-tab']) {
      expect(rule(windowSource, selector)).toMatch(/height: (var|calc)\(.*--settings-tab-height, 300px\)/)
      expect(rule(windowSource, selector)).not.toMatch(/height: \d+px;/)
    }
    expect(tableSource).toMatch(/\.st-tab \{[^}]*height: var\(--settings-tab-height, 300px\);/)
  })

  it('gives the tabs the width of the widest, never less than their two twelfths, and the tab content the rest', () => {
    // At 1024px a fixed 2/12 cut a tab's label and hid its counts.
    expect(windowSource).toMatch(/<v-col class="settings-tabs-col" cols="auto">\s*<v-tabs /)
    expect(rule(windowSource, '.settings-tabs-col')).toContain('min-width: calc(100% * 2 / 12);')
    expect(windowSource).toContain('<v-col class="settings-content-col">')
    expect(rule(windowSource, '.settings-content-col')).toContain('min-width: 0;')
    expect(windowSource).not.toContain('<v-col cols="2">')
    expect(windowSource).not.toContain('<v-col cols="9">')
  })

  it('has buttons that fit their 1-column side, with no side margins that make it wider than the window', () => {
    const side = /<v-col class="([^"]*)" cols="1"[^>]*>([\s\S]*?)<\/v-col>/.exec(windowSource)
    expect(side?.[1]).toContain('settings-actions')
    // Revert and delete, one under the other and centred, whether Revert shows or not.
    expect(side?.[2]).toContain('<div class="d-flex flex-column align-center">')
    expect(side?.[2]).not.toMatch(/class="[^"]*\bm[xa]-[1-9]/)
  })
})

describe('the Classification column of Data holdings', () => {
  it('has a width of its own, so a pane beside the table cannot squeeze it to a few letters, and breaks only between words', () => {
    expect(rule(overviewSource, '.mlv-table col.mlv-col-class')).toMatch(/width: \d+px;/)
    expect(rule(overviewSource, '.mlv-class')).toContain('overflow-wrap: normal;')
    expect(rule(overviewSource, '.mlv-class')).toContain('word-break: normal;')
  })

  it('leaves room for one field beside the name and the class while a holding is open: the name column narrows', () => {
    const width = (selector: string) => Number(/width: (\d+)px;/.exec(rule(overviewSource, selector))?.[1])
    const open = width('.mlv-body--pane .mlv-table col.mlv-col-name')
    expect(open).toBeLessThan(width('.mlv-table col.mlv-col-name'))
    // Tick, name, class and one field within the 616px a list was measured to keep with a holding open.
    const total = width('.mlv-table col.mlv-col-tick') + open + width('.mlv-table col.mlv-col-class') + width('.mlv-table col.mlv-col-field')
    expect(total).toBeLessThanOrEqual(616)
  })
})

describe('a field\'s guide button', () => {
  it('has the readable action colour, not the default one, which is close to the dark card\'s', () => {
    expect(/<v-btn\b[^>]*>/.exec(guideMenuSource)?.[0]).toContain('color="secondary"')
  })
})
