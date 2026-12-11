import { computed, ref, watch } from 'vue'
import { useFlowStore } from '@/stores/flowStore'
import { useLinkValuesStore, type ItemFieldWriteResult, type Scalar } from '@/stores/linkValuesStore'
import { createSaveQueue, SAVE_OUTAGE as OUTAGE, SAVE_TIMED_OUT as TIMED_OUT } from '@/utils/saveQueue'

/** One data item's changed fields: a value, or `null` to clear a stored one. */
export interface ItemFieldEntry {
  itemId: string
  values: Record<string, Scalar>
}

type Schema = { type?: unknown, title?: unknown, minimum?: unknown, maximum?: unknown, oneOf?: unknown }

const optionsOf = (schema: Schema): string[] =>
  Array.isArray(schema.oneOf) ? schema.oneOf.map(option => (option as { const?: unknown }).const).filter((c): c is string => typeof c === 'string') : []

/** Why a value is not one the field takes, or null. `null` (Not set) is always taken. */
function problemOf(schema: Schema, value: Scalar): string | null {
  if (value === null) return null
  if (Array.isArray(schema.oneOf)) return typeof value === 'string' && optionsOf(schema).includes(value) ? null : 'must be one of its choices'
  const min = schema.minimum as number
  const max = schema.maximum as number
  if (schema.type === 'integer') {
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? null : `must be a whole number from ${min} to ${max}`
  }
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? null : `must be a number from ${min} to ${max}`
}

/**
 * A data item's holding fields as the Data holdings view edits them: buffered per item until a save, checked before
 * one (the platform's attribute write checks shapes only), and saved through the link values store, one save at a time
 * and let go of after the same wait as a link save. Per item, not per holding.
 */
export function useItemFieldEdits() {
  const store = useLinkValuesStore()
  const flowStore = useFlowStore()
  const entries = ref(new Map<string, ItemFieldEntry>())
  const errors = ref(new Map<string, string>())

  const storedOf = (itemId: string, key: string): Scalar => (store.itemValuesOf(itemId)?.values[key] ?? null) as Scalar
  const fieldOf = (key: string) => store.itemFields.find(field => field.key === key)
  const nameOf = (itemId: string): string => flowStore.dataItems.find(item => item.id === itemId)?.name || itemId

  const valueOf = (itemId: string, key: string): Scalar => {
    const entry = entries.value.get(itemId)
    return entry && Object.prototype.hasOwnProperty.call(entry.values, key) ? entry.values[key] : storedOf(itemId, key)
  }
  const changed = (itemId: string, key?: string): boolean => {
    const entry = entries.value.get(itemId)
    return !!entry && (key === undefined || Object.prototype.hasOwnProperty.call(entry.values, key))
  }

  const changedEntries = computed(() => [...entries.value.values()])
  const dirty = computed(() => entries.value.size > 0)

  const savedLine = ref('')
  const errorLine = ref('')

  /** Sets a field's value; set back to the stored value, it is no change. */
  const set = (itemId: string, key: string, value: Scalar) => {
    const values = { ...(entries.value.get(itemId)?.values ?? {}) }
    if (value === storedOf(itemId, key)) delete values[key]
    else values[key] = value
    if (Object.keys(values).length === 0) entries.value.delete(itemId)
    else entries.value.set(itemId, { itemId, values })
    errors.value.delete(itemId)
    savedLine.value = ''
    if (!dirty.value) errorLine.value = ''
  }

  const revertItem = (itemId: string, keys?: string[]) => {
    const entry = entries.value.get(itemId)
    if (!entry) return
    const values = { ...entry.values }
    for (const key of keys ?? Object.keys(values)) delete values[key]
    if (Object.keys(values).length === 0) {
      entries.value.delete(itemId)
      errors.value.delete(itemId)
    } else entries.value.set(itemId, { itemId, values })
    if (!dirty.value) errorLine.value = ''
  }

  // The values read again (after a save in the item's Data dialog, say): an edit that now equals the value held is no
  // edit any more, as `set` drops one typed equal to it. One that differs stays, over the value now held.
  watch(() => [...entries.value.keys()].map(itemId => store.itemValuesOf(itemId)?.values), () => {
    for (const [itemId, entry] of [...entries.value]) {
      const same = Object.keys(entry.values).filter(key => entry.values[key] === storedOf(itemId, key))
      if (same.length > 0) revertItem(itemId, same)
    }
  })

  const clear = () => {
    queue.drop()
    entries.value.clear()
    errors.value.clear()
    errorLine.value = ''
    savedLine.value = ''
  }

  /** Whether a field's value is not one it takes. */
  const invalid = (itemId: string, key: string): boolean => {
    const field = fieldOf(key)
    return !!field && changed(itemId, key) && problemOf(field.schema as Schema, valueOf(itemId, key)) !== null
  }

  /** The first value that is not one its field takes, in words: the save waits until it is fixed. */
  const blockedReason = computed((): string | undefined => {
    for (const entry of entries.value.values()) {
      for (const [key, value] of Object.entries(entry.values)) {
        const field = fieldOf(key)
        if (!field) continue
        const problem = problemOf(field.schema as Schema, value)
        if (problem) return `${String((field.schema as Schema).title ?? key)} of ${nameOf(entry.itemId)} ${problem}.`
      }
    }
    return undefined
  })

  const errorOf = (itemId: string): string | undefined => errors.value.get(itemId)

  /** Why a field's edited value is not one it takes, as its own line ("Must be …"), or undefined. */
  const reasonOf = (itemId: string, key: string): string | undefined => {
    const field = fieldOf(key)
    if (!field || !changed(itemId, key)) return undefined
    const problem = problemOf(field.schema as Schema, valueOf(itemId, key))
    return problem ? `${problem.charAt(0).toUpperCase()}${problem.slice(1)}.` : undefined
  }

  const saving = ref(false)
  const queue = createSaveQueue()

  /**
   * Saves every changed item; true when every one was written. With `action`, a save that did not write everything
   * says first that the action was not done, as the link save does.
   */
  const save = async (action?: string): Promise<boolean> => {
    const done = await send()
    if (!done && action && errorLine.value) errorLine.value = `${action} was not done. ${errorLine.value}`
    return done
  }

  const send = async (): Promise<boolean> => {
    if (saving.value || !dirty.value || blockedReason.value) return false
    const writes = changedEntries.value.map(entry => ({ dataItemId: entry.itemId, attributes: { ...entry.values } }))
    saving.value = true
    errorLine.value = ''
    savedLine.value = ''
    const outcome = await queue.enqueue<ItemFieldWriteResult[]>(() => store.saveItemFields(writes))
    if ('superseded' in outcome) return false
    saving.value = false
    if ('timedOut' in outcome) {
      errorLine.value = TIMED_OUT
      return false
    }
    if ('error' in outcome) {
      console.error('Holding fields could not be saved', outcome.error)
      errorLine.value = OUTAGE
      return false
    }
    if (outcome.result === null) return false
    let written = 0
    for (const result of outcome.result) {
      if (result.ok) {
        written++
        // Only what was sent goes: an edit made while the save ran stays.
        const sent = writes.find(write => write.dataItemId === result.dataItemId)?.attributes ?? {}
        const now = entries.value.get(result.dataItemId)?.values ?? {}
        const kept = Object.keys(now).filter(key => !Object.prototype.hasOwnProperty.call(sent, key) || sent[key] !== now[key])
        if (kept.length === 0) entries.value.delete(result.dataItemId)
        else entries.value.set(result.dataItemId, { itemId: result.dataItemId, values: Object.fromEntries(kept.map(key => [key, now[key]])) })
        errors.value.delete(result.dataItemId)
      } else {
        errors.value.set(result.dataItemId, result.error ?? 'Not saved.')
      }
    }
    const n = outcome.result.length
    const counted = (k: number) => `${k} ${k === 1 ? 'item' : 'items'}`
    if (written === n) savedLine.value = `Saved ${counted(n)}`
    else if (written === 0) errorLine.value = OUTAGE
    else errorLine.value = `Saved ${written} of ${counted(n)}; the rest were not saved. Save again to retry.`
    return written === n
  }

  /** On unmount: no answer is shown, and a save still waiting sends nothing. */
  const dispose = () => {
    queue.dispose()
  }

  return {
    valueOf,
    changed,
    changedEntries,
    dirty,
    saving,
    savedLine,
    errorLine,
    set,
    revertItem,
    clear,
    invalid,
    blockedReason,
    errorOf,
    reasonOf,
    save,
    dispose,
  }
}
