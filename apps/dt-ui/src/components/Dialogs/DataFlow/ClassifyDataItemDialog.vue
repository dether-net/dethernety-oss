<script setup lang="ts">
  /**
   * ClassifyDataItemDialog — the host's classification dialog for one data item, mounted once in
   * `layouts/default.vue` and opened from anywhere through `classifyDataItemStore` (modules reach it as
   * `useHostContext().services.classifyDataItem`). It shows the platform's own class picker, with its similarity
   * search over the item's name and description, and binds the class the person picks.
   *
   * A bind clears the item's attributes, so it asks first, as the Data dialog does, unless the item is known to have no
   * class. While a bind is in flight the dialog is persistent and the picker disabled; a close or a route change then
   * waits for it (see the store).
   */
  import { computed, nextTick, ref, useId, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import ClassPicker from '@/components/DataFlow/ClassPicker/ClassPicker.vue'
  import ConfirmClassOrModelChangeDialog from '@/components/Dialogs/DataFlow/ConfirmClassOrModelChangeDialog.vue'
  import { useFlowStore } from '@/stores/flowStore'
  import { useClassifyDataItemStore } from '@/stores/classifyDataItemStore'

  const SAVING = 'This item is being saved. Try again in a moment.'
  const FAILED = 'The class could not be set. Try again, or close.'

  const store = useClassifyDataItemStore()
  const flowStore = useFlowStore()
  const route = useRoute()
  const titleId = useId()

  // The class the picker shows and its name once bound here, the class waiting for the person's confirmation, and the
  // line under the picker.
  const pickerValue = ref<string | null>(null)
  const boundName = ref<string | null>(null)
  const pendingClassId = ref<string | null>(null)
  const message = ref<{ text: string, error: boolean } | null>(null)
  const currentClassName = computed(() => boundName.value ?? store.target?.currentClassName ?? null)

  // Each open starts clean.
  watch(() => store.target?.token, () => {
    pickerValue.value = store.target?.currentClassId ?? null
    boundName.value = null
    pendingClassId.value = null
    message.value = null
  }, { immediate: true })

  // Another page: the dialog belongs to the one it was opened from.
  watch(() => route.path, () => store.closeAll())

  const title = computed(() => `Classify ${store.target?.name || 'data item'}`)

  const requestClose = () => {
    if (store.target) store.close(store.target.token)
  }

  const bind = async (classId: string) => {
    const target = store.target
    if (!target) return
    if (flowStore.isOperationLoading(`updateDataItem-${target.dataItemId}`)) {
      message.value = { text: SAVING, error: false }
      return
    }
    if (!store.beginWrite(target.token)) return
    message.value = null
    let bound = false
    try {
      bound = await flowStore.updateDataItem({ dataItemId: target.dataItemId, classId })
    } catch {
      bound = false
    }
    if (!bound) {
      message.value = { text: FAILED, error: true }
      store.endWrite(target.token, null)
      return
    }
    let className = ''
    try {
      className = (await flowStore.getDataClass({ dataClassId: classId }))?.name ?? ''
    } catch {
      className = ''
    }
    // The class and its name shown together before the dialog closes: never the new class beside the old name, which
    // reads as retired, and the picker's recent classes record the pick under its own name.
    boundName.value = className
    pickerValue.value = classId
    await nextTick()
    store.endWrite(target.token, { dataItemId: target.dataItemId, classId, className })
  }

  const onCommitRequest = ({ classId }: { classId: string }) => {
    const target = store.target
    if (!target || store.writing || classId === target.currentClassId) return
    // Only an item known to have no class has nothing to lose.
    if (target.known && target.currentClassId === null) {
      void bind(classId)
      return
    }
    pendingClassId.value = classId
  }

  const onConfirm = () => {
    const classId = pendingClassId.value
    pendingClassId.value = null
    if (classId) void bind(classId)
  }
</script>

<template>
  <v-dialog
    :aria-labelledby="titleId"
    max-width="560"
    :model-value="store.show"
    :persistent="store.writing"
    @keydown.esc="requestClose"
    @update:model-value="(open: boolean) => { if (!open) requestClose() }"
  >
    <v-card class="pa-0 ma-0 rounded-lg">
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 d-flex flex-row align-center" color="primary">
          <v-icon class="mr-2" color="tertiary" icon="mdi-shape-outline" size="small" />
          <span :id="titleId" class="classify-title text-body-large">{{ title }}</span>
        </v-sheet>
      </v-card-title>
      <v-card-text class="pa-0 px-5 pt-5 ma-2">
        <ClassPicker
          v-if="store.target"
          class-label="DATA"
          :current-class-name="currentClassName"
          :disabled="store.writing"
          :element-description="store.target.description"
          :element-name="store.target.name"
          label="Class"
          :model-id="store.target.modelId"
          :model-value="pickerValue"
          @commit-request="onCommitRequest"
        />
        <p
          v-if="message"
          aria-live="polite"
          :class="['classify-message', 'text-body-medium', 'mt-3', 'mb-0', message.error ? 'text-error' : 'text-medium-emphasis']"
        >{{ message.text }}</p>
      </v-card-text>
      <v-card-actions class="py-4 px-6 justify-end">
        <v-btn class="classify-cancel" color="secondary" :disabled="store.writing" variant="text" @click="requestClose">Cancel</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
  <!-- Its own dialog is an overlay; the host element it wraps it in is hidden, so it adds no box to the app's layout. -->
  <ConfirmClassOrModelChangeDialog
    v-if="pendingClassId !== null"
    class="d-none"
    mode="change"
    :show="true"
    @cancel="pendingClassId = null"
    @commit-and-change="onConfirm"
  />
</template>
