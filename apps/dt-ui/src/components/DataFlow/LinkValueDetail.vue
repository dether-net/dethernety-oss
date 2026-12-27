<script setup lang="ts">
  // The link values of one data item on one holder: a form per loaded module, beside its guide. It reads the shown
  // values from the store and never edits anything itself: each change goes to its owner as the item's next edits, and
  // the owner saves. An edited key overrides the shown value; a healed key is sent even when it equals it.
  import { computed, nextTick, ref, useId, watch } from 'vue'
  import type { CanvasNode as Node } from '@/utils/canvasModel'
  import { codePoints, hiddenLinkKeys, linkValueAbsent, linkValueIncomplete, normalizeLinkText } from '@dethernety/dt-core/link-fields'
  import type { LinkAttributeContribution } from '@dethernety/dt-core/link-fields'
  import { useFlowStore } from '@/stores/flowStore'
  import {
    holderTypeOf, shortLabelOf, titleOf, useLinkValuesStore,
    type ItemEdits, type Refusal, type Scalar,
  } from '@/stores/linkValuesStore'
  import {
    commitLinkEdits, linkTextCode, NOT_RECORDED, sameLinkValue, setLinkKey, withdrawLinkEdits,
  } from '@/utils/linkEdits'
  import { formatDateTime } from '@/utils/formatDateTime'
  import { fieldText, fieldTitle } from '@/utils/itemFields'
  import { useDate } from 'vuetify'
  import { nodeTypes } from '@/utils/dataFlowUtils'
  import { classGuideNameOf, factGuideLayers, type GuideEntry, type GuideLayer } from '@/utils/guide'
  import FactGuide from './FactGuide.vue'
  import ItemFlows from './ItemFlows.vue'

  interface Suggestion { codeKey: string, otherCode: string, items: { text: string, code: string }[] }
  interface GuideView {
    key: string
    title?: string
    /** The chosen value: its short label, and its full title where that says more. */
    current: { short: string, full: string | null } | null
    /** The module's text, then what the holder's class and the item's data class add. */
    layers: GuideLayer[]
  }
  interface Choice { label: string, fullLabel: string, apply: () => void }
  interface ConflictView { line: string, healed: boolean, choices: Choice[], undo: () => void }
  interface RefusalLine { text: string, dropKeys?: string[] }
  interface HideNote { key: string, text: string }
  type SelectItem = { title: string, subtitle?: string, value: unknown, class?: string }
  interface FieldView {
    key: string
    title: string
    kind: 'enum' | 'boolean' | 'number' | 'text'
    items?: SelectItem[]
    /** The chosen value's full title, where the field shows its short label and the two differ. */
    full: string | null
    maxLength?: number
    suggestion?: Suggestion
    selectValue: unknown
    textValue: string
    refusals: RefusalLine[]
    conflict: ConflictView | null
    recorded: { text: string, platform: boolean, changed: boolean } | null
    codeLine: string | null
    notes: string[]
    unrecorded: boolean
    counter: { text: string, over: boolean } | null
    hideNotes: HideNote[]
    ids: { full: string, refusal: string, conflict: string, code: string, recorded: string, counter: string, note: (i: number) => string }
    describedBy: string | undefined
  }

  interface Props {
    holder: Node
    itemId: string
    /** The item's edits, which the owner keeps, so they outlive this pane. */
    edits: ItemEdits
    saving?: boolean
    /** The owner's edits of the item's own fields, when it has any: a pending value shows in their line. */
    itemEdits?: { valueOf: (itemId: string, key: string) => unknown }
  }
  const props = withDefaults(defineProps<Props>(), { saving: false })
  // edit-item: Edit on the item, where its own fields are edited; the owner decides where that is.
  // open-flow: the name of a flow that carries the item; the owner asks about unsaved edits, then opens the flow.
  const emit = defineEmits<{
    'update:edits': [edits: ItemEdits]
    'discard-item': []
    'edit-item': [itemId: string]
    'open-flow': [flowId: string]
  }>()

  const flowStore = useFlowStore()
  const store = useLinkValuesStore()
  const dateAdapter = useDate()
  const uid = `lv-${useId()}`
  const root = ref<HTMLElement | null>(null)

  /** Refusals no edit can fix: the item can only be discarded. */
  const PERMANENT = new Set(['NO_LINK', 'NOT_IN_MODEL', 'NOT_A_HOLDER', 'BAD_KEY'])
  /** A heal button shows this many characters of its value; its name carries the whole value. */
  const CHOICE_MAX = 40

  const has = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key)
  const norm = (text: string): string => normalizeLinkText(text).trim()
  const clamp = (text: string): string => {
    const points = [...text]
    return points.length > CHOICE_MAX ? `${points.slice(0, CHOICE_MAX).join('')}…` : text
  }

  // The item and the holder, for the header and the refusals' words.
  const item = computed(() =>
    flowStore.dataItems.find((entry: { id: string }) => entry.id === props.itemId) as
      { name?: string, description?: string, dataClass?: { id?: string, name?: string } | null } | undefined)
  const itemName = computed(() => item.value?.name || props.itemId)
  // The item's own fields, which a module asks the holding views to show: read-only here, since they are per item, not
  // per holding. Edited on the item.
  // Hidden while their read failed (the holdings view says so where they are edited).
  const itemFieldsLine = computed(() => (store.itemsStatus === 'error' ? [] : store.itemFields.map(field => ({
    key: field.key,
    title: fieldTitle(field),
    text: fieldText(field, props.itemEdits
      ? props.itemEdits.valueOf(props.itemId, field.key)
      : store.itemValuesOf(props.itemId)?.values[field.key]),
  }))))
  const itemClassified = computed(() => store.itemValuesOf(props.itemId) !== undefined)
  const holderName = computed(() => store.holderName(props.holder.id, 'this element'))
  const holderType = computed(() => holderTypeOf(props.holder))
  const holderTypeWords = computed(() => nodeTypes[props.holder.type ?? '']?.displayName ?? 'Element')

  // The shown link, and the values as they stand with the edits over them.
  const link = computed(() => store.linkValue(props.holder.id, props.itemId))
  const shown = computed((): Record<string, unknown> => link.value?.values ?? {})
  /** The answers the link holds as read: one stored for a question no edge of it asks is none. */
  const counted = computed(() => store.answersOf(props.holder.id, props.itemId))
  const values = computed(() => props.edits.values)
  const current = computed((): Record<string, unknown> => store.counting({ ...shown.value, ...values.value }))

  const same = sameLinkValue

  /**
   * Hands the item's next edits to the owner. This is the one write path, so a hide follows only the person's own
   * change, never a read (`commitLinkEdits`).
   */
  const commit = (
    nextValues: Record<string, Scalar>,
    nextHeals: Set<string>,
    nextRefusals: Refusal[] | undefined = props.edits.refusals,
    explicit: readonly string[] = [],
  ): void => {
    emit('update:edits', commitLinkEdits({
      contributions: store.contributions.map(({ contribution }) => contribution),
      shown: shown.value,
      conflicts: link.value?.conflicts,
      edits: props.edits,
      values: nextValues,
      heals: nextHeals,
      refusals: nextRefusals,
      explicit,
    }))
  }

  /**
   * Applies changes. An edit equal to the shown value leaves the edits and any heal of its key; a heal stays, so Save
   * sends it and every edge of the link takes it.
   */
  const apply = (changes: Record<string, Scalar>, heal = false): void => {
    if (props.saving) return
    const nextValues = { ...values.value }
    const nextHeals = new Set(props.edits.heals)
    for (const [key, value] of Object.entries(changes)) {
      if (heal) {
        nextValues[key] = value
        nextHeals.add(key)
        continue
      }
      setLinkKey(nextValues, nextHeals, key, value, counted.value[key], false)
    }
    commit(nextValues, nextHeals, props.edits.refusals, Object.keys(changes))
  }

  /** Takes keys out of the edits, with their heals and the refusals of them (`withdrawLinkEdits`). */
  const withdraw = (keys: string[]): void => {
    if (props.saving) return
    emit('update:edits', withdrawLinkEdits({
      contributions: store.contributions.map(({ contribution }) => contribution),
      shown: shown.value,
      conflicts: link.value?.conflicts,
      edits: props.edits,
    }, keys))
  }

  /** Puts the field that hid another back as it was before, which shows the hidden one again. */
  const undoHide = (hiddenKey: string): void => {
    const entry = props.edits.hidden[hiddenKey]
    if (!entry || props.saving) return
    const nextValues = { ...values.value }
    if (entry.control.had) nextValues[entry.control.key] = entry.control.value as Scalar
    else delete nextValues[entry.control.key]
    commit(nextValues, new Set(props.edits.heals))
  }

  // Editing.
  const onSelect = (key: string, value: unknown): void => {
    apply({ [key]: value === NOT_RECORDED || value === undefined ? null : value as Scalar })
  }

  const codeFor = (suggestion: Suggestion, text: unknown): string | null => linkTextCode(suggestion, text)

  // The text as typed, per field: a value equal to the shown one once normalised leaves the edits, and the field
  // would otherwise be given the shown text back, losing what the person is typing (a trailing space, say).
  const drafts = ref<Record<string, string>>({})

  const onText = (field: FieldView, text: string): void => {
    drafts.value = { ...drafts.value, [field.key]: text }
    const value = norm(text) === '' ? null : text
    if (field.suggestion) apply({ [field.key]: value, [field.suggestion.codeKey]: codeFor(field.suggestion, value) })
    else apply({ [field.key]: value })
  }

  const onNumber = (key: string, text: string): void => {
    if (text.trim() === '') {
      apply({ [key]: null })
      return
    }
    const value = Number(text)
    if (Number.isFinite(value)) apply({ [key]: value })
  }

  // Refusals.
  const words = (code: string): string => {
    switch (code) {
      case 'NO_LINK': return `${holderName.value} no longer holds ${itemName.value}. Discard this item's changes.`
      case 'NOT_IN_MODEL': return `${itemName.value} was deleted. Discard its changes.`
      case 'NOT_A_HOLDER': return `${holderName.value} cannot hold data items. Discard this item's changes.`
      case 'UNREGISTERED_KEY': return "Its module is no longer loaded; this value can't be saved."
      case 'TOO_LARGE': return 'Too long; shorten the text.'
      case 'INVALID_VALUE': return 'Not a valid value; choose another.'
      case 'BAD_KEY': return "This field can't be saved. Discard this item's changes."
      case 'TOO_MANY': return 'Too many changes for one save. Save again; if it repeats, save fewer items at a time.'
      case 'INVALID_INPUT': return 'The save was malformed. Reload the page and try again.'
      case 'DUPLICATE_PAIR': return 'This item was sent twice in one save. Save again.'
      case 'INCONSISTENT_VALUE': return "Doesn't fit the other answers on this holding; check them."
      default: return `Not saved. Reason code: ${code}`
    }
  }
  const refusals = computed(() => props.edits.refusals ?? [])
  const refusalLine = (r: { code: string, keys: string[] }): RefusalLine =>
    r.code === 'UNREGISTERED_KEY' ? { text: words(r.code), dropKeys: r.keys } : { text: words(r.code) }
  const discardable = computed(() => refusals.value.some(r => PERMANENT.has(r.code)))

  // Fields, per loaded module, each with everything it shows, built once.
  const viewOf = (contribution: LinkAttributeContribution, key: string, raw: unknown): FieldView => {
    const schema = raw as { type?: string, oneOf?: { const: string, title: string }[], maxLength?: number }
    const title = titleOf(contribution, key)
    const suggestion = contribution.suggestions?.[key] as Suggestion | undefined
    const kind: FieldView['kind'] = Array.isArray(schema.oneOf)
      ? 'enum'
      : schema.type === 'boolean' ? 'boolean' : schema.type === 'number' || schema.type === 'integer' ? 'number' : 'text'
    const keys = kind === 'text' && suggestion ? [key, suggestion.codeKey] : [key]
    const value = current.value[key]
    const base = `${uid}-${key}`
    const ids = {
      full: `${base}-full`,
      refusal: `${base}-refusal`,
      conflict: `${base}-conflict`,
      code: `${base}-code`,
      recorded: `${base}-recorded`,
      counter: `${base}-counter`,
      note: (i: number) => `${base}-note-${i}`,
    }

    // Not recorded first, set apart by a rule under it; each value by its short label, with its full title under it
    // where the two differ. The list items take title and subtitle through the select's item-props.
    const clear = { title: 'Not recorded', subtitle: 'Clear the value', value: NOT_RECORDED as unknown, class: 'lv-option-clear' }
    const items: FieldView['items'] = kind === 'enum'
      ? [clear, ...schema.oneOf!.map(o => {
          const short = shortLabelOf(contribution, key, o.const)
          return { title: short, subtitle: short === o.title ? undefined : o.title, value: o.const as unknown }
        })]
      : kind === 'boolean'
        ? [clear, { title: 'Yes', value: true as unknown }, { title: 'No', value: false }]
        : undefined
    const selectValue = kind === 'boolean'
      ? (typeof value === 'boolean' ? value : NOT_RECORDED)
      : (linkValueAbsent(value) ? NOT_RECORDED : value)
    const full = kind === 'enum' ? (items?.find(item => item.value === selectValue && item.value !== NOT_RECORDED)?.subtitle ?? null) : null

    // The draft while it still reads as the value; a template, a heal or Revert puts a value it does not match.
    const draft = drafts.value[key]
    const textValue = draft !== undefined && same(norm(draft) === '' ? null : draft, value)
      ? draft
      : (value === null || value === undefined ? '' : String(value))

    const fieldRefusals = refusals.value.filter(r => r.keys.some(k => keys.includes(k))).map(refusalLine)

    // Under a change, that it is not saved; under a value, when it was recorded; under an empty field, nothing, since
    // the field already says Not recorded.
    const changed = has(values.value, key) && !(linkValueAbsent(values.value[key]) && linkValueAbsent(counted.value[key]))
    const at = link.value?.recordedAt?.[key]
    const recorded = changed
      ? { text: 'Changed, not saved', platform: false, changed: true }
      : at && !linkValueAbsent(value)
        ? { text: `Recorded ${formatDateTime(dateAdapter, at)}`, platform: true, changed: false }
        : null

    const codeValue = suggestion ? current.value[suggestion.codeKey] : undefined
    const codeLine = suggestion && !linkValueAbsent(codeValue)
      ? `${titleOf(contribution, suggestion.codeKey)}: ${shortLabelOf(contribution, suggestion.codeKey, codeValue)}`
      : null

    const incomplete = linkValueIncomplete(current.value, contribution)
    const notes = incomplete.filter(entry => entry.key === key).map(entry => entry.note)
    // A column with nothing recorded, or the value an incomplete entry misses: where the "not recorded" opener lands.
    // An entry with nothing to fill lands on its own field.
    const unrecorded = ((contribution.columns ?? []).includes(key) && linkValueAbsent(value)) ||
      incomplete.some(entry => (entry.missing ?? entry.key) === key)

    const counter = kind === 'text' && schema.maxLength
      ? { text: `${codePoints(textValue)} / ${schema.maxLength}`, over: codePoints(textValue) > schema.maxLength }
      : null

    const conflict = conflictOf(contribution, key, suggestion)
    // A hidden value that was recorded is cleared by the save; one only typed was never there to clear.
    const hideNotes = Object.entries(props.edits.hidden)
      .filter(([, entry]) => entry.control.key === key)
      .map(([hiddenKey, entry]) => {
        const recorded = Object.keys(entry.keys).some(k => !linkValueAbsent(counted.value[k]))
        return { key: hiddenKey, text: `${titleOf(contribution, hiddenKey)} will ${recorded ? 'be cleared when you save' : 'not be saved'}` }
      })

    const describedBy = [
      full ? ids.full : null,
      fieldRefusals.length > 0 ? ids.refusal : null,
      conflict ? ids.conflict : null,
      codeLine ? ids.code : null,
      changed ? ids.recorded : null,
      ...notes.map((_, i) => ids.note(i)),
      counter ? ids.counter : null,
    ].filter(Boolean).join(' ') || undefined
    return {
      key, title, kind, items, full, maxLength: schema.maxLength,
      suggestion: kind === 'text' ? suggestion : undefined,
      selectValue, textValue, refusals: fieldRefusals, conflict, recorded, codeLine,
      notes, unrecorded, counter, hideNotes, ids, describedBy,
    }
  }

  // Links that disagree.
  const conflictOf = (contribution: LinkAttributeContribution, key: string, suggestion?: Suggestion): ConflictView | null => {
    const conflicts = link.value?.conflicts ?? {}
    const codeKey = suggestion?.codeKey
    const keys = codeKey ? [key, codeKey] : [key]
    if (!keys.some(k => has(counted.value, k))) return null
    const own = conflicts[key]
    const codeOnly = !own && codeKey !== undefined ? conflicts[codeKey] : undefined
    if (!own && !codeOnly) return null
    const heal = (value: unknown) => {
      if (suggestion) apply({ [key]: value as Scalar, [suggestion.codeKey]: codeFor(suggestion, value) }, true)
      else apply({ [key]: value as Scalar }, true)
      void focusIn(key, '.lv-undo-heal')
    }
    const choice = (value: unknown): Choice => {
      const full = shortLabelOf(contribution, key, value)
      return { label: clamp(full), fullLabel: full, apply: () => heal(value) }
    }
    const choices = own ? own.recorded.map(choice) : [choice(shown.value[key])]
    const undo = () => {
      withdraw(keys)
      void focusIn(key, '.lv-heal')
    }
    const healed = props.edits.heals.includes(key)
    const conflict = own ?? codeOnly!
    const line = healed
      ? `All will be set to ${shortLabelOf(contribution, key, current.value[key])} when you save`
      : `Recorded differently in ${link.value?.edgeCount ?? 0} places; showing the weakest${conflict.missingOnSome ? ', and some with no value' : ''}`
    return { line, healed, choices, undo }
  }

  const sections = computed(() => store.contributions.map(({ prefix, contribution }) => {
    const optional = holderType.value !== null && !contribution.gapHolderTypes.includes(holderType.value)
    const codeKeys = new Set(Object.values(contribution.suggestions ?? {}).map(s => s.codeKey))
    const hidden = hiddenLinkKeys(current.value, contribution)
    const fields = Object.entries(contribution.properties ?? {})
      .filter(([key]) => !codeKeys.has(key) && !hidden.has(key))
      .map(([key, raw]) => viewOf(contribution, key, raw))
    // The guide: the entries of the fields shown, in the form's order. The holder's class and the item's data class add
    // theirs, each for the field's key; a class with no entry for it adds nothing.
    const entries = (contribution.guide ?? []) as GuideEntry[]
    const classes = [holderClassGuide.value, dataClassGuide.value]
    const guide = fields
      .map(field => guideView(field, factGuideLayers(
        field.key, entries.find(entry => entry.option_name === field.key), classes, classGuideNameOf(field.key))))
      .filter(view => view.layers.length > 0)
    return { prefix, label: contribution.label, fields, guide, hint: optional ? contribution.optionalHint : undefined }
  }).filter(section => section.fields.length > 0))
  // The hints of the modules where a missing value is only a hint here, once, above the sections.
  const hints = computed(() => sections.value
    .filter((section): section is typeof section & { hint: string } => !!section.hint)
    .map(section => ({ key: section.prefix, text: section.hint })))

  const guideView = (field: FieldView, layers: GuideLayer[]): GuideView => {
    const chosen = field.kind === 'enum' && field.selectValue !== NOT_RECORDED
      ? field.items?.find(item => item.value === field.selectValue)
      : undefined
    return { key: field.key, title: field.title, current: chosen ? { short: chosen.title, full: chosen.subtitle ?? null } : null, layers }
  }

  // The classes whose guides add to the fields' own: each read once for the open model.
  const dataClassId = computed(() => item.value?.dataClass?.id ?? null)
  const holderClassGuide = computed(() => store.holderGuideOf(props.holder.id))
  const dataClassGuide = computed(() => (dataClassId.value ? store.dataClassGuideOf(dataClassId.value) : undefined))
  watch([() => props.holder.id, () => props.holder.data?.classId, dataClassId], ([holderId, , classId]) => {
    void store.readHolderGuide(holderId)
    if (classId) void store.readDataClassGuide(classId)
  }, { immediate: true })
  const shownKeys = computed(() => new Set(sections.value.flatMap(section =>
    section.fields.flatMap(field => (field.suggestion ? [field.key, field.suggestion.codeKey] : [field.key])))))
  const topRefusals = computed(() =>
    [...refusals.value]
      .filter(r => !r.keys.some(key => shownKeys.value.has(key)))
      .sort((a, b) => a.index - b.index)
      // An answer refused for a question that is not asked any more has no field to change it on.
      .map(r => (r.code === 'INCONSISTENT_VALUE' ? { ...refusalLine(r), dropKeys: r.keys } : refusalLine(r))))

  // Values no loaded module declares.
  const undeclared = computed(() => store.undeclaredValues(props.holder.id, props.itemId))
  const clearValue = async (index: number, key: string) => {
    apply({ [key]: null })
    await nextTick()
    const rows = [...(root.value?.querySelectorAll<HTMLElement>('.lv-undeclared-row') ?? [])]
    const next = rows.slice(index + 1).map(row => row.querySelector<HTMLElement>('.lv-clear')).find(Boolean)
    ;(next ?? root.value?.querySelector<HTMLElement>('.lv-undeclared-heading'))?.focus()
  }

  // Beside the form, the guide follows the field that has focus, or is clicked (Safari does not focus a button that is
  // clicked): its entry comes into view. Only while the form is sticky beside it; stacked, the guide is under the form,
  // and scrolling to it would take the field out of view.
  const followInGuide = (event: Event) => {
    const fieldEl = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-field-key]') : null
    const form = fieldEl?.closest('.lv-form')
    if (!fieldEl || !form || getComputedStyle(form).position !== 'sticky') return
    const key = CSS.escape(fieldEl.dataset.fieldKey ?? '')
    form.parentElement?.querySelector(`.lv-guide [data-guide-key="${key}"]`)?.scrollIntoView({ block: 'nearest' })
  }

  // Focus after an action takes away the control it was on.
  const focusIn = async (key: string, selector: string) => {
    await nextTick()
    const fieldEl = [...(root.value?.querySelectorAll<HTMLElement>('[data-field-key]') ?? [])].find(el => el.dataset.fieldKey === key)
    fieldEl?.querySelector<HTMLElement>(selector)?.focus()
  }
</script>

<template>
  <div ref="root" class="lv-detail">
    <header class="lv-header mb-3">
      <div class="d-flex align-center flex-wrap ga-2">
        <span class="lv-item-name text-title-large">{{ itemName }}</span>
        <v-chip v-if="item?.dataClass?.name" class="lv-item-class" size="small">{{ item.dataClass.name }}</v-chip>
        <!-- What the owner puts in the header's line, at its end: the Data holdings view's way to the holder, and Close. -->
        <template v-if="$slots.actions">
          <span class="lv-header-grow" />
          <slot name="actions" />
        </template>
      </div>
      <div class="lv-held-by text-body-medium text-medium-emphasis">held by {{ holderName }} · {{ holderTypeWords }}</div>
      <div v-if="itemFieldsLine.length > 0" class="lv-item-fields text-body-medium">
        <template v-if="itemClassified">
          <span v-for="field in itemFieldsLine" :key="field.key" class="lv-item-field">{{ field.title }}: {{ field.text }}</span>
        </template>
        <span v-else class="lv-item-field text-medium-emphasis">Classify the item first</span>
        <button class="lv-edit-item" type="button" @click="emit('edit-item', itemId)">Edit on the item</button>
      </div>
      <p v-if="item?.description" class="lv-item-description text-body-medium mt-1 mb-0">{{ item.description }}</p>
    </header>

    <div v-if="topRefusals.length > 0" class="lv-refusals-top mb-2 text-error">
      <div v-for="(refusal, i) in topRefusals" :key="i" class="d-flex align-center flex-wrap ga-2 text-body-medium">
        <span>{{ refusal.text }}</span>
        <v-btn
          v-if="refusal.dropKeys"
          class="lv-drop-change text-none"
          color="secondary"
          :disabled="saving"
          size="small"
          variant="text"
          @click="withdraw(refusal.dropKeys)"
        >Drop this change</v-btn>
      </div>
    </div>
    <div v-if="discardable" class="lv-discard mb-3">
      <v-btn
        class="lv-discard-item"
        color="warning"
        :disabled="saving"
        size="small"
        variant="text"
        @click="emit('discard-item')"
      >Discard changes to this item</v-btn>
    </div>

    <p v-for="hint in hints" :key="hint.key" class="lv-optional-hint mb-3">{{ hint.text }}</p>

    <section v-for="section in sections" :key="section.prefix" class="lv-section mb-4">
      <h3 class="lv-section-label">{{ section.label }}</h3>
      <div class="lv-section-body">
        <div class="lv-form" @click="followInGuide" @focusin="followInGuide">
          <div
            v-for="field in section.fields"
            :key="field.key"
            class="lv-field mb-3"
            :data-field-key="field.key"
            :data-refused="field.refusals.length > 0 ? 'true' : undefined"
            :data-unrecorded="field.unrecorded ? 'true' : undefined"
          >
            <template v-if="field.kind === 'enum' || field.kind === 'boolean'">
              <!-- The field shows the chosen value's short label; its full title is in a tooltip and in its description. -->
              <v-tooltip :disabled="!field.full" location="top" :text="field.full ?? ''">
                <template #activator="{ props: fullProps }">
                  <div v-bind="fullProps">
                    <v-select
                      :aria-describedby="field.describedBy"
                      :aria-invalid="field.refusals.length > 0 ? 'true' : undefined"
                      density="compact"
                      :disabled="saving"
                      hide-details
                      item-props
                      :items="field.items"
                      :list-props="{ lines: false }"
                      :label="field.title"
                      :model-value="field.selectValue"
                      variant="outlined"
                      @update:model-value="onSelect(field.key, $event)"
                    />
                  </div>
                </template>
              </v-tooltip>
              <span v-if="field.full" :id="field.ids.full" class="lv-full d-sr-only">{{ field.full }}</span>
            </template>
            <v-text-field
              v-else-if="field.kind === 'number'"
              :aria-describedby="field.describedBy"
              :aria-invalid="field.refusals.length > 0 ? 'true' : undefined"
              density="compact"
              :disabled="saving"
              hide-details
              :label="field.title"
              :model-value="field.textValue"
              type="number"
              variant="outlined"
              @update:model-value="onNumber(field.key, String($event ?? ''))"
            />
            <template v-else>
              <v-text-field
                :aria-describedby="field.describedBy"
                :aria-invalid="field.refusals.length > 0 ? 'true' : undefined"
                density="compact"
                :disabled="saving"
                hide-details
                :label="field.title"
                :model-value="field.textValue"
                variant="outlined"
                @update:model-value="onText(field, String($event ?? ''))"
              />
              <div
                v-if="field.counter"
                :id="field.ids.counter"
                :class="['lv-counter', 'text-body-small', field.counter.over ? 'text-error' : 'text-medium-emphasis']"
              >{{ field.counter.text }}</div>
              <div v-if="field.suggestion" class="lv-chips d-flex flex-wrap ga-1 mt-1">
                <v-btn
                  v-for="(template, i) in field.suggestion.items"
                  :key="i"
                  class="lv-chip text-none"
                  color="secondary"
                  :disabled="saving"
                  rounded="pill"
                  size="small"
                  variant="outlined"
                  @click="apply({ [field.key]: template.text, [field.suggestion.codeKey]: template.code })"
                >{{ template.text }}</v-btn>
              </div>
              <div v-if="field.codeLine" :id="field.ids.code" class="lv-code text-body-small">{{ field.codeLine }}</div>
            </template>

            <div
              v-if="field.recorded"
              :id="field.recorded.changed ? field.ids.recorded : undefined"
              class="lv-recorded text-body-small text-medium-emphasis"
            >
              <v-tooltip v-if="field.recorded.platform" location="top" text="Recorded on this platform">
                <template #activator="{ props: tooltipProps }">
                  <span v-bind="tooltipProps">{{ field.recorded.text }}</span>
                </template>
              </v-tooltip>
              <template v-else>{{ field.recorded.text }}</template>
            </div>
            <div
              v-for="(note, i) in field.notes"
              :id="field.ids.note(i)"
              :key="note"
              class="lv-incomplete text-body-small text-warning"
            >{{ note }}</div>
            <div v-for="note in field.hideNotes" :key="note.key" class="lv-hide-note d-flex align-center ga-2 text-body-small text-warning">
              <span>{{ note.text }}</span>
              <v-btn
                class="lv-hide-undo text-none"
                color="secondary"
                :disabled="saving"
                size="small"
                variant="text"
                @click="undoHide(note.key)"
              >Undo</v-btn>
            </div>

            <div v-if="field.conflict" class="lv-conflict mt-1">
              <div :id="field.ids.conflict" class="lv-conflict-line text-body-small">{{ field.conflict.line }}</div>
              <v-btn
                v-if="field.conflict.healed"
                :aria-label="`${field.title}: undo making them all the same`"
                class="lv-undo-heal text-none"
                color="secondary"
                :disabled="saving"
                size="small"
                variant="text"
                @click="field.conflict.undo()"
              >Undo</v-btn>
              <template v-else>
                <v-btn
                  v-for="(choice, i) in field.conflict.choices"
                  :key="i"
                  :aria-label="`${field.title}: make them all ${choice.fullLabel}`"
                  class="lv-heal text-none mr-1"
                  color="secondary"
                  :disabled="saving"
                  size="small"
                  variant="outlined"
                  @click="choice.apply()"
                >Make them all {{ choice.label }}</v-btn>
              </template>
            </div>

            <template v-if="field.refusals.length > 0">
              <div :id="field.ids.refusal" class="lv-refusal text-body-small text-error">
                {{ field.refusals.map(r => r.text).join(' ') }}
              </div>
              <template v-for="(refusal, i) in field.refusals" :key="i">
                <v-btn
                  v-if="refusal.dropKeys"
                  class="lv-drop-change text-none"
                  color="secondary"
                  :disabled="saving"
                  size="small"
                  variant="text"
                  @click="withdraw(refusal.dropKeys)"
                >Drop this change</v-btn>
              </template>
            </template>
          </div>
        </div>

        <aside v-if="section.guide.length > 0" :aria-label="`${section.label} guide`" class="lv-guide">
          <h4 class="lv-guide-heading">Guide</h4>
          <div
            v-for="entry in section.guide"
            :key="entry.key"
            class="lv-guide-entry"
            :data-guide-key="entry.key"
          >
            <div class="lv-guide-title font-weight-medium">{{ entry.title }}</div>
            <div v-if="entry.current" class="lv-guide-current">
              <strong>{{ entry.current.short }}.</strong>{{ entry.current.full ? ` ${entry.current.full}` : '' }}
            </div>
            <FactGuide :layers="entry.layers" />
          </div>
        </aside>
      </div>
    </section>

    <ItemFlows :key="itemId" :holder-id="holder.id" :item-id="itemId" @open-flow="emit('open-flow', $event)" />

    <section v-if="undeclared.length > 0" class="lv-undeclared mb-4">
      <h3 class="lv-undeclared-heading text-title-medium" tabindex="-1">From a module that is not loaded or no longer declared</h3>
      <div v-for="(entry, i) in undeclared" :key="entry.key" class="lv-undeclared-row d-flex align-center ga-2">
        <span class="lv-undeclared-value text-body-medium">{{ entry.key }}: {{ String(entry.value) }}</span>
        <span v-if="has(values, entry.key)" class="text-body-small text-medium-emphasis">Cleared, not saved</span>
        <v-btn
          v-else
          class="lv-clear text-none"
          color="secondary"
          :disabled="saving"
          size="small"
          variant="text"
          @click="clearValue(i, entry.key)"
        >Clear</v-btn>
      </div>
    </section>
  </div>
</template>

<style scoped>
  .lv-header-grow {
    flex: 1 1 auto;
  }
  /* The pane is the container the sections size against: form and guide side by side, stacked below 640px. */
  .lv-detail {
    container-type: inline-size;
  }
  /* One card per module: a header band, then the form beside its guide. Clipped to its corners without becoming a
     scroll container (as overflow: hidden would), so the form can stick to the pane's scroll. */
  .lv-section {
    border: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 8px;
    overflow: clip;
  }
  /* The tertiary colour, with the dark theme's as a fallback: the light theme declares none. */
  .lv-section-label {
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
  /* The form beside its guide, edge to edge; stacked on a narrow pane, the guide under a rule. */
  .lv-section-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
    padding: 0;
  }
  /* Side by side, the form takes two parts to the guide's three and stays in view while a long guide scrolls. */
  @container (min-width: 640px) {
    .lv-section-body {
      grid-template-columns: minmax(260px, 2fr) minmax(0, 3fr);
    }
    .lv-form {
      position: sticky;
      top: 0;
      align-self: start;
    }
    .lv-guide {
      border-top: 0;
      border-left: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    }
  }
  .lv-form {
    min-width: 0;
    padding: 12px 14px;
  }
  /* A neutral note, as the hints are: no warning. 12.5px, under a 2px rule at its start. */
  .lv-optional-hint {
    padding: 8px 12px;
    border-left: 2px solid rgba(var(--v-border-color), var(--v-border-opacity));
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    background: rgba(var(--v-theme-on-surface), 0.04);
    font-size: 0.78125rem;
    line-height: 1.45;
  }
  /* The guide: a tinted aside under (or beside) a thin rule, its headings in the tertiary colour; its text at 12.5px,
     slightly softer than the form's. */
  .lv-guide {
    min-width: 0;
    padding: 10px 14px;
    border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
    background: rgba(var(--v-theme-on-surface), 0.025);
    color: rgba(var(--v-theme-on-surface), 0.8);
    font-size: 0.78125rem;
    line-height: 1.45;
  }
  /* The guide's own headings are FactGuide's, in the same style. */
  .lv-guide-heading {
    margin: 0 0 4px;
    font-size: 0.71875rem;
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: rgb(var(--v-theme-tertiary, 233, 196, 106));
  }
  /* The light theme's surface is blue-grey and it declares no tertiary: a gold there would not reach 4.5:1 at these
     sizes, so the headings take the theme's own on-surface colour. */
  .v-theme--light .lv-section-label,
  .v-theme--light .lv-guide-heading {
    color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  }
  .lv-guide-entry + .lv-guide-entry {
    margin-top: 12px;
  }
  .lv-guide-current {
    margin: 4px 0 10px;
    padding: 6px 8px;
    border-left: 2px solid rgb(var(--v-theme-secondary));
    background: rgba(var(--v-theme-secondary), 0.1);
  }
  /* The menu's Not recorded, set apart from the values under it. */
  :global(.v-list-item.lv-option-clear) {
    border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
  .lv-item-name,
  .lv-item-description,
  .lv-undeclared-value {
    overflow-wrap: anywhere;
  }
  /* The item's own fields, read-only, and the way to where they are edited. */
  .lv-item-fields {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 12px;
    margin-top: 4px;
  }
  .lv-edit-item {
    padding: 0;
    border: 0;
    background: none;
    color: rgb(var(--v-theme-secondary));
    font: inherit;
    font-weight: 500;
    text-decoration: none;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .lv-edit-item:hover,
  .lv-edit-item:focus-visible {
    text-decoration: underline;
  }
  .lv-edit-item:focus-visible {
    outline: 2px solid rgb(var(--v-theme-on-surface));
    outline-offset: 2px;
  }
  /* The light theme's secondary is a dark grey on a blue-grey surface: the on-surface colour, always underlined. */
  .v-theme--light .lv-edit-item {
    color: rgb(var(--v-theme-on-surface));
    text-decoration: underline;
  }
  /* A text field's templates show their whole text: a long one wraps, and its button grows with it. */
  .lv-chip {
    height: auto;
    min-height: 28px;
    max-width: 100%;
    padding-block: 4px;
  }
  .lv-chip :deep(.v-btn__content) {
    white-space: normal;
    text-align: start;
  }
  /* The same for a text field's templates, outlined secondary buttons: on the light surface the secondary is too faint
     to read, so they take the on-surface colour. Important against the button's own text-secondary class. */
  .v-theme--light .lv-chip {
    color: rgb(var(--v-theme-on-surface)) !important;
  }
</style>
