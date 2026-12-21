// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import FactGuide from '../FactGuide.vue'

/** A guide step's fields read as one text, a space between each two present ones. */

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const step = (fields: Record<string, string | null>) => {
  wrapper = mount(FactGuide, {
    props: {
      layers: [{
        key: 'own', heading: null, intro: null, impact: null,
        steps: [{ type: 'process audit', items: [{ instruction: null, command: null, file_path: null, navigation: null, expected_output: null, ...fields }] }],
      }] as any,
    },
  })
  return wrapper.find('li').text()
}

describe('a guide step', () => {
  it('puts a space between its instruction and its expected output', () => {
    expect(step({ instruction: 'Check that backups are encrypted before they are stored.', expected_output: 'Dumps encrypted with the key.' }))
      .toBe('Check that backups are encrypted before they are stored. Dumps encrypted with the key.')
  })

  it('puts a space between every two present fields, and none for absent ones', () => {
    expect(step({ instruction: 'Run', command: 'ls -l', file_path: '/etc/x', navigation: 'Settings', expected_output: 'A list.' }))
      .toBe('Run ls -l /etc/x Settings A list.')
    expect(step({ command: 'ls -l', expected_output: 'A list.' })).toBe('ls -l A list.')
  })

  it('keeps a command and a file path apart as code', () => {
    step({ instruction: 'Run', command: 'ls -l', file_path: '/etc/x' })
    expect(wrapper!.findAll('.lv-code-text').map(el => el.text())).toEqual(['ls -l', '/etc/x'])
  })
})
