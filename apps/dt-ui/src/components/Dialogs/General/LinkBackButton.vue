<script setup lang="ts">
  // The way back to the page a link came from, in the editor's views and in its snackbar. One press is one step: while
  // the leave a press started is under way, another press does nothing, so a double click never goes back twice. The
  // router's next navigation, or a navigation error, ends that; so does a press that started no leave (`go` returned
  // anything but true, as when a prompt asks first).
  import { onBeforeUnmount, ref } from 'vue'
  import { useRouter } from 'vue-router'
  import type { BackLink } from '@/utils/editorLink'

  defineOptions({ inheritAttrs: false })
  const props = defineProps<{
    back: BackLink
    /** Starts the way back; true when it started a leave. */
    go: () => unknown
  }>()

  const router = useRouter()
  const leaving = ref(false)
  const removers = [router.afterEach(() => { leaving.value = false }), router.onError(() => { leaving.value = false })]
  onBeforeUnmount(() => removers.forEach(remove => remove()))

  const press = () => {
    if (leaving.value) return
    leaving.value = true
    if (props.go() !== true) leaving.value = false
  }
</script>

<template>
  <v-tooltip location="bottom" text="Leave the editor">
    <template #activator="{ props: tip }">
      <v-btn
        v-bind="{ ...tip, ...$attrs }"
        prepend-icon="mdi-arrow-left"
        variant="text"
        @click="press"
      >Back to {{ back.title }}</v-btn>
    </template>
  </v-tooltip>
</template>
