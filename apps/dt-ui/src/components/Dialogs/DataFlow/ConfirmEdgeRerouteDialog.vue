<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogFoot from '@/components/Dialogs/General/DialogFoot.vue'

  const emits = defineEmits(['confirm', 'cancel'])

  interface Props {
    show: boolean
    edgeLabel?: string
    oldSourceName: string
    oldTargetName: string
    newSourceName: string
    newTargetName: string
  }
  const props = defineProps<Props>()

  const showDialog = ref(props.show)
  watch(() => props.show, (v) => { showDialog.value = v })

  const sourceChanged = computed(() => props.oldSourceName !== props.newSourceName)
  const targetChanged = computed(() => props.oldTargetName !== props.newTargetName)

  const onCancel = () => emits('cancel')
  const onConfirm = () => emits('confirm')
</script>

<template>
  <div class="confirm-dialog-host">
    <v-dialog
      v-model="showDialog"
      max-width="520"
      persistent
      @keydown.esc="onCancel"
    >
      <v-card class="pa-0 ma-0 rounded-lg overflow-hidden">
        <DialogBanner
          close-label="Cancel"
          icon="mdi-vector-polyline-edit"
          :title="edgeLabel ? `Reroute the flow: ${edgeLabel}` : 'Reroute the flow'"
          @close="onCancel"
        />
        <v-card-text class="px-4 py-3 text-body-large">
          <v-container class="pa-0">
            <v-row density="compact">
              <v-col class="text-medium-emphasis" cols="2">Source:</v-col>
              <v-col cols="10">
                <template v-if="sourceChanged">
                  {{ oldSourceName }} <v-icon size="x-small">mdi-arrow-right</v-icon> <strong>{{ newSourceName }}</strong>
                </template>
                <template v-else>
                  {{ oldSourceName }} <span class="text-medium-emphasis ml-2">(unchanged)</span>
                </template>
              </v-col>
            </v-row>
            <v-row density="compact">
              <v-col class="text-medium-emphasis" cols="2">Target:</v-col>
              <v-col cols="10">
                <template v-if="targetChanged">
                  {{ oldTargetName }} <v-icon size="x-small">mdi-arrow-right</v-icon> <strong>{{ newTargetName }}</strong>
                </template>
                <template v-else>
                  {{ oldTargetName }} <span class="text-medium-emphasis ml-2">(unchanged)</span>
                </template>
              </v-col>
            </v-row>
          </v-container>
          <p class="mt-3 mb-0 text-body-medium text-medium-emphasis">
            The flow&rsquo;s class, data items, and controls will be preserved.
            Threats and exposures will be recomputed on the next analysis run.
          </p>
        </v-card-text>
        <DialogFoot main-label="Reroute" @cancel="onCancel" @main="onConfirm" />
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
  /* The dialog opens over the page (its content is teleported): where it is mounted, its root takes no room. */
  .confirm-dialog-host {
    display: contents;
  }
</style>
