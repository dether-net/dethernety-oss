<script setup lang="ts">
  import type { GuideStep } from '@/utils/guide'

  /** One how-to step of a class guide: its fields that have text, each under its name. */
  defineProps<{ step: GuideStep }>()
</script>

<template>
  <v-sheet class="text-body-small elevation-0">
    <div v-if="step.instruction">
      <span class="text-body-small"><strong>Instruction:</strong></span><br>
      <span class="text-body-small">{{ step.instruction }}</span><br><br>
    </div>
    <div v-if="step.command">
      <span class="text-body-small"><strong>Command:</strong></span><br>
      <span class="text-body-small text-code">{{ step.command }}</span><br><br>
    </div>
    <div v-if="step.file_path">
      <span class="text-body-small"><strong>File Path:</strong></span><br>
      <span class="text-body-small">{{ step.file_path }}</span><br><br>
    </div>
    <div v-if="step.navigation">
      <span class="text-body-small"><strong>Navigation:</strong></span><br>
      <span class="text-body-small">{{ step.navigation }}</span><br><br>
    </div>
    <div v-if="step.expected_output">
      <span class="text-body-small"><strong>Expected Output:</strong></span><br>
      <span class="text-body-small">{{ step.expected_output }}</span><br>
    </div>
  </v-sheet>
</template>

<style scoped>
  .text-code {
    overflow-wrap: anywhere;
  }
</style>
