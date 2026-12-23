<script setup lang="ts">
  // The notes under a list page's toolbar (a failed refresh, rows hidden by filters, a cut list), in one wrapping row.
  // A note's words take the class `note-text`, which makes them faint; its action, a text button, stays at full strength.
</script>

<template>
  <div class="notes-row"><slot /></div>
</template>

<style scoped>
  .notes-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 16px;
    margin-top: 6px;
  }
  :slotted(.note-text) {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
</style>
