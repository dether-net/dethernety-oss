// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VBtnStub, VTooltipStub } from '@/components/DataFlow/__tests__/linkValuesHarness'
import LinkBackButton from '../LinkBackButton.vue'

/**
 * The way back to the page a link came from: one control, in the editor's views and in its snackbar. One press is
 * one step back: while the leave it started is under way, another press does nothing.
 */

const BACK = { to: { name: 'analysisresults', query: { id: 'a1' } }, path: '/analysisresults?id=a1', title: 'Analysis Results' }
let wrapper: VueWrapper<any> | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const mountButton = async (go: () => boolean) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dataflow', component: { render: () => h('p') } },
      { path: '/elsewhere', component: { render: () => h('p') } },
    ],
  })
  await router.push('/dataflow')
  wrapper = mount(LinkBackButton, {
    props: { back: BACK, go, class: 'test-back' },
    global: { plugins: [router], components: { VBtn: VBtnStub, VTooltip: VTooltipStub } },
  })
  return { w: wrapper, router }
}

describe('the way back', () => {
  it('says where it goes and that it leaves the editor', async () => {
    const { w } = await mountButton(() => true)
    const button = w.find('button')
    expect(button.text()).toBe('Back to Analysis Results')
    expect(button.attributes('prepend-icon')).toBe('mdi-arrow-left')
    expect(button.classes()).toContain('test-back')
    expect(w.find('[data-tooltip]').attributes('data-tooltip')).toBe('Leave the editor')
  })

  it('takes one press for one step: a second press while the leave is under way does nothing', async () => {
    const go = vi.fn(() => true)
    const { w } = await mountButton(go)
    await w.find('button').trigger('click')
    await w.find('button').trigger('click')
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('takes a press again once a navigation has ended, or failed', async () => {
    const go = vi.fn(() => true)
    const { w, router } = await mountButton(go)
    await w.find('button').trigger('click')
    await router.push('/elsewhere')
    await flushPromises()
    await w.find('button').trigger('click')
    expect(go).toHaveBeenCalledTimes(2)
  })

  it('takes a press again when the press started no leave (a prompt asked first)', async () => {
    const go = vi.fn(() => false)
    const { w } = await mountButton(go)
    await w.find('button').trigger('click')
    await w.find('button').trigger('click')
    expect(go).toHaveBeenCalledTimes(2)
  })
})
