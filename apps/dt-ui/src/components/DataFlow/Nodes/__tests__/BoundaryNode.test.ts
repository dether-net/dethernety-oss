// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import type { NodeChangeset } from '@xyflow/vue'
import type { EffectiveZone } from '@/utils/effectiveZone'

// The canvas around the node: the size it measured, and where the node reports a change of size.
const flow = vi.hoisted(() => ({
  nodesChange: vi.fn(),
  // The store's save of a resize: whether it was saved.
  updateNode: vi.fn(),
  measured: { value: undefined } as { value: { width: number, height: number } | undefined },
}))
vi.mock('@xyflow/vue', async importOriginal => {
  const { computed, ref } = await import('vue')
  flow.measured = ref(undefined)
  return {
    ...await importOriginal<typeof import('@xyflow/vue')>(),
    useVueFlow: () => ({ emits: { nodesChange: flow.nodesChange } }),
    useInternalNode: () => computed(() => (flow.measured.value ? { measured: flow.measured.value } : undefined)),
  }
})

// The component now reads flowStore.effectiveZone(id) (+ boundaryById for the tooltip name);
// the mock supplies both. Default per-test: a 'default' source → zonePill() returns null → no pill.
let effectiveZoneResult: EffectiveZone = { zone: 'INTERNAL', source: 'default' }

vi.mock('@/stores/flowStore', () => ({
  useFlowStore: () => ({
    editMode: false,
    effectiveZone: () => effectiveZoneResult,
    boundaryById: () => ({ data: { label: 'Datacenter' } }),
    updateNode: flow.updateNode,
  }),
}))

import BoundaryNode from '../BoundaryNode.vue'

// Each case's node is taken down after it, so only the case's own node sees the size it sets.
enableAutoUnmount(afterEach)

const stubs = {
  NodeResizer: { name: 'NodeResizer', emits: ['resize-start', 'resize-end'], template: '<div class="node-resizer-stub" />' },
  UnclassifiedPill: {
    template: '<span v-if="visible" class="unclassified-pill-stub" />',
    props: ['visible'],
  },
  // Render the tooltip's activator slot and surface the chip content for assertions.
  'v-tooltip': { template: '<div class="zone-tooltip-stub"><slot name="activator" :props="{}" /></div>' },
  'v-chip': { template: '<span class="zone-pill-stub" :class="$attrs.class"><slot /></span>', inheritAttrs: false },
}

const baseData = { label: 'Network Boundary', minWidth: 100, minHeight: 100 }

beforeEach(() => {
  effectiveZoneResult = { zone: 'INTERNAL', source: 'default' }
})

describe('BoundaryNode — unclassified pill visibility', () => {
  it('shows pill when classId and representedModelId are both null', () => {
    const wrapper = mount(BoundaryNode, {
      props: { id: 'b-1', data: { ...baseData, classId: null, representedModelId: null } },
      global: { stubs },
    })
    expect(wrapper.find('.unclassified-pill-stub').exists()).toBe(true)
  })

  it('hides pill when classId is set', () => {
    const wrapper = mount(BoundaryNode, {
      props: { id: 'b-1', data: { ...baseData, classId: 'cls-1', representedModelId: null } },
      global: { stubs },
    })
    expect(wrapper.find('.unclassified-pill-stub').exists()).toBe(false)
  })

  it('hides pill when representedModelId is set (boundary represents a model)', () => {
    const wrapper = mount(BoundaryNode, {
      props: { id: 'b-1', data: { ...baseData, classId: null, representedModelId: 'mdl-1' } },
      global: { stubs },
    })
    expect(wrapper.find('.unclassified-pill-stub').exists()).toBe(false)
  })

  it('hides pill when both classId and representedModelId are set', () => {
    const wrapper = mount(BoundaryNode, {
      props: { id: 'b-1', data: { ...baseData, classId: 'cls-1', representedModelId: 'mdl-1' } },
      global: { stubs },
    })
    expect(wrapper.find('.unclassified-pill-stub').exists()).toBe(false)
  })
})

describe('BoundaryNode — zone pill', () => {
  it('renders no zone pill or stripe for a default (undeclared) zone', () => {
    effectiveZoneResult = { zone: 'INTERNAL', source: 'default' }
    const wrapper = mount(BoundaryNode, {
      props: { id: 'b-1', data: { ...baseData } },
      global: { stubs },
    })
    expect(wrapper.find('.zone-pill-stub').exists()).toBe(false)
    expect(wrapper.find('.zone-stripe').exists()).toBe(false)
  })

  it('renders a solid word pill + stripe for a declared zone', () => {
    effectiveZoneResult = { zone: 'PUBLIC', source: 'declared' }
    const wrapper = mount(BoundaryNode, {
      props: { id: 'b-1', data: { ...baseData } },
      global: { stubs },
    })
    expect(wrapper.find('.zone-pill-stub').text()).toBe('Public')
    const stripe = wrapper.find('.zone-stripe')
    expect(stripe.exists()).toBe(true)
    expect(stripe.classes()).toContain('bg-deep-purple-lighten-1')
    expect(stripe.classes()).not.toContain('zone-inherited')
  })

  it('dims the pill + stripe for an inherited zone', () => {
    effectiveZoneResult = { zone: 'EXPOSED', source: 'inherited', from: 'p1' }
    const wrapper = mount(BoundaryNode, {
      props: { id: 'b-1', data: { ...baseData } },
      global: { stubs },
    })
    expect(wrapper.find('.zone-pill-stub').text()).toBe('DMZ')
    expect(wrapper.find('.zone-pill-stub').classes()).toContain('zone-inherited')
    expect(wrapper.find('.zone-stripe').classes()).toContain('zone-inherited')
  })
})

describe('BoundaryNode — minimum size', () => {
  beforeEach(() => {
    flow.nodesChange.mockClear()
    flow.measured.value = undefined
  })
  const reported = () => flow.nodesChange.mock.calls.map(([changes]) => (changes as NodeChangeset).toArray())

  it('grows a boundary measured smaller than its minimum, on the canvas', async () => {
    flow.measured.value = { width: 90, height: 80 }
    mount(BoundaryNode, { props: { id: 'b-1', data: { label: 'B' } }, global: { stubs } })
    await nextTick()
    expect(reported()).toEqual([
      [{ id: 'b-1', type: 'dimensions', setAttributes: true, dimensions: { width: 100, height: 100 } }],
    ])
  })

  it('grows only the side under its minimum, once the boundary is measured', async () => {
    mount(BoundaryNode, { props: { id: 'b-1', data: { label: 'B', minWidth: 240, minHeight: 100 } }, global: { stubs } })
    await nextTick()
    expect(flow.nodesChange).not.toHaveBeenCalled()
    flow.measured.value = { width: 200, height: 150 }
    await nextTick()
    expect(reported()).toEqual([
      [{ id: 'b-1', type: 'dimensions', setAttributes: true, dimensions: { width: 240, height: 150 } }],
    ])
  })

  it('grows again when it is measured smaller than its minimum after it was grown, as after a reload', async () => {
    flow.measured.value = { width: 300, height: 200 }
    mount(BoundaryNode, { props: { id: 'b-1', data: { label: 'B', minWidth: 300, minHeight: 120 } }, global: { stubs } })
    await nextTick()
    expect(flow.nodesChange).not.toHaveBeenCalled()
    // The reload's copy is drawn at its saved size, and measured so.
    flow.measured.value = { width: 250, height: 200 }
    await nextTick()
    expect(reported()).toEqual([
      [{ id: 'b-1', type: 'dimensions', setAttributes: true, dimensions: { width: 300, height: 200 } }],
    ])
  })

  it('leaves a boundary at or above its minimum as it is', async () => {
    flow.measured.value = { width: 300, height: 200 }
    mount(BoundaryNode, { props: { id: 'b-1', data: { label: 'B', minWidth: 300, minHeight: 120 } }, global: { stubs } })
    await nextTick()
    expect(flow.nodesChange).not.toHaveBeenCalled()
  })
})

describe('BoundaryNode — a resize', () => {
  const resized = { params: { width: 320, height: 240, x: 10, y: 20 } }
  const resize = async (saved: boolean) => {
    flow.updateNode.mockReset().mockResolvedValue(saved)
    const wrapper = mount(BoundaryNode, { props: { id: 'b-1', data: { label: 'B' } }, global: { stubs } })
    wrapper.findComponent({ name: 'NodeResizer' }).vm.$emit('resize-end', resized)
    await flushPromises()
    return wrapper
  }

  it('saves the final size and place, then tells the editor', async () => {
    const wrapper = await resize(true)
    expect(flow.updateNode).toHaveBeenCalledWith({
      nodeId: 'b-1', updates: { width: 320, height: 240, position: { x: 10, y: 20 } },
    })
    expect(wrapper.emitted('resize:end')).toEqual([['b-1']])
  })

  it('tells the editor nothing when the resize is not saved', async () => {
    const wrapper = await resize(false)
    expect(wrapper.emitted('resize:end')).toBeUndefined()
  })
})
