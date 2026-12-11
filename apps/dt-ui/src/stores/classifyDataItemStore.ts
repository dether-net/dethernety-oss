/**
 * classifyDataItemStore — the app-level home of the host's classification dialog for a data item, so a module view
 * (which has no access to the class picker or flowStore) can open the platform's own picker, with its similarity
 * search, and learn what was bound.
 *
 * One `<ClassifyDataItemDialog>` is mounted in `layouts/default.vue` and drives itself from this store. A caller —
 * host component or module, through `useHostContext().services.classifyDataItem` — calls `open(args)` and awaits the
 * promise: the bound class once the bind succeeds, or `null` when the dialog closes without one.
 *
 * Every open has a token, and only its own token settles its promise. While a bind is in flight the dialog stays: a
 * close, a route change or a new open waits for the bind, which settles the open it belongs to with its real result;
 * only then does a waiting open take the dialog. The dialog owns the write (`flowStore.updateDataItem`, the same bind
 * the Data dialog runs); this store only marshals what is shown and the promises.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useFlowStore } from '@/stores/flowStore'

export interface ClassifyDataItemArgs {
  dataItemId: string
  /** Shown, and searched on. The editor's copy of the item wins when it holds it. */
  name?: string
  description?: string
  /** Keys the picker's recent classes; the editor's model when it holds the item. */
  modelId?: string
}

export interface ClassifyDataItemResult {
  dataItemId: string
  classId: string
  /** The bound class's name, or '' when it could not be read after the bind. */
  className: string
}

/** What the dialog shows for one open. */
export interface ClassifyTarget {
  token: number
  dataItemId: string
  name: string
  description: string
  modelId: string | undefined
  /** The editor holds the item, so its class (or its having none) is known. */
  known: boolean
  currentClassId: string | null
  currentClassName: string | null
}

type Settle = (result: ClassifyDataItemResult | null) => void

export const useClassifyDataItemStore = defineStore('classifyDataItem', () => {
  const flowStore = useFlowStore()

  const target = ref<ClassifyTarget | null>(null)
  const writing = ref(false)
  const show = computed(() => target.value !== null)

  const settles = new Map<number, Settle>()
  let seq = 0
  // An open made while a bind is in flight waits here, as it was asked; a newer one replaces it, which settles it with
  // null. It is read when it takes the dialog: the bind ahead of it may have changed the item.
  let waiting: { token: number, args: ClassifyDataItemArgs } | null = null
  // A close asked for while a bind is in flight: applied when the bind ends.
  let closeAfterWrite = false

  const targetFor = (token: number, args: ClassifyDataItemArgs): ClassifyTarget => {
    const held = flowStore.getDataItem({ dataItemId: args.dataItemId })
    if (held) {
      return {
        token,
        dataItemId: args.dataItemId,
        name: held.name ?? '',
        description: held.description ?? '',
        modelId: flowStore.modelId ?? undefined,
        known: true,
        currentClassId: held.dataClass?.id ?? null,
        currentClassName: held.dataClass?.name ?? null,
      }
    }
    return {
      token,
      dataItemId: args.dataItemId,
      name: typeof args.name === 'string' ? args.name : '',
      description: typeof args.description === 'string' ? args.description : '',
      modelId: typeof args.modelId === 'string' ? args.modelId : undefined,
      known: false,
      currentClassId: null,
      currentClassName: null,
    }
  }

  const resolve = (token: number, result: ClassifyDataItemResult | null) => {
    const settle = settles.get(token)
    settles.delete(token)
    settle?.(result)
  }

  // The shown open is done: it settles, and a waiting open takes the dialog.
  const finish = (result: ClassifyDataItemResult | null) => {
    const shown = target.value
    if (!shown) return
    closeAfterWrite = false
    resolve(shown.token, result)
    target.value = waiting ? targetFor(waiting.token, waiting.args) : null
    waiting = null
  }

  /** Open the dialog for a data item. A new open supersedes the shown one (null), once any bind in flight ends. */
  const open = (args: ClassifyDataItemArgs): Promise<ClassifyDataItemResult | null> => {
    if (typeof args?.dataItemId !== 'string' || args.dataItemId === '') {
      return Promise.reject(new Error('classifyDataItem needs a dataItemId'))
    }
    const token = ++seq
    const promise = new Promise<ClassifyDataItemResult | null>(settle => { settles.set(token, settle) })
    if (writing.value) {
      if (waiting) resolve(waiting.token, null)
      waiting = { token, args }
    } else {
      if (target.value) resolve(target.value.token, null)
      target.value = targetFor(token, args)
    }
    return promise
  }

  /** Close the shown open (Cancel, Esc, outside click): null at once, or the bind's result once it ends. */
  const close = (token: number) => {
    if (target.value?.token !== token) return
    if (writing.value) {
      closeAfterWrite = true
      return
    }
    finish(null)
  }

  /** Close everything (a route change): a waiting open at once, the shown one as `close` does. */
  const closeAll = () => {
    if (waiting) {
      resolve(waiting.token, null)
      waiting = null
    }
    if (target.value) close(target.value.token)
  }

  /** Start the shown open's bind. False for another open's token, or while a bind is in flight. */
  const beginWrite = (token: number): boolean => {
    if (target.value?.token !== token || writing.value) return false
    writing.value = true
    return true
  }

  /**
   * End the shown open's bind: a result settles it; a failure (null) settles it with null only when a close or a new
   * open is waiting, and otherwise leaves the dialog open for another try.
   */
  const endWrite = (token: number, result: ClassifyDataItemResult | null) => {
    if (target.value?.token !== token || !writing.value) return
    writing.value = false
    if (result) finish(result)
    else if (closeAfterWrite || waiting) finish(null)
  }

  return { target, show, writing, open, close, closeAll, beginWrite, endWrite }
})
