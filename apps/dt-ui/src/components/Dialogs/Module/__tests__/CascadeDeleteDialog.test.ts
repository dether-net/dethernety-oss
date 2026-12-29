// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

const store = { deleteOrphanedClass: vi.fn(async (_args: unknown) => true) }
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => store }))

import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
import CascadeDeleteDialog from '../CascadeDeleteDialog.vue'

const VTextField = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', {
    value: props.modelValue,
    onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
  }),
})

const usedBy = (count: number, type = 'Component') => ({
  id: 'c-1',
  name: 'Old Server',
  kind: `${type}Class`,
  incomingInstanceCount: count,
  incomingInstancesByType: count > 0 ? [{ type, count }] : [],
})

let wrapper: VueWrapper
const open = (targetClass: ReturnType<typeof usedBy>) => {
  wrapper = mount(CascadeDeleteDialog, { props: { show: true, targetClass }, global: { components: { VTextField } } })
}
beforeEach(() => { store.deleteOrphanedClass.mockReset().mockResolvedValue(true) })
afterEach(() => wrapper.unmount())

const foot = () => wrapper.findComponent(DialogFoot)
const text = () => wrapper.find('.class-delete').text().replace(/\s+/g, ' ')
const confirm = (name = 'Old Server') => wrapper.find('input').setValue(name)
const press = async () => {
  foot().vm.$emit('main')
  await flushPromises()
}

describe('a class that nothing uses', () => {
  it('is deleted after one question', async () => {
    open(usedBy(0))
    expect(text()).toBe('Delete Old Server? Nothing uses it. This cannot be undone.')
    expect(wrapper.find('input').exists()).toBe(false)
    expect(foot().props()).toMatchObject({ mainLabel: 'Delete class', mainDisabled: false, hint: '' })
    await press()
    expect(store.deleteOrphanedClass).toHaveBeenCalledWith({ classId: 'c-1', classKind: 'ComponentClass', cascade: false })
    expect(wrapper.emitted('deleted')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})

describe('a class in use', () => {
  it('says what goes with it, what is damaged, and how to avoid it', () => {
    open(usedBy(12))
    expect(text()).toContain('Delete Old Server and the 12 components that use it? This cannot be undone.')
    expect(text()).toContain('Their data flows stay, with one end missing.')
    expect(text()).toContain('To keep the components, give them another class first.')
  })

  it('speaks of one as of one', () => {
    open(usedBy(1, 'SecurityBoundary'))
    expect(text()).toContain('and the 1 boundary that uses it?')
    expect(text()).toContain('What is inside it is lost from the model too.')
    expect(text()).toContain('To keep the boundary, give it another class first.')
  })

  it('offers no other class for what cannot take one', () => {
    open(usedBy(2, 'Analysis'))
    expect(text()).toContain('the 2 analyses that use it?')
    expect(text()).toContain('Their results are lost with them.')
    expect(text()).not.toContain('To keep')
  })

  it('has a control lose the class, because another one beside it would not save the control', () => {
    open(usedBy(2, 'Control'))
    expect(text()).toContain('To keep the controls, remove this class from them first.')
  })

  it('counts a kind it does not know as things', () => {
    open(usedBy(3, 'Whatever'))
    expect(text()).toContain('and the 3 things that use it?')
    expect(wrapper.find('.class-delete-loss').exists()).toBe(false)
  })

  it('is deleted only with its exact name', async () => {
    open(usedBy(12))
    expect(foot().props()).toMatchObject({ mainLabel: 'Delete all', mainDisabled: true, hint: 'Needs the class name' })
    await confirm('old server')
    await press()
    await wrapper.find('input').trigger('keydown.enter')
    expect(store.deleteOrphanedClass).not.toHaveBeenCalled()

    await confirm(' Old Server ')
    expect(foot().props()).toMatchObject({ mainDisabled: false, hint: '' })
    await wrapper.find('input').trigger('keydown.enter')
    await flushPromises()
    expect(store.deleteOrphanedClass).toHaveBeenCalledWith({ classId: 'c-1', classKind: 'ComponentClass', cascade: true })
    expect(wrapper.emitted('deleted')).toHaveLength(1)
  })

  it('cannot be closed, or deleted twice, while it is being deleted', async () => {
    let finish!: (value: boolean) => void
    store.deleteOrphanedClass.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    open(usedBy(12))
    await confirm()
    await press()
    await press()
    wrapper.findComponent(DialogBanner).vm.$emit('close')
    expect(foot().props('saving')).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(store.deleteOrphanedClass).toHaveBeenCalledTimes(1)
    finish(true)
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  // In production every refusal of the server reads "Internal server error": the dialog has words of its own.
  it.each([
    ['refuses', () => store.deleteOrphanedClass.mockRejectedValueOnce(new Error('Internal server error'))],
    ['answers no', () => store.deleteOrphanedClass.mockResolvedValueOnce(false)],
  ])('stays open and says what may be wrong when the server %s', async (_, prepare) => {
    prepare()
    open(usedBy(12))
    await confirm()
    await press()
    expect(foot().props('error')).toBe('It could not be deleted. Its use may have changed, or it is too much at once. Refresh and look again.')
    expect(foot().props('saving')).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('forgets the typed name when it is opened again', async () => {
    open(usedBy(12))
    await confirm()
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true })
    expect(foot().props('mainDisabled')).toBe(true)
  })
})

describe('a class with too many users', () => {
  it('cannot be deleted, and says what to do first', async () => {
    open(usedBy(1240))
    expect(wrapper.findAll('.class-delete p').map(p => p.text().replace(/\s+/g, ' '))).toEqual([
      'Old Server cannot be deleted yet.',
      '1,240 components use it, and at most 1,000 can be deleted with a class. Give some of them another class first, or delete them.',
    ])
    expect(foot().props()).toMatchObject({ cancelLabel: 'Close', mainLabel: '' })
    await press()
    expect(store.deleteOrphanedClass).not.toHaveBeenCalled()
  })

  it('takes as many as the server does', () => {
    open(usedBy(1000))
    expect(foot().props('mainLabel')).toBe('Delete all')
  })
})
