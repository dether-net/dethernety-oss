<!-- Before the first report of a model: what it will tell, what the model needs for that, and the one thing to do. -->
<template>
  <section class="tr-first" :aria-label="FIRST.title">
    <h3 class="tr-h">{{ FIRST.title }}</h3>
    <p>{{ FIRST.what }}</p>
    <v-btn variant="flat" color="secondary" :loading="generating" :disabled="generating" class="tr-go" @click="$emit('generate')">{{ FIRST.make }}</v-btn>
    <h4 class="tr-band">{{ FIRST.better }}</h4>
    <ul>
      <li v-for="[name, text] in FIRST.needs" :key="name"><strong>{{ name }}</strong> {{ text }}</li>
    </ul>
    <p class="tr-faint">{{ FIRST.later }}</p>
  </section>
</template>

<script setup>
  import { FIRST } from '../lib/strings.js'

  defineProps({ generating: { type: Boolean, default: false } })
  defineEmits(['generate'])
</script>

<style scoped>
  .tr-first { max-width: 72ch; padding: 1.5rem 0; font-size: 0.875rem; line-height: 1.5; }
  .tr-h { margin: 0 0 0.35rem; font-size: 1rem; font-weight: 500; }
  .tr-first p { margin: 0; }
  .tr-go { margin: 1rem 0 1.5rem; }
  .tr-band { margin: 0 0 0.2rem; font-size: 0.71875rem; font-weight: 500; letter-spacing: 0.07em; text-transform: uppercase; color: rgb(var(--v-theme-tertiary)); }
  .tr-first ul { margin: 0 0 0.75rem; padding-left: 1.25rem; }
  .tr-first li { margin: 0.2rem 0; }
  .tr-faint { font-size: 0.8125rem; opacity: 0.7; }
</style>
