<script setup lang="ts">
  import type { GuideLayer, GuideStep } from '@/utils/guide'

  /** A field's guide in layers: the field's own text first, then each class's entry under its heading. */
  defineProps<{ layers: GuideLayer[] }>()

  /** A step's present fields, in order; a command and a file path read as code. */
  const partsOf = (step: GuideStep): { text: string, code: boolean }[] =>
    ([
      [step.instruction, false],
      [step.command, true],
      [step.file_path, true],
      [step.navigation, false],
      [step.expected_output, false],
    ] as const).flatMap(([text, code]) => (text ? [{ text, code }] : []))
</script>

<template>
  <div class="lv-fact-guide">
    <div v-for="layer in layers" :key="layer.key" class="lv-guide-layer" :data-guide-layer="layer.heading ? 'class' : 'own'">
      <h5 v-if="layer.heading" class="lv-guide-steps-type lv-guide-layer-heading">{{ layer.heading }}</h5>
      <p v-if="layer.intro" class="lv-guide-intro">{{ layer.intro }}</p>
      <template v-if="layer.impact">
        <h5 class="lv-guide-steps-type lv-guide-impact-heading">Security impact</h5>
        <p class="lv-guide-impact">{{ layer.impact }}</p>
      </template>
      <div v-for="group in layer.steps" :key="group.type" class="lv-guide-steps">
        <h5 class="lv-guide-steps-type">{{ group.type }}</h5>
        <ul>
          <!-- The space between two fields is an expression: a whitespace-only text at the end of an element is dropped. -->
          <li v-for="(step, i) in group.items" :key="i">
            <template v-for="(part, j) in partsOf(step)" :key="j">{{ j > 0 ? ' ' : '' }}<span :class="{ 'lv-code-text': part.code }">{{ part.text }}</span></template>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
  .lv-guide-steps-type {
    margin: 8px 0 4px;
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
  }
  /* As in the holding pane: the light theme declares no tertiary, so its headings take the on-surface colour. */
  .v-theme--light .lv-guide-steps-type {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  /* A class's layer, set apart from the text above it by a thin rule. */
  .lv-guide-layer + .lv-guide-layer {
    margin-top: 10px;
    padding-top: 8px;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .lv-guide-intro,
  .lv-guide-impact {
    margin: 0 0 6px;
  }
  .lv-guide-steps ul {
    margin: 0;
    padding-left: 18px;
  }
  .lv-code-text {
    font-family: 'JetBrains Mono', monospace;
    overflow-wrap: anywhere;
  }
</style>
