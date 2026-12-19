/**
 * What can take focus, for a lookup that puts focus in a form. A hidden input can't: Vuetify's v-select renders one per
 * chosen value, before its own input, so "the first input" of an answered question is one that refuses focus. A
 * disabled control can't either.
 */
export const FOCUSABLE_FIELD = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'

/** A field, or a button. */
export const FOCUSABLE_CONTROL = `${FOCUSABLE_FIELD}, button:not([disabled])`
