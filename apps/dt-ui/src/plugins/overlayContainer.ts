/**
 * The container Vuetify teleports overlays into, made before the app mounts and marked `nokey`.
 *
 * Vuetify puts every overlay it teleports to the body (dialogs, menus, the lists of selects, comboboxes and
 * autocompletes, tooltips, snackbars) into a `.v-overlay-container` child of the body, and creates that child only when
 * there is none. The editor's canvas deletes on Backspace from a listener on the document, and Vue Flow skips a key
 * whose target is under `.nokey`. Marking the one container means no key pressed in an overlay reaches the canvas,
 * whatever class the overlay sets on its own content: a select passes its own, so a component default cannot.
 */
export const OVERLAY_CONTAINER_CLASS = 'v-overlay-container'
export const NOKEY_CLASS = 'nokey'

/** The body's overlay container, made if there is none, carrying `nokey`. Calling it again changes nothing. */
export function ensureOverlayContainer (doc: Document = document): HTMLElement {
  const existing = [...doc.body.children].find(el => el.matches(`.${OVERLAY_CONTAINER_CLASS}`)) as HTMLElement | undefined
  const container = existing ?? doc.createElement('div')
  container.classList.add(OVERLAY_CONTAINER_CLASS, NOKEY_CLASS)
  if (!existing) doc.body.appendChild(container)
  return container
}
