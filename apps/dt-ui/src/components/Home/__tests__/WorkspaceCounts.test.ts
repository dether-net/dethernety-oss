// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import WorkspaceCounts from '../WorkspaceCounts.vue'

it('uses the singular for one, and a dash for a count that did not load', () => {
  const w = mount(WorkspaceCounts, {
    props: { models: 7, controls: 1, unfinishedIssues: null },
    global: { config: { compilerOptions: { isCustomElement: tag => tag.startsWith('v-') } } },
  })
  expect(w.text().replace(/\s+/g, ' ')).toBe('7 models1 control– unfinished issues')
})
