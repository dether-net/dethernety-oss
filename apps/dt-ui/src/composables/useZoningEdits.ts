import { computed, ref } from 'vue'
import type { Conduit, Plane, Zone } from '@dethernety/dt-core'
import type { CanvasNode as Node } from '@/utils/canvasModel'
import { resolveEffectiveZone, type EffectiveZone } from '@/utils/effectiveZone'
import { planesToRole, roleToPlanes, type Role } from '@/utils/zoneColor'
import { useFlowStore } from '@/stores/flowStore'

/** What is changed on one boundary and not saved. A null zone is a change too: it takes the parent's again. */
interface ZoningEdit {
  zone?: Zone | null
  role?: Role
}

/** A channel approved or taken away and not saved: as seen from the boundary it was edited on, which saves it. */
interface ChannelEdit {
  on: string
  conduit: Conduit
  removed: boolean
}

/** A channel is one, whichever of its two boundaries it is seen from: the one it starts at, and the other. */
const channelKey = (id: string, { peerId, direction }: Pick<Conduit, 'peerId' | 'direction'>) =>
  (direction === 'OUTBOUND' ? `${id}>${peerId}` : `${peerId}>${id}`)

/**
 * Unsaved zones, roles and channels of a model's boundaries. Zones are resolved over the edits, so a boundary that
 * inherits shows at once what its parent's edit gives it, and a channel's edit shows on both its boundaries. An edit back
 * to the saved value is no edit.
 */
export function useZoningEdits() {
  const flowStore = useFlowStore()
  const edits = ref<Map<string, ZoningEdit>>(new Map())
  const channelEdits = ref<Map<string, ChannelEdit>>(new Map())

  const savedZone = (id: string): Zone | null => (flowStore.boundaryById(id)?.data?.zone as Zone | null | undefined) ?? null
  const savedRole = (id: string): Role => planesToRole(flowStore.boundaryById(id)?.data?.planes as Plane[] | undefined)
  const savedConduits = (id: string): Conduit[] => (flowStore.boundaryById(id)?.data?.conduits as Conduit[] | undefined) ?? []

  const zoneOf = (id: string): Zone | null => {
    const edited = edits.value.get(id)?.zone
    return edited === undefined ? savedZone(id) : edited
  }
  const roleOf = (id: string): Role => edits.value.get(id)?.role ?? savedRole(id)

  /** The zone the boundary has with the edits, and where it comes from. */
  const effectiveZone = (id: string): EffectiveZone => resolveEffectiveZone(id, (at): Node | null => {
    const node = flowStore.boundaryById(at)
    if (!node) return null
    return edits.value.has(at) ? { ...node, data: { ...node.data, zone: zoneOf(at) } } as Node : node
  }, flowStore.defaultBoundaryId || '')

  const put = (id: string, change: ZoningEdit) => {
    const edit = { ...edits.value.get(id), ...change }
    if (edit.zone === savedZone(id)) delete edit.zone
    if (edit.role === savedRole(id)) delete edit.role
    const next = new Map(edits.value)
    if (Object.keys(edit).length > 0) next.set(id, edit)
    else next.delete(id)
    edits.value = next
  }
  const setZone = (ids: string[], zone: Zone | null) => ids.forEach(id => put(id, { zone }))
  const setRole = (id: string, role: Role) => put(id, { role })

  // THE CHANNELS.
  const seenFrom = (id: string, { on, conduit }: ChannelEdit): Conduit => {
    const { justification } = conduit
    if (id === on) return { ...conduit, justification }
    return {
      peerId: on,
      peerName: flowStore.boundaryById(on)?.data?.label as string | undefined,
      direction: conduit.direction === 'OUTBOUND' ? 'INBOUND' : 'OUTBOUND',
      justification,
    }
  }
  const savedWith = (id: string, changes: [string, ChannelEdit][]): Conduit[] => {
    const channels = new Map(savedConduits(id).map(conduit => [channelKey(id, conduit), conduit]))
    for (const [key, edit] of changes) {
      if (edit.removed) channels.delete(key)
      else channels.set(key, { ...channels.get(key), ...seenFrom(id, edit) })
    }
    return [...channels.values()]
  }
  /** The boundary's channels with the edits, made on it or on the other end. */
  const conduitsOf = (id: string): Conduit[] =>
    savedWith(id, [...channelEdits.value].filter(([, { on, conduit }]) => on === id || conduit.peerId === id))

  const addChannels = (id: string, conduits: Conduit[]) => {
    const next = new Map(channelEdits.value)
    for (const conduit of conduits) {
      const key = channelKey(id, conduit)
      const saved = savedConduits(id).find(other => channelKey(id, other) === key)
      if (saved && (saved.justification ?? '') === (conduit.justification ?? '')) next.delete(key)
      else next.set(key, { on: id, conduit, removed: false })
    }
    channelEdits.value = next
  }
  const removeChannel = (id: string, channel: Pick<Conduit, 'peerId' | 'direction'>) => {
    const key = channelKey(id, channel)
    const next = new Map(channelEdits.value)
    if (savedConduits(id).some(other => channelKey(id, other) === key)) next.set(key, { on: id, conduit: { ...channel }, removed: true })
    else next.delete(key)
    channelEdits.value = next
  }

  const touched = computed(() => new Set([
    ...edits.value.keys(),
    ...[...channelEdits.value.values()].flatMap(({ on, conduit }) => [on, conduit.peerId]),
  ]))
  const changed = (id: string) => touched.value.has(id)
  const count = computed(() => touched.value.size)
  const dirty = computed(() => count.value > 0)
  const revert = () => {
    edits.value = new Map()
    channelEdits.value = new Map()
  }

  const saving = ref(false)
  /** Saves each changed boundary, naming only what was changed on it. One that fails keeps its edit. */
  const save = async (): Promise<{ saved: number, failed: number }> => {
    const before = count.value
    saving.value = true
    try {
      for (const nodeId of new Set([...edits.value.keys(), ...[...channelEdits.value.values()].map(({ on }) => on)])) {
        const edit = edits.value.get(nodeId)
        const channels = [...channelEdits.value].filter(([, { on }]) => on === nodeId)
        const data = {
          ...(edit?.zone !== undefined && { zone: edit.zone }),
          ...(edit?.role !== undefined && { planes: roleToPlanes(edit.role) }),
          // Only the channels edited here, over what is saved by now: the other end's own save sends the others.
          ...(channels.length > 0 && { conduits: savedWith(nodeId, channels) }),
        }
        // It answers false for a failed save, and never rejects.
        if (await flowStore.updateNode({ nodeId, updates: { data } })) {
          const next = new Map(edits.value)
          next.delete(nodeId)
          edits.value = next
          const nextChannels = new Map(channelEdits.value)
          channels.forEach(([key]) => nextChannels.delete(key))
          channelEdits.value = nextChannels
        }
      }
    } finally {
      saving.value = false
    }
    return { saved: before - count.value, failed: count.value }
  }

  return {
    zoneOf, roleOf, effectiveZone, conduitsOf, setZone, setRole, addChannels, removeChannel,
    changed, count, dirty, revert, saving, save,
  }
}
