// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { MitreKind } from '@dethernety/dt-core'

vi.mock('@/components/Dialogs/Mitre/MitreDialog.vue', () => ({
  default: { name: 'MitreDialog', props: ['kind', 'mitreId'], render: () => null },
}))

import TechniquePickerChips from '../TechniquePickerChips.vue'

let wrapper: VueWrapper
const show = (kind: MitreKind, mitreIds: string[]) => {
  wrapper = mount(TechniquePickerChips, {
    props: { kind, mitreIds, nameById: Object.fromEntries(mitreIds.map(id => [id, `Name of ${id}`])) },
    global: { stubs: { 'v-chip': { template: '<button><slot /></button>' } } },
    attachTo: document.body,
  })
}
const dialog = () => wrapper.findComponent({ name: 'MitreDialog' })
afterEach(() => wrapper.unmount())

describe('a selected technique', () => {
  it.each([
    ['ATTACK_TECHNIQUE', 'T1190', 'technique'],
    ['ATTACK_MITIGATION', 'M1041', 'mitigation'],
    ['DEFEND_TECHNIQUE', 'D3-MENCR', 'defend'],
    ['ATLAS_TECHNIQUE', 'AML.T0051', 'atlas-technique'],
    ['ATLAS_MITIGATION', 'AML.M0015', 'atlas-mitigation'],
  ] as const)('of the kind %s opens its details, with focus back on it after', async (kind, id, opens) => {
    show(kind, ['X1', id])
    const chip = wrapper.find(`[data-mitre-id="${id}"]`)
    await chip.trigger('click')
    expect(dialog().props()).toEqual({ kind: opens, mitreId: id })
    dialog().vm.$emit('close')
    await flushPromises()
    expect(dialog().exists()).toBe(false)
    expect(document.activeElement).toBe(chip.element)
  })
})
