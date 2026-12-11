// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createWebHistory, RouterView, type Router } from 'vue-router'
import {
  m, example, LEVEL, link, node, dialogStubs, datePlugin, type, button,
} from '@/components/DataFlow/__tests__/linkValuesHarness'

/**
 * Leaving the editor with unsaved link values: the editor's one route guard asks the open link view first, and
 * clears the model only once the leave goes ahead. Over a real router, with the expanded view of one holder open in
 * the editor's route.
 */

vi.mock('@dethernety/dt-core', async () => (await import('@/components/DataFlow/__tests__/linkValuesHarness')).dtCoreMock())
// The holdings views hold the item's Data dialog, whose forms these cases never render.
vi.mock('@jsonforms/vue-vuetify', () => ({ extendedVuetifyRenderers: [], ControlWrapper: {}, useVuetifyControl: () => ({}) }))
vi.mock('@/plugins/apolloClient', () => ({ default: {} }))

import { leaveTo, useLinkLeaveGuard } from '../useLinkLeaveGuard'
import LinkValuesDialog from '@/components/Dialogs/DataFlow/LinkValuesDialog.vue'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore } from '@/stores/linkValuesStore'

let flow: ReturnType<typeof useFlowStore>
let router: Router
let wrapper: VueWrapper<any> | null = null
const reset = vi.fn()
const showDialog = ref(true)
/** The way back a deep link gave the expanded view, if any. */
const back = ref<{ to: { name: string, query: Record<string, string> }, path: string, title: string } | undefined>(undefined)

/** The editor's route: the guard, and the expanded view while it is shown. */
const Editor = defineComponent({
  setup() {
    useLinkLeaveGuard(() => {
      reset()
      flow.resetStore()
    })
    return () => (showDialog.value
      ? h(LinkValuesDialog, { holder: flow.nodes[0], opener: 'expand', back: back.value, onClose: () => { showDialog.value = false } })
      : h('p', 'editor'))
  },
})

beforeEach(async () => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  reset.mockReset()
  showDialog.value = true
  back.value = undefined
  m.getLinkFieldContributions.mockResolvedValue([{ prefix: 'example', contribution: example }])
  m.getLinkValues.mockResolvedValue([link('P1', 'd1', {})])
  m.setLinkValues.mockResolvedValue({ written: 1, refused: [], unsent: [] })
  flow = useFlowStore()
  flow.$patch({
    modelId: 'M1',
    defaultBoundaryId: 'B0',
    defaultBoundary: node('B0', 'BOUNDARY', 'Root') as any,
    dataItems: [{ id: 'd1', name: 'Card' }] as any,
    nodes: [node('P1', 'PROCESS', 'Payments', ['d1'])] as any,
  })
  await useLinkValuesStore().ensure('M1')
  router = createRouter({
    history: createWebHistory(),
    routes: [
      { path: '/dataflow', name: 'dataflow', component: Editor },
      { path: '/browser', name: 'browser', component: { render: () => h('p', 'browser') } },
      { path: '/elsewhere', name: 'elsewhere', component: { render: () => h('p', 'elsewhere') } },
    ],
  })
  await router.push('/browser')
  await router.push('/dataflow?id=M1')
  wrapper = mount({ render: () => h(RouterView) }, {
    global: { plugins: [router, datePlugin], components: dialogStubs },
    attachTo: document.body,
  })
  await flushPromises()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const w = () => wrapper!
const prompted = () => w().text().includes('Unsaved changes to holding details')
const dirty = async () => {
  await type(w(), LEVEL, 'high')
  await flushPromises()
}

describe('leaving the editor', () => {
  it('leaves at once when nothing is unsaved, and clears the model', async () => {
    await router.push('/browser')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/browser')
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('keeps the model when a later guard cancels a leave the link views let through', async () => {
    router.beforeEach(to => (to.path === '/elsewhere' ? false : undefined))
    await router.push('/elsewhere')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/dataflow')
    expect(reset).not.toHaveBeenCalled()
    expect(flow.nodes.length).toBe(1)
  })

  it('keeps the model through a leave that threw, and through the next navigation inside the editor', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    router.beforeEach(to => {
      if (to.path === '/elsewhere') throw new Error('a guard failed')
    })
    await router.push('/elsewhere').catch(() => {})
    await flushPromises()
    await router.push('/dataflow?id=M1&element=P1')
    await flushPromises()
    expect(router.currentRoute.value.query.element).toBe('P1')
    expect(reset).not.toHaveBeenCalled()
    expect(flow.nodes.length).toBe(1)
  })

  it('asks first while dirty; Keep editing stays, and the model is still loaded', async () => {
    await dirty()
    await router.push('/browser')
    await flushPromises()
    expect(prompted()).toBe(true)
    expect(router.currentRoute.value.path).toBe('/dataflow')
    await button(w(), 'Keep Editing')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/dataflow')
    expect(reset).not.toHaveBeenCalled()
    expect(flow.nodes.length).toBe(1)
  })

  it('leaves after Discard, and clears the model once', async () => {
    await dirty()
    await router.push('/elsewhere')
    await flushPromises()
    await button(w(), 'Discard')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/elsewhere')
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('leaves after a save that wrote every link, and stays after a refusal', async () => {
    await dirty()
    m.setLinkValues.mockResolvedValueOnce({ written: 0, refused: [{ index: 0, holderId: 'P1', dataItemId: 'd1', code: 'INVALID_VALUE', keys: [LEVEL] }], unsent: [] })
    await router.push('/elsewhere')
    await flushPromises()
    await button(w(), 'Save & Close')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/dataflow')
    expect(reset).not.toHaveBeenCalled()
    await router.push('/elsewhere')
    await flushPromises()
    await button(w(), 'Save & Close')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/elsewhere')
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('goes back, not forward, when the leave was a Back', async () => {
    await dirty()
    const back = vi.spyOn(router, 'back')
    const push = vi.spyOn(router, 'push')
    router.back()
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve, 0))
    await flushPromises()
    expect(prompted()).toBe(true)
    back.mockClear()
    await button(w(), 'Discard')!.trigger('click')
    await flushPromises()
    await new Promise(resolve => setTimeout(resolve, 0))
    await flushPromises()
    expect(back).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/browser')
  })

  it('asks first when only the model id in the query changes, and not for another query change', async () => {
    await dirty()
    await router.push('/dataflow?id=M1&element=P1')
    await flushPromises()
    expect(prompted()).toBe(false)
    expect(router.currentRoute.value.query.element).toBe('P1')
    await router.push('/dataflow?id=M2')
    await flushPromises()
    expect(prompted()).toBe(true)
    expect(router.currentRoute.value.query.id).toBe('M1')
  })

  it('takes new link parameters in a query change that keeps the model, without asking', async () => {
    await dirty()
    await router.push('/dataflow?id=M1&element=P1&tab=data&dataItem=d1&linkItem=d1&back=%2Fbrowser')
    await flushPromises()
    expect(prompted()).toBe(false)
    expect(router.currentRoute.value.query.linkItem).toBe('d1')
    expect(reset).not.toHaveBeenCalled()
  })

  it('no longer asks a view that has closed', async () => {
    await dirty()
    showDialog.value = false
    await flushPromises()
    await router.push('/browser')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/browser')
    expect(reset).toHaveBeenCalledTimes(1)
  })
})

const settle = async () => {
  await flushPromises()
  await new Promise(resolve => setTimeout(resolve, 0))
  await flushPromises()
}
const toBrowser = { to: { name: 'browser', query: {} }, path: '/browser', title: 'Browser' }

describe('leaveTo: a way back', () => {
  it('goes back through history when the page before is the way back, its hash aside', async () => {
    // Away from the editor and on, so the page before is the way back with a hash.
    await router.push('/browser#list')
    await router.push('/elsewhere')
    await settle()
    const backSpy = vi.spyOn(router, 'back')
    const push = vi.spyOn(router, 'push')
    leaveTo(router, toBrowser)
    await settle()
    expect(backSpy).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/browser')
  })

  it('pushes the way back when the page before is another', async () => {
    const backSpy = vi.spyOn(router, 'back')
    leaveTo(router, { to: { name: 'elsewhere', query: { a: '1' } }, path: '/elsewhere?a=1', title: 'Elsewhere' })
    await settle()
    expect(backSpy).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/elsewhere?a=1')
  })
})

describe('the expanded view’s Back', () => {
  const backButton = () => w().find('.lv-back')

  it('leaves at once when nothing is unsaved, and clears the model once', async () => {
    back.value = toBrowser
    await flushPromises()
    await backButton().trigger('click')
    await settle()
    expect(router.currentRoute.value.path).toBe('/browser')
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('asks once while dirty, and the leave that follows Discard clears the model once', async () => {
    back.value = toBrowser
    await dirty()
    await backButton().trigger('click')
    await settle()
    expect(prompted()).toBe(true)
    await button(w(), 'Discard')!.trigger('click')
    await settle()
    expect(router.currentRoute.value.path).toBe('/browser')
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
