// @vitest-environment happy-dom
/**
 * No green on the register's surfaces: green reads as "done" or "safe", and a risk is neither. The sources of every
 * register component, the dialog and the page hold neither `success` nor `green`, and neither does any component they
 * mount, followed through their imports: a shared component (a confirm or unsaved-changes prompt) shows on the
 * register as much as the register's own. The unsaved-changes prompt is also rendered, to check the colour it gives
 * its buttons. The Issues page is held to the same rule: a closed issue or a gone exposure is not "safe" either.
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import riskCopy from '../../../utils/riskRegister/riskCopy.ts?raw'
import UnsavedChangesPrompt from '../../Dialogs/General/UnsavedChangesPrompt.vue'

/** Every component and page source, keyed by its path from `src/`. */
const RAW = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(['/src/components/**/*.vue', '/src/pages/**/*.vue'], { query: '?raw', import: 'default', eager: true }),
  ).map(([path, source]) => [path.replace(/^\/src\//, ''), source]),
)

const SURFACES = [
  'components/Risks/AddRiskButton.vue',
  'components/Risks/RiskDetail.vue',
  'components/Risks/RiskEvidenceList.vue',
  'components/Risks/RiskFilterBar.vue',
  'components/Risks/RiskMatrix.vue',
  'components/Risks/RiskTable.vue',
  'components/Dialogs/Risks/RiskDialog.vue',
  'components/Dialogs/Issues/IssueEditorDialog.vue',
  'components/Issues/AddIssueButton.vue',
  'pages/risks.vue',
  'pages/issues.vue',
]

/** The `.vue` files a source imports, as keys of RAW. */
const vueImports = (key: string, source: string): string[] => {
  const dir = key.split('/').slice(0, -1)
  return [...source.matchAll(/from\s+'([^']+\.vue)'/g)].map(([, spec]) => {
    if (spec!.startsWith('@/')) return spec!.slice(2)
    const parts = [...dir]
    for (const seg of spec!.split('/')) {
      if (seg === '..') parts.pop()
      else if (seg !== '.') parts.push(seg)
    }
    return parts.join('/')
  })
}

/** The surfaces and every component they mount, transitively. */
const reached = (): string[] => {
  const seen = new Set<string>()
  const queue = [...SURFACES]
  while (queue.length > 0) {
    const key = queue.shift()!
    if (seen.has(key)) continue
    seen.add(key)
    const source = RAW[key]
    if (source === undefined) throw new Error(`no source for ${key}`)
    queue.push(...vueImports(key, source))
  }
  return [...seen].sort()
}

describe('the register surfaces', () => {
  const keys = reached()

  it('follow the shared components they mount', () => {
    expect(keys).toEqual(
      expect.arrayContaining([
        'components/Dialogs/General/UnsavedChangesPrompt.vue',
        'components/Dialogs/General/ConfirmDeleteDialog.vue',
      ]),
    )
  })

  for (const key of keys) {
    it(`${key} uses no success colour and no green`, () => {
      const source = RAW[key]!
      expect(source.length).toBeGreaterThan(0)
      expect(source.toLowerCase()).not.toContain('success')
      expect(source.toLowerCase()).not.toContain('green')
    })
  }

  it('riskCopy.ts uses no success colour and no green', () => {
    expect(riskCopy.toLowerCase()).not.toContain('success')
    expect(riskCopy.toLowerCase()).not.toContain('green')
  })

  it('the unsaved-changes prompt the risk dialog opens colours no button success or green', () => {
    const colours: string[] = []
    const w = mount(UnsavedChangesPrompt, {
      props: { show: true, changes: 'changes' },
      global: {
        stubs: {
          'v-dialog': { template: '<div><slot /></div>' },
          'v-btn': {
            props: ['color'],
            setup(props: { color?: string }) {
              if (props.color) colours.push(props.color)
              return {}
            },
            template: '<button><slot /></button>',
          },
          'v-card': { template: '<div><slot /></div>' },
          'v-card-title': { template: '<div><slot /></div>' },
          'v-card-text': { template: '<div><slot /></div>' },
          'v-card-actions': { template: '<div><slot /></div>' },
          'v-sheet': { template: '<div><slot /></div>' },
          'v-icon': true,
        },
      },
    })
    expect(w.text()).toContain('Save & Close')
    expect(colours.length).toBeGreaterThan(0)
    for (const colour of colours) expect(colour).not.toMatch(/success|green/i)
  })
})
