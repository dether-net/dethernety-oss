import { describe, expect, it } from 'vitest'
import { classGuideEntry, factGuideLayers, flowEndGuideEntry, guideLayer } from '../guide'

/** A fact's guide in layers: the platform's text, then each class's entry for the fact, under the class's name. */

const platform = { option_name: 'secrecyPeriod', option_description: 'Platform text', security_impact: 'Platform impact' }

describe('a fact\'s guide layers', () => {
  it('start with the platform\'s text, with no heading', () => {
    const [layer] = factGuideLayers('secrecyPeriod', platform, [])
    expect(layer).toMatchObject({ heading: null, intro: 'Platform text', impact: 'Platform impact' })
  })

  it('add each class\'s entry for the fact under "For <class name>", in order', () => {
    const layers = factGuideLayers('secrecyPeriod', platform, [
      { name: 'Service mesh', guide: [{ option_name: 'secrecyPeriod', option_description: 'Mesh text' }] },
      { name: 'Card data', guide: [{ option_name: 'secrecyPeriod', security_impact: 'Card impact' }] },
    ])
    expect(layers.map(layer => [layer.heading, layer.intro ?? layer.impact])).toEqual([
      [null, 'Platform text'], ['For Service mesh', 'Mesh text'], ['For Card data', 'Card impact'],
    ])
    expect(new Set(layers.map(layer => layer.key)).size).toBe(3)
  })

  it('leave out a class with no entry for the fact, an empty entry, a guide that is not a list, or no class', () => {
    const layers = factGuideLayers('secrecyPeriod', platform, [
      { name: 'Other', guide: [{ option_name: 'other', option_description: 'Not this' }] },
      { name: 'Empty', guide: [{ option_name: 'secrecyPeriod' }] },
      { name: 'Object', guide: { secrecyPeriod: 'not a list' } },
      { name: 'None' },
      null,
      undefined,
    ])
    expect(layers.map(layer => layer.heading)).toEqual([null])
  })

  it('have none without the platform\'s text or a class entry', () => {
    expect(factGuideLayers('secrecyPeriod', undefined, [{ name: 'Other', guide: [] }])).toEqual([])
  })
})

describe('a layer\'s steps', () => {
  it('are grouped by their kind, in the order the kinds first come, with words for the kind', () => {
    const layer = guideLayer('k', null, {
      option_name: 'k',
      how_to_obtain: [
        { type: 'config_file', instruction: 'a' },
        { type: 'command', command: 'b' },
        { type: 'config_file', file_path: 'c' },
        { instruction: 'd' },
      ],
    })
    expect(layer.steps.map(group => [group.type, group.items.length])).toEqual([['Config file', 2], ['Command', 1], ['Steps', 1]])
  })
})

describe('a component class\'s help for a question on its flows', () => {
  const guide = [
    { option_name: 'min_version', option_description: 'The component\'s own question' },
    { option_name: 'flow.in.min_version', option_description: 'For a flow that ends here' },
    { option_name: 'flow.out.min_version', option_description: 'For a flow that starts here' },
    { option_name: 'flow.out.key_exchange', how_to_obtain: [{ command: 'show exchange' }] },
  ]

  it('is the entry of the flow\'s direction, and never the component\'s own of the same name', () => {
    expect(flowEndGuideEntry(guide, 'target', 'min_version')?.option_description).toBe('For a flow that ends here')
    expect(flowEndGuideEntry(guide, 'source', 'min_version')?.option_description).toBe('For a flow that starts here')
  })

  it('is none when the class has it for the other direction only, or its guide is not a list', () => {
    expect(flowEndGuideEntry(guide, 'source', 'key_exchange')).toBeDefined()
    expect(flowEndGuideEntry(guide, 'target', 'key_exchange')).toBeUndefined()
    for (const none of [undefined, null, { 'flow.in.min_version': 'x' }, 'flow.in.min_version']) {
      expect(flowEndGuideEntry(none, 'target', 'min_version')).toBeUndefined()
    }
  })
})

describe('a class guide\'s entry', () => {
  it('is found by the field\'s key, skipping entries that are not objects', () => {
    expect(classGuideEntry([null, 'x', { option_name: 'k', option_description: 'Yes' }], 'k')?.option_description).toBe('Yes')
  })

  it('counts with steps alone', () => {
    expect(classGuideEntry([{ option_name: 'k', how_to_obtain: [{ instruction: 'Look' }] }], 'k')).toBeDefined()
  })
})
