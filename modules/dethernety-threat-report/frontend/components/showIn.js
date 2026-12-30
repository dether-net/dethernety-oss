/**
 * Scrolls a list only as far as it takes to show one of its rows, clear of the table's pinned head. The browser's own
 * scrollIntoView would move everything around the list too, the page included.
 *
 * @param {Element|null|undefined} box  the scrolling list
 * @param {Element|null|undefined} item  something in the row
 */
export function showIn(box, item) {
  if (!box || !item) return
  const row = (item.closest('tr') ?? item).getBoundingClientRect()
  const { top, bottom } = box.getBoundingClientRect()
  const from = top + (box.querySelector('thead')?.getBoundingClientRect().height ?? 0)
  if (row.top < from) box.scrollTop -= from - row.top
  else if (row.bottom > bottom) box.scrollTop += Math.min(row.bottom - bottom, row.top - from)
}

/** Shows the row whose name carries this id. */
export const showId = (box, id) => showIn(box, [...(box?.querySelectorAll('[data-id]') ?? [])].find((name) => name.dataset.id === id))

/**
 * Up and Down move over the names in view.
 * @returns {string|undefined} the id of the name moved to; none for another key, at an end, or for the name of a group
 */
export function stepInList(event, box) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return undefined
  const names = [...box.querySelectorAll('.tr-name')]
  const at = names.indexOf(document.activeElement)
  const to = names[at + (event.key === 'ArrowDown' ? 1 : -1)]
  if (at < 0 || !to) return undefined
  event.preventDefault()
  to.focus({ preventScroll: true })
  showIn(box, to)
  return to.dataset.id
}
