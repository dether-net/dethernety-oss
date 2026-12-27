<script setup lang="ts">
  import { ref, computed, defineAsyncComponent, nextTick, watch } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import {
    Exposure,
    type DispositionMutationResult,
  } from '@dethernety/dt-core'
  import { useFlowStore } from '@/stores/flowStore'
  import {
    useFindingDisposition,
    emptyDispositionDialogState,
    dispositionStateFor,
    affirmDialogStateFor,
    type SnackBarState,
  } from '@/composables/useFindingDisposition'
  import { findingName, groupsOfExposure, techniquesOfExposure, type MitreRow } from '@/utils/findingRows'
  import FindingNameCell from '@/components/Disposition/FindingNameCell.vue'
  import FindingsView from '@/components/Disposition/FindingsView.vue'
  import TechniquesCell from '@/components/Disposition/TechniquesCell.vue'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'
  import ExposureDialog from '@/components/Dialogs/DataFlow/ExposureDialog.vue'
  import DispositionDialog from '@/components/Dialogs/Exposure/DispositionDialog.vue'
  import MitreDialog from '@/components/Dialogs/Mitre/MitreDialog.vue'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import type { HeldExposureAbout } from '@dethernety/dt-core'
  import type { HoldingTarget } from '@/utils/editorLink'
  import type { NotAssessed } from '@/utils/notAssessed'
  import AddIssueButton from '@/components/Issues/AddIssueButton.vue'
  import type { IssueSubject } from '@/utils/issues/issueForm'
  import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
  import type { RiskSubject } from '@/utils/riskRegister/riskForm'
  import { elementName } from '@/utils/elementName'
  import { snackbarColor } from '@/utils/snackbarColor'
  // Async: the item's dialog shows an item's exposures through this panel.
  const DataItemEditor = defineAsyncComponent(() => import('@/components/Dialogs/DataFlow/DataItemEditor.vue').then(m => m.default))

  // Props. `selectedItem` is the host element the exposures belong to — a canvas
  // Node/Edge (the SettingsWindow canvas selection) OR a minimal { id, data: { label } }
  // shape (e.g. a Data item opened from DataDialog). Only `.id` (element id, used as
  // the supersede/create target) and `.data?.label` (display name) are read.
  //
  // `variant` selects the presentation: 'compact' is the in-tab data-table (default);
  // 'expanded' is reserved for the maximized master-detail dialog. Only the compact
  // instance drives the per-tab stale/pending badges — see the count watchers below.
  interface Props {
    selectedItem: Node | Edge | { id: string; data?: { label?: string | null } } | null;
    exposures: Exposure[];
    variant?: 'compact' | 'expanded';
    /** Expanded only: the exposure to open on, with focus on it; the first when it is not in the list. */
    initialExposureId?: string | null;
    /**
     * The rows are the findings about an item, each on its own holder (`holder`): an On column names the holder, an
     * action on a row acts on its holder, and nothing is created here.
     */
    about?: boolean;
    /** The host can open a holding: a finding about held data offers to record the holding's protection. */
    recordHoldings?: boolean;
    /** The host can open the element's own answers: a finding that names one of its questions offers to. */
    openAnswers?: boolean;
    /** Compact only: what no check has looked at, said over the findings. */
    notAssessed?: NotAssessed[];
  }

  const props = withDefaults(defineProps<Props>(), {
    variant: 'compact',
    initialExposureId: null,
    about: false,
    recordHoldings: false,
    openAnswers: false,
    notAssessed: () => [],
  })

  // Emits
  const emit = defineEmits<{
    'updateForm': [];
    /** Parent renders the badge using this count. */
    'update:staleCount': [count: number];
    /** Parent renders the "awaiting review" badge using this count. */
    'update:pendingCount': [count: number];
    /** Compact-only: the host opens the maximized master-detail dialog. */
    'maximize': [];
    /** Compact-only: an exposure's name was followed; the host opens the maximized dialog on it. */
    'open-exposure': [exposureId: string];
    /**
     * Expanded-only: record the protection of the holding a finding is about; the host opens the holding, on the
     * question the finding names.
     */
    'record-holding': [target: HoldingTarget];
    /** Expanded-only: the question a finding names is the element's own; the host opens its answers on it. */
    'open-answers': [key: string];
    /** Compact-only: link a data item to the element. */
    'link-data': [];
  }>()

  // Stores
  const flowStore = useFlowStore()

  // Shared disposition surface (sort, dialog state, messages), see useFindingDisposition: a control's countermeasures
  // use the same.
  const { lifecycleStatus, affirmReasonFor, partitionAndSort, rowClass, ERROR_MESSAGES } = useFindingDisposition()

  // Data
  // Fixed widths, as the Data tab's: one exposure is one line, nothing scrolls sideways, and Description takes only the
  // room left. Each action is in the expanded view; the name opens it on the exposure.
  // A finding about held data, on a holder, names the items, and is decided by recording a holding's protection. In the
  // findings about an item, each row names its holder.
  const isHeldFinding = (item: Exposure): boolean => item.heldData === true
  const aboutOf = (item: Exposure): { id: string, name: string }[] => item.aboutData ?? []
  const holderOf = (item: Exposure): { id: string, name: string } | null =>
    (props.about ? (item as Partial<HeldExposureAbout>).holder ?? null : null)
  const anyAbout = computed(() => !props.about && props.exposures.some(item => aboutOf(item).length > 0))
  const exposureTableHeaders = computed(() => [
    // 260: room for the name beside the widest lifecycle chip ("Confirmed risk").
    { title: 'Name', key: 'name', width: 260 },
    ...(props.about ? [{ title: 'On', key: 'holder', width: 160 }] : []),
    ...(anyAbout.value ? [{ title: 'About', key: 'about', width: 160 }] : []),
    { title: 'Description', key: 'description', minWidth: 0 },
    { title: 'Technique', key: 'exploitedBy', width: 130 },
  ])

  // A held finding's first action: record the protection of the holding it is about. On a holder, for each item the
  // finding is about; in the findings about an item, for that item, on the row's holder.
  // Each target is the item's name, for the menu, and the holding the action emits. On a holder it opens on the question
  // the finding names; from an item's findings it leads to the holder's Data tab, which has no question to open on.
  const questionOf = (item: Exposure): string | undefined => (props.about ? undefined : item.questionKey || undefined)
  const recordTargets = (item: Exposure): { name: string, holding: HoldingTarget }[] => {
    const holderId = props.about ? holderOf(item)?.id : props.selectedItem?.id
    if (!props.recordHoldings || !holderId || !isHeldFinding(item)) return []
    const items = props.about ? aboutOf(item).filter(data => data.id === props.selectedItem?.id) : aboutOf(item)
    const key = questionOf(item)
    return items.map(data => ({ name: data.name, holding: { itemId: data.id, holderId, ...(key && { key }) } }))
  }
  const recordLabel = (item: Exposure): string => (questionOf(item) ? 'Open the question' : 'Record protection for this holding')
  /** The question of the element itself that a finding names, when the host can open it. */
  const answerKeyOf = (item: Exposure): string | undefined => (props.openAnswers && !isHeldFinding(item) ? questionOf(item) : undefined)
  const ABOUT_EMPTY = 'No findings about this item on its holders.'

  // An item a finding is about opens in its own dialog, over this view.
  const itemEditor = ref<{ open: (args: { action: 'edit', itemId: string }) => void } | null>(null)
  const openItem = (itemId: string) => itemEditor.value?.open({ action: 'edit', itemId })
  const SNACK_COLORS = ['error', 'info', 'warning', 'success'] as const
  const onItemSnackBar = (payload: { show: boolean, message: string, color: string }) => {
    const color = SNACK_COLORS.find(c => c === payload.color) ?? 'info'
    snackBar.value = { show: payload.show, message: payload.message, color }
  }

  // The compact table's page and page size, shared with its pager.
  const page = ref(1)
  const pageSize = ref(5)

  // Sort on tab mount only — disposing a row mid-scroll should
  // not make it jump out of the user's viewport.
  const sortedExposures = ref<Exposure[]>([])

  watch(() => props.exposures, next => {
    sortedExposures.value = partitionAndSort(next)
  }, { immediate: true })

  // Expose stale count to parent for the tab badge.
  const exposureStaleCount = computed(() =>
    props.exposures.filter(e => e.dispositionStale === true).length,
  )
  watch(exposureStaleCount, count => {
    // Only the compact (in-tab) instance drives the tab badge. The expanded
    // (dialog) instance is mounted simultaneously and must not double-emit.
    if (props.variant === 'compact') emit('update:staleCount', count)
  }, { immediate: true })

  // Expose the pending (unreviewed) backlog count for the per-tab PendingBadge.
  const exposurePendingCount = computed(() =>
    props.exposures.filter(e => lifecycleStatus(e) === 'pending').length,
  )
  watch(exposurePendingCount, count => {
    // Compact-only emit (see staleCount watcher above).
    if (props.variant === 'compact') emit('update:pendingCount', count)
  }, { immediate: true })

  // The risk the expanded view's Add risk button raises: on this exposure of the element it hangs off, the row's holder
  // in the findings about an item, else this element. None on a row whose holder is not known. A flow's name is its label.
  const riskSubjectOf = (x: Exposure): RiskSubject | null => {
    if (!props.selectedItem?.id || !flowStore.modelId) return null
    const holder = holderOf(x)
    if (props.about && !holder) return null
    return {
      kind: 'exposure',
      modelId: flowStore.modelId,
      elementId: holder ? holder.id : props.selectedItem.id,
      elementLabel: holder ? holder.name : (elementName(props.selectedItem) ?? ''),
      exposure: {
        id: x.id,
        name: x.name || '',
        score: typeof x.score === 'number' ? x.score : null,
        dispositionKind: x.dispositionKind ?? null,
        dispositionedBy: x.dispositionedBy ?? null,
        dispositionedAt: x.dispositionedAt ?? null,
      },
    }
  }

  /**
   * What an issue raised here is about: this exposure, on the row's holder in the findings about an item, else on this
   * element. A row whose holder is not known still has its exposure to link.
   */
  const issueSubjectOf = (x: Exposure): IssueSubject => {
    const holder = holderOf(x)
    const host = props.about || !props.selectedItem?.id
      ? null
      : { id: props.selectedItem.id, name: elementName(props.selectedItem) ?? '' }
    return {
      finding: { id: x.id, name: x.name || '' },
      element: holder ? { id: holder.id, name: holder.name } : host,
      modelId: flowStore.modelId || null,
    }
  }

  // The expanded view. Opened on an exposure, its host calls `focusSelected` once the dialog has entered (after the
  // dialog's own focus capture), so the keyboard starts on the selected item in the list, where the person was.
  const view = ref<{ focusSelected: () => void, showAll: () => void } | null>(null)
  defineExpose({ focusSelected: () => view.value?.focusSelected() })
  /** What a finding is on or about: its holder, or the items it is about. */
  const lineOf = (item: Exposure): string => {
    const holder = holderOf(item)
    if (holder) return `On ${holder.name}`
    return aboutOf(item).length > 0 ? `About ${aboutOf(item).map(data => data.name).join(', ')}` : ''
  }

  // Exposures-related refs
  const showExposureDialog = ref(false)
  const exposureDialogAction = ref<'create' | 'edit'>('create')
  const exposureToEdit = ref('')
  const showExposureDeleteDialog = ref(false)
  const exposureToDelete = ref('')

  // Disposition dialog state (shape from useFindingDisposition).
  const dispositionDialog = ref(emptyDispositionDialogState())

  // Snackbar with optional action button (e.g. Retry on supersede partial-failure).
  const snackBar = ref<SnackBarState>({
    show: false, color: 'success', message: '', action: null,
  })

  const createExposure = () => {
    exposureDialogAction.value = 'create'
    showExposureDialog.value = true
  }

  const editExposure = (exposureId: string) => {
    exposureToEdit.value = exposureId
    exposureDialogAction.value = 'edit'
    showExposureDialog.value = true
  }

  const deleteExposure = (exposureId: string) => {
    exposureToDelete.value = exposureId
    showExposureDeleteDialog.value = true
  }

  const onExposureDelete = async () => {
    if (exposureToDelete.value) {
      // The question has closed itself: its flag follows, or the next Delete would not open it.
      showExposureDeleteDialog.value = false
      const sayFailed = () => {
        snackBar.value = { show: true, color: 'error', message: 'Failed to delete the exposure', action: null }
      }
      try {
        const exposure = props.exposures.find(e => e.id === exposureToDelete.value)
        const deleted = await flowStore.deleteExposure({
          exposureId: exposureToDelete.value,
          // Pass the name so dt-core fires the
          // USER-copy-delete companion call that flips dispositionStale on any
          // SYSTEM exposure superseded by this USER copy.
          exposureName: exposure?.name,
        })
        if (deleted) {
          exposureToDelete.value = ''
          emit('updateForm')
        } else {
          sayFailed()
        }
      } catch (error) {
        console.error('Failed to delete exposure', error)
        sayFailed()
      }
    }
  }

  // The technique whose dialog is open. It has no activator: focus goes back by hand to what opened it.
  const technique = ref<MitreRow | null>(null)
  let refocusTechnique: (() => void) | null = null
  const openTechnique = (entry: MitreRow, refocus: () => void) => {
    technique.value = entry
    refocusTechnique = refocus
  }
  const onTechniqueClosed = async () => {
    technique.value = null
    await nextTick()
    refocusTechnique?.()
    refocusTechnique = null
  }

  // An exposure of your own is never pending: the filter goes, or the new one would not show in the list.
  const onExposureCreated = () => {
    showExposureDialog.value = false
    view.value?.showAll()
    emit('updateForm')
  }

  const onExposureUpdated = () => {
    showExposureDialog.value = false
    emit('updateForm')
  }

  const onExposureDialogClosed = () => {
    showExposureDialog.value = false
    exposureToEdit.value = ''
  }

  const onDeleteCanceled = () => {
    showExposureDeleteDialog.value = false
    exposureToDelete.value = ''
  }

  // Dispose / re-affirm action.
  const onDispose = (item: Exposure) => {
    dispositionDialog.value = dispositionStateFor(item)
  }

  const onDispositionSaved = (_result: DispositionMutationResult) => {
    dispositionDialog.value.show = false
    emit('updateForm')
  }

  const onDispositionCleared = (_result: DispositionMutationResult) => {
    dispositionDialog.value.show = false
    emit('updateForm')
  }

  const onDispositionDialogClose = () => {
    dispositionDialog.value.show = false
  }

  // One-click affirm: confirm a pending finding is a real, live risk. Awaits the
  // mutation and only refreshes on success — the row never shows `confirmed` until
  // the server attributes it, so a `success:false` can't manufacture a false
  // confirmation (it simply stays pending). Undo clears back to pending; the durable
  // "Add note…" path is the affirm-edit dialog on the now-confirmed row.
  const onAffirm = async (item: Exposure) => {
    const result = await flowStore.disposeExposure({
      exposureId: item.id,
      kind: 'AFFIRMED',
      reason: affirmReasonFor('EXPOSURE'),
    })
    if (!result.success) {
      const reason = ERROR_MESSAGES[result.errorCode ?? ''] ?? 'an unexpected error'
      snackBar.value = {
        show: true, color: 'error',
        message: `Couldn't affirm "${findingName(item)}" (${reason}).`,
        action: null,
      }
      return
    }
    emit('updateForm')
    snackBar.value = {
      show: true,
      color: 'success',
      message: `Affirmed "${findingName(item)}" as a live risk.`,
      timeout: 8000, // finite even though it carries an action (Undo)
      action: {
        label: 'Undo',
        handler: async () => {
          snackBar.value.show = false
          const undo = await flowStore.clearDisposition({ exposureId: item.id })
          if (undo.success) {
            emit('updateForm')
          } else {
            const reason = ERROR_MESSAGES[undo.errorCode ?? ''] ?? 'an unexpected error'
            snackBar.value = {
              show: true, color: 'error',
              message: `Couldn't undo — "${findingName(item)}" is still affirmed (${reason}).`,
              action: null,
            }
          }
        },
      },
    }
  }

  // Affirm-edit (re-affirm / "Add note…"): opens the dialog locked to AFFIRMED so the
  // reason can be edited without converting the finding into a disposal.
  const onAffirmEdit = (item: Exposure) => {
    dispositionDialog.value = affirmDialogStateFor(item)
  }

  // A stale live row's Review re-affirms via the affirm-edit dialog when confirmed,
  // or the normal dispose dialog when it's a (stale) disposition.
  const onReview = (item: Exposure) => {
    if (lifecycleStatus(item) === 'confirmed') onAffirmEdit(item)
    else onDispose(item)
  }

  // Supersede orchestration handler.
  const onSupersede = async (item: Exposure) => {
    if (!props.selectedItem) return
    try {
      const { userCopy, systemDispositionResult } = await flowStore.supersedeExposure({
        exposureId: item.id,
        elementId: props.selectedItem.id,
        exposure: item,
      })
      if (!systemDispositionResult.success) {
        const reason = ERROR_MESSAGES[systemDispositionResult.errorCode ?? ''] ?? 'an unexpected error'
        snackBar.value = {
          show: true,
          color: 'warning',
          message: `Your editable copy was created, but marking the original as superseded failed (${reason}).`,
          action: {
            label: 'Retry',
            handler: async () => {
              const retry = await flowStore.disposeExposure({
                exposureId: item.id,
                kind: 'SUPERSEDED',
                reason: `Superseded by user-authored exposure '${userCopy.name}'`,
              })
              if (!retry.success) {
                snackBar.value = {
                  show: true, color: 'error',
                  message: "Couldn't mark the original as superseded. You can dispose of it yourself from its details.",
                  action: null,
                }
              } else {
                snackBar.value = {
                  show: true, color: 'success',
                  message: `Marked the original "${findingName(item)}" as superseded.`,
                  action: null,
                }
                emit('updateForm')
              }
            },
          },
        }
      } else {
        snackBar.value = {
          show: true, color: 'success',
          message: `Created your editable copy of "${findingName(item)}". Edit it from this list.`,
          action: null,
        }
      }
      view.value?.showAll()
      emit('updateForm')
    } catch (err) {
      snackBar.value = {
        show: true, color: 'error',
        message: `Supersede failed: ${err instanceof Error ? err.message : 'unknown error'}`,
        action: null,
      }
    }
  }
</script>

<template>
  <div :class="{ 'exposures-panel-expanded': variant === 'expanded' }">
    <!-- COMPACT: the in-tab data-table (default variant). -->
    <template v-if="variant === 'compact'">
      <!-- Laid out as the Data tab: a toolbar with + over the table, whose rows alone scroll, the shared pager, and
           the expanded view's button in a column of its own beside them, so it never covers a column. That button is
           40px, a size in pixels, which the app's global density does not shrink. -->
      <div v-if="selectedItem" class="st-tab">
        <div class="st-main">
          <div v-if="!about" class="st-toolbar">
            <v-btn
              class="exposures-add"
              color="secondary"
              prepend-icon="mdi-plus"
              variant="outlined"
              @click="createExposure"
            >New exposure</v-btn>
          </div>
          <div v-for="line in notAssessed" :key="line.text" class="not-assessed-line text-body-small">
            <v-icon aria-hidden="true" icon="mdi-eye-off-outline" size="16" />
            <span>{{ line.text }}</span>
            <v-btn v-if="line.linkData" class="not-assessed-link text-none" color="secondary" size="small" variant="text" @click="emit('link-data')">Link data</v-btn>
          </div>
          <v-data-table
            v-model:items-per-page="pageSize"
            v-model:page="page"
            class="exposures-table st-table"
            density="compact"
            fixed-header
            :headers="exposureTableHeaders"
            hide-default-footer
            :items="sortedExposures"
            :no-data-text="about ? ABOUT_EMPTY : 'No exposures yet'"
            :row-props="({ item }) => ({ class: rowClass(item) })"
          >
            <!-- The name opens the expanded view on it. -->
            <template #item.name="{ item }">
              <FindingNameCell finding-type="EXPOSURE" :item="item" @open="emit('open-exposure', $event)" />
            </template>
            <template #item.holder="{ item }">
              <span class="exposure-holder text-truncate">{{ holderOf(item)?.name ?? '' }}</span>
            </template>
            <!-- The items a finding about held data is about, each opening its dialog. -->
            <template #item.about="{ item }">
              <span class="exposure-about" :title="aboutOf(item).map(data => data.name).join(', ')">
                <template v-for="(data, i) in aboutOf(item)" :key="data.id">
                  <button
                    :aria-label="`Open data item ${data.name}`"
                    class="about-link"
                    :data-item-id="data.id"
                    type="button"
                    @click="openItem(data.id)"
                  >{{ data.name }}</button><span v-if="i < aboutOf(item).length - 1">, </span>
                </template>
              </span>
            </template>
            <template #item.description="{ item }">
              <DescriptionCell :text="item.description" />
            </template>
            <template #item.exploitedBy="{ item }">
              <TechniquesCell :techniques="techniquesOfExposure(item)" :unresolved="item.unresolvedReferences" @open="openTechnique" />
            </template>
            <template #bottom>
              <SettingsTablePager v-model:items-per-page="pageSize" v-model:page="page" :length="sortedExposures.length" />
            </template>
          </v-data-table>
        </div>
        <div class="st-aside">
          <v-tooltip location="top" text="Open expanded view">
            <template #activator="{ props: tProps }">
              <v-btn
                v-bind="tProps"
                aria-label="Open expanded view"
                class="exposures-maximize"
                color="secondary"
                icon="mdi-window-maximize"
                size="40"
                variant="text"
                @click="emit('maximize')"
              />
            </template>
          </v-tooltip>
        </div>
      </div>
      <div v-else class="pa-4 text-body-medium text-medium-emphasis">Select an element on the canvas to see its settings.</div>
    </template>

    <!-- EXPANDED: the dialog's body and foot (ExposuresDialog). Not a copy of a finding about held data: it is decided
         per holding, by recording the holding's protection, and the platform refuses a copy. -->
    <FindingsView
      v-else
      ref="view"
      :can-create="!!selectedItem && !about"
      :can-customize="item => !isHeldFinding(item)"
      :count-text="`${sortedExposures.length} ${sortedExposures.length === 1 ? 'exposure' : 'exposures'}`"
      empty-icon="mdi-bug-outline"
      :empty-text="about ? ABOUT_EMPTY : 'No exposures on this element.'"
      finding-type="EXPOSURE"
      :findings="selectedItem ? sortedExposures : []"
      :initial-id="initialExposureId"
      :line-of="lineOf"
      mitre-none="No technique is recorded for this exposure."
      :mitre-of="groupsOfExposure"
      mitre-title="Exploited by"
      noun="exposure"
      @add-note="onAffirmEdit"
      @affirm="onAffirm"
      @create="createExposure"
      @customize="onSupersede"
      @delete="item => deleteExposure(item.id)"
      @dispose="onDispose"
      @edit="item => editExposure(item.id)"
      @open-mitre="openTechnique"
      @review="onReview"
    >
      <template #start="{ item }">
        <AddIssueButton :subject="issueSubjectOf(item)" />
        <AddRiskButton v-if="riskSubjectOf(item)" :subject="riskSubjectOf(item)!" />
      </template>
      <template #first="{ item }">
        <!-- A finding about held data: record the holding's protection first; a menu when it is about several. -->
        <v-btn
          v-if="recordTargets(item).length === 1"
          class="record-holding"
          color="secondary"
          prepend-icon="mdi-shield-edit-outline"
          variant="text"
          @click="emit('record-holding', recordTargets(item)[0].holding)"
        >{{ recordLabel(item) }}</v-btn>
        <v-menu v-else-if="recordTargets(item).length > 1" location="top start">
          <template #activator="{ props: menuProps }">
            <v-btn
              v-bind="menuProps"
              append-icon="mdi-menu-up"
              class="record-holding"
              color="secondary"
              prepend-icon="mdi-shield-edit-outline"
              variant="text"
            >{{ recordLabel(item) }}</v-btn>
          </template>
          <v-list class="py-0" density="compact">
            <v-list-item
              v-for="target in recordTargets(item)"
              :key="target.holding.itemId"
              class="record-holding-item"
              @click="emit('record-holding', target.holding)"
            >
              <v-list-item-title>{{ target.name }}</v-list-item-title>
            </v-list-item>
          </v-list>
        </v-menu>
        <v-btn
          v-if="answerKeyOf(item)"
          class="open-answers"
          color="secondary"
          prepend-icon="mdi-tune-vertical"
          variant="text"
          @click="emit('open-answers', answerKeyOf(item)!)"
        >Open the connection answers</v-btn>
      </template>
    </FindingsView>

    <ExposureDialog
      v-if="showExposureDialog"
      :action="exposureDialogAction"
      :element-id="selectedItem?.id"
      :exposure-id="exposureToEdit ? exposureToEdit : undefined"
      :show-dialog="showExposureDialog"
      @update:exposure-created="onExposureCreated"
      @update:exposure-updated="onExposureUpdated"
      @update:show-dialog="onExposureDialogClosed"
    />
    <MitreDialog v-if="technique" :kind="technique.kind" :mitre-id="technique.id" @close="onTechniqueClosed" />
    <ConfirmDeleteDialog
      v-if="showExposureDeleteDialog"
      :message="`Delete ${findingName(props.exposures.find(exposure => exposure.id === exposureToDelete) ?? {}) || 'this exposure'}? This cannot be undone.`"
      :show="showExposureDeleteDialog"
      title="Delete exposure"
      @delete:canceled="onDeleteCanceled"
      @delete:confirmed="onExposureDelete"
    />

    <!-- Disposition dialog -->
    <DispositionDialog
      v-if="dispositionDialog.show"
      :show-dialog="dispositionDialog.show"
      finding-type="EXPOSURE"
      :finding-id="dispositionDialog.findingId"
      :finding-name="dispositionDialog.findingName"
      :initial-kind="dispositionDialog.initialKind"
      :initial-reason="dispositionDialog.initialReason"
      :is-stale="dispositionDialog.isStale"
      :lock-kind="dispositionDialog.lockKind"
      :initial-dispositioned-by="dispositionDialog.initialDispositionedBy"
      :initial-dispositioned-at="dispositionDialog.initialDispositionedAt"
      @close="onDispositionDialogClose"
      @saved="onDispositionSaved"
      @cleared="onDispositionCleared"
    />

    <!-- Snackbar with optional action button (Retry on supersede partial-failure;
         Undo on affirm). An explicit timeout overrides the action ? -1 default so the
         affirm Undo snackbar still auto-dismisses. -->
    <v-snackbar
      v-model="snackBar.show"
      :color="snackbarColor(snackBar.color)"
      :timeout="snackBar.timeout ?? (snackBar.action ? -1 : 8000)"
      top
    >
      <span>{{ snackBar.message }}</span>
      <template v-if="snackBar.action" #actions>
        <v-btn color="foreground" variant="text" @click="snackBar.action?.handler()">{{ snackBar.action.label }}</v-btn>
      </template>
    </v-snackbar>

    <!-- An item a finding is about, opened from the About column. Not tied to the list: a save in the item's dialog can
         leave no finding that names an item, and the dialog must stay. It renders nothing until it is opened. -->
    <DataItemEditor
      v-if="!about"
      ref="itemEditor"
      @update:snack-bar="onItemSnackBar"
    />
  </div>
</template>

<!-- The compact table's layout, shared with the other settings tabs: the 300px frame, the toolbar, the expanded view's
     column, and the table at fixed widths. -->
<style scoped src="./SettingsTabs/settingsTable.css"></style>

<style scoped>
  /* Over the table, whose rows give it the room: they scroll. */
  .not-assessed-line {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 0 8px;
  }
  /* The items' names, cut at the column's edge, whole in the tooltip. */
  .exposure-about {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* An item a finding is about, a link: in the secondary colour at 500, underlined on hover and focus. */
  .about-link {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-align: start;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .about-link:hover,
  .about-link:focus-visible {
    text-decoration: underline;
  }
  .about-link:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* The light theme's secondary is a dark grey on a blue-grey surface: the on-surface colour, always underlined. */
  .v-theme--light .about-link {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* Expanded: the body and the foot fill the height the dialog has left under its title bar. */
  .exposures-panel-expanded {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
</style>
