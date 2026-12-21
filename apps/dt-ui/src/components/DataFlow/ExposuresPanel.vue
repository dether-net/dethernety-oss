<script setup lang="ts">
  import { ref, computed, defineAsyncComponent, nextTick, watch } from 'vue'
  import type { CanvasEdge as Edge, CanvasNode as Node } from '@/utils/canvasModel'
  import {
    Class, Exposure,
    type DispositionMutationResult,
  } from '@dethernety/dt-core'
  import { useFlowStore } from '@/stores/flowStore'
  import { useIssueStore } from '@/stores/issueStore'
  import { useRouter } from 'vue-router'
  import {
    useFindingDisposition,
    emptyDispositionDialogState,
    dispositionStateFor,
    affirmDialogStateFor,
    type SnackBarState,
  } from '@/composables/useFindingDisposition'
  import { getPageDisplayName } from '@/utils/dataFlowUtils'
  import { mitreUrl } from '@/utils/mitreUrl'
  import DescriptionCell from '@/components/DataFlow/SettingsTabs/DescriptionCell.vue'
  import SettingsTablePager from '@/components/DataFlow/SettingsTabs/SettingsTablePager.vue'
  import ExposureDialog from '@/components/Dialogs/DataFlow/ExposureDialog.vue'
  import DispositionDialog from '@/components/Dialogs/Exposure/DispositionDialog.vue'
  import LifecycleBadge from '@/components/Disposition/LifecycleBadge.vue'
  import UnresolvedReferencesBadge from '@/components/Disposition/UnresolvedReferencesBadge.vue'
  import AttackTechniqueDialog from '@/components/Dialogs/Mitre/AttackTechniqueDialog.vue'
  import ConfirmDeleteDialog from '@/components/Dialogs/General/ConfirmDeleteDialog.vue'
  import IssueDialog from '@/components/Dialogs/Issues/IssueDialog.vue'
  import type { HeldExposureAbout } from '@dethernety/dt-core'
  import type { HoldingTarget } from '@/utils/editorLink'
  import type { NotAssessed } from '@/utils/notAssessed'
  import AddRiskButton from '@/components/Risks/AddRiskButton.vue'
  import type { RiskSubject } from '@/utils/riskRegister/riskForm'
  import { elementName } from '@/utils/elementName'
  // Async: the item's dialog shows an item's exposures through this panel.
  const DataItemEditor = defineAsyncComponent(() => import('@/components/Dialogs/DataFlow/DataItemEditor.vue').then(m => m.default))

  // Props. `selectedItem` is the host element the exposures belong to — a canvas
  // Node/Edge (the SettingsWindow canvas selection) OR a minimal { id, data: { label } }
  // shape (e.g. a Data entity opened from DataDialog). Only `.id` (element id, used as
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
    'redirect:issue': [];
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
  const issueStore = useIssueStore()
  const router = useRouter()

  // Shared disposition surface (provenance, kind label, sort, dialog state) —
  // see useFindingDisposition. The Exposure tab and the
  // ControlDialog countermeasures sub-table consume the same helpers.
  const {
    provenanceInfo,
    isUserAuthored,
    dispositionKindLabel,
    lifecycleStatus,
    affirmReasonFor,
    partitionAndSort,
    rowClass,
    DISPOSE_ICON,
    AFFIRM_ICON,
    ERROR_MESSAGES,
  } = useFindingDisposition()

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

  /** An exposure's name as shown. */
  const exposureName = (item: Exposure): string => item.name?.replaceAll('_', ' ') ?? ''
  /** Every technique of an exposure, ATT&CK then ATLAS: its id, its title, and where it opens. */
  const techniquesOf = (item: Exposure) => [
    ...((item as { exploitedBy?: { id: string, attack_id: string, name: string }[] }).exploitedBy ?? [])
      .map(t => ({ key: t.id, id: t.attack_id, name: t.name, attackId: t.attack_id as string | null, href: null as string | null })),
    ...((item as { exploitedByAtlas?: { id: string, atlas_id: string, name: string }[] }).exploitedByAtlas ?? [])
      .map(t => ({ key: t.id, id: t.atlas_id, name: t.name, attackId: null as string | null, href: mitreUrl(t.atlas_id) ?? null })),
  ]
  /** The cell's tooltip: every technique, one a line. */
  const techniquesTip = (item: Exposure): string => techniquesOf(item).map(t => `${t.id} ${t.name}`).join('\n')
  /** The name of "+N", the button that opens the list of every technique. */
  const moreLabel = (count: number): string => (count === 1 ? '1 more technique' : `${count} more techniques`)
  /** The exposure whose techniques' tooltip is open: by hover, or while focus is in its line. */
  const techTipFor = ref<string | null>(null)
  const setTechTip = (exposureId: string, open: boolean) => {
    if (open) techTipFor.value = exposureId
    else if (techTipFor.value === exposureId) techTipFor.value = null
  }
  /** The exposure whose list of techniques is open: its tooltip stays closed meanwhile, so the two never overlap. */
  const techMenuFor = ref<string | null>(null)
  const onTechMenu = (exposureId: string, open: boolean) => {
    // Closed too when the list closes: while it was open, the tooltip's own close on the pointer leaving was dropped.
    setTechTip(exposureId, false)
    if (open) techMenuFor.value = exposureId
    else if (techMenuFor.value === exposureId) techMenuFor.value = null
  }
  /** Whether an element has the browser's keyboard focus; false where `:focus-visible` is not supported. */
  const hasKeyboardFocus = (el: EventTarget | null): boolean => {
    try {
      return el instanceof Element && el.matches(':focus-visible')
    } catch {
      return false
    }
  }
  /**
   * Keyboard focus in the line opens the tooltip. A focus a click gives, or the one given back to "+N" or the first id
   * after a mouse user closes a technique's dialog, does not: hover is how a mouse opens it, and one opened by focus
   * would stay until focus left the line, over the row's other tooltips.
   */
  const onTechFocusIn = (event: FocusEvent, exposureId: string) => {
    if (hasKeyboardFocus(event.target)) setTechTip(exposureId, true)
  }
  /** Focus leaving the line closes the tooltip; focus moving within it does not. */
  const onTechFocusOut = (event: FocusEvent, exposureId: string) => {
    const line = event.currentTarget as HTMLElement | null
    if (event.relatedTarget instanceof Node && line?.contains(event.relatedTarget)) return
    setTechTip(exposureId, false)
  }
  /**
   * The pointer: it opens the tooltip, and leaving closes it, unless keyboard focus is still in the line. A mouse user's
   * focus there (after a click, or given back after a technique's dialog) does not hold it open.
   */
  const onTechHover = (exposureId: string, open: boolean) => {
    if (!open) {
      const line = [...document.querySelectorAll<HTMLElement>('.tech-line[data-exposure-id]')].find(el => el.dataset.exposureId === exposureId)
      const active = document.activeElement
      if (line?.contains(active) && hasKeyboardFocus(active)) return
    }
    setTechTip(exposureId, open)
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

  // ---------------------------------------------------------------------------
  // Expanded (master-detail) selection. Only meaningful in the 'expanded' variant
  // (the maximized dialog); inert in 'compact'. Track the id (not the object) so the
  // selection survives the refetch after every action — props.exposures comes back
  // as a fresh array with new object refs. selectedExposure re-resolves by id.
  // ---------------------------------------------------------------------------
  const selectedExposureId = ref<string | null>(null)
  const selectedExposure = computed<Exposure | null>(() =>
    sortedExposures.value.find(e => e.id === selectedExposureId.value) ?? null,
  )

  // The selected exposure left the list (deleted, or replaced as its facts changed): nothing is selected until the person
  // picks one, so no action lands on another exposure that took its place.
  const selectionGone = ref(false)
  const listRoot = ref<HTMLElement | null>(null)
  /** The detail pane's status line: always there, so a screen reader hears its text change. */
  const goneLine = ref<HTMLElement | null>(null)
  const selectExposure = (id: string) => {
    selectionGone.value = false
    selectedExposureId.value = id
  }

  // The risk the expanded view's Add risk button raises: on this exposure of the element it hangs off, the row's holder
  // in the findings about an item, else this element. None on a row whose holder is not known. A flow's name is its label.
  const riskSubject = computed<RiskSubject | null>(() => {
    const x = selectedExposure.value
    if (!x?.id || !props.selectedItem?.id || !flowStore.modelId) return null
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
  })

  // Source the selection watch from sortedExposures (not props.exposures) so it runs
  // AFTER sortedExposures is repopulated, and re-resolve by id: keep the current
  // selection when it still exists (supersede keeps the original, id unchanged).
  watch(() => sortedExposures.value, list => {
    if (props.variant !== 'expanded' || selectionGone.value) return
    if (selectedExposureId.value) {
      if (list.some(e => e.id === selectedExposureId.value)) return
      // Before the detail is taken down: focus in it, or on nothing (its confirmation has closed), goes to the list.
      const active = document.activeElement
      const refocus = active === null || active === document.body || goneLine.value?.parentElement?.contains(active) === true
      selectionGone.value = true
      selectedExposureId.value = null
      if (refocus) void nextTick(() => listRoot.value?.querySelector<HTMLElement>('[data-exposure-id]')?.focus())
      return
    }
    // As it opens: the exposure asked for, when it is there; else the first.
    const asked = props.initialExposureId
    selectedExposureId.value = asked && list.some(e => e.id === asked) ? asked : (list[0]?.id ?? null)
  }, { immediate: true })

  // Opened on an exposure: its host calls this once the dialog has entered (after the dialog's own focus capture), so
  // the keyboard starts on the selected item in the list, where the person was.
  const focusSelected = () => {
    const id = selectedExposureId.value
    if (!id) return
    ;[...(listRoot.value?.querySelectorAll<HTMLElement>('[data-exposure-id]') ?? [])]
      .find(el => el.dataset.exposureId === id)?.focus()
  }
  defineExpose({ focusSelected })

  // Disposition block visibility — derived from the shared lifecycleStatus (NOT a
  // re-encoded forensic guard), so an unattributed AFFIRMED (derived 'pending') never
  // renders a "by —" provenance line, and the rule can't drift from the composable.
  const showDispositionBlock = computed(() => {
    const e = selectedExposure.value
    return !!e && e.dispositionKind != null && lifecycleStatus(e) !== 'pending'
  })

  // Format an ISO timestamp for display, mirroring DispositionDialog so the
  // disposition date reads consistently across the feature (raw ISO otherwise).
  const formatDate = (iso?: string | null): string => {
    if (!iso) return ''
    try {
      return new Date(iso).toLocaleString()
    } catch {
      return iso
    }
  }

  // Exposures-related refs
  const showExposureDialog = ref(false)
  const exposureDialogAction = ref<'create' | 'edit'>('create')
  const exposureToEdit = ref('')
  const showAttackTechniqueDialog = ref(false)
  const attackTechniqueId = ref('')
  const showExposureDeleteDialog = ref(false)
  const exposureToDelete = ref('')

  const showIssueDialog = ref(false)
  const issueClass = ref<Class | null>(null)
  const issueExposureId = ref('')
  const issueName = ref('')
  const issueDescription = ref('')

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
          showExposureDeleteDialog.value = false
          exposureToDelete.value = ''
          emit('updateForm')
        }
      } catch (error) {
        console.error('Failed to delete exposure', error)
      }
    }
  }

  // What opened the technique's dialog in the compact table: a row's first id, or its "+N" (whose list item is gone once
  // the list closes). The dialog has no activator, and a click need not focus what it clicks (Safari, Firefox on
  // macOS), so focus goes back to it by hand when the dialog closes.
  type TechOpener = { exposureId: string, kind: 'first' | 'more' }
  const panelRoot = ref<HTMLElement | null>(null)
  let techOpener: TechOpener | null = null
  const openAttackTechniqueDialog = (techniqueId: string, opener: TechOpener | null = null) => {
    techOpener = opener
    attackTechniqueId.value = techniqueId
    showAttackTechniqueDialog.value = true
  }

  const onExposureCreated = () => {
    showExposureDialog.value = false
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

  const onAttackTechniqueDialogClosed = async () => {
    showAttackTechniqueDialog.value = false
    attackTechniqueId.value = ''
    const opener = techOpener
    techOpener = null
    if (!opener) return
    await nextTick()
    const line = [...(panelRoot.value?.querySelectorAll<HTMLElement>('.tech-line[data-exposure-id]') ?? [])]
      .find(el => el.dataset.exposureId === opener.exposureId)
    line?.querySelector<HTMLElement>(opener.kind === 'first' ? '.tech-link' : '.tech-more')?.focus()
  }

  // The element an issue about a finding is on: the row's holder in the findings about an item (the item stays among
  // the issue's elements), else the host.
  const issueHostFor = (exposureId: string): { id: string, label: string } => {
    const exposure = props.exposures.find(e => e.id === exposureId)
    const holder = exposure ? holderOf(exposure) : null
    return holder
      ? { id: holder.id, label: holder.name }
      : { id: props.selectedItem?.id || '', label: elementName(props.selectedItem) ?? '' }
  }
  /** What follows a finding's name in an issue about it: " Issue on <host>", or " Issue" for a host with no name. */
  const issueOn = (exposureId: string): string => {
    const label = issueHostFor(exposureId).label
    return label ? ` Issue on ${label}` : ' Issue'
  }
  const issueElementIds = (exposureId: string): string[] => {
    const host = issueHostFor(exposureId).id
    const item = props.selectedItem?.id || ''
    return [host, ...(item && item !== host ? [item] : []), flowStore.selectedItem?.id || '', flowStore.modelId || '']
  }

  const onAddIssue = (data: {issueClass: Class, id: string, name: string, description: string}) => {
    issueClass.value = data.issueClass
    issueExposureId.value = data.id
    issueName.value = data.name + issueOn(data.id)
    issueDescription.value = 'Exposure: ' + data.description
    showIssueDialog.value = true
  }

  const onCopyToIssue = (data: {id: string, name: string, description: string}) => {
    const currentRoute = router.currentRoute.value
    const returnTo = {
      name: getPageDisplayName(currentRoute.path),
      path: currentRoute.path,
      query: { ...currentRoute.query },
    }
    issueStore.setIssueDataClipboard({
      name: data.name,
      // As FindingIssueDialog writes it: the finding's own text after a colon.
      description: data.name + issueOn(data.id) + (data.description ? ': ' + data.description : ''),
      // Attach the host element (props.selectedItem — the Data entity when this tab is
      // reused inside DataDialog; the row's holder, then the item, in the findings about
      // an item) as well as the canvas selection, matching the create path's element set.
      // Sourcing only flowStore.selectedItem dropped the Data entity from board issues
      // raised off a Data-entity exposure.
      elementIds: [data.id, ...issueElementIds(data.id)],
      returnTo,
    })
    emit('redirect:issue')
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
        message: `Couldn't affirm "${item.name}" (${reason}).`,
        action: null,
      }
      return
    }
    emit('updateForm')
    snackBar.value = {
      show: true,
      color: 'success',
      message: `Affirmed "${item.name}" as a live risk.`,
      timeout: 6000, // finite even though it carries an action (Undo)
      action: {
        label: 'Undo',
        handler: async () => {
          const undo = await flowStore.clearDisposition({ exposureId: item.id })
          if (undo.success) {
            emit('updateForm')
          } else {
            const reason = ERROR_MESSAGES[undo.errorCode ?? ''] ?? 'an unexpected error'
            snackBar.value = {
              show: true, color: 'error',
              message: `Couldn't undo — "${item.name}" is still affirmed (${reason}).`,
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
                  message: "Couldn't mark the original as superseded. You can dispose it manually from the actions column.",
                  action: null,
                }
              } else {
                snackBar.value = {
                  show: true, color: 'success',
                  message: `Marked the original "${item.name}" as superseded.`,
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
          message: `Created your editable copy of "${item.name}". Edit it from this list.`,
          action: null,
        }
      }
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
  <div ref="panelRoot" :class="{ 'exposures-panel-expanded': variant === 'expanded' }">
    <!-- COMPACT: the in-tab data-table (default variant). -->
    <template v-if="variant === 'compact'">
      <!-- Laid out as the Data tab: a toolbar with + over the table, whose rows alone scroll, the shared pager, and
           the expanded view's button in a column of its own beside them, so it never covers a column. Both buttons
           40px round, a size in pixels, which the app's global density does not shrink. -->
      <div v-if="selectedItem" class="st-tab">
        <div class="st-main">
          <div v-if="!about" class="st-toolbar">
            <v-btn
              aria-label="New exposure"
              class="exposures-add"
              color="secondary"
              icon="mdi-plus"
              size="40"
              variant="outlined"
              @click="createExposure"
            />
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
            :no-data-text="about ? ABOUT_EMPTY : undefined"
            :row-props="({ item }) => ({ class: rowClass(item) })"
          >
            <!-- One line: provenance, the name (cut, whole in its tooltip), its badge. The name opens the expanded view
                 on it. -->
            <template #item.name="{ item }">
              <div class="exposure-name-line d-flex align-center">
                <v-tooltip v-if="provenanceInfo(item).kind !== 'none'" :text="provenanceInfo(item).tooltip" location="top">
                  <template #activator="{ props: tooltipProps }">
                    <v-icon
                      v-bind="tooltipProps"
                      :color="provenanceInfo(item).iconColor"
                      size="18"
                      class="mr-2 exposure-provenance"
                      :icon="provenanceInfo(item).iconName"
                    />
                  </template>
                </v-tooltip>
                <v-tooltip location="top" :text="exposureName(item)">
                  <template #activator="{ props: nameProps }">
                    <button
                      v-bind="nameProps"
                      :aria-label="`Open ${exposureName(item)}`"
                      class="text-truncate text-capitalize name-link"
                      :data-exposure-id="item.id"
                      type="button"
                      @click="emit('open-exposure', item.id)"
                    >{{ exposureName(item) }}</button>
                  </template>
                </v-tooltip>
                <span class="ml-2 exposure-badge"><LifecycleBadge finding-type="EXPOSURE" inline :item="item" /></span>
              </div>
            </template>
            <template #item.holder="{ item }">
              <span class="exposure-holder text-truncate">{{ holderOf(item)?.name ?? '' }}</span>
            </template>
            <!-- The items a finding about held data is about, each opening its dialog. -->
            <template #item.about="{ item }">
              <span class="exposure-about">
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
            <!-- The first technique's id, then "+N" for the rest, which opens a list of every technique. The id is cut by
                 its own box, so "+N" always shows. ATT&CK opens the technique's dialog; ATLAS links to atlas.mitre.org
                 (there is no in-app ATLAS view). The line's tooltip lists each technique with its title. -->
            <template #item.exploitedBy="{ item }">
              <div class="tech-cell">
                <template v-if="techniquesOf(item).length > 0">
                  <!-- Driven: focus on the id or on "+N" is not focus on the line, which hover opens, so keyboard focus
                       in the line opens it too, and keeps it open while it stays there, whatever the pointer does. -->
                  <v-tooltip
                    content-class="exposure-tech-tooltip"
                    location="top"
                    :model-value="techTipFor === item.id && techMenuFor !== item.id"
                    :text="techniquesTip(item)"
                    @update:model-value="(open: boolean) => onTechHover(item.id, open)"
                  >
                    <template #activator="{ props: techProps }">
                      <span
                        v-bind="techProps"
                        class="tech-line"
                        :data-exposure-id="item.id"
                        @focusin="onTechFocusIn($event, item.id)"
                        @focusout="onTechFocusOut($event, item.id)"
                      >
                        <template v-for="tech in techniquesOf(item).slice(0, 1)" :key="tech.key">
                          <button
                            v-if="tech.attackId"
                            :aria-label="`${tech.id}, ${tech.name}`"
                            class="tech-link"
                            type="button"
                            @click="openAttackTechniqueDialog(tech.attackId, { exposureId: item.id, kind: 'first' })"
                          >{{ tech.id }}</button>
                          <a
                            v-else
                            :aria-label="`${tech.id}, ${tech.name}`"
                            class="tech-link"
                            :href="tech.href ?? undefined"
                            rel="noopener noreferrer"
                            target="_blank"
                          >{{ tech.id }}</a>
                        </template>
                        <v-menu
                          v-if="techniquesOf(item).length > 1"
                          location="bottom start"
                          @update:model-value="(open: boolean) => onTechMenu(item.id, open)"
                        >
                          <template #activator="{ props: menuProps }">
                            <button
                              v-bind="menuProps"
                              :aria-label="moreLabel(techniquesOf(item).length - 1)"
                              class="tech-more"
                              type="button"
                            >+{{ techniquesOf(item).length - 1 }}</button>
                          </template>
                          <v-list class="py-0" density="compact">
                            <template v-for="tech in techniquesOf(item)" :key="tech.key">
                              <v-list-item
                                v-if="tech.attackId"
                                class="tech-menu-item"
                                @click="openAttackTechniqueDialog(tech.attackId, { exposureId: item.id, kind: 'more' })"
                              >
                                <v-list-item-title>{{ tech.id }} {{ tech.name }}</v-list-item-title>
                              </v-list-item>
                              <v-list-item
                                v-else
                                class="tech-menu-item"
                                :href="tech.href ?? undefined"
                                rel="noopener noreferrer"
                                target="_blank"
                              >
                                <v-list-item-title>{{ tech.id }} {{ tech.name }}</v-list-item-title>
                              </v-list-item>
                            </template>
                          </v-list>
                        </v-menu>
                      </span>
                    </template>
                  </v-tooltip>
                </template>
                <template v-else>
                  <span aria-hidden="true" class="text-medium-emphasis">—</span>
                  <span class="d-sr-only">No technique</span>
                </template>
                <UnresolvedReferencesBadge :references="item.unresolvedReferences" />
              </div>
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
      <v-alert v-else type="info">No item selected.</v-alert>
    </template>

    <!-- EXPANDED: master-detail layout for the maximized dialog. -->
    <template v-else>
      <v-row v-if="selectedItem && sortedExposures.length" class="exposures-expanded ma-0" no-gutters>
        <!-- List pane -->
        <v-col cols="4" class="exposures-list pa-0 border-e-thin">
          <div v-if="!about" class="d-flex justify-end pa-2">
            <v-tooltip text="Add exposure" location="top">
              <template #activator="{ props: tProps }">
                <v-btn
                  v-bind="tProps"
                  aria-label="Add exposure"
                  color="secondary"
                  icon="mdi-plus"
                  size="small"
                  variant="outlined"
                  @click="createExposure"
                />
              </template>
            </v-tooltip>
          </div>
          <div ref="listRoot">
            <v-list class="py-0" density="compact">
              <v-list-item
                v-for="ex in sortedExposures"
                :key="ex.id"
                :active="ex.id === selectedExposureId"
                :class="rowClass(ex)"
                :data-exposure-id="ex.id"
                @click="selectExposure(ex.id)"
              >
                <template #prepend>
                  <v-icon
                    v-if="provenanceInfo(ex).kind !== 'none'"
                    :color="provenanceInfo(ex).iconColor"
                    :icon="provenanceInfo(ex).iconName"
                    size="18"
                  />
                </template>
                <v-list-item-title class="text-capitalize">{{ ex.name?.replaceAll('_', ' ') }}</v-list-item-title>
                <v-list-item-subtitle v-if="holderOf(ex)" class="exposure-list-holder">On {{ holderOf(ex)!.name }}</v-list-item-subtitle>
                <v-list-item-subtitle v-else-if="aboutOf(ex).length > 0" class="exposure-list-about">
                  About {{ aboutOf(ex).map(data => data.name).join(', ') }}
                </v-list-item-subtitle>
                <template #append>
                  <LifecycleBadge :item="ex" finding-type="EXPOSURE" />
                  <span
                    v-if="lifecycleStatus(ex) === 'pending'"
                    class="text-body-small text-medium-emphasis ml-1"
                  >(pending)</span>
                </template>
              </v-list-item>
            </v-list>
          </div>
        </v-col>

        <!-- Detail pane. Fully gated on selectedExposure so a refetch null-window
             (or a just-deleted row) can't dereference undefined. -->
        <v-col cols="8" class="exposures-detail">
          <p
            ref="goneLine"
            :class="['exposures-gone', 'text-medium-emphasis', { 'pa-4': selectionGone }]"
            role="status"
          >{{ selectionGone ? 'This finding is no longer listed. Select another one.' : '' }}</p>
          <template v-if="selectedExposure">
            <!-- Head: the name and the actions, fixed above the scrolling body so the actions keep their place
                 whatever the exposure's length. -->
            <div class="exposures-detail-head px-4 pt-4">
              <div class="d-flex align-center mb-2">
                <v-tooltip
                  v-if="provenanceInfo(selectedExposure).kind !== 'none'"
                  :text="provenanceInfo(selectedExposure).tooltip"
                  location="top"
                >
                  <template #activator="{ props: tProps }">
                    <v-icon
                      v-bind="tProps"
                      class="mr-2"
                      :color="provenanceInfo(selectedExposure).iconColor"
                      :icon="provenanceInfo(selectedExposure).iconName"
                      size="20"
                    />
                  </template>
                </v-tooltip>
                <span class="text-title-large text-capitalize">{{ selectedExposure.name?.replaceAll('_', ' ') }}</span>
                <LifecycleBadge :item="selectedExposure" class="ml-2" finding-type="EXPOSURE" />
                <span
                  v-if="lifecycleStatus(selectedExposure) === 'pending'"
                  class="text-body-small text-medium-emphasis ml-2"
                >(pending)</span>
              </div>
              <!-- A finding about held data names its items here too, as the list does. -->
              <p
                v-if="!holderOf(selectedExposure) && aboutOf(selectedExposure).length > 0"
                class="exposures-detail-about text-body-medium text-medium-emphasis mb-2"
              >About {{ aboutOf(selectedExposure).map(data => data.name).join(', ') }}</p>

              <!-- State-gated action bar. Replicates the compact ladder's v-if/v-else-if
                   ORDER exactly (stale before pending, etc.), reusing the same handlers. -->
              <div class="d-flex align-center flex-wrap ga-1 mb-2">
                <!-- A finding about held data: record the holding's protection first; a menu when it is about several. -->
                <v-btn
                  v-if="recordTargets(selectedExposure).length === 1"
                  class="record-holding"
                  color="secondary"
                  prepend-icon="mdi-shield-edit-outline"
                  variant="text"
                  @click="emit('record-holding', recordTargets(selectedExposure)[0].holding)"
                >{{ recordLabel(selectedExposure) }}</v-btn>
                <v-menu v-else-if="recordTargets(selectedExposure).length > 1" location="bottom start">
                  <template #activator="{ props: menuProps }">
                    <v-btn
                      v-bind="menuProps"
                      append-icon="mdi-menu-down"
                      class="record-holding"
                      color="secondary"
                      prepend-icon="mdi-shield-edit-outline"
                      variant="text"
                    >{{ recordLabel(selectedExposure) }}</v-btn>
                  </template>
                  <v-list class="py-0" density="compact">
                    <v-list-item
                      v-for="target in recordTargets(selectedExposure)"
                      :key="target.holding.itemId"
                      class="record-holding-item"
                      @click="emit('record-holding', target.holding)"
                    >
                      <v-list-item-title>{{ target.name }}</v-list-item-title>
                    </v-list-item>
                  </v-list>
                </v-menu>
                <v-btn
                  v-if="answerKeyOf(selectedExposure)"
                  class="open-answers"
                  color="secondary"
                  prepend-icon="mdi-tune-vertical"
                  variant="text"
                  @click="emit('open-answers', answerKeyOf(selectedExposure)!)"
                >Open the connection answers</v-btn>
                <!-- Lifecycle (leads) -->
                <v-btn
                  v-if="isUserAuthored(selectedExposure)"
                  color="error"
                  prepend-icon="mdi-trash-can"
                  variant="text"
                  @click="deleteExposure(selectedExposure.id)"
                >Delete</v-btn>
                <v-btn
                  v-else-if="selectedExposure.dispositionStale"
                  color="warning"
                  prepend-icon="mdi-refresh"
                  variant="text"
                  @click="onReview(selectedExposure)"
                >Review</v-btn>
                <template v-else-if="lifecycleStatus(selectedExposure) === 'pending'">
                  <v-btn color="info" :prepend-icon="AFFIRM_ICON" variant="text" @click="onAffirm(selectedExposure)">Affirm</v-btn>
                  <v-btn color="secondary" :prepend-icon="DISPOSE_ICON" variant="text" @click="onDispose(selectedExposure)">Dispose</v-btn>
                </template>
                <v-btn
                  v-else-if="lifecycleStatus(selectedExposure) === 'confirmed'"
                  color="tertiary"
                  prepend-icon="mdi-note-edit-outline"
                  variant="text"
                  @click="onAffirmEdit(selectedExposure)"
                >Add note</v-btn>
                <v-btn
                  v-else
                  color="tertiary"
                  :prepend-icon="DISPOSE_ICON"
                  variant="text"
                  @click="onDispose(selectedExposure)"
                >Edit disposition</v-btn>

                <!-- Structural: edit (USER) | supersede (live SYSTEM). A finding about held data is never superseded: it
                     is decided per holding, by recording the holding's protection, and the platform refuses it. -->
                <v-btn
                  v-if="isUserAuthored(selectedExposure)"
                  prepend-icon="mdi-pencil"
                  variant="text"
                  @click="editExposure(selectedExposure.id)"
                >Edit</v-btn>
                <v-btn
                  v-else-if="lifecycleStatus(selectedExposure) !== 'disposed' && !isHeldFinding(selectedExposure)"
                  color="secondary"
                  prepend-icon="mdi-content-duplicate"
                  variant="text"
                  @click="onSupersede(selectedExposure)"
                >Customize</v-btn>

                <v-spacer />

                <!-- Risk: its own labelled button, not an entry of the issue speed-dial. -->
                <AddRiskButton v-if="riskSubject" :subject="riskSubject" />

                <!-- Issue (last), at the right edge: the wrapper keeps the selector's v-fab, a growing flex item,
                     from taking half the free space from the spacer. -->
                <div class="flex-0-0">
                  <IssueSelector
                    :id="selectedExposure.id || ''"
                    :name="selectedExposure.name || ''"
                    :description="selectedExposure.description || ''"
                    @add:issue="onAddIssue"
                    @copy:issue="onCopyToIssue"
                  />
                </div>
              </div>
              <v-divider />
            </div>

            <!-- Body: scrolls on its own below the head. -->
            <div class="exposures-detail-body px-4 py-3">
              <!-- Disposition block (only when the finding carries an attributed disposition). First, as the record
                   that Review and Edit disposition act on. -->
              <v-sheet v-if="showDispositionBlock" class="pa-3 mb-3 rounded border-thin">
                <div class="d-flex align-center mb-1">
                  <span class="text-title-small">Disposition ({{ dispositionKindLabel(selectedExposure.dispositionKind) }})</span>
                  <v-chip
                    v-if="selectedExposure.dispositionStale"
                    class="ml-2"
                    color="warning"
                    size="x-small"
                    variant="flat"
                  >Stale — needs review</v-chip>
                </div>
                <div
                  v-if="selectedExposure.dispositionedBy || selectedExposure.dispositionedAt"
                  class="text-body-small text-medium-emphasis"
                >
                  by {{ selectedExposure.dispositionedBy || 'unknown' }}<span v-if="selectedExposure.dispositionedAt"> · {{ formatDate(selectedExposure.dispositionedAt) }}</span>
                </div>
                <p v-if="selectedExposure.dispositionReason" class="text-body-medium mt-1 mb-0">{{ selectedExposure.dispositionReason }}</p>
              </v-sheet>

              <!-- Description -->
              <p v-if="selectedExposure.description" class="text-body-medium mb-3">{{ selectedExposure.description }}</p>

              <!-- Metadata strip (only fields that are present). "Score" — not "CVSS":
                   the platform score is a 0–10 CVSS-like triage value, not strict CVSS. -->
              <div class="d-flex flex-wrap ga-2 mb-3">
                <v-chip v-if="selectedExposure.score != null" size="small" variant="tonal">Score {{ selectedExposure.score }}</v-chip>
                <v-chip v-if="selectedExposure.attackVector" size="small" variant="tonal">Vector {{ selectedExposure.attackVector }}</v-chip>
                <v-chip v-if="selectedExposure.type" size="small" variant="outlined">{{ selectedExposure.type }}</v-chip>
                <v-chip v-if="selectedExposure.category" size="small" variant="outlined">{{ selectedExposure.category }}</v-chip>
              </div>

              <!-- Exploited by -->
              <div
                v-if="selectedExposure.exploitedBy?.length || selectedExposure.exploitedByAtlas?.length || selectedExposure.unresolvedReferences?.length"
                class="mb-3"
              >
                <div class="text-title-small mb-1">
                  Exploited by
                  <UnresolvedReferencesBadge :references="selectedExposure.unresolvedReferences" />
                </div>
                <v-list class="py-0" density="compact">
                  <v-list-item
                    v-for="t in selectedExposure.exploitedBy"
                    :key="t.id"
                    class="px-2 rounded"
                    @click="openAttackTechniqueDialog(t.attack_id)"
                  >
                    <v-list-item-title>{{ t.name }} ({{ t.attack_id }})</v-list-item-title>
                    <v-list-item-subtitle v-if="t.description" class="text-wrap">{{ t.description }}</v-list-item-subtitle>
                  </v-list-item>
                  <v-list-item
                    v-for="t in selectedExposure.exploitedByAtlas || []"
                    :key="t.id"
                    class="px-2 rounded"
                    :href="mitreUrl(t.atlas_id) ?? undefined"
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <v-list-item-title>{{ t.name }} ({{ t.atlas_id }}) — MITRE ATLAS</v-list-item-title>
                    <v-list-item-subtitle v-if="t.description" class="text-wrap">{{ t.description }}</v-list-item-subtitle>
                  </v-list-item>
                </v-list>
              </div>

              <!-- Suggested mitigations (generic — not controls applied to this element) -->
              <div v-if="selectedExposure.mitigationSuggestions?.length" class="mb-3">
                <div class="text-title-small">Suggested mitigations</div>
                <p class="text-body-small text-medium-emphasis mb-1">
                  Generic suggestions for this exposure type — not controls applied to this element.
                </p>
                <ul class="text-body-medium ml-4">
                  <li v-for="(m, i) in selectedExposure.mitigationSuggestions" :key="i">{{ m }}</li>
                </ul>
              </div>

              <!-- Detection methods -->
              <div v-if="selectedExposure.detectionMethods?.length" class="mb-3">
                <div class="text-title-small mb-1">Detection methods</div>
                <ul class="text-body-medium ml-4">
                  <li v-for="(d, i) in selectedExposure.detectionMethods" :key="i">{{ d }}</li>
                </ul>
              </div>

              <!-- Tags -->
              <div v-if="selectedExposure.tags?.length" class="mb-3">
                <div class="text-title-small mb-1">Tags</div>
                <v-chip v-for="(tag, i) in selectedExposure.tags" :key="i" class="ma-1" size="x-small">{{ tag }}</v-chip>
              </div>
            </div>
          </template>
        </v-col>
      </v-row>
      <v-alert v-else type="info">{{ about ? ABOUT_EMPTY : 'No exposures on this element.' }}</v-alert>
    </template>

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
    <AttackTechniqueDialog
      v-if="showAttackTechniqueDialog"
      :attack-id="attackTechniqueId"
      :show="showAttackTechniqueDialog"
      @close="onAttackTechniqueDialogClosed"
    />
    <ConfirmDeleteDialog
      v-if="showExposureDeleteDialog"
      :message="`Are you sure you want to delete this Exposure: ${props.exposures.find(exposure => exposure.id === exposureToDelete)?.name ?? ''}?`"
      :show="showExposureDeleteDialog"
      @delete:canceled="onDeleteCanceled"
      @delete:confirmed="onExposureDelete"
    />
    <IssueDialog
      v-if="showIssueDialog"
      :element-ids="[...issueElementIds(issueExposureId), issueExposureId || '']"
      :issue-class="issueClass || undefined"
      :issue-description="issueDescription"
      :issue-name="issueName"
      :show="showIssueDialog"
      @cancel:issue="showIssueDialog = false"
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
      :color="snackBar.color"
      :timeout="snackBar.timeout ?? (snackBar.action ? -1 : 5000)"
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
      @redirect:issue="emit('redirect:issue')"
      @update:snack-bar="onItemSnackBar"
    />
  </div>
</template>

<!-- The compact table's layout, shared with the other settings tabs: the 300px frame, the toolbar, the expanded view's
     column, and the table at fixed widths. -->
<style scoped src="./SettingsTabs/settingsTable.css"></style>

<style scoped>
  /* Yellow left border for stale dispositioned rows. */
  :deep(.row-stale) {
    border-left: 4px solid rgb(var(--v-theme-warning));
  }
  /* Over the table, whose rows give it the room: they scroll. */
  .not-assessed-line {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 0 8px;
  }
  .exposure-name-line {
    min-width: 0;
  }
  .exposure-provenance,
  .exposure-badge {
    flex: none;
  }
  /* The techniques' cell, one line: the first id shrinks, cut with an ellipsis by its own box, so "+N" and the
     unresolved badge after it always show. */
  .tech-cell {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .tech-line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .tech-link {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tech-more {
    flex: none;
  }
  /* The name and the first id shrink in their line. */
  .name-link,
  .tech-link {
    min-width: 0;
  }
  /* The exposure's name, an item it is about, a technique's id and "+N", links: in the secondary colour at 500,
     underlined on hover and focus. */
  .name-link,
  .about-link,
  .tech-link,
  .tech-more {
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
  /* The badge, inline, sits on the row's one line. */
  .exposure-badge {
    display: inline-flex;
    align-items: center;
  }
  .name-link:hover,
  .name-link:focus-visible,
  .about-link:hover,
  .about-link:focus-visible,
  .tech-link:hover,
  .tech-link:focus-visible,
  .tech-more:hover,
  .tech-more:focus-visible {
    text-decoration: underline;
  }
  .name-link:focus-visible,
  .about-link:focus-visible,
  .tech-link:focus-visible,
  .tech-more:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: 2px;
  }
  /* The light theme's secondary is a dark grey on a blue-grey surface: the on-surface colour, always underlined. */
  .v-theme--light .name-link,
  .v-theme--light .about-link,
  .v-theme--light .tech-link,
  .v-theme--light .tech-more {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* The techniques' tooltip: one technique a line. Its content is teleported, so the rule is global and named. */
  :global(.exposure-tech-tooltip) {
    white-space: pre-line;
  }
  /* Expanded (master-detail): the panel fills the height its host gives it (ExposuresDialog), the two panes run that
     full height, so the list's border divides them top to bottom, and each scrolls on its own. In the detail pane only
     the body scrolls: the head with the actions stays put. */
  .exposures-panel-expanded {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  .exposures-expanded {
    flex: 1 1 auto;
    min-height: 0;
    flex-wrap: nowrap;
  }
  .exposures-list {
    overflow-y: auto;
  }
  .exposures-detail {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .exposures-detail-head {
    flex: 0 0 auto;
  }
  .exposures-detail-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
  }
</style>
