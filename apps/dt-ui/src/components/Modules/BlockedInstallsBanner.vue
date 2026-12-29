<script setup lang="ts">
  import { computed } from 'vue'
  import type { Module } from '@dethernety/dt-core'

  const props = defineProps<{ modules: Module[] }>()
  const emit = defineEmits<{ 'review-conflicts': [module: Module] }>()

  const blockedModules = computed(() =>
    props.modules.filter((m) => (m.rebindConflicts?.length ?? 0) > 0)
  )

  const totalBlockedClasses = computed(() =>
    blockedModules.value.reduce(
      (sum, m) => sum + (m.rebindConflicts?.length ?? 0),
      0
    )
  )
</script>

<template>
  <v-alert
    v-if="blockedModules.length > 0"
    density="compact"
    icon="mdi-alert"
    type="warning"
    variant="tonal"
  >
    <p class="font-weight-medium mb-1">
      {{ totalBlockedClasses }} {{ totalBlockedClasses === 1 ? 'class has' : 'classes have' }} another id in the
      database than in {{ blockedModules.length === 1 ? 'the module' : `${blockedModules.length} modules` }}
    </p>
    <p class="text-body-medium mb-2">
      When the module was installed, such a class was left as it was. Review the ids to update it.
    </p>
    <div class="d-flex flex-wrap ga-2">
      <v-btn
        v-for="m in blockedModules"
        :key="m.id"
        color="secondary"
        size="small"
        variant="outlined"
        @click="emit('review-conflicts', m)"
      >
        Review {{ m.name }} ({{ m.rebindConflicts?.length ?? 0 }})
      </v-btn>
    </div>
  </v-alert>
</template>
