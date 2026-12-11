import { describe, it, expect } from 'vitest'
import dataFlowBackground from '@/components/DataFlow/DataFlowBackground.vue?raw'
import boundaryPickerSheet from '@/components/DataFlow/BoundaryPicker/BoundaryPickerSheet.vue?raw'
import classPickerSheet from '@/components/DataFlow/ClassPicker/ClassPickerSheet.vue?raw'
import techniquePickerSheet from '@/components/Mitre/TechniquePicker/TechniquePickerSheet.vue?raw'

/**
 * The canvas opens its delete confirmation on Backspace while editing, from a listener on the document, unless the
 * key's target is under `.nokey`. Vuetify's overlays sit in the overlay container, which carries it (see
 * `plugins/overlayContainer`). What sits over the editor outside that container carries it itself: the settings panel,
 * and the picker sheets, which teleport to the body on their own. The palette is the canvas's own and keeps the key.
 */

/** The opening tags of `tag`, their attributes read whole: a quoted value can hold a ">" (as in `length > 1` or `=>`). */
const openings = (source: string, tag: string): string[] =>
  [...source.matchAll(new RegExp(`<${tag}(?:\\s+[^\\s=>"]+(?:="[^"]*")?)*\\s*/?>`, 'g'))].map(match => match[0])

const classOf = (opening: string): string[] => /\sclass="([^"]*)"/.exec(opening)?.[1].split(/\s+/) ?? []

/** The classes of the one opening of `tag` whose class holds `marker`. */
const classesOf = (source: string, tag: string, marker: string): string[] => {
  const found = openings(source, tag).filter(opening => classOf(opening).includes(marker))
  expect(found).toHaveLength(1)
  return classOf(found[0])
}

describe('what sits over the editor outside the overlay container keeps the canvas\'s delete key away', () => {
  it('the settings panel', () => {
    expect(classesOf(dataFlowBackground, 'v-container', 'settings-container')).toContain('nokey')
  })

  it.each([
    ['the boundary picker', boundaryPickerSheet, 'boundary-picker-sheet'],
    ['the class picker', classPickerSheet, 'class-picker-sheet'],
    ['the technique picker', techniquePickerSheet, 'technique-picker-sheet'],
  ])('%s sheet', (_name, source, marker) => {
    expect(classesOf(source, 'v-navigation-drawer', marker)).toContain('nokey')
  })

  it('but not the palette, which is the canvas\'s own', () => {
    const containers = openings(dataFlowBackground, 'v-container')
    expect(containers.length).toBeGreaterThan(1)
    expect(containers.filter(opening => classOf(opening).includes('nokey'))).toHaveLength(1)
  })
})
