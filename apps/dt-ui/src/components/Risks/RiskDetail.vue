<script setup lang="ts">
  /**
   * An expanded risk on the Risks page: the statement as its author wrote it and its fields on the left, its evidence
   * and issues on the right, the evidence read from the model's register on first open, and its actions under both. The treatment stays among
   * the fields, never merged into the evidence.
   */
  import { computed, onMounted } from 'vue'
  import { useDate } from 'vuetify'
  import type { RiskSummaryRow } from '@dethernety/dt-core'
  import { useAuthStore } from '@/stores/authStore'
  import { useRiskRegisterStore } from '@/stores/riskRegisterStore'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { actorLabel, actorsTitle } from '@/utils/riskRegister/riskActor'
  import { IMPACT_LABELS, LIKELIHOOD_LABELS, RISK_COPY, STATUS_LABELS, TREATMENT_LABELS } from '@/utils/riskRegister/riskCopy'
  import { evidenceElementLink } from '@/utils/riskRegister/riskEvidence'
  import { renderStatement } from '@/utils/riskRegister/riskStatement'
  import { ISSUE_COPY } from '@/utils/issues/issueCopy'
  import RiskEvidenceList from './RiskEvidenceList.vue'
  import RiskIssues from './RiskIssues.vue'

  const props = defineProps<{ row: RiskSummaryRow; installedModules: ReadonlySet<string> | null }>()
  const emit = defineEmits<{
    edit: []
    'set-status': [status: 'open' | 'closed']
    delete: []
    unlink: [key: string]
    'open-model': [elementId: string | null, tab: 'general' | 'exposures' | null]
  }>()

  const register = useRiskRegisterStore()
  const adapter = useDate()
  const day = (iso: string | null | undefined) => formatDateTime(adapter, iso, 'fullDate')

  // Several expanded rows of one model share one read: only the first starts it.
  onMounted(() => {
    const id = props.row.modelId
    if (!register.registerOf(id) && register.registerState.get(id) !== 'loading') void register.fetchModelRegister(id)
  })

  const state = computed(() => register.registerState.get(props.row.modelId) ?? 'loading')
  const full = computed(() => register.registerOf(props.row.modelId)?.find((r) => r.riskId === props.row.riskId) ?? null)
  const busy = computed(() => register.isBusy(props.row.riskId))

  // Who wrote and changed the risk, the signed-in user as "you", others by the start of their id.
  const auth = useAuthStore()
  const actors = computed(() => {
    const me = auth.user?.id ?? null
    const treatmentSetBy = actorLabel(props.row.treatmentSetBy, me)
    const createdBy = actorLabel(props.row.createdBy, me)
    const updatedBy = actorLabel(props.row.updatedBy, me)
    return {
      treatmentSetBy,
      createdBy,
      updatedBy,
      treatmentTitle: actorsTitle(treatmentSetBy),
      authorsTitle: actorsTitle(createdBy, updatedBy),
    }
  })

  /**
   * Whether no evidence row opens an element in the model: then the actions offer Open model. Until the evidence is
   * read, the summary's count of platform evidence stands in for it; when the read failed, no row can open one.
   */
  const noElementLink = computed(() => {
    if (!full.value) {
      if (state.value === 'failed' || state.value === 'forbidden') return true
      return (props.row.evidenceSummary?.bySource?.platform ?? 0) === 0
    }
    return !full.value.evidence.some((e) => evidenceElementLink(e, props.row.modelId) !== null)
  })

  const fields = computed(() => {
    const r = props.row
    return [
      // The table cuts a long model name short: here the keyboard reaches it whole.
      [RISK_COPY.fieldModel, r.modelName || r.modelId],
      [RISK_COPY.fieldStatus, STATUS_LABELS[r.status] ?? r.status],
      [RISK_COPY.fieldLikelihood, r.assessedLikelihood ? LIKELIHOOD_LABELS[r.assessedLikelihood] : RISK_COPY.unassessedTable],
      [RISK_COPY.fieldImpact, r.assessedImpact ? IMPACT_LABELS[r.assessedImpact] : RISK_COPY.unassessedTable],
      [RISK_COPY.fieldTreatment, TREATMENT_LABELS[r.treatment] ?? r.treatment],
      [RISK_COPY.fieldTreatmentPlan, r.treatmentPlan],
      [RISK_COPY.fieldTreatmentDue, r.treatmentDue ? day(r.treatmentDue) : null],
      [RISK_COPY.fieldOwner, r.owner],
      [RISK_COPY.fieldReviewBy, r.reviewBy ? day(r.reviewBy) : null],
      [RISK_COPY.fieldNotes, r.notes],
    ].filter(([, value]) => value) as [string, string][]
  })
</script>

<template>
  <div class="risk-detail">
    <div class="risk-detail-grid">
      <div class="risk-detail-main">
        <p class="risk-statement text-body-large">{{ renderStatement(row) }}</p>
        <dl class="risk-fields">
          <template v-for="[label, value] in fields" :key="label">
            <dt class="risk-faint">{{ label }}</dt>
            <dd class="text-body-medium">{{ value }}</dd>
          </template>
        </dl>
        <p class="risk-provenance text-body-small text-medium-emphasis">
          <span v-if="row.treatment !== 'undecided' && row.treatmentSetBy" class="risk-treatment-foot" :title="actors.treatmentTitle ?? undefined">
            {{ RISK_COPY.treatmentFoot(actors.treatmentSetBy.text, day(row.treatmentSetAt)) }}<br>
          </span>
          <span class="risk-authors" :title="actors.authorsTitle ?? undefined">
            {{ RISK_COPY.provenance(actors.createdBy.text, day(row.createdAt), actors.updatedBy.text, day(row.updatedAt)) }}
          </span>
        </p>
      </div>

      <div class="risk-detail-side">
        <section :aria-label="RISK_COPY.evidence" class="risk-section">
          <h3 class="risk-section-band">{{ RISK_COPY.evidence }}</h3>
          <p v-if="!full && state === 'loading'" class="pa-3 ma-0 text-body-medium text-medium-emphasis">{{ RISK_COPY.loadingEvidence }}</p>
          <p v-else-if="!full && (state === 'failed' || state === 'forbidden')" class="risk-evidence-failed pa-3 ma-0 text-body-medium">
            {{ RISK_COPY.evidenceLoadFailed }}
            <v-btn class="text-none" color="secondary" size="small" variant="text" @click="register.fetchModelRegister(row.modelId)">
              {{ RISK_COPY.tryAgain }}
            </v-btn>
          </p>
          <RiskEvidenceList
            v-else-if="full"
            :busy="busy"
            :evidence="full.evidence"
            :installed-modules="installedModules"
            :model-id="row.modelId"
            @open="(id, tab) => emit('open-model', id, tab)"
            @unlink="(key) => emit('unlink', key)"
          />
        </section>
        <section :aria-label="ISSUE_COPY.riskIssues" class="risk-section">
          <h3 class="risk-section-band">{{ ISSUE_COPY.riskIssues }}</h3>
          <RiskIssues :row="row" />
        </section>
      </div>
    </div>

    <div class="risk-actions">
      <v-btn
        class="risk-edit"
        color="secondary"
        :disabled="busy"
        prepend-icon="mdi-pencil-outline"
        size="small"
        variant="outlined"
        @click="emit('edit')"
      >{{ RISK_COPY.edit }}</v-btn>
      <v-btn
        class="risk-status text-none"
        color="secondary"
        :disabled="busy"
        size="small"
        variant="text"
        @click="emit('set-status', row.status === 'open' ? 'closed' : 'open')"
      >{{ row.status === 'open' ? RISK_COPY.closeRisk : RISK_COPY.reopen }}</v-btn>
      <v-btn
        v-if="noElementLink"
        class="risk-open-model text-none"
        color="secondary"
        size="small"
        variant="text"
        @click="emit('open-model', null, null)"
      >{{ RISK_COPY.openModel }}</v-btn>
      <v-spacer />
      <v-btn class="risk-delete text-none" color="error" :disabled="busy" size="small" variant="text" @click="emit('delete')">
        {{ RISK_COPY.delete }}
      </v-btn>
    </div>
  </div>
</template>

<style scoped>
  /* The statement and its fields beside the evidence; one column on a narrow screen. */
  .risk-detail-grid {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 12px;
    align-items: start;
  }
  @media (max-width: 959.98px) {
    .risk-detail-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .risk-detail-side {
    display: grid;
    gap: 12px;
  }
  .risk-statement {
    margin: 0 0 8px;
    white-space: normal;
  }
  .risk-fields {
    display: grid;
    grid-template-columns: 120px minmax(0, 1fr);
    gap: 4px 12px;
    margin: 0 0 8px;
  }
  .risk-fields dt {
    align-self: baseline;
  }
  .risk-fields dd {
    margin: 0;
    align-self: baseline;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  .risk-faint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .risk-provenance {
    margin: 0;
  }
  /* The evidence and issues cards, as the editor's section cards: a band of small tertiary capitals, then its rows. */
  .risk-section {
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: clip;
  }
  .risk-section-band {
    margin: 0;
    padding: 6px 12px;
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
    background: rgba(var(--v-theme-on-surface), 0.04);
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  /* The light theme declares no tertiary, and gold falls short on its surface: the on-surface colour there. */
  .v-theme--light .risk-section-band {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  .risk-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-top: 12px;
  }
  /* The dark theme's error colour reads about 3.3:1 on the page blue-grey: 70% of it mixed with white reads 5.0:1, and
     4.7:1 under the expanded row's tint. */
  .risk-actions .risk-delete {
    color: color-mix(in srgb, rgb(var(--v-theme-error)) 70%, white);
  }
  /* The light theme's secondary falls short on its blue-grey surface: the on-surface colour there. */
  .v-theme--light .risk-actions .v-btn {
    color: rgb(var(--v-theme-on-surface));
  }
  /*
   * Delete keeps a red there. The surface is dark, so its error reads about 1.1:1 and a darker red reads worse: lifted
   * well towards white, it reads 4.6:1.
   */
  .v-theme--light .risk-actions .risk-delete {
    color: color-mix(in srgb, rgb(var(--v-theme-error)) 20%, white);
  }
</style>
