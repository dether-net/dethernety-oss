// @vitest-environment happy-dom
/** An issue class's own fields, over the real JSON Forms and its Vuetify renderers. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { CONDITIONAL, CONFIG, FLAW, shippedClass } from '@/utils/issues/__tests__/issueClassFixtures'
import { readClassForm, type ClassValues, type IssueClassForm } from '@/utils/issues/issueClassForm'
import type { IssueClassRecord } from '@dethernety/dt-core'

vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import IssueClassFields from '../IssueClassFields.vue'

enableAutoUnmount(afterEach)

const mountFields = async (cls: IssueClassRecord,values: ClassValues = {}) => {
  const w = mount(IssueClassFields, {
    attachTo: document.body,
    props: {
      form: readClassForm(cls) as IssueClassForm,
      values,
      'onUpdate:values': (next: ClassValues) => w.setProps({ values: next }),
    },
    global: { plugins: [createVuetify()] },
  })
  await flushPromises()
  return w
}
const type = async (w: Awaited<ReturnType<typeof mountFields>>, scope: string, value: string) => {
  const input = w.find(`[id*="${scope}"] input, input[id*="${scope}"]`)
  await input.setValue(value)
  await input.trigger('blur')
  await flushPromises()
}

describe('IssueClassFields', () => {
  it("draws the class's categories as open bands, with every field in them", async () => {
    const w = await mountFields(FLAW)
    expect(w.findAll('.issue-band-title').map((t) => t.text())).toEqual(['Assessment', 'Resolution'])
    for (const label of ['Flaw type', 'Effort', 'Plan']) expect(w.text()).toContain(label)
  })

  it('puts the fields of a class without categories in one band', async () => {
    const w = await mountFields(CONFIG)
    expect(w.findAll('.issue-band-title').map((t) => t.text())).toEqual(['Class fields'])
  })

  it('shows help lines without focus, and marks an unanswered recommended field without an asterisk or an error', async () => {
    const w = await mountFields(FLAW)
    expect(w.text()).toContain('Recommended. What is wrong with the design.')
    expect(w.text()).not.toContain('*')
    expect(w.find('.v-input--error').exists()).toBe(false)
    await w.setProps({ values: { flawType: 'trust' } })
    await flushPromises()
    expect(w.text()).toContain('What is wrong with the design.')
    expect(w.text()).not.toContain('Recommended.')
  })

  it('emits what is typed, and drops a field that is emptied', async () => {
    const w = await mountFields(CONFIG, { plan: 'Old' })
    await type(w, 'environment', 'Production')
    expect(w.props('values')).toEqual({ environment: 'Production', plan: 'Old' })
    await type(w, 'plan', '')
    expect(w.props('values')).toEqual({ environment: 'Production' })
  })

  it('says under a field that its value is refused', async () => {
    const w = await mountFields(FLAW, { effort: 0, flawType: 'gone' })
    expect(w.findAll('.v-input--error').length).toBe(2)
    expect(w.text()).toContain('Not one of the choices')
  })

  it('keeps what is typed in a field declared on a condition, and draws none that cannot be stored', async () => {
    const w = await mountFields(CONDITIONAL, { exposed: true })
    expect(w.text()).toContain('Recommended.')
    await type(w, 'address', '10.0.0.1')
    expect(w.props('values')).toEqual({ exposed: true, address: '10.0.0.1' })
    expect(w.text()).not.toContain('Hosts')
    expect(w.text()).not.toContain('No applicable renderer')
  })

  it.each([
    ['vulnerability', ['Assessment', 'Resolution'], ['CVE ID', 'CVSS Score', 'Affected package and version', 'Remediation Steps']],
    ['configuration-error', ['Assessment', 'Resolution'], ['Config Type', 'Environment', 'Root Cause', 'Resolution Steps']],
    ['missing-security-control', ['Assessment', 'Implementation'], ['Control Type', 'Security Domain', 'Control Description', 'Implementation Plan']],
    ['design-flaw', ['Assessment', 'Resolution'], ['Flaw Type', 'Consequence', 'Recommended Change', 'Use this when the design itself has to change.']],
  ])('shows every field of the shipped class %s', async (directory, bands, texts) => {
    const w = await mountFields(shippedClass(directory))
    expect(w.findAll('.issue-band-title').map((t) => t.text())).toEqual(bands)
    for (const text of texts) expect(w.text()).toContain(text)
    // A text area starts at two rows, whatever the class asks for.
    for (const area of w.findAll('textarea:not([aria-hidden])')) expect(area.attributes('rows')).toBe('2')
  })

  it('emits nothing on its own', async () => {
    const w = await mountFields(FLAW, { plan: 'Same' })
    expect(w.emitted('update:values')).toBeUndefined()
  })
})
