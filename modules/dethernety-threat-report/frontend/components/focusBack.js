// focusBack.js: when a dialog closes, the focus returns to what opened it, so that a person at the keyboard goes on from
// there. Vuetify does this only for a dialog with an activator of its own, and these open from a link anywhere.

import { nextTick, watch } from 'vue'

/** @param {() => boolean} isOpen */
export function useFocusBack(isOpen) {
  let opener = null
  watch(
    isOpen,
    async (open) => {
      if (open) {
        opener = document.activeElement
        return
      }
      const to = opener
      opener = null
      await nextTick()
      if (to?.isConnected) to.focus({ preventScroll: true })
    },
    { flush: 'sync' },
  )
}
