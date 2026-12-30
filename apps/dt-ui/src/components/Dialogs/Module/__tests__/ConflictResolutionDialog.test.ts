// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import type { MigrateClassIdArgs, Module } from '@dethernety/dt-core'

const store = { migrateClassId: vi.fn(async (_args: MigrateClassIdArgs) => true) }
vi.mock('@/stores/modulesStore', () => ({ useModulesStore: () => store }))

import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'
import ConflictResolutionDialog from '../ConflictResolutionDialog.vue'

const VCheckboxBtn = defineComponent({
  props: { modelValue: Boolean, disabled: Boolean },
  emits: ['update:modelValue'],
  setup: () => () => h('span', { class: 'tick' }),
})

const conflict = (className: string, classKind = 'ComponentClass') =>
  ({ className, classKind, dbId: `${className}-db`, moduleDeclaredId: `${className}-module` })
const storage = {
  name: 'storage',
  rebindConflicts: [conflict('Database'), conflict('Bucket'), conflict('Copy', 'DataFlowClass')],
} as unknown as Module

let wrapper: VueWrapper
beforeEach(() => {
  store.migrateClassId.mockReset().mockResolvedValue(true)
  wrapper = mount(ConflictResolutionDialog, { props: { show: true, module: storage }, global: { components: { VCheckboxBtn } } })
})
afterEach(() => wrapper.unmount())

const foot = () => wrapper.findComponent(DialogFoot)
const ticks = () => wrapper.findAllComponents(VCheckboxBtn)
const cells = (selector: string) => wrapper.findAll(selector).map(cell => cell.text())
const updated = () => store.migrateClassId.mock.calls.map(([args]) => args.className)
const press = async (button: 'main' | 'cancel') => {
  foot().vm.$emit(button)
  await flushPromises()
}
const text = () => wrapper.find('.ids-text').text().replace(/\s+/g, ' ')
// What every refusal of the server reads in production: the dialog has words of its own.
const refuse = async () => { throw new Error('Internal server error') }
const NOT_UPDATED = 'It could not be updated. Another module may already have a class with this id.'

describe('the ids of a module\'s classes', () => {
  it('shows each class with its two ids, all of them picked', () => {
    expect(wrapper.findComponent(DialogBanner).props('title')).toBe('Class ids of storage')
    expect(cells('.ids-name')).toEqual(['Database', 'Bucket', 'Copy'])
    expect(cells('.ids-faint')).toEqual(['Component class', 'Component class', 'Data flow class'])
    expect(cells('.ids-id').slice(0, 2)).toEqual(['Database-db', 'Database-module'])
    expect(foot().props()).toMatchObject({ cancelLabel: 'Cancel', mainLabel: 'Update 3 classes', mainDisabled: false, hint: '' })
  })

  it('updates them to the id of the module, and asks for a restart', async () => {
    await press('main')
    expect(store.migrateClassId).toHaveBeenCalledWith({
      moduleName: 'storage', className: 'Copy', classKind: 'DataFlowClass', newId: 'Copy-module',
    })
    expect(cells('.ids-result')).toEqual(['Updated', 'Updated', 'Updated'])
    expect(text()).toBe('All ids are updated. Restart the platform, so that the module can update the classes.')
    expect(ticks()).toHaveLength(0)
    expect(foot().props()).toMatchObject({ cancelLabel: 'Close', mainLabel: '' })
    expect(wrapper.emitted('resolved')).toHaveLength(1)
  })

  it('leaves out a class that is not picked', async () => {
    ticks()[1].vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(foot().props()).toMatchObject({ mainLabel: 'Update 2 classes', hint: 'The others stay as they are' })
    await press('main')
    expect(updated()).toEqual(['Database', 'Copy'])
    expect(cells('.ids-result')).toEqual(['Updated', 'Not updated', 'Updated'])
    expect(text()).toBe('2 of 3 ids are updated. Restart the platform, so that the module can update those classes.')
  })

  it('does nothing without a class', async () => {
    for (const tick of ticks()) tick.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(foot().props()).toMatchObject({ mainDisabled: true, hint: 'Select a class' })
    await press('main')
    expect(store.migrateClassId).not.toHaveBeenCalled()
  })

  it('goes on after a failure, says why, and tries only that one again', async () => {
    store.migrateClassId.mockResolvedValueOnce(true).mockImplementationOnce(refuse)
    await press('main')
    expect(cells('.ids-result')).toEqual(['Updated', 'Failed', 'Updated'])
    expect(cells('.ids-reason')).toEqual([NOT_UPDATED])
    expect(text()).toContain('2 of 3 ids are updated. 1 failed.')
    expect(foot().props()).toMatchObject({ cancelLabel: 'Close', mainLabel: 'Try again', mainDisabled: false })

    store.migrateClassId.mockClear()
    await press('main')
    expect(updated()).toEqual(['Bucket'])
    expect(cells('.ids-reason')).toEqual([])
    expect(text()).toContain('All ids are updated.')
  })

  it('does not call it done when every one failed', async () => {
    store.migrateClassId.mockReset().mockImplementation(refuse)
    await press('main')
    expect(text()).toBe('No id is updated. 3 failed.')
    expect(cells('.ids-reason')).toEqual([NOT_UPDATED, NOT_UPDATED, NOT_UPDATED])
    expect(wrapper.emitted('resolved')).toBeUndefined()
  })

  it('counts an update the server did not make as failed', async () => {
    store.migrateClassId.mockResolvedValueOnce(false)
    await press('main')
    expect(cells('.ids-result')[0]).toBe('Failed')
    expect(cells('.ids-reason')).toEqual([NOT_UPDATED])
  })

  it('stops after the class it is on, and can go on from there', async () => {
    let finish!: (value: boolean) => void
    store.migrateClassId.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await press('main')
    expect(cells('.ids-result')).toEqual(['Updating', 'Waiting', 'Waiting'])
    expect(foot().props()).toMatchObject({ cancelLabel: 'Stop', mainDisabled: true, hint: '0 of 3 done' })
    expect(wrapper.findComponent(DialogBanner).props('closeDisabled')).toBe(true)

    await press('cancel')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(foot().props('hint')).toBe('Stopping after this class')
    finish(true)
    await flushPromises()
    expect(updated()).toEqual(['Database'])
    expect(cells('.ids-result')).toEqual(['Updated', 'Not updated', 'Not updated'])
    expect(text()).toContain('1 of 3 ids are updated.')

    expect(foot().props('mainLabel')).toBe('Update 2 classes')
    await press('main')
    expect(updated()).toEqual(['Database', 'Bucket', 'Copy'])
  })

  it('starts afresh for the next module', async () => {
    await press('main')
    await wrapper.setProps({ show: false, module: null })
    await wrapper.setProps({ show: true, module: { name: 'edge', rebindConflicts: [conflict('Gateway')] } as unknown as Module })
    expect(cells('.ids-name')).toEqual(['Gateway'])
    expect(foot().props()).toMatchObject({ cancelLabel: 'Cancel', mainLabel: 'Update 1 class' })
    await press('cancel')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
