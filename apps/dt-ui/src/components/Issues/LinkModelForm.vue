<script setup lang="ts">
  /** Choose a model to link an issue to: every model it is not linked to yet, read when the form opens. */
  import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'
  import { useFolderStore } from '@/stores/folderStore'
  import { inOpenList } from '@/utils/focusable'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'

  const props = defineProps<{
    /** The models the issue is linked to already. */
    linkedIds: string[]
    busy: boolean
  }>()
  const emit = defineEmits<{ submit: [modelId: string]; cancel: [] }>()

  const folderStore = useFolderStore()
  const state = ref<'loading' | 'ready' | 'failed'>('loading')
  const models = shallowRef<{ id: string; name: string }[]>([])
  const chosen = ref<string | null>(null)
  const field = ref<{ focus: () => void } | null>(null)

  const items = computed(() =>
    models.value
      .filter((m) => !props.linkedIds.includes(m.id))
      .map((m) => ({ value: m.id, title: m.name || m.id }))
      .sort((a, b) => a.title.localeCompare(b.title)),
  )

  const load = async () => {
    state.value = 'loading'
    const index = await folderStore.fetchContentIndex()
    models.value = index?.models ?? []
    state.value = index ? 'ready' : 'failed'
    await nextTick()
    field.value?.focus()
  }
  onMounted(load)

  const submit = () => {
    if (chosen.value && !props.busy) emit('submit', chosen.value)
  }
  /** Esc with the list of models open closes that list, not the form. */
  const onEsc = (event: KeyboardEvent) => {
    if (!inOpenList(event)) emit('cancel')
  }
</script>

<template>
  <form class="link-model-form" @keydown.esc.stop="onEsc" @submit.prevent="submit">
    <p v-if="state === 'loading'" class="link-model-note" role="status">{{ ISSUE_COPY.loadingModels }}</p>
    <p v-else-if="state === 'failed'" class="link-model-failed" role="alert">
      {{ ISSUE_COPY.modelsFailed }}
      <v-btn class="text-none" color="secondary" size="small" type="button" variant="text" @click="load">{{ ISSUE_COPY.tryAgain }}</v-btn>
    </p>
    <p v-else-if="items.length === 0" class="link-model-note">{{ ISSUE_COPY.noModelsToLink }}</p>
    <v-autocomplete
      v-else
      ref="field"
      v-model="chosen"
      class="link-model-field"
      color="secondary"
      density="compact"
      hide-details
      :items="items"
      :label="ISSUE_COPY.linkModelField"
      variant="outlined"
    />
    <v-btn class="link-model-cancel" color="secondary" size="small" type="button" variant="text" @click="emit('cancel')">{{ ISSUE_COPY.cancel }}</v-btn>
    <v-btn
      v-if="state === 'ready' && items.length > 0"
      class="link-model-confirm"
      color="secondary"
      :disabled="!chosen"
      :loading="busy"
      size="small"
      type="submit"
      variant="flat"
    >{{ ISSUE_COPY.link }}</v-btn>
  </form>
</template>

<style scoped>
  .link-model-form {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .link-model-field {
    flex: 1 1 24ch;
  }
  .link-model-note,
  .link-model-failed {
    flex: 1 1 auto;
    margin: 0;
    font-size: 0.875rem;
  }
  .link-model-note {
    opacity: 0.7;
  }
</style>
