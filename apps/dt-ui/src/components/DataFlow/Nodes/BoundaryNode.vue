<script setup lang="ts">
  import { computed, toRefs, watch } from 'vue'
  import { NodeChangeset, NodeResizer, type OnResizeEnd, useInternalNode, useVueFlow } from '@xyflow/vue'
  import { useFlowStore } from '@/stores/flowStore'
  import UnclassifiedPill from '@/components/DataFlow/ClassPicker/UnclassifiedPill.vue'
  import { zonePill, ZONE_LABEL } from '@/utils/zoneColor'

  const props = defineProps({
    id: {
      type: String,
      required: true,
    },
    data: {
      type: Object,
      required: true,
    },
  })

  const flowStore = useFlowStore()
  const { data } = toRefs(props)
  const emit = defineEmits(['resize:start', 'resize:end'])

  // In whole pixels, as the canvas measures: a fractional minimum would never equal a measured size.
  const minWidth = computed(() => Math.ceil(data.value.minWidth || 100))
  const minHeight = computed(() => Math.ceil(data.value.minHeight || 100))

  // A boundary is drawn at least at its minimum size (what it holds, else 100 × 100): one measured smaller grows on the
  // canvas, and again whenever its minimum grows. The grown size lands in the store's node (as its width and height)
  // but is not saved; a resize is what saves a size.
  const { emits: flowEmits } = useVueFlow()
  const internalNode = useInternalNode(() => props.id)
  const measured = computed(() => {
    const { width, height } = internalNode.value?.measured ?? {}
    return width && height ? { width, height } : null
  })
  // The measured size itself is watched, not only whether there is one: a reload hands the canvas the boundary at its
  // saved size, smaller than it was drawn, and the boundary stays mounted through it, so only the new measurement says
  // it must grow again.
  watch([minWidth, minHeight, () => measured.value?.width, () => measured.value?.height], ([minW, minH]) => {
    const size = measured.value
    if (!size) return
    const width = Math.max(size.width, minW)
    const height = Math.max(size.height, minH)
    if (width === size.width && height === size.height) return
    flowEmits.nodesChange(new NodeChangeset([
      { id: props.id, type: 'dimensions', setAttributes: true, dimensions: { width, height } },
    ]))
  }, { flush: 'post', immediate: true })
  const unclassified = computed(
    () => !data.value.classId && !data.value.representedModelId,
  )

  // Zone diagram encoding (display only): effective zone → stripe + corner word pill.
  // `zonePill` returns null for the default fallback, so untouched boundaries stay clean.
  const effectiveZone = computed(() => flowStore.effectiveZone(props.id))
  const pill = computed(() => zonePill(effectiveZone.value))
  const pillTooltip = computed(() => {
    const ez = effectiveZone.value
    if (!pill.value) return ''
    const label = ZONE_LABEL[ez.zone]
    if (ez.source === 'inherited') {
      const fromName = (flowStore.boundaryById(ez.from || '') as any)?.data?.label || 'a parent boundary'
      return `${label} (inherited from ${fromName})`
    }
    return `${label} (declared)`
  })

  // The final size, and the position within the parent (it moves when resized from the top or the left). Once saved, the
  // editor is told, as the minimum size of the boundary this one is in may change (resize:end).
  const onResizeEnd = async ({ params }: OnResizeEnd) => {
    const saved = await flowStore.updateNode({
      nodeId: props.id,
      updates: {
        width: params.width,
        height: params.height,
        position: {
          x: params.x,
          y: params.y,
        },
      },
    })
    if (saved) emit('resize:end', props.id)
  }

  const onResizeStart = () => {
    emit('resize:start', props.id)
  }

</script>

<template>
  <div>
    <div
      v-if="pill"
      class="zone-stripe"
      :class="['bg-' + pill.color, { 'zone-inherited': pill.inherited }]"
    />
    <span class="top-right-text">
      {{ props.data.label || 'Boundary Node' }}
    </span>
    <NodeResizer
      :is-visible="flowStore.editMode"
      :line-style="{ border: '0px' }"
      :min-height="minHeight"
      :min-width="minWidth"
      @resize-end="onResizeEnd"
      @resize-start="onResizeStart"
    />
    <UnclassifiedPill :visible="unclassified" />
    <v-tooltip v-if="pill" location="top" :text="pillTooltip">
      <template #activator="{ props: tProps }">
        <v-chip
          v-bind="tProps"
          class="zone-pill"
          :class="{ 'zone-inherited': pill.inherited }"
          :color="pill.color"
          :aria-label="pillTooltip"
          size="x-small"
          label
          variant="flat"
        >
          {{ pill.word }}
        </v-chip>
      </template>
    </v-tooltip>
  </div>
</template>

<style scoped>
  .top-right-text {
    text-transform: uppercase;
    position: absolute;
    right: 0;
    top: 0;
  }
  /* Zone accent stripe on the boundary's left edge (declared = solid, inherited = dimmed). */
  .zone-stripe {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 4px;
    z-index: 0;
    pointer-events: none;
  }
  /* Corner zone word-pill — bottom-left, away from the top-right label and bottom-right UnclassifiedPill. */
  .zone-pill {
    position: absolute;
    bottom: 4px;
    left: 4px;
    z-index: 1;
    cursor: default;
  }
  /* Inherited: dimmed + italic (matches the "(inherited)" italic treatment; reinforces the
     declared-vs-inherited cue beyond opacity alone). Harmless on the text-less stripe. */
  .zone-inherited {
    opacity: 0.4;
    font-style: italic;
  }
</style>
