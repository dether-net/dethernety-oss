<script setup lang="ts">
  // The "(N)" on the Data tab label: ticked items with a link field not recorded or incomplete. Not interactive, like
  // the stale badge on the Exposures tab; the button in the Data tab is the way in.
  interface Props {
    count: number
  }
  const props = defineProps<Props>()
</script>

<template>
  <span
    v-if="props.count > 0"
    :aria-label="`${props.count} not recorded`"
    class="link-gap-count text-warning ml-1"
    role="img"
  ><v-icon aria-hidden="true" icon="mdi-circle-outline" size="x-small" />({{ props.count }})</span>
</template>
