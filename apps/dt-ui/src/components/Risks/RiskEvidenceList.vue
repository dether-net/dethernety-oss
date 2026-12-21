<script setup lang="ts">
  /**
   * A risk's evidence, as rows of the Evidence section. Evidence the platform judges shows its live state, and while
   * its element is in the model its title opens it there; evidence a module judges shows its source and the values
   * stored when it was linked, and can only be unlinked. Every value is text, never HTML. A row whose module is
   * missing, or whose source is unknown, still renders.
   */
  import { computed } from 'vue'
  import { useDate } from 'vuetify'
  import type { DispositionKind, RiskEvidenceRow } from '@dethernety/dt-core'
  import { dispositionKindLabel } from '@/composables/useFindingDisposition'
  import { useAuthStore } from '@/stores/authStore'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { RISK_COPY } from '@/utils/riskRegister/riskCopy'
  import { evidenceView } from '@/utils/riskRegister/riskEvidence'

  const props = defineProps<{
    evidence: RiskEvidenceRow[]
    modelId: string
    installedModules: ReadonlySet<string> | null
    busy: boolean
  }>()
  const emit = defineEmits<{ unlink: [key: string]; open: [elementId: string, tab: 'general' | 'exposures' | null] }>()

  const adapter = useDate()
  const auth = useAuthStore()
  const views = computed(() =>
    props.evidence.map((row) =>
      evidenceView(
        row,
        {
          day: (iso) => formatDateTime(adapter, iso, 'fullDate'),
          kindLabel: (kind) => dispositionKindLabel(kind as DispositionKind),
          installedModules: props.installedModules,
          me: auth.user?.id ?? null,
        },
        props.modelId,
      ),
    ),
  )
</script>

<template>
  <p v-if="views.length === 0" class="risk-evidence-none pa-3 ma-0 text-body-medium">{{ RISK_COPY.noEvidenceLinked }}</p>
  <ul v-else class="risk-evidence">
    <li v-for="v in views" :key="v.key" class="risk-evidence-row" :data-key="v.key">
      <div class="risk-evidence-head">
        <button
          v-if="v.elementId"
          :aria-label="RISK_COPY.openEvidence(v.title)"
          class="risk-evidence-open"
          :title="RISK_COPY.openInModel"
          type="button"
          @click="emit('open', v.elementId, v.tab)"
        >{{ v.title }}</button>
        <span v-else class="risk-evidence-title">{{ v.title }}</span>
        <v-btn
          class="risk-evidence-unlink text-none"
          color="secondary"
          :disabled="busy"
          size="small"
          variant="text"
          @click="emit('unlink', v.key)"
        >{{ RISK_COPY.unlink }}</v-btn>
      </div>
      <div class="text-body-small text-medium-emphasis">
        <div v-if="v.liveLine" class="risk-evidence-live" :title="v.liveTitle ?? undefined">{{ v.liveLine }}</div>
        <div v-if="v.scoreLine">{{ v.scoreLine }}</div>
        <div v-if="v.sourceLine">{{ v.sourceLine }}</div>
        <div v-for="(value, i) in v.values" :key="i">{{ value }}</div>
        <div v-if="v.judgedLine" class="risk-evidence-judged">{{ v.judgedLine }}</div>
        <div class="risk-evidence-provenance" :title="v.provenanceTitle ?? undefined">{{ v.provenance }}</div>
      </div>
    </li>
  </ul>
</template>

<style scoped>
  .risk-evidence {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .risk-evidence-row {
    padding: 8px 14px;
  }
  .risk-evidence-row + .risk-evidence-row {
    border-top: thin solid rgba(var(--v-border-color), 0.12);
  }
  .risk-evidence-head {
    display: flex;
    align-items: center;
    gap: 2px 8px;
  }
  .risk-evidence-open,
  .risk-evidence-title {
    flex: 1 1 auto;
    min-width: 0;
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  /* The title opens the evidence in the model: in the secondary text colour, underlined on hover and focus. */
  .risk-evidence-open {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--dt-secondary-text, var(--v-theme-secondary)));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .risk-evidence-open:hover,
  .risk-evidence-open:focus-visible {
    text-decoration: underline;
  }
  .risk-evidence-open:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* A link-styled button: the light theme's secondary is too faint on its surface; on-surface, always underlined. */
  .v-theme--light .risk-evidence-open {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
</style>
