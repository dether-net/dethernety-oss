<script setup lang="ts">
  /**
   * IssueEditorDialog — a new issue, adding something to an existing issue, or editing one. Mounted once in
   * `layouts/default.vue` and driven by `issueEditorStore`; every write goes through `issuesStore`, and none happens
   * before Create, Add or Save. It tells the outcome in a "View in Issues" snackbar, which outlives it; only the
   * Issues page tells the outcome of what it opened itself, unless the user has left the page meanwhile.
   *
   * The severity is a person's judgement: an exposure's score is stated as a fact, never as a value of it.
   */
  import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
  import { useUnloadWarning } from '@/composables/useUnloadWarning'
  import { useRouter } from 'vue-router'
  import { ISSUE_CAPS, ISSUE_SEVERITIES } from '@dethernety/dt-core'
  import type { IssueLinkTarget, IssueRecord } from '@dethernety/dt-core'
  import { useFolderStore } from '@/stores/folderStore'
  import { useIssueEditorStore, type IssueEditorResult } from '@/stores/issueEditorStore'
  import { useIssuesStore } from '@/stores/issuesStore'
  import { folderAncestors } from '@/utils/breadcrumbs'
  import { pathText } from '@/utils/browserSearch'
  import { FOCUSABLE_FIELD, inOpenList } from '@/utils/focusable'
  import { ISSUE_COPY, LINK_KIND_LABELS, SEVERITY_LABELS, issueErrorMessage, type IssueWriteFailure } from '@/utils/issues/issueCopy'
  import { answeredValues, classFieldLabel, readClassForm, type ClassValues, type IssueClassForm } from '@/utils/issues/issueClassForm'
  import { matchesIssueSearch, modelLabel } from '@/utils/issues/issueFilters'
  import {
    FORM_LABELS,
    buildIssueChanges,
    buildIssueInput,
    chooseTarget,
    controlCharKeys,
    emptyIssueForm,
    existingText,
    formFromIssue,
    issueFormErrors,
    mergeIssueForm,
    orderIssuesToAddTo,
    subjectName,
    tooMuchText,
    unfinishedOnFinding,
    type IssueForm,
    type IssueFormField,
  } from '@/utils/issues/issueForm'
  import { statusLabel } from '@/utils/issues/issueText'
  import { clampToCap } from '@/utils/riskRegister/riskStatement'
  import SegmentedControl from '@/components/DataFlow/SegmentedControl.vue'
  import UnsavedChangesPrompt from '@/components/Dialogs/General/UnsavedChangesPrompt.vue'
  import IssueClassFields from '@/components/Issues/IssueClassFields.vue'

  const dialog = useIssueEditorStore()
  const store = useIssuesStore()
  const folderStore = useFolderStore()
  const router = useRouter()

  const mode = ref<'new' | 'link'>('new')
  const form = ref<IssueForm>(emptyIssueForm())
  const initial = ref<IssueForm>(form.value)
  const saving = ref(false)
  /** Why the last write failed: the footer's error line, beside Save, so it is in view wherever the body is scrolled. */
  const errorLine = ref('')
  /** What Reload did: said beside Save too. */
  const reloadLine = ref('')
  /** The last save met a newer version of the issue, or a read of it failed: nothing can be saved until Reload. */
  const canReload = ref(false)
  const reloading = ref(false)
  const askDiscard = ref(false)
  const detailsOpen = ref<number[]>([])
  const nameField = ref<{ $el?: HTMLElement } | null>(null)
  const snack = ref<{ show: boolean; message: string; issueId: string }>({ show: false, message: '', issueId: '' })

  const isEdit = computed(() => dialog.args?.mode === 'edit')
  const subject = computed(() => (dialog.args?.mode === 'add' ? dialog.args.subject : null))
  const fromPage = computed(() => dialog.args?.mode === 'new')
  /** Whether an answer is still for the dialog as it was opened: it may have closed, or opened on something else, meanwhile. */
  const stillOpen = (opened: number) => dialog.show && dialog.openCount === opened

  /** The user left the page the dialog was opened on: that page cannot tell the outcome any more. */
  const leftPage = ref(false)
  watch(
    () => router.currentRoute.value.path,
    () => { leftPage.value = true },
  )

  // ── The issue edited ─────────────────────────────────────────────────────────────────────────────────────────────

  /** The version of the issue the form began on. */
  const base = shallowRef<IssueRecord | null>(null)
  const gone = ref(false)

  const startEdit = (issue: IssueRecord) => {
    base.value = issue
    form.value = formFromIssue(issue)
    initial.value = formFromIssue(issue)
  }
  /** Read an issue the list does not hold, to edit it. */
  const loadIssue = async (id: string) => {
    const opened = dialog.openCount
    canReload.value = false
    errorLine.value = ''
    const outcome = await store.readIssue(id)
    if (!stillOpen(opened)) return
    const issue = store.issueOf(id)
    if (outcome === 'ready' && issue) {
      startEdit(issue)
      void focusName()
    } else if (outcome === 'gone') showFailure('gone')
    else {
      errorLine.value = ISSUE_COPY.reloadFailed
      canReload.value = true
    }
  }

  // ── What it links to ─────────────────────────────────────────────────────────────────────────────────────────────

  const lookup = ref<'loading' | 'ready' | 'failed'>('ready')
  const target = shallowRef<IssueLinkTarget | null>(null)
  const lookUp = async () => {
    const asked = subject.value
    if (!asked) return
    const opened = dialog.openCount
    lookup.value = 'loading'
    target.value = null
    const found = await store.linkTargets([asked.finding, asked.element].flatMap((named) => (named ? [named.id] : [])))
    if (!stillOpen(opened)) return
    lookup.value = found ? 'ready' : 'failed'
    target.value = found ? chooseTarget(asked, found) : null
  }
  const targetIds = computed(() => {
    if (subject.value) return target.value ? [target.value.id] : []
    return form.value.modelId ? [form.value.modelId] : []
  })
  const targetKindLine = computed(() => {
    const t = target.value
    if (!t) return ''
    const kind = LINK_KIND_LABELS[t.kind][0]
    return t.parentName ? ISSUE_COPY.linkOn(kind, t.parentName) : kind
  })
  /** The element is linked because the finding was not found. */
  const elementInstead = computed(() => !!subject.value?.finding && !!target.value && target.value.id !== subject.value.finding.id)

  // ── The page's model ─────────────────────────────────────────────────────────────────────────────────────────────

  const models = shallowRef<{ id: string; name: string; path: string }[]>([])
  const modelsState = ref<'loading' | 'ready' | 'failed'>('loading')
  const loadModels = async () => {
    const opened = dialog.openCount
    modelsState.value = 'loading'
    const index = await folderStore.fetchContentIndex()
    if (!stillOpen(opened)) return
    modelsState.value = index ? 'ready' : 'failed'
    if (!index) return
    models.value = index.models
      .map((m) => ({
        id: m.id,
        name: m.name || m.id,
        path: pathText(['Home', ...folderAncestors(m.folderId, folderStore.folders).map((f) => f.name || '')]),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }
  /** A model a create was refused for: it no longer exists. */
  const goneModel = ref<string | null>(null)
  /** The models to choose from; the one the page is filtered by shows its name before they are read. */
  const modelItems = computed(() => {
    const given = dialog.args?.mode === 'new' && dialog.args.model?.id !== goneModel.value ? dialog.args.model : null
    const listed = models.value.map((m) => ({ value: m.id, title: m.name, subtitle: m.path }))
    return given && !listed.some((m) => m.value === given.id) ? [{ value: given.id, title: given.name, subtitle: '' }, ...listed] : listed
  })

  // ── The class and its fields ─────────────────────────────────────────────────────────────────────────────────────

  const classes = computed(() => [...store.classes].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)))
  const classesState = computed(() => (store.classesState === 'idle' ? 'loading' : store.classesState))
  /** The classes a new issue can be of. One its module no longer has, so without a module, is only there for the issues of it. */
  const offered = computed(() => classes.value.filter((c) => c.module))
  const classItems = computed(() => {
    const names = offered.value.map((c) => c.name)
    return offered.value.map((c) => ({
      value: c.id,
      title: c.name,
      // Two modules may each have a class of the same name.
      subtitle: names.filter((name) => name === c.name).length > 1 ? c.module?.name : undefined,
    }))
  })
  const chosenClass = computed(() => offered.value.find((c) => c.id === form.value.classId) ?? null)

  /** The fields of every class there is, read once for each list of classes. */
  const classForms = computed(() => new Map(classes.value.map((c) => [c.id, readClassForm(c)] as const)))
  const drawable = computed(() => [...classForms.value.values()].filter((f): f is IssueClassForm => typeof f === 'object'))
  const classFormState = computed(() => classForms.value.get(form.value.classId ?? '') ?? 'none')
  const classForm = computed(() => (typeof classFormState.value === 'object' ? classFormState.value : null))
  /** Read the classes when they were not read yet, or not all of them could be. One without a module may never be. */
  const needClasses = () => {
    if (store.classesState === 'loading') return
    if (store.classesState !== 'ready' || offered.value.some((c) => classForms.value.get(c.id) === 'broken')) void store.fetchClasses()
  }
  const attributeLabel = (key: string) =>
    classFieldLabel(key, classForm.value ? [classForm.value, ...drawable.value] : drawable.value)

  /** The values the chosen class's form shows. */
  const classValues = computed<ClassValues>(() => {
    const keys = classForm.value?.keys ?? []
    return Object.fromEntries(Object.entries(form.value.attributes).filter(([key]) => keys.includes(key)))
  })
  const setClassValues = (values: ClassValues) => {
    const others = Object.entries(form.value.attributes).filter(([key]) => !classForm.value?.keys.includes(key))
    form.value.attributes = { ...Object.fromEntries(others), ...values }
  }
  /** The values typed for an earlier class that the chosen one has no field for; not those that were only suggested. */
  const unusedLabels = computed(() => {
    if (isEdit.value || !form.value.classId) return []
    const keys = classForm.value?.keys ?? []
    const { attributes } = form.value
    return Object.keys(answeredValues(attributes))
      .filter((key) => !keys.includes(key) && attributes[key] !== initial.value.attributes[key])
      .map(attributeLabel)
  })

  /** The suggested values the class has a field for and accepts. */
  const acceptedValues = (classId: string, fields: ClassValues): ClassValues => {
    const read = classForms.value.get(classId)
    if (typeof read !== 'object') return {}
    const known = answeredValues(fields, read.keys)
    const refused = read.refused(known)
    return Object.fromEntries(Object.entries(known).filter(([key]) => !refused.includes(key)))
  }
  /**
   * Choose the class suggested for what the issue is about, else the one for security work that fits no other; the
   * person's own choice stays, while that class exists.
   */
  const preselectClass = () => {
    if (!dialog.args || isEdit.value) return
    if (form.value.classId) {
      if (classesState.value === 'ready' && !chosenClass.value) form.value.classId = null
      return
    }
    const ofCategory = (category: string) => offered.value.find((c) => c.category === category)?.id ?? null
    const suggested = subject.value?.suggested
    const fitting = suggested ? ofCategory(suggested.category) : null
    const classId = fitting ?? ofCategory('General')
    form.value.classId = classId
    initial.value.classId = classId
    if (!fitting || !suggested?.fields || Object.keys(form.value.attributes).length > 0) return
    const values = acceptedValues(fitting, suggested.fields)
    form.value.attributes = { ...values }
    initial.value.attributes = { ...values }
  }
  watch(classes, preselectClass)

  // ── Whether it can be saved ──────────────────────────────────────────────────────────────────────────────────────

  const errors = computed(() => issueFormErrors(form.value))
  /** The values a save sends for the class's fields. In edit those of fields the class no longer has stay with the issue. */
  const sentValues = computed(() => answeredValues(isEdit.value ? form.value.attributes : classValues.value))
  const changes = computed(() => (base.value ? buildIssueChanges(form.value, base.value) : {}))
  /** Whether a save sends the class's fields: in edit only when one changed. */
  const sendsValues = computed(() => !isEdit.value || changes.value.attributes !== undefined)
  /** Whether a field still holds what is stored with the issue edited. */
  const isStoredValue = (key: string) =>
    isEdit.value && JSON.stringify(form.value.attributes[key]) === JSON.stringify(base.value?.attributes?.[key])
  const notAccepted = computed(() => classForm.value?.refused(answeredValues(classValues.value)) ?? [])
  /** Stored values the class accepted once: nothing this user did, so they do not block. */
  const noLongerAccepted = computed(() => notAccepted.value.filter(isStoredValue))
  const refusedKeys = computed(() => [
    ...new Set([...notAccepted.value.filter((key) => !isStoredValue(key)), ...(sendsValues.value ? controlCharKeys(sentValues.value) : [])]),
  ])
  const attributesTooLong = computed(() => sendsValues.value && tooMuchText(sentValues.value))
  const dirty = computed(() => {
    if (chosenIssue.value) return true
    if (isEdit.value) return Object.keys(changes.value).length > 0
    const state = (f: IssueForm) => JSON.stringify({ ...f, attributes: answeredValues(f.attributes) })
    return state(form.value) !== state(initial.value)
  })

  const action = computed(() => (isEdit.value ? ISSUE_COPY.save : ISSUE_COPY.create))
  /** Why Save is off, or null. */
  const blockedReason = computed(() => {
    if (subject.value && lookup.value === 'loading') return ISSUE_COPY.lookingUp
    if (mode.value === 'link') {
      if (!target.value) return lookup.value === 'failed' ? ISSUE_COPY.lookupFailed : ISSUE_COPY.nothingFound
      return chosenIssue.value ? null : ISSUE_COPY.pickIssue
    }
    if (isEdit.value && !base.value) return gone.value || canReload.value ? '' : ISSUE_COPY.loadingIssue
    const invalid = [
      ...(Object.keys(errors.value) as IssueFormField[]).map((field) => FORM_LABELS[field]),
      ...refusedKeys.value.map(attributeLabel),
      ...(attributesTooLong.value ? [ISSUE_COPY.classFields] : []),
    ]
    if (invalid.length > 0) return ISSUE_COPY.fix(invalid)
    const missing = [
      ...(!isEdit.value && !chosenClass.value ? [ISSUE_COPY.fieldClass] : []),
      ...(form.value.name.trim() === '' ? [ISSUE_COPY.fieldName] : []),
    ]
    if (missing.length > 0) return ISSUE_COPY.needs(action.value, missing)
    return isEdit.value && !dirty.value ? ISSUE_COPY.nothingChanged : null
  })
  const canSave = computed(() => !saving.value && !canReload.value && !gone.value && blockedReason.value === null)
  /** Beside Create: what was to be linked will not be. */
  const noLink = computed(() => !!subject.value && mode.value === 'new' && lookup.value !== 'loading' && !target.value)
  const uid = useId()
  const blockedId = `issue-blocked-${uid}`
  const errorId = `issue-error-${uid}`
  /** The lines that say why Save is off, or what it will not do. */
  const saveDescribedBy = computed(
    () => [canReload.value && errorId, (blockedReason.value || noLink.value) && blockedId].filter(Boolean).join(' ') || undefined,
  )

  // ── Add to existing ──────────────────────────────────────────────────────────────────────────────────────────────

  const LISTED = 50
  const search = ref('')
  const chosenIssue = ref<string | null>(null)
  const matching = computed(() =>
    subject.value ? orderIssuesToAddTo(store.issues, subject.value).filter(({ issue }) => matchesIssueSearch(issue, search.value ?? '')) : [],
  )
  const listed = computed(() =>
    matching.value.slice(0, LISTED).map(({ issue, onElement }) => ({
      issue,
      onElement,
      linked: targetIds.value.some((id) => issue.links.some((l) => l.targetId === id)),
      line: [statusLabel(issue), issue.severity ? SEVERITY_LABELS[issue.severity] : ISSUE_COPY.notRated, issue.issueClass.name, modelLabel(issue)].join(' · '),
    })),
  )
  const listState = computed(() => (store.listState === 'idle' ? 'loading' : store.listState))
  const listEmpty = computed(() => {
    if (matching.value.length > 0) return ''
    if ((search.value ?? '').trim()) return ISSUE_COPY.noMatch
    return listState.value === 'ready' ? ISSUE_COPY.noUnfinished : ''
  })
  /** What a new issue may repeat: the unfinished ones on this very finding, else those on its element. */
  const existing = computed(() => {
    if (!subject.value) return ''
    const onFinding = unfinishedOnFinding(store.issues, subject.value)
    if (onFinding.length > 0) return onFinding.length === 1 ? ISSUE_COPY.findingHasIssue(onFinding[0]!.name) : ISSUE_COPY.findingHasIssues(onFinding.length)
    const text = existingText(store.issues, subject.value)
    return text && `${text}.`
  })

  /** What a failed add said is about that issue: choosing another, or a new issue, clears it. */
  const chooseIssue = (id: string | null) => {
    chosenIssue.value = id
    errorLine.value = ''
  }
  // The choice is one the list shows and offers: a search, or a new read of the issues, may end it.
  watch([listed, saving], () => {
    if (!saving.value && !listed.value.some((one) => one.issue.id === chosenIssue.value && !one.linked)) chosenIssue.value = null
  })
  const setMode = (next: string) => {
    mode.value = next === 'link' ? 'link' : 'new'
    chooseIssue(null)
  }
  const modeOptions = [
    { value: 'new', title: ISSUE_COPY.modeNew },
    { value: 'link', title: ISSUE_COPY.modeLink },
  ]
  const severityItems = ISSUE_SEVERITIES.map((value) => ({ value, title: SEVERITY_LABELS[value] }))

  // ── Opening and focus ────────────────────────────────────────────────────────────────────────────────────────────

  const seed = () => {
    mode.value = 'new'
    saving.value = false
    reloading.value = false
    errorLine.value = ''
    reloadLine.value = ''
    canReload.value = false
    gone.value = false
    askDiscard.value = false
    leftPage.value = false
    goneModel.value = null
    search.value = ''
    chosenIssue.value = null
    detailsOpen.value = []
    base.value = null
    target.value = null
    lookup.value = 'ready'
    form.value = emptyIssueForm()
    initial.value = emptyIssueForm()
    const args = dialog.args
    if (!args) return
    needClasses()
    if (args.mode === 'edit') {
      detailsOpen.value = [0]
      const held = store.issueOf(args.issueId)
      if (held) startEdit(held)
      else void loadIssue(args.issueId)
      return
    }
    if (args.mode === 'new') {
      form.value.modelId = args.model?.id ?? null
      void loadModels()
    } else {
      form.value.name = subjectName(args.subject)
      form.value.description = clampToCap(args.subject.description ?? '', ISSUE_CAPS.description)
      void lookUp()
      void store.fetchAll()
    }
    initial.value = { ...form.value }
    preselectClass()
  }

  /** Focus lands in the name, never on Save; one filled in from a finding is selected, to be typed over. */
  const focusName = async () => {
    await nextTick()
    const field = nameField.value?.$el?.querySelector<HTMLInputElement>(FOCUSABLE_FIELD)
    field?.focus()
    if (subject.value) field?.select()
  }

  // ── Writing ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Why a write failed, in this dialog's words where they say more. */
  const failureText = (reason: IssueWriteFailure): string => {
    if (reason === 'stale') return ISSUE_COPY.staleForm
    if (reason === 'forbidden' && !isEdit.value && mode.value === 'new') return ISSUE_COPY.createForbidden
    if (reason === 'targetGone' && fromPage.value) return ISSUE_COPY.modelGone
    return issueErrorMessage(reason)
  }
  const showFailure = (reason: IssueWriteFailure) => {
    errorLine.value = failureText(reason)
    canReload.value = isEdit.value && reason === 'stale'
    if (reason === 'gone' && isEdit.value) gone.value = true
    // An issue that is gone is no longer in the list to choose from.
    if (reason === 'gone') chosenIssue.value = null
    if (reason === 'classGone') void store.fetchClasses()
    if (reason !== 'targetGone') return
    if (fromPage.value) {
      goneModel.value = form.value.modelId
      form.value.modelId = null
      void loadModels()
    } else {
      // Say what it can link now.
      void lookUp()
    }
  }

  const finish = (result: NonNullable<IssueEditorResult>, opened: number) => {
    if (subject.value || leftPage.value || !stillOpen(opened)) {
      const message = result.done === 'linked' ? ISSUE_COPY.added(result.name) : ISSUE_COPY[result.done](result.name)
      snack.value = { show: true, message, issueId: result.issueId }
    }
    if (stillOpen(opened)) dialog.close(result)
  }

  type Write = () => Promise<{ ok: true; id?: string } | { ok: false; reason: IssueWriteFailure }>
  /** The write this dialog would make now, and what it is called when it is done. */
  const pending = (): { write: Write; done: 'created' | 'linked' | 'saved'; name: string; id: string } | null => {
    const id = chosenIssue.value
    if (mode.value === 'link') {
      return id ? { write: () => store.link(id, targetIds.value), done: 'linked', name: store.issueOf(id)?.name ?? '', id } : null
    }
    const name = form.value.name.trim()
    const issue = base.value
    if (issue) return { write: () => store.update(issue.id, issue.rev, changes.value), done: 'saved', name, id: issue.id }
    const input = buildIssueInput(form.value, classForm.value?.keys ?? [], targetIds.value)
    return { write: () => store.create(input), done: 'created', name, id: '' }
  }

  const save = async () => {
    const next = canSave.value ? pending() : null
    if (!next) return
    const opened = dialog.openCount
    saving.value = true
    errorLine.value = ''
    reloadLine.value = ''
    canReload.value = false
    const result = await next.write()
    if (stillOpen(opened)) saving.value = false
    if (result.ok) finish({ done: next.done, issueId: result.id ?? next.id, name: next.name }, opened)
    else if (stillOpen(opened)) showFailure(result.reason)
  }

  /** After a stale save: take the latest version, and carry over to it what this user changed. */
  const reload = async () => {
    const before = base.value
    if (!before) {
      if (dialog.args?.mode === 'edit') await loadIssue(dialog.args.issueId)
      return
    }
    const opened = dialog.openCount
    reloading.value = true
    const outcome = await store.readIssue(before.id)
    if (!stillOpen(opened)) return
    reloading.value = false
    const fresh = store.issueOf(before.id)
    if (outcome === 'failed') {
      errorLine.value = ISSUE_COPY.reloadFailed
      return
    }
    if (outcome === 'gone' || !fresh) {
      showFailure('gone')
      return
    }
    const merged = mergeIssueForm(form.value, before, fresh, attributeLabel)
    startEdit(fresh)
    form.value = merged.form
    errorLine.value = ''
    canReload.value = false
    reloadLine.value = [ISSUE_COPY.reloaded, ...(merged.conflicts.length > 0 ? [ISSUE_COPY.changedByBoth(merged.conflicts)] : [])].join(' ')
    // The Reload button that had focus is gone.
    void focusName()
  }

  const cancel = () => {
    if (saving.value) return
    if (dirty.value) askDiscard.value = true
    else dialog.close(null)
  }
  /** Esc with a list of choices open closes that list, not the dialog. */
  const onEsc = (event: KeyboardEvent) => {
    if (!inOpenList(event)) cancel()
  }

  const viewInIssues = () => {
    snack.value.show = false
    void router.push({ name: 'issues', query: { issue: snack.value.issueId } })
  }

  const title = computed(() => (isEdit.value ? ISSUE_COPY.editTitle : fromPage.value ? ISSUE_COPY.newTitle : ISSUE_COPY.addTitle))
  const saveLabel = computed(() => (mode.value === 'link' ? ISSUE_COPY.addToIssue : action.value))

  watch(() => dialog.openCount, seed, { immediate: true })

  useUnloadWarning(() => dialog.show && dirty.value)
</script>

<template>
  <v-dialog
    :aria-label="title"
    max-width="760"
    :model-value="dialog.show"
    persistent
    scrollable
    @after-enter="focusName"
    @keydown.esc="onEsc"
  >
    <v-card class="issue-dialog pa-0 ma-0 rounded-lg overflow-hidden">
      <v-card-title class="pa-0">
        <v-sheet class="pa-2 ma-0 d-flex flex-row align-center" color="primary">
          <v-icon class="mr-2" color="tertiary" icon="mdi-alert-outline" size="small" />
          <span class="issue-dialog-title text-body-large text-truncate">{{ title }}</span>
          <span v-if="dirty" :aria-label="ISSUE_COPY.unsavedChanges" class="issue-dialog-dirty ml-1" role="img">●</span>
          <v-spacer />
          <v-btn :aria-label="ISSUE_COPY.close" color="foreground" icon="mdi-close" size="medium" variant="text" @click="cancel" />
        </v-sheet>
      </v-card-title>

      <v-card-text class="px-4 py-3">
        <!-- What it will link: always said, also when it is nothing. -->
        <div v-if="subject" class="issue-dialog-links mb-3" role="status">
          <template v-if="target">
            <div class="text-body-large">{{ ISSUE_COPY.linksTo }} {{ target.name.replaceAll('_', ' ') }}</div>
            <div class="text-body-medium text-medium-emphasis">{{ targetKindLine }}</div>
            <div v-if="target.score !== null" class="issue-dialog-score text-body-medium text-medium-emphasis">{{ ISSUE_COPY.score(target.score) }}</div>
            <div v-if="elementInstead" class="issue-dialog-instead text-body-medium">{{ ISSUE_COPY.elementInstead }}</div>
          </template>
          <span v-else-if="lookup === 'loading'" class="text-body-medium text-medium-emphasis">{{ ISSUE_COPY.lookingUp }}</span>
          <template v-else-if="lookup === 'failed'">
            <span class="issue-dialog-lookup-failed text-body-medium">{{ ISSUE_COPY.lookupFailed }}</span>
            <v-btn class="issue-dialog-lookup-retry text-none" color="secondary" size="small" variant="text" @click="lookUp">{{ ISSUE_COPY.tryAgain }}</v-btn>
          </template>
          <span v-else class="text-body-medium">{{ ISSUE_COPY.nothingFound }}</span>
        </div>

        <SegmentedControl
          v-if="subject"
          class="issue-dialog-mode mb-3"
          :label="ISSUE_COPY.modeGroup"
          :model-value="mode"
          :options="modeOptions"
          @update:model-value="setMode"
        />

        <template v-if="mode === 'link'">
          <v-text-field
            v-model="search"
            class="issue-dialog-search mb-2"
            clearable
            hide-details
            :label="ISSUE_COPY.search"
            prepend-inner-icon="mdi-magnify"
          />
          <!-- A failed read is never shown as "no unfinished issues": that would invite a duplicate. -->
          <p v-if="listState === 'failed' || listState === 'forbidden'" class="issue-dialog-list-failed pa-3 text-body-medium" role="alert">
            {{ listState === 'forbidden' ? ISSUE_COPY.forbidden : ISSUE_COPY.loadFailed }}
            <v-btn v-if="listState === 'failed'" class="text-none" color="secondary" variant="text" @click="store.fetchAll()">{{ ISSUE_COPY.tryAgain }}</v-btn>
          </p>
          <p v-else-if="listState === 'loading'" class="pa-3 text-body-medium text-medium-emphasis">{{ ISSUE_COPY.loadingIssues }}</p>
          <p v-if="listEmpty" class="issue-dialog-list-empty pa-3 text-body-medium">{{ listEmpty }}</p>
          <v-list v-if="listed.length > 0" :aria-label="ISSUE_COPY.linkList" density="compact" max-height="320" role="listbox">
            <v-list-item
              v-for="one in listed"
              :key="one.issue.id"
              :active="chosenIssue === one.issue.id"
              :aria-disabled="one.linked ? 'true' : undefined"
              :aria-selected="chosenIssue === one.issue.id ? 'true' : 'false'"
              class="issue-dialog-choice"
              :data-issue="one.issue.id"
              :disabled="one.linked"
              role="option"
              @click="chooseIssue(one.issue.id)"
            >
              <template #prepend>
                <v-icon class="mr-2" :icon="chosenIssue === one.issue.id ? 'mdi-radiobox-marked' : 'mdi-radiobox-blank'" size="small" />
              </template>
              <v-list-item-title>
                <span class="font-weight-medium mr-2">{{ one.issue.name }}</span>
                <v-chip v-if="one.onElement" size="x-small" variant="outlined">{{ ISSUE_COPY.tagOnPlace(subject?.place ?? 'element') }}</v-chip>
              </v-list-item-title>
              <v-list-item-subtitle>{{ one.line }}</v-list-item-subtitle>
              <v-list-item-subtitle v-if="one.linked && target" class="issue-dialog-why">
                {{ ISSUE_COPY.alreadyLinked(target.name.replaceAll('_', ' ')) }}
              </v-list-item-subtitle>
            </v-list-item>
          </v-list>
          <p v-if="matching.length > LISTED" class="issue-dialog-hint mt-1">{{ ISSUE_COPY.moreIssues(matching.length - LISTED) }}</p>
          <p v-if="store.truncated" class="issue-dialog-hint mt-1">{{ ISSUE_COPY.truncated(store.issues.length) }}</p>
        </template>

        <template v-else>
          <!-- The status is always in the page, so what the read of the issues brings is announced. -->
          <div v-if="subject" class="issue-dialog-existing text-body-medium">
            <span role="status">{{ [existing, listState === 'failed' ? ISSUE_COPY.existingFailed : ''].filter(Boolean).join(' ') }}</span>
            <v-btn v-if="existing" class="issue-dialog-to-existing text-none" color="secondary" size="small" variant="text" @click="setMode('link')">
              {{ ISSUE_COPY.modeLink }}
            </v-btn>
            <v-btn v-if="listState === 'failed'" class="issue-dialog-check-again text-none" color="secondary" size="small" variant="text" @click="store.fetchAll()">
              {{ ISSUE_COPY.tryAgain }}
            </v-btn>
          </div>

          <template v-if="fromPage">
            <v-autocomplete
              v-model="form.modelId"
              class="issue-dialog-model"
              clearable
              hide-details="auto"
              :items="modelItems"
              :label="ISSUE_COPY.modelOptional"
              :loading="modelsState === 'loading' ? 'secondary' : false"
            >
              <template #item="{ props: itemProps, item }">
                <v-list-item v-bind="itemProps" :subtitle="item.subtitle || undefined" />
              </template>
            </v-autocomplete>
            <p v-if="modelsState === 'failed'" class="issue-dialog-models-failed text-body-medium" role="alert">
              {{ ISSUE_COPY.modelsFailed }}
              <v-btn class="text-none" color="secondary" size="small" variant="text" @click="loadModels">{{ ISSUE_COPY.tryAgain }}</v-btn>
            </p>
          </template>

          <div v-if="isEdit" class="issue-dialog-class-fixed">
            <template v-if="base">
              <div class="text-body-large">{{ ISSUE_COPY.fieldClass }}: {{ base.issueClass.name }}</div>
              <div class="issue-dialog-hint">{{ base.issueClass.id === null ? ISSUE_COPY.classGone : ISSUE_COPY.classFixed }}</div>
            </template>
          </div>
          <v-select
            v-else-if="classesState !== 'failed'"
            v-model="form.classId"
            aria-required="true"
            class="issue-dialog-class"
            :hint="chosenClass?.description || (classesState === 'loading' ? ISSUE_COPY.loadingClasses : offered.length === 0 ? ISSUE_COPY.noClasses : '')"
            :items="classItems"
            :label="ISSUE_COPY.fieldClass"
            :loading="classesState === 'loading' ? 'secondary' : false"
            persistent-hint
          >
            <template #item="{ props: itemProps, item }">
              <v-list-item v-bind="itemProps" :subtitle="item.subtitle" />
            </template>
          </v-select>
          <p v-if="classesState === 'failed'" class="issue-dialog-classes-failed text-body-medium" role="alert">
            {{ ISSUE_COPY.classesFailed }}
            <v-btn class="text-none" color="secondary" size="small" variant="text" @click="store.fetchClasses()">{{ ISSUE_COPY.tryAgain }}</v-btn>
          </p>
          <p v-if="unusedLabels.length > 0" class="issue-dialog-unused text-body-medium" role="status">{{ ISSUE_COPY.unusedValues(unusedLabels) }}</p>

          <v-text-field
            ref="nameField"
            v-model="form.name"
            aria-required="true"
            class="issue-dialog-name"
            counter
            :disabled="isEdit && !base"
            :error-messages="errors.name"
            :label="ISSUE_COPY.fieldName"
            :maxlength="ISSUE_CAPS.name"
          />
          <v-select
            v-model="form.severity"
            class="issue-dialog-severity"
            clearable
            hide-details
            :items="severityItems"
            :label="ISSUE_COPY.fieldSeverity"
            persistent-placeholder
            :placeholder="ISSUE_COPY.notRated"
          />
          <v-textarea
            v-model="form.description"
            auto-grow
            class="issue-dialog-description"
            counter
            :error-messages="errors.description"
            :label="ISSUE_COPY.fieldDescription"
            :maxlength="ISSUE_CAPS.description"
            rows="2"
          />

          <IssueClassFields
            v-if="classForm && classForm.keys.length > 0"
            :key="form.classId ?? ''"
            :form="classForm"
            :values="classValues"
            @update:values="setClassValues"
          />
          <p v-if="classFormState === 'broken'" class="issue-dialog-broken text-body-medium" role="alert">{{ ISSUE_COPY.classFieldsBroken }}</p>
          <p v-if="classForm && classForm.uneditable.length > 0" class="issue-dialog-uneditable text-body-medium">
            {{ ISSUE_COPY.uneditableFields(classForm.uneditable.map(attributeLabel)) }}
          </p>
          <p v-for="key in noLongerAccepted" :key="key" class="issue-dialog-not-accepted text-body-medium">{{ ISSUE_COPY.noLongerAccepted(attributeLabel(key)) }}</p>
          <p v-if="attributesTooLong" class="issue-dialog-too-much text-body-medium text-error" role="alert">
            {{ ISSUE_COPY.tooMuchText(ISSUE_CAPS.attributes) }}
          </p>

          <v-expansion-panels v-model="detailsOpen" class="issue-dialog-details" multiple variant="accordion">
            <v-expansion-panel :title="ISSUE_COPY.fieldDetails">
              <v-expansion-panel-text>
                <v-text-field
                  v-model="form.owner"
                  class="issue-dialog-owner"
                  counter
                  :error-messages="errors.owner"
                  :label="ISSUE_COPY.fieldOwner"
                  :maxlength="ISSUE_CAPS.owner"
                />
                <v-text-field v-model="form.dueDate" class="issue-dialog-due" :error-messages="errors.dueDate" :label="ISSUE_COPY.fieldDue" type="date" />
                <v-text-field
                  v-model="form.externalUrl"
                  class="issue-dialog-url"
                  :error-messages="errors.externalUrl"
                  :label="ISSUE_COPY.fieldExternalUrl"
                  :maxlength="ISSUE_CAPS.externalUrl"
                  placeholder="https://"
                />
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>
        </template>
      </v-card-text>

      <!-- The foot stays in view under the scrolling body: why Save is off, what Reload did and why the last write
           failed. The lines are always in the page, so a change to one is announced. -->
      <div class="issue-dialog-foot d-flex align-center flex-wrap ga-2 px-4 py-2 border-t-thin">
        <span :id="blockedId" aria-live="polite" class="issue-dialog-blocked issue-dialog-hint">{{ [blockedReason, noLink && ISSUE_COPY.noLink].filter(Boolean).join(' · ') }}</span>
        <span aria-live="polite" class="issue-dialog-reloaded text-body-medium">{{ reloadLine }}</span>
        <span :id="errorId" aria-live="assertive" class="issue-dialog-error text-body-medium text-error">{{ errorLine }}</span>
        <v-btn
          v-if="canReload"
          class="issue-dialog-reload text-none"
          color="secondary"
          :loading="reloading"
          size="small"
          variant="text"
          @click="reload"
        >{{ ISSUE_COPY.reload }}</v-btn>
        <!-- One item with its own margin, so the two stay at the right also when a long line pushes them to the next. -->
        <div class="issue-dialog-actions d-flex align-center ga-2 ml-auto">
          <v-btn class="issue-dialog-cancel" color="secondary" variant="text" @click="cancel">{{ ISSUE_COPY.cancel }}</v-btn>
          <v-btn
            :aria-describedby="saveDescribedBy"
            class="issue-dialog-save"
            color="secondary"
            :disabled="!canSave"
            :loading="saving"
            prepend-icon="mdi-content-save-outline"
            variant="flat"
            @click="save"
          >{{ saveLabel }}</v-btn>
        </div>
      </div>
    </v-card>
  </v-dialog>

  <UnsavedChangesPrompt
    changes="changes"
    :save-blocked-reason="canSave ? undefined : (canReload && errorLine) || blockedReason || errorLine || undefined"
    :save-label="ISSUE_COPY.andClose(saveLabel)"
    :show="askDiscard"
    @discard="askDiscard = false; dialog.close(null)"
    @keep-editing="askDiscard = false"
    @save-and-close="askDiscard = false; save()"
  />

  <v-snackbar v-model="snack.show" class="issue-dialog-snackbar" timeout="8000">
    {{ snack.message }}
    <template #actions>
      <v-btn variant="text" @click="viewInIssues">{{ ISSUE_COPY.viewInIssues }}</v-btn>
    </template>
  </v-snackbar>
</template>

<style scoped>
  .issue-dialog-dirty {
    color: rgb(var(--v-theme-warning));
  }
  .issue-dialog-hint {
    opacity: 0.7;
    font-size: 0.8125rem;
  }
  .issue-dialog-links {
    padding: 8px 12px;
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
  }
  .issue-dialog-existing:has(:not(:empty)),
  .issue-dialog-model,
  .issue-dialog-class,
  .issue-dialog-class-fixed,
  .issue-dialog-severity,
  .issue-class-fields,
  .issue-dialog-unused {
    margin-bottom: 12px;
  }
  .issue-dialog-foot {
    flex: 0 0 auto;
  }
</style>
