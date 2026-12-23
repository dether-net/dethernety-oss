// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { issue, link } from '@/utils/issues/__tests__/issueFixtures'
import type { IssueSubject } from '@/utils/issues/issueForm'

const dt = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@dethernety/dt-core', async (original) => ({
  ...(await original<typeof import('@dethernety/dt-core')>()),
  DtIssues: class {
    constructor() {
      return dt
    }
  },
}))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import AddIssueButton from '../AddIssueButton.vue'
import { useIssueEditorStore } from '@/stores/issueEditorStore'

const stubs = {
  'v-btn': { emits: ['click'], template: '<button class="btn" @click="$emit(\'click\')"><slot /></button>' },
  // v-fab gives its attributes to its wrapper and its slot to its button, as Vuetify's does.
  'v-fab': { emits: ['click'], template: '<div class="fab"><button class="btn" @click="$emit(\'click\')"><slot /></button></div>' },
  'v-icon': true,
  'v-tooltip': { props: ['text'], template: '<span class="tip" :data-text="text" />' },
}
const element = { id: 'c-1', name: 'Web server' }
const onElement: IssueSubject = { finding: null, element, modelId: 'm-1' }
const onFinding: IssueSubject = { ...onElement, finding: { id: 'x-1', name: 'weak_tls' } }
const mountButton = async (subject: IssueSubject, look?: 'icon') => {
  const w = mount(AddIssueButton, { props: { subject, look }, global: { stubs } })
  await flushPromises()
  return w
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  dt.list.mockResolvedValue({ issues: [], truncated: false, limit: 2000 })
})

describe('AddIssueButton', () => {
  it('opens the dialog for its subject', async () => {
    const w = await mountButton(onFinding)
    await w.find('.btn').trigger('click')
    const editor = useIssueEditorStore()
    expect(editor.show).toBe(true)
    expect(editor.args).toEqual({ mode: 'add', subject: onFinding })
  })

  it('says in its name and tooltip how many unfinished issues are there, on the element of an exposure', async () => {
    dt.list.mockResolvedValue({ issues: [issue({ links: [link()] }), issue({ id: 'i-2', status: 'closed', links: [link()] })], truncated: false, limit: 2000 })
    const w = await mountButton(onElement)
    expect(w.text()).toBe('Add issue')
    expect(w.find('.btn').attributes('aria-label')).toBe('Add issue (1 unfinished issue already on this element)')
    expect(w.find('.tip').attributes('data-text')).toBe('1 unfinished issue already on this element')
    const other = await mountButton(onFinding)
    expect(other.find('.btn').attributes('aria-label')).toBe("Add issue (1 unfinished issue already on this exposure's element)")
    expect(dt.list).toHaveBeenCalledTimes(1)
  })

  it('says the same as an icon, its name in hidden text, and names the place it is on', async () => {
    const plain = await mountButton(onElement, 'icon')
    expect(plain.find('.btn').text()).toBe('Add issue')
    expect(plain.find('.tip').attributes('data-text')).toBe('Add issue')

    setActivePinia(createPinia())
    dt.list.mockResolvedValue({ issues: [issue({ links: [link({ targetId: 'm-1', parentId: null })] })], truncated: false, limit: 2000 })
    const model = await mountButton({ finding: null, element: { id: 'm-1', name: 'Shop' }, modelId: 'm-1', place: 'model' }, 'icon')
    expect(model.find('.btn').text()).toBe('Add issue (1 unfinished issue already on this model)')
    expect(model.find('.tip').attributes('data-text')).toBe('1 unfinished issue already on this model')
  })

  it.each(['text', 'icon'] as const)('has the focus back when the dialog closes, but not when that shows something else, as %s', async (look) => {
    const w = mount(AddIssueButton, { props: { subject: onElement, look }, global: { stubs }, attachTo: document.body })
    const editor = useIssueEditorStore()
    const button = w.find('.btn')
    await button.trigger('click')
    editor.close()
    await flushPromises()
    expect(document.activeElement).toBe(button.element)

    ;(button.element as HTMLElement).blur()
    await button.trigger('click')
    void editor.openNew()
    await flushPromises()
    expect(document.activeElement).not.toBe(button.element)
  })

  it('shows no count without one', async () => {
    const w = await mountButton(onElement)
    expect(w.find('.btn').attributes('aria-label')).toBeUndefined()
    expect(w.find('.tip').exists()).toBe(false)
  })
})
