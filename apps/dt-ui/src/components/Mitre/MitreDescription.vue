<script setup lang="ts">
  // A MITRE description with its paragraphs and lists.
  import { mitreBlocks } from '@/utils/mitreText'

  defineProps<{ text?: string | null }>()
</script>

<template>
  <div class="mitre-description">
    <template v-for="(block, i) in mitreBlocks(text)" :key="i">
      <ul v-if="Array.isArray(block)"><li v-for="(item, j) in block" :key="j">{{ item }}</li></ul>
      <p v-else>{{ block }}</p>
    </template>
  </div>
</template>

<style scoped>
  .mitre-description p,
  .mitre-description ul {
    margin: 0 0 12px;
    overflow-wrap: anywhere;
  }
  .mitre-description ul {
    padding-left: 20px;
  }
</style>
