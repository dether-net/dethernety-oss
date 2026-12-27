<script setup lang="ts">
  // A tab of a dialog that picks MITRE entries of one kind for a finding: the picker, and above it a button that looks for
  // entries like the finding's description. A host that shows the selection itself, in the slot, turns the chips off.
  import { computed, ref } from 'vue'
  import type { MitreKind } from '@dethernety/dt-core'
  import TechniquePicker from './TechniquePicker.vue'

  const props = withDefaults(defineProps<{ kind: MitreKind, modelId?: string, description?: string, chips?: boolean }>(), { chips: true })
  const selected = defineModel<string[]>({ required: true })

  const picker = ref<InstanceType<typeof TechniquePicker> | null>(null)
  // The description alone: a name typed by hand weighs too much in the similarity search, and hides good matches.
  const query = computed(() => (props.description ?? '').replace(/\s+/g, ' ').trim())
  const canSuggest = computed(() => query.value.length >= 20)
  const suggesting = ref(false)
  const suggest = async () => {
    suggesting.value = true
    try {
      await picker.value?.seedSearch(query.value)
    } finally {
      suggesting.value = false
    }
  }
</script>

<template>
  <v-container class="technique-tab">
    <div class="d-flex justify-end mb-1">
      <v-tooltip :disabled="canSuggest" location="top" text="Add a description (20+ characters) to suggest matches">
        <template #activator="{ props: tipProps }">
          <span v-bind="tipProps">
            <v-btn
              :disabled="!canSuggest"
              :loading="suggesting"
              prepend-icon="mdi-creation"
              size="small"
              variant="text"
              @click="suggest"
            >Suggest matches</v-btn>
          </span>
        </template>
      </v-tooltip>
    </div>
    <TechniquePicker ref="picker" v-model="selected" :chips="chips" :kind="kind" :model-id="modelId" />
    <slot />
  </v-container>
</template>

<style scoped>
  .technique-tab {
    height: 30vh;
    min-height: 300px;
    overflow-y: auto;
  }
</style>
