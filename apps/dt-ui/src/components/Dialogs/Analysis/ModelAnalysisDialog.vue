<script setup lang="ts">
  import { ref, watch } from 'vue'
  import AnalysisDialog from '@/components/Dialogs/Analysis/AnalysisDialog.vue'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import DialogBody from '@/components/Dialogs/General/DialogBody.vue'

  /** The model's analyses, on their own: ModelDialog loads the whole model, which a list of analyses does not need. */
  interface Props {
    show: boolean
    modelId: string
    modelName: string
  }

  const props = defineProps<Props>()
  const emits = defineEmits(['analysis:closed'])
  const showDialog = ref(props.show)

  watch(
    () => props.show,
    newVal => {
      showDialog.value = newVal
    }
  )
</script>

<template>
  <!-- eslint-disable vue/no-lone-template -->
  <!-- eslint-disable vue/attribute-hyphenation -->
  <v-dialog
    v-model="showDialog"
    attach="body"
    class="pa-0 ma-0"
    height="70vh"
    max-width="1100px"
    @click:outside="emits('analysis:closed')"
    @keydown.esc="emits('analysis:closed')"
  >
    <v-card class="d-flex flex-column fill-height pa-0 ma-0 rounded-lg overflow-hidden">
      <DialogBanner icon="mdi-creation" :title="`Analyses of ${modelName}`" @close="emits('analysis:closed')" />
      <DialogBody fill flush>
        <AnalysisDialog
          v-if="modelId"
          :model-id="modelId"
          @results:opened="emits('analysis:closed')"
        />
      </DialogBody>
    </v-card>
  </v-dialog>
</template>
