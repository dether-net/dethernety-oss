import { nextTick } from 'vue'

/**
 * What can take focus, for a lookup that puts focus in a form. A hidden input can't: Vuetify's v-select renders one per
 * chosen value, before its own input, so "the first input" of an answered question is one that refuses focus. A
 * disabled control can't either.
 */
export const FOCUSABLE_FIELD = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'

/**
 * Put focus back on the button a dialog was opened with, once the dialog has let go of it. `opener` is the button, a
 * component drawn as one, or an element that holds it; one that left the page meanwhile is left alone.
 */
export async function focusOpener(opener: Element | { $el?: unknown } | null): Promise<void> {
  await nextTick()
  const root = opener instanceof Element ? opener : opener?.$el
  if (!(root instanceof Element) || !root.isConnected) return
  const button = root.matches('button') ? root : root.querySelector('button')
  ;(button as HTMLElement | null)?.focus()
}

/** Whether a key was pressed in a field whose list of choices is open: Esc is for that list then. */
export const inOpenList = (event: KeyboardEvent): boolean =>
  event.target instanceof Element && event.target.closest('.v-select--active-menu, .v-autocomplete--active-menu') !== null

/** A field, or a button. */
export const FOCUSABLE_CONTROL = `${FOCUSABLE_FIELD}, button:not([disabled])`

/**
 * The control of a JSON Forms question. Its id, and those of its field and its label, start with the question's scope;
 * a number follows where the form is on the page twice.
 */
export const controlOfScope = (within: Element, scope: string): HTMLElement | null => {
  const marked = [...within.querySelectorAll<HTMLElement>('[id]')]
    .find(el => el.id.startsWith(scope) && /^\d*(-input|-label)?$/.test(el.id.slice(scope.length)))
  return marked?.matches(FOCUSABLE_CONTROL) ? marked : marked?.parentElement?.querySelector<HTMLElement>(FOCUSABLE_CONTROL) ?? null
}
