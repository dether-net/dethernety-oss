// @vitest-environment happy-dom
/** The model delete dialog: how many issues go with the model, and a delete only once the model's name is typed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const issues = vi.hoisted(() => ({ modelDeleteCount: vi.fn() }))
vi.mock('@/stores/issuesStore', () => ({ useIssuesStore: () => issues }))

import ConfirmDeleteModelDialog from '../ConfirmDeleteModelDialog.vue'

const pass = { template: '<div><slot /></div>' }
const stubs = {
  'v-dialog': pass,
  'v-card': pass,
  'v-card-title': pass,
  'v-card-text': pass,
  'v-card-actions': pass,
  'v-sheet': pass,
  'v-row': pass,
  'v-col': pass,
  'v-alert': true,
  'v-icon': true,
  'v-spacer': true,
  'v-btn': { props: ['disabled'], emits: ['click'], template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>' },
  'v-text-field': { props: ['modelValue'], emits: ['update:modelValue'], template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">' },
}
const open = () => mount(ConfirmDeleteModelDialog, { props: { show: true, modelId: 'm-1', modelName: 'Shop' }, global: { stubs } })

enableAutoUnmount(afterEach)
beforeEach(() => { issues.modelDeleteCount.mockReset() })

describe('the issues that go with the model', () => {
  it.each([
    [{ total: 7, unfinished: 3 }, 'This also deletes 7 issues that belong to no other model, 3 of them unfinished. Issues that also belong to another model stay.'],
    [{ total: 0, unfinished: 0 }, 'This deletes no issues.'],
  ])('are counted: %o', async (count, text) => {
    let answer: (value: unknown) => void = () => {}
    issues.modelDeleteCount.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const w = open()
    const counting = w.find('.model-delete-issues').text()
    expect(counting).toMatch(/^Counting/)
    answer(count)
    await flushPromises()
    expect(issues.modelDeleteCount).toHaveBeenCalledWith('m-1')
    expect(w.find('.model-delete-issues').text()).toBe(text)
  })

  it('are said to be uncounted when the count failed, and the model can still be deleted', async () => {
    issues.modelDeleteCount.mockResolvedValue(null)
    const w = open()
    await flushPromises()
    expect(w.find('.model-delete-issues').text()).toMatch(/could(n't| not) (be )?count/i)
    await w.find('input').setValue('Shop')
    await w.find('.model-delete-confirm').trigger('click')
    expect(w.emitted('delete:confirmed')).toHaveLength(1)
  })
})

it('deletes only once the name matches, and says so until then', async () => {
  issues.modelDeleteCount.mockResolvedValue({ total: 0, unfinished: 0 })
  const w = open()
  const button = w.find('.model-delete-confirm')
  await w.find('input').setValue('Sho')
  expect(button.attributes('disabled')).toBeDefined()
  expect(w.find('.model-delete-needs').text()).toBe("Delete model needs: the model's name")
  await w.find('input').setValue('Shop')
  expect(button.attributes('disabled')).toBeUndefined()
  expect(w.find('.model-delete-needs').exists()).toBe(false)
  await w.find('.model-delete-cancel').trigger('click')
  expect(w.emitted('delete:canceled')).toBeTruthy()
  expect(w.emitted('delete:confirmed')).toBeUndefined()
})
