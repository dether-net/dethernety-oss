/**
 * utils/editorWindow.ts
 *
 * One window for the editor beside a page that leads to many elements, one after the other: the first call opens it,
 * the next ones bring it to the front on their element. The editor asks first when something in it is not saved
 * (`useUnloadWarning`).
 */

export const EDITOR_WINDOW = 'dethernety-editor'

/**
 * Whether the window has gone on to another page of the app, which may not ask before what was typed there is lost.
 * The home page and those of the sign-in hold nothing of the kind: they stand on the way to the editor.
 */
function isOnAnotherPage(at: string, editor: URL): boolean {
  const { pathname } = new URL(at)
  const base = editor.pathname.slice(0, editor.pathname.lastIndexOf('/') + 1)
  if (pathname === editor.pathname || !pathname.startsWith(base)) return false
  const page = pathname.slice(base.length)
  return page !== '' && page !== 'login' && !page.startsWith('auth/')
}

/** The window as it is, or an empty one; null when the browser lets none open. */
function windowFor(editor: URL): Window | null {
  // Without an address the browser finds it by its name and leaves it where it is.
  const found = window.open('', EDITOR_WINDOW)
  try {
    if (!found || found.location.href === 'about:blank' || !isOnAnotherPage(found.location.href, editor)) return found
  } catch {
    // on a page of another origin, such as the sign-in
    return found
  }
  found.name = ''
  return window.open('', EDITOR_WINDOW)
}

/**
 * Opens an address of the app in the editor window. False when the browser did not let it open.
 * @param href an address on this origin, as `router.resolve(location).href` gives it
 */
export function openEditorWindow(href: string): boolean {
  const address = new URL(href, window.location.href)
  // This page may itself stand in that window, and must not be replaced: the name then goes to a new one.
  if (window.name === EDITOR_WINDOW) window.name = ''
  const target = windowFor(address)
  if (!target) return false
  try {
    if (target.location.href === 'about:blank') {
      // A new window starts with a copy of this tab's session storage, where the sign-in is. Two tabs on one refresh
      // token end each other's session, so it signs in by itself, as any other new tab does.
      target.sessionStorage.clear()
    }
  } catch {
    // It is on a page of another origin, such as the sign-in: it has a session of its own, and can still be sent on.
  }
  target.focus()
  target.location.href = address.href
  return true
}
