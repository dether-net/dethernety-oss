<script setup lang="ts">
  /**
   * RiskDialog — add a risk, add evidence to an existing risk, or edit a risk. Mounted once in `layouts/default.vue`
   * and driven by `riskDialogStore`; every write goes through `riskRegisterStore`. It owns the "View in Risks"
   * snackbar, so the snackbar outlives the dialog.
   *
   * A risk is authored: likelihood and impact are the person's judgement, never pre-filled, and an exposure's score
   * and disposition are shown as facts beside the form, never as a value of it.
   */
  import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { useRouter } from 'vue-router'
  import type { ContentIndexEntry, RiskFields, RiskImpact, RiskLikelihood, RiskTreatment } from '@dethernety/dt-core'
  import { RISK_CAPS, RISK_IMPACTS, RISK_LIKELIHOODS, RISK_TREATMENTS } from '@dethernety/dt-core/risk-register'
  import { useAuthStore } from '@/stores/authStore'
  import { useRiskDialogStore, type RiskDialogResult } from '@/stores/riskDialogStore'
  import { useRiskRegisterStore } from '@/stores/riskRegisterStore'
  import { useFolderStore } from '@/stores/folderStore'
  import { dispositionKindLabel } from '@/composables/useFindingDisposition'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { folderAncestors } from '@/utils/breadcrumbs'
  import { pathText } from '@/utils/browserSearch'
  import {
    IMPACT_LABELS,
    LIKELIHOOD_LABELS,
    RISK_COPY,
    TREATMENT_LABELS,
    riskErrorMessage,
  } from '@/utils/riskRegister/riskCopy'
  import {
    buildCreateInput,
    buildUpdateChanges,
    emptyForm,
    formFromRow,
    riskFormErrors,
    saveBlockedReason,
    subjectEvidenceKey,
    type RiskForm,
    type RiskSubject,
  } from '@/utils/riskRegister/riskForm'
  import { actorLabel, actorsTitle } from '@/utils/riskRegister/riskActor'
  import { orderLinkTargets } from '@/utils/riskRegister/riskEvidence'
  import { renderStatement } from '@/utils/riskRegister/riskStatement'
  import { FOCUSABLE_FIELD } from '@/utils/focusable'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import { useDate } from 'vuetify'
  import type { DispositionKind } from '@dethernety/dt-core'

  const dialog = useRiskDialogStore()
  const register = useRiskRegisterStore()
  const folderStore = useFolderStore()
  const router = useRouter()
  const dateAdapter = useDate()
  const day = (iso: string | null | undefined) => formatDateTime(dateAdapter, iso, 'fullDate')

  type Mode = 'new' | 'link'
  const mode = ref<Mode>('new')
  const form = ref<RiskForm>(emptyForm({ kind: 'model', modelId: null }))
  const initial = ref<RiskForm>(form.value)
  const editRow = shallowRef<RiskFields | null>(null)
  const saving = ref(false)
  /** Why the last write failed: the footer's error line, beside Save, so it is in view wherever the body is scrolled. */
  const errorLine = ref('')
  const stale = ref(false)
  /** A Reload after a stale write could not read the risk: the error line keeps offering Reload. */
  const reloadFailed = ref(false)
  /** Why Save stays off after a write: the risk (`gone`) or its model (`modelGone`) no longer exists. */
  const blocked = ref<'gone' | 'modelGone' | null>(null)
  const refIdError = ref('')
  const linkTarget = ref<string | null>(null)
  const linkSearch = ref('')
  const detailsOpen = ref<number[]>([])
  const askDiscard = ref(false)
  const models = shallowRef<ContentIndexEntry[]>([])
  const causeField = ref<{ $el?: HTMLElement } | null>(null)
  const modelField = ref<{ $el?: HTMLElement } | null>(null)

  const snack = ref<{ show: boolean; message: string; link: { model: string; risk: string } | null }>({ show: false, message: '', link: null })

  const isEdit = computed(() => dialog.args?.mode === 'edit')
  const subject = computed<RiskSubject | null>(() => (dialog.args?.mode === 'add' ? dialog.args.subject : null))
  const modelId = computed(() => (isEdit.value ? editRow.value?.modelId ?? null : form.value.modelId))
  const elementId = computed(() => (subject.value && subject.value.kind !== 'model' ? subject.value.elementId : null))
  const evidenceKey = computed(() => (subject.value ? subjectEvidenceKey(subject.value) : null))
  const canLink = computed(() => !isEdit.value && evidenceKey.value !== null)
  const pickModel = computed(() => !isEdit.value && subject.value?.kind === 'model' && subject.value.modelId === null)
  /** The line that tells a risk from an issue shows only when adding a risk on a model (`subject` is null in edit mode). */
  const showRiskVsIssue = computed(() => subject.value?.kind === 'model')

  const title = computed(() => (isEdit.value ? RISK_COPY.editTitle : RISK_COPY.addTitle))
  const subjectLine = computed(() => {
    const s = subject.value
    if (isEdit.value) return editRow.value ? RISK_COPY.onModel(editRow.value.modelName ?? editRow.value.modelId) : ''
    if (!s) return ''
    if (s.kind === 'exposure') return RISK_COPY.onExposure(s.exposure.name.replaceAll('_', ' '), s.elementLabel)
    if (s.kind === 'element') return RISK_COPY.onElement(s.elementLabel)
    return s.modelName ? RISK_COPY.onModel(s.modelName) : ''
  })

  const exposure = computed(() => (subject.value?.kind === 'exposure' ? subject.value.exposure : null))
  const auth = useAuthStore()
  const dispositionBy = computed(() => actorLabel(exposure.value?.dispositionedBy, auth.user?.id ?? null))
  const dispositionFact = computed(() => {
    const x = exposure.value
    if (!x?.dispositionKind) return ''
    const label = dispositionKindLabel(x.dispositionKind as DispositionKind) || x.dispositionKind
    return RISK_COPY.dispositionFact(label, dispositionBy.value.text, x.dispositionedAt ? day(x.dispositionedAt) : RISK_COPY.unknownDay)
  })

  const formMode = computed(() => (isEdit.value ? 'edit' : 'create'))
  const errors = computed(() => riskFormErrors(form.value, formMode.value, editRow.value))
  const changes = computed(() => (isEdit.value && editRow.value ? buildUpdateChanges(form.value, editRow.value) : null))
  const preview = computed(() => renderStatement(form.value))
  const dirty = computed(() => JSON.stringify(form.value) !== JSON.stringify(initial.value) || linkTarget.value !== null)

  /** Why Save is off, or null. Link mode without a chosen risk is blocked too, so no prompt offers a Save that does nothing. */
  const blockedReason = computed(() => {
    if (mode.value === 'link') return linkTarget.value ? null : RISK_COPY.pickLinkTarget
    const reason = saveBlockedReason(form.value, formMode.value, editRow.value)
    if (reason) return reason
    if (changes.value && Object.keys(changes.value).length === 0) return RISK_COPY.nothingChanged
    return null
  })
  const canSave = computed(() => !saving.value && blocked.value === null && blockedReason.value === null)
  const blockedId = `risk-blocked-${useId()}`

  const fieldError = (field: keyof RiskForm): string => {
    if (field === 'refId' && refIdError.value) return refIdError.value
    const e = errors.value[field]
    if (!e || e === 'required') return ''
    if (e === 'tooLong') return RISK_COPY.fieldTooLong((RISK_CAPS as Record<string, number>)[field] ?? 0)
    if (e === 'control') return RISK_COPY.fieldControlChar
    if (e === 'date') return RISK_COPY.fieldNotADate
    return RISK_COPY.fieldNotKnown
  }

  const likelihoodItems = RISK_LIKELIHOODS.map((value) => ({ value, title: LIKELIHOOD_LABELS[value as RiskLikelihood] }))
  const impactItems = RISK_IMPACTS.map((value) => ({ value, title: IMPACT_LABELS[value as RiskImpact] }))
  const treatmentItems = RISK_TREATMENTS.map((value) => ({ value, title: TREATMENT_LABELS[value as RiskTreatment] }))
  const modeOptions = [
    { value: 'new', title: RISK_COPY.modeNew },
    { value: 'link', title: RISK_COPY.modeLink },
  ]

  const modelItems = computed(() =>
    models.value.map((m) => ({
      value: m.id,
      title: m.name || m.id,
      subtitle: pathText(['Home', ...folderAncestors(m.folderId, folderStore.folders).map((f) => f.name || '')]),
    })),
  )

  const linkTargets = computed(() => {
    const id = modelId.value
    if (!id) return []
    const q = linkSearch.value.trim().toLowerCase()
    return orderLinkTargets(register.openRisksOf(id), elementId.value)
      .filter(({ risk }) =>
        !q || [risk.refId, risk.owner, risk.causeText, risk.eventText, risk.impactText].some((t) => (t ?? '').toLowerCase().includes(q)),
      )
      .map(({ risk, onElement }) => ({
        risk,
        onElement,
        linked: risk.evidence.some((e) => e.evidenceKey === evidenceKey.value),
        statement: renderStatement(risk),
      }))
  })
  const linkListState = computed(() => (modelId.value ? register.registerState.get(modelId.value) ?? 'loading' : 'ready'))

  const resetMessages = () => {
    errorLine.value = ''
    stale.value = false
    reloadFailed.value = false
    blocked.value = null
    refIdError.value = ''
  }

  // A risk gone on a link write blocks only that target: choosing another, or a new risk, clears it.
  watch([linkTarget, mode], () => {
    if (blocked.value !== 'gone') return
    blocked.value = null
    errorLine.value = ''
  })

  /** Re-read the model's risks after the link list's read failed. */
  const retryLinkList = () => {
    if (modelId.value) void register.fetchModelRegister(modelId.value)
  }

  const seed = () => {
    resetMessages()
    saving.value = false
    mode.value = 'new'
    linkTarget.value = null
    linkSearch.value = ''
    detailsOpen.value = []
    askDiscard.value = false
    const args = dialog.args
    if (!args) return
    if (args.mode === 'edit') {
      editRow.value = args.row
      form.value = formFromRow(args.row)
      detailsOpen.value = [0]
    } else {
      editRow.value = null
      form.value = emptyForm(args.subject)
      if (args.subject.modelId && args.subject.kind !== 'model') void register.fetchModelRegister(args.subject.modelId)
      if (args.subject.kind === 'model' && args.subject.modelId === null) void loadModels()
    }
    initial.value = { ...form.value }
  }

  const loadModels = async () => {
    const index = await folderStore.fetchContentIndex()
    models.value = [...(index?.models ?? [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''))
  }

  watch(() => dialog.openCount, seed, { immediate: true })

  /**
   * Focus lands on the first field, once the dialog's own focus handling is done; never on Save. That is the model
   * picker when the dialog asks for a model, and the cause otherwise.
   */
  const focusFirst = async () => {
    await nextTick()
    const field = pickModel.value ? modelField.value : causeField.value
    field?.$el?.querySelector?.<HTMLElement>(FOCUSABLE_FIELD)?.focus()
  }

  const finish = (result: RiskDialogResult, message: string, link: { model: string; risk: string } | null) => {
    snack.value = { show: true, message, link }
    dialog.close(result)
  }

  const showFailure = (reason: Parameters<typeof riskErrorMessage>[0]) => {
    if (reason === 'refIdCollision') {
      refIdError.value = riskErrorMessage(reason)
      detailsOpen.value = [0]
      return
    }
    errorLine.value = riskErrorMessage(reason)
    stale.value = reason === 'stale'
    blocked.value = reason === 'gone' || reason === 'modelGone' ? reason : null
  }

  const save = async () => {
    if (!canSave.value) return
    saving.value = true
    resetMessages()
    try {
      if (isEdit.value && editRow.value) {
        const row = editRow.value
        const result = await register.updateRisk(row, changes.value ?? {})
        if (!result.ok) return showFailure(result.reason)
        finish({ saved: true, riskId: row.riskId }, RISK_COPY.saved(form.value.refId.trim() || null), null)
        return
      }
      const id = modelId.value
      const s = subject.value
      if (!id || !s) return
      if (mode.value === 'link' && linkTarget.value && evidenceKey.value) {
        const target = register.openRisksOf(id).find((r) => r.riskId === linkTarget.value)
        const result = await register.linkEvidence(linkTarget.value, id, evidenceKey.value)
        if (!result.ok) return showFailure(result.reason)
        finish({ linked: true, riskId: linkTarget.value }, RISK_COPY.added(target?.refId ?? null), { model: id, risk: linkTarget.value })
        return
      }
      const result = await register.createRisk(id, buildCreateInput(form.value, { ...s, modelId: id } as RiskSubject))
      if (!result.ok) return showFailure(result.reason)
      const riskId = result.riskId as string
      finish(
        { created: true, riskId },
        result.refId ? RISK_COPY.recorded(result.refId) : RISK_COPY.recordedNoRef,
        { model: id, risk: riskId },
      )
    } finally {
      saving.value = false
    }
  }

  /**
   * After a stale write: read the risk again and start the form over from it. A failed read says so and keeps the
   * Reload action; only a read that answered can say the risk is gone, and only its answer seeds the form.
   */
  const reload = async () => {
    const row = editRow.value
    if (!row) return
    // The dialog may close, or open on another risk, while the read runs: its answer is then for a form that is gone.
    const opened = dialog.openCount
    await register.fetchModelRegister(row.modelId)
    // A read started meanwhile supersedes this one: wait for the latest, so the form is never seeded from older rows.
    const settled = await register.whenRegisterSettled(row.modelId)
    if (dialog.openCount !== opened || !dialog.show) return
    if (!settled) {
      errorLine.value = RISK_COPY.reloadFailed
      stale.value = false
      reloadFailed.value = true
      return
    }
    const fresh = register.registerOf(row.modelId)?.find((r) => r.riskId === row.riskId)
    resetMessages()
    if (!fresh) {
      showFailure('gone')
      return
    }
    editRow.value = fresh
    form.value = formFromRow(fresh)
    initial.value = { ...form.value }
  }

  const cancel = () => {
    if (saving.value) return
    if (dirty.value) askDiscard.value = true
    else dialog.close(null)
  }

  const viewInRisks = () => {
    const link = snack.value.link
    snack.value.show = false
    if (link) void router.push({ name: 'risks', query: { model: link.model, risk: link.risk } })
  }

  const onModel = (id: string | null) => {
    form.value = { ...form.value, modelId: id }
  }

  useUnloadWarning(() => dialog.show && dirty.value)
</script>

<template>
  <v-dialog
    :model-value="dialog.show"
    max-width="760"
    persistent
    scrollable
    @after-enter="focusFirst"
    @keydown.esc="cancel"
  >
    <v-card class="risk-dialog pa-0 ma-0 rounded-lg overflow-hidden">
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 d-flex flex-row align-center" color="primary">
          <v-icon class="mr-2" color="tertiary" icon="mdi-scale-balance" size="small" />
          <span class="risk-title text-body-large text-truncate">{{ title }}</span>
          <span v-if="dirty" :aria-label="RISK_COPY.unsavedChanges" class="risk-dirty ml-1" role="img">●</span>
          <v-spacer />
          <v-btn
            :aria-label="RISK_COPY.close"
            color="foreground"
            icon="mdi-close"
            size="medium"
            variant="text"
            @click="cancel"
          />
        </v-sheet>
      </v-card-title>
      <v-card-text class="risk-body px-4 py-3">
        <div v-if="subjectLine" class="risk-subject text-body-large mb-1">{{ subjectLine }}</div>
        <div v-if="showRiskVsIssue" class="risk-vs-issue text-body-medium text-medium-emphasis mb-3">{{ RISK_COPY.riskVsIssue }}</div>

        <SegmentedControl
          v-if="canLink"
          v-model="mode"
          class="risk-mode mb-3"
          :label="RISK_COPY.modeGroup"
          :options="modeOptions"
        />

        <template v-if="mode === 'link'">
          <div class="text-title-small mb-1">{{ RISK_COPY.linkList }}</div>
          <v-text-field
            v-model="linkSearch"
            class="mb-2"
            clearable
            density="compact"
            hide-details
            :label="RISK_COPY.linkSearch"
            prepend-inner-icon="mdi-magnify"
          />
          <p v-if="linkListState === 'loading'" class="risk-link-loading pa-3 text-body-medium text-medium-emphasis">{{ RISK_COPY.loadingRisks }}</p>
          <!-- A failed read is never shown as "no open risks": that would invite a duplicate risk. -->
          <p v-else-if="linkListState === 'failed' || linkListState === 'forbidden'" class="risk-link-failed pa-3 text-body-medium" role="alert">
            {{ linkListState === 'forbidden' ? RISK_COPY.linkLoadForbidden : RISK_COPY.linkLoadFailed }}
            <v-btn
              v-if="linkListState === 'failed'"
              class="risk-link-retry text-none"
              color="secondary"
              variant="text"
              @click="retryLinkList"
            >{{ RISK_COPY.tryAgain }}</v-btn>
          </p>
          <p v-else-if="linkTargets.length === 0 && !linkSearch" class="risk-link-empty pa-3 text-body-medium">
            {{ RISK_COPY.linkEmpty }}
            <v-btn class="text-none" color="secondary" variant="text" @click="mode = 'new'">{{ RISK_COPY.modeNew }}</v-btn>
          </p>
          <v-list
            v-else
            :aria-label="RISK_COPY.linkList"
            class="risk-link-list"
            density="compact"
            max-height="320"
            role="listbox"
          >
            <v-list-item
              v-for="t in linkTargets"
              :key="t.risk.riskId"
              :active="linkTarget === t.risk.riskId"
              :aria-disabled="t.linked ? 'true' : undefined"
              :aria-selected="linkTarget === t.risk.riskId ? 'true' : 'false'"
              class="risk-link-target"
              :data-risk="t.risk.riskId"
              :disabled="t.linked"
              role="option"
              @click="linkTarget = t.risk.riskId"
            >
              <template #prepend>
                <v-icon
                  class="risk-link-check mr-2"
                  :icon="linkTarget === t.risk.riskId ? 'mdi-radiobox-marked' : 'mdi-radiobox-blank'"
                  size="small"
                />
              </template>
              <v-list-item-title>
                <span class="font-weight-medium mr-2">{{ t.risk.refId ?? RISK_COPY.noRef }}</span>
                <v-chip v-if="t.onElement" class="mr-1" size="x-small" variant="outlined">{{ RISK_COPY.tagOnElement }}</v-chip>
                <v-chip v-if="t.linked" size="x-small" variant="outlined">{{ RISK_COPY.tagAlreadyLinked }}</v-chip>
              </v-list-item-title>
              <v-list-item-subtitle>{{ t.statement }}</v-list-item-subtitle>
            </v-list-item>
          </v-list>
        </template>

        <template v-else>
          <v-autocomplete
            v-if="pickModel"
            ref="modelField"
            class="risk-model mb-2"
            density="compact"
            item-title="title"
            item-value="value"
            :items="modelItems"
            :label="RISK_COPY.fieldModel"
            :model-value="form.modelId"
            @update:model-value="onModel"
          >
            <template #item="{ props: itemProps, item }">
              <v-list-item v-bind="itemProps" :subtitle="item.subtitle" />
            </template>
          </v-autocomplete>

          <v-textarea
            ref="causeField"
            v-model="form.causeText"
            auto-grow
            aria-required="true"
            class="risk-cause"
            counter
            density="compact"
            :error-messages="fieldError('causeText')"
            :label="RISK_COPY.fieldCause"
            :maxlength="RISK_CAPS.causeText"
            rows="1"
          />
          <v-textarea
            v-model="form.eventText"
            auto-grow
            aria-required="true"
            class="risk-event"
            counter
            density="compact"
            :error-messages="fieldError('eventText')"
            :label="RISK_COPY.fieldEvent"
            :maxlength="RISK_CAPS.eventText"
            rows="1"
          />
          <v-textarea
            v-model="form.impactText"
            auto-grow
            aria-required="true"
            class="risk-impact-text"
            counter
            density="compact"
            :error-messages="fieldError('impactText')"
            :label="RISK_COPY.fieldImpactText"
            :maxlength="RISK_CAPS.impactText"
            rows="1"
          />
          <div class="risk-preview text-body-medium mb-3">
            <span class="text-medium-emphasis">{{ RISK_COPY.preview }}:</span> {{ preview }}
          </div>

          <!-- The pair of ratings, and once under both, that they are a person's judgement. -->
          <div class="d-flex ga-3">
            <v-select
              v-model="form.assessedLikelihood"
              class="risk-likelihood"
              clearable
              density="compact"
              hide-details
              :items="likelihoodItems"
              :label="RISK_COPY.fieldLikelihood"
              :placeholder="RISK_COPY.notAssessed"
              persistent-placeholder
            />
            <v-select
              v-model="form.assessedImpact"
              class="risk-impact"
              clearable
              density="compact"
              hide-details
              :items="impactItems"
              :label="RISK_COPY.fieldImpact"
              :placeholder="RISK_COPY.notAssessed"
              persistent-placeholder
            />
          </div>
          <div class="risk-rating-hint mt-1">{{ RISK_COPY.ratingHint }}</div>

          <div v-if="exposure && typeof exposure.score === 'number'" class="risk-score text-body-medium text-medium-emphasis mt-3">
            {{ RISK_COPY.scoreReference(exposure.score) }}
          </div>
          <div v-if="dispositionFact" class="risk-disposition text-body-medium text-medium-emphasis mt-1" :title="actorsTitle(dispositionBy) ?? undefined">{{ dispositionFact }}</div>

          <v-expansion-panels v-model="detailsOpen" class="risk-details mt-3" multiple variant="accordion">
            <v-expansion-panel :title="RISK_COPY.details">
              <v-expansion-panel-text>
                <v-text-field
                  v-model="form.owner"
                  counter
                  density="compact"
                  :error-messages="fieldError('owner')"
                  :label="RISK_COPY.fieldOwner"
                  :maxlength="RISK_CAPS.owner"
                />
                <v-text-field
                  v-model="form.reviewBy"
                  density="compact"
                  :error-messages="fieldError('reviewBy')"
                  :label="RISK_COPY.fieldReviewBy"
                  type="date"
                />
                <v-select
                  v-model="form.treatment"
                  density="compact"
                  :items="treatmentItems"
                  :label="RISK_COPY.fieldTreatment"
                />
                <v-textarea
                  v-model="form.treatmentPlan"
                  auto-grow
                  counter
                  density="compact"
                  :error-messages="fieldError('treatmentPlan')"
                  :label="RISK_COPY.fieldTreatmentPlan"
                  :maxlength="RISK_CAPS.treatmentPlan"
                  rows="1"
                />
                <v-text-field
                  v-model="form.treatmentDue"
                  density="compact"
                  :error-messages="fieldError('treatmentDue')"
                  :label="RISK_COPY.fieldTreatmentDue"
                  type="date"
                />
                <v-textarea
                  v-model="form.notes"
                  auto-grow
                  counter
                  density="compact"
                  :error-messages="fieldError('notes')"
                  :label="RISK_COPY.fieldNotes"
                  :maxlength="RISK_CAPS.notes"
                  rows="1"
                />
                <v-text-field
                  v-if="isEdit"
                  v-model="form.refId"
                  class="risk-refid"
                  counter
                  density="compact"
                  :error-messages="fieldError('refId')"
                  :label="RISK_COPY.fieldRefId"
                  :maxlength="RISK_CAPS.refId"
                />
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>
        </template>
      </v-card-text>
      <!-- The foot stays in view under the scrolling body: why Save is off, and why the last write failed, sit beside
           it. Both lines are always in the page, so a change to either is announced. -->
      <div class="risk-foot d-flex align-center flex-wrap ga-2 px-4 py-2 border-t-thin">
        <span :id="blockedId" aria-live="polite" class="risk-blocked text-body-medium">{{ blockedReason ?? '' }}</span>
        <span aria-live="assertive" class="risk-error text-body-medium text-error">{{ errorLine }}</span>
        <v-btn
          v-if="stale || reloadFailed"
          class="risk-reload text-none"
          color="secondary"
          size="small"
          variant="text"
          @click="reload"
        >{{ RISK_COPY.reload }}</v-btn>
        <v-spacer />
        <v-btn color="secondary" variant="text" @click="cancel">{{ RISK_COPY.cancel }}</v-btn>
        <v-btn
          :aria-describedby="blockedReason ? blockedId : undefined"
          class="risk-save"
          color="secondary"
          :disabled="!canSave"
          :loading="saving"
          prepend-icon="mdi-content-save-outline"
          variant="flat"
          @click="save"
        >{{ mode === 'link' ? RISK_COPY.addToRisk : RISK_COPY.save }}</v-btn>
      </div>
    </v-card>
  </v-dialog>

  <UnsavedChangesPrompt
    changes="changes"
    :save-blocked-reason="blockedReason ?? undefined"
    :show="askDiscard"
    @discard="askDiscard = false; dialog.close(null)"
    @keep-editing="askDiscard = false"
    @save-and-close="askDiscard = false; save()"
  />

  <v-snackbar v-model="snack.show" class="risk-snackbar" timeout="8000">
    {{ snack.message }}
    <template v-if="snack.link" #actions>
      <v-btn variant="text" @click="viewInRisks">{{ RISK_COPY.viewInRisks }}</v-btn>
    </template>
  </v-snackbar>
</template>

<style scoped>
  .risk-dirty {
    color: rgb(var(--v-theme-warning));
  }
  .risk-rating-hint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .risk-foot {
    flex: 0 0 auto;
  }
</style>
