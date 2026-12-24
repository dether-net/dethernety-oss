import { ref } from 'vue'

export interface SnackbarState {
  show: boolean
  message: string
  /** Only a failure takes a colour (docs/architecture/frontend/DESIGN_LANGUAGE.md §7). */
  color?: 'error'
  /**
   * Raised with each message: the page keys its `v-snackbar` on it. Vuetify restarts the timer only when the snackbar
   * opens, so without the key a second message would get only what is left of the first one's time.
   */
  seq: number
}

/** A page's result messages, one at a time: `say` for a success, `fail` for a failure. */
export const useSnackbar = () => {
  const snackBar = ref<SnackbarState>({ show: false, message: '', seq: 0 })
  const put = (message: string, color?: 'error') => {
    snackBar.value = { show: true, message, color, seq: snackBar.value.seq + 1 }
  }
  return {
    snackBar,
    say: (message: string) => put(message),
    fail: (message: string) => put(message, 'error'),
  }
}
