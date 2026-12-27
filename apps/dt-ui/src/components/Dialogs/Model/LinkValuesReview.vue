<script setup lang="ts">
  // What a save of holding details will write, before it is sent: every changed key of every changed holding, grouped
  // by field and by what it changes from and to, with a way to keep the current value of one holding.
  import { computed, nextTick, ref, useId, watch } from 'vue'
  import { linkValueAbsent } from '@dethernety/dt-core/link-fields'
  import { declares, shortLabelOf, titleOf, useLinkValuesStore } from '@/stores/linkValuesStore'
  import { useFlowStore } from '@/stores/flowStore'
  import type { LinkEditEntry } from '@/composables/useLinkEdits'
  import type { ItemFieldEntry } from '@/composables/useItemFieldEdits'
  import DialogBanner from '@/components/Dialogs/General/DialogBanner.vue'
  import { fieldText, fieldTitle } from '@/utils/itemFields'
  import { fieldChoices, fullLabelOf } from '@/utils/linkLabels'

  interface Props {
    show: boolean
    entries: LinkEditEntry[]
    /** A data item's own fields that changed, saved with the holdings. */
    itemEntries?: ItemFieldEntry[]
    saving?: boolean
    /** False while the values are not read: nothing can be saved then. */
    canSave?: boolean
  }
  const props = withDefaults(defineProps<Props>(), { itemEntries: () => [], saving: false, canSave: true })
  const emit = defineEmits<{
    back: [],
    save: [],
    keep: [holderId: string, itemId: string, keys: string[]],
    'keep-item': [itemId: string, key: string],
  }>()

  /** A text value is shown this many characters long. */
  const TEXT_MAX = 40

  const store = useLinkValuesStore()
  const flowStore = useFlowStore()
  const titleId = `lvr-title-${useId()}`
  const list = ref<HTMLElement | null>(null)
  const open = ref(new Set<string>())

  const declaring = (key: string) => store.contributions.find(({ contribution }) => declares(contribution, key))?.contribution
  // The code key a text field sets, by the text's key: the two show as one line, and Keep current keeps both.
  const codeKeys = computed(() => {
    const byText = new Map<string, string>()
    for (const { contribution } of store.contributions) {
      for (const [key, suggestion] of Object.entries(contribution.suggestions ?? {})) byText.set(key, suggestion.codeKey)
    }
    return byText
  })
  const itemNames = computed(() =>
    new Map(flowStore.dataItems.map((item: { id: string, name?: string }) => [item.id, item.name || item.id])))
  const text = (key: string, value: unknown): string => {
    if (linkValueAbsent(value)) return 'Not recorded'
    const contribution = declaring(key)
    // An answer by its whole title, as the person confirms it; a typed text is cut.
    if (contribution && fieldChoices(contribution, key).length > 0) return fullLabelOf(contribution, key, value)
    const shown = contribution ? shortLabelOf(contribution, key, value) : String(value)
    const points = [...shown]
    return points.length > TEXT_MAX ? `${points.slice(0, TEXT_MAX).join('')}…` : shown
  }
  const holderName = (holderId: string) => store.holderName(holderId)
  const itemName = (itemId: string) => itemNames.value.get(itemId) ?? itemId

  // A line is a holding's change, or (`item`) a data item's own field.
  interface Line { holderId: string, itemId: string, keys: string[], item?: boolean }
  interface Group { id: string, title: string, transition: string, unit: string, lines: Line[], order: number }

  /** A link field's place in the forms: by module, then as its module declares it. A data item's own fields come after. */
  const placeOf = computed(() => {
    const place = new Map<string, number>()
    for (const { contribution } of store.contributions) {
      for (const key of Object.keys(contribution.properties ?? {})) if (!place.has(key)) place.set(key, place.size)
    }
    return place
  })
  const orderOf = (key: string) => placeOf.value.get(key) ?? Number.MAX_SAFE_INTEGER

  const groups = computed((): Group[] => {
    const byId = new Map<string, Group>()
    for (const entry of props.entries) {
      const link = store.linkValue(entry.holderId, entry.itemId)
      const folded = new Set([...codeKeys.value.values()])
      for (const [key, next] of Object.entries(entry.edits.values)) {
        const codeKey = codeKeys.value.get(key)
        // A code key changed with its text is on the text's line.
        if (folded.has(key) && [...codeKeys.value].some(([text, code]) => code === key && text in entry.edits.values)) continue
        const keys = codeKey && codeKey in entry.edits.values ? [key, codeKey] : [key]
        const contribution = declaring(key)
        const title = contribution ? titleOf(contribution, key) : key
        // As the views show it: an answer whose question was not asked was none, and clearing it changes nothing here.
        const shown = store.answersOf(entry.holderId, entry.itemId)[key]
        if (next === null && linkValueAbsent(shown)) continue
        const conflict = linkValueAbsent(shown) ? undefined : link?.conflicts?.[key]
        let transition: string
        if (conflict && next === shown) transition = `all → ${text(key, next)}`
        else if (conflict) transition = `Recorded differently: ${conflict.recorded.map(v => text(key, v)).join(', ')} → ${text(key, next)}`
        else transition = `${text(key, shown)} → ${text(key, next)}`
        const id = JSON.stringify([title, transition])
        const group = byId.get(id) ?? { id, title, transition, unit: 'holding', lines: [], order: orderOf(key) }
        group.lines.push({ holderId: entry.holderId, itemId: entry.itemId, keys })
        byId.set(id, group)
      }
    }
    for (const entry of props.itemEntries) {
      for (const [key, next] of Object.entries(entry.values)) {
        const field = store.itemFields.find(candidate => candidate.key === key)
        if (!field) continue
        const title = fieldTitle(field)
        const transition = `${fieldText(field, store.itemValuesOf(entry.itemId)?.values[key])} → ${fieldText(field, next)}`
        const id = JSON.stringify(['item', title, transition])
        // After every link field, in the order the item fields are listed.
        const order = placeOf.value.size + store.itemFields.indexOf(field)
        const group = byId.get(id) ?? { id, title, transition, unit: 'item', lines: [], order }
        group.lines.push({ holderId: '', itemId: entry.itemId, keys: [key], item: true })
        byId.set(id, group)
      }
    }
    // One question's changes together, in the form's order; otherwise in the order they were met (the sort is stable).
    return [...byId.values()].sort((a, b) => a.order - b.order)
  })
  const changes = computed(() => groups.value.reduce((sum, group) => sum + group.lines.length, 0))
  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
  const title = computed(() => {
    const counted = [
      props.entries.length > 0 || props.itemEntries.length === 0 ? plural(props.entries.length, 'holding') : null,
      props.itemEntries.length > 0 ? plural(props.itemEntries.length, 'item') : null,
    ].filter(Boolean)
    return `Save ${counted.join(' and ')} (${plural(changes.value, 'change')})?`
  })

  // Keep current takes its own line away: focus goes to the line now in its place, else the one before, else the list.
  const keep = async (line: Line) => {
    const before = [...(list.value?.querySelectorAll<HTMLElement>('.lvr-keep') ?? [])]
    const at = before.findIndex(el => el === document.activeElement)
    if (line.item) emit('keep-item', line.itemId, line.keys[0])
    else emit('keep', line.holderId, line.itemId, line.keys)
    await nextTick()
    const after = [...(list.value?.querySelectorAll<HTMLElement>('.lvr-keep') ?? [])]
    const target = after[Math.min(Math.max(at, 0), after.length - 1)] ?? list.value
    target?.focus()
  }

  const toggle = (id: string) => {
    const next = new Set(open.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    open.value = next
  }

  // Focus starts on the list, so the person reads what will be written before reaching Save.
  watch(() => props.show, async shown => {
    if (!shown) return
    open.value = new Set()
    await nextTick()
    list.value?.focus()
  }, { immediate: true })
</script>

<template>
  <v-dialog :aria-labelledby="titleId" max-width="720" :model-value="show" persistent>
    <v-card class="lvr pa-0 ma-0 rounded-lg overflow-hidden" @keydown.esc.stop="emit('back')">
      <DialogBanner
        :close-disabled="saving"
        close-label="Back"
        icon="mdi-content-save-outline"
        :title="title"
        :title-id="titleId"
        @close="emit('back')"
      />
      <div ref="list" aria-label="What will be saved" class="lvr-list" role="region" tabindex="-1">
        <div v-for="group in groups" :key="group.id" class="lvr-group">
          <button
            :aria-expanded="open.has(group.id) ? 'true' : 'false'"
            class="lvr-group-toggle"
            type="button"
            @click="toggle(group.id)"
          >
            <span class="lvr-field">{{ group.title }}:</span> <span class="lvr-transition">{{ group.transition }}</span> <span class="lvr-count">· {{ plural(group.lines.length, group.unit) }}</span>
          </button>
          <ul v-if="open.has(group.id)" class="lvr-links">
            <li v-for="line in group.lines" :key="JSON.stringify([line.holderId, line.itemId, line.keys])" class="lvr-link">
              <span>{{ line.item ? itemName(line.itemId) : `${holderName(line.holderId)} › ${itemName(line.itemId)}` }}</span>
              <button
                :aria-label="line.item
                  ? `Keep the current ${group.title} of ${itemName(line.itemId)}`
                  : `Keep the current ${group.title} of ${itemName(line.itemId)} at ${holderName(line.holderId)}`"
                class="lvr-keep"
                :disabled="saving"
                type="button"
                @click="keep(line)"
              >Keep current</button>
            </li>
          </ul>
        </div>
      </div>
      <div class="lvr-foot border-t-thin">
        <v-btn class="lvr-back" color="secondary" :disabled="saving" variant="text" @click="emit('back')">Back</v-btn>
        <v-btn
          class="lvr-save"
          color="secondary"
          :disabled="saving || !canSave || entries.length + itemEntries.length === 0"
          :loading="saving"
          prepend-icon="mdi-content-save-outline"
          variant="flat"
          @click="emit('save')"
        >Save</v-btn>
      </div>
    </v-card>
  </v-dialog>
</template>

<style scoped>
  .lvr-list {
    max-height: 50vh;
    overflow-y: auto;
    padding: 12px 16px;
  }
  .lvr-group-toggle,
  .lvr-keep {
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    cursor: pointer;
    text-align: left;
    padding: 4px 0;
  }
  .lvr-field {
    font-weight: 500;
    margin-right: 6px;
  }
  .lvr-count {
    margin-left: 6px;
    opacity: 0.7;
  }
  .lvr-links {
    list-style: none;
    margin: 0 0 6px 16px;
    padding: 0;
  }
  .lvr-link {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .lvr-keep {
    color: rgb(var(--v-theme-secondary));
  }
  .lvr-foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 8px 16px;
  }
</style>
