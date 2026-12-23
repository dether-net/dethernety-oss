import { computed, nextTick, ref, useTemplateRef, watch, type ComputedRef, type Ref } from 'vue'

/** How many rows a page shows at first; a shorter list has no pager. */
const PAGE_SIZE = 10

/**
 * A list shown a page at a time, for a `SettingsTablePager` with `ref="pager"`: bind `pageSize` as its page size,
 * `page`, and `turnTo` to its `update:page`.
 */
export function usePagedRows<T>(all: Readonly<Ref<readonly T[]>>): {
  page: Ref<number>
  /** -1 is every row on one page. */
  pageSize: Ref<number>
  /** Whether the list needs a pager. */
  paged: ComputedRef<boolean>
  rows: ComputedRef<T[]>
  turnTo: (to: number) => Promise<void>
} {
  const page = ref(1)
  const pageSize = ref(PAGE_SIZE)
  const pager = useTemplateRef<{ $el: HTMLElement }>('pager')
  const paged = computed(() => all.value.length > (pageSize.value > 0 ? Math.min(PAGE_SIZE, pageSize.value) : PAGE_SIZE))
  const rows = computed(() => {
    const size = pageSize.value > 0 ? pageSize.value : Math.max(1, all.value.length)
    // A row taken away can leave the page past the last one.
    const start = (Math.min(page.value, Math.max(1, Math.ceil(all.value.length / size))) - 1) * size
    return all.value.slice(start, start + size)
  })
  // Without a pager nothing corrects the page: a list that grows again starts at its first.
  watch(paged, (on) => {
    if (!on) page.value = 1
  })
  /** On the first and last page the arrow just used is disabled, and would lose the focus: the other arrow takes it. */
  const turnTo = async (to: number) => {
    const nav = pager.value?.$el.querySelector('.table-pager-nav')
    const onArrow = !!nav?.contains(document.activeElement)
    page.value = to
    await nextTick()
    if (onArrow && !nav?.querySelector('button:not(:disabled):focus')) {
      nav?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    }
  }
  return { page, pageSize, paged, rows, turnTo }
}
