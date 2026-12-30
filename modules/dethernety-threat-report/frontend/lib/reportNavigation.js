// frontend/lib/reportNavigation.js: which tab is shown, and which elements are open over it. Pure transitions; the shell
// holds the state. The report is one mounted component, not a set of routes. An element opens in a window over the tab,
// so the tab stays as it was; opening another from there adds to the trail, and Back takes the last one off.

export const VIEWS = ['posture', 'residual', 'reachability', 'boundary', 'coverage']

export const VIEW_LABELS = {
  posture: 'Start here',
  residual: 'Exposures',
  reachability: 'Routes',
  boundary: 'Zone rules',
  coverage: 'Techniques',
}

/** The first tab, no element open, and none to go back to. */
export const defaultNavState = () => ({ activeView: 'posture', trail: [], from: null })

/** Goes to a tab and closes what is open over it. An unknown tab changes nothing. */
export const setView = (state, view) => (VIEWS.includes(view) ? { activeView: view, trail: [], from: null } : state)

/**
 * Goes on to a tab, and from an open element keeps the way back to it: `from` holds the state that was left, and `kept`
 * whatever the caller wants back with it.
 */
export const goOn = (state, view, kept = null) => {
  if (!VIEWS.includes(view)) return state
  return { activeView: view, trail: [], from: state.trail.length > 0 ? { ...state, kept } : null }
}

/** Back to the element a tab was reached from, as it was left. */
export const returnToElement = (state) => (state.from ? { activeView: state.from.activeView, trail: state.from.trail, from: state.from.from } : state)

/** The id of the element that is open, or null. */
export const openedElement = (state) => state.trail[state.trail.length - 1] ?? null

/** Opens an element over the tab, or over the one already open. */
export const openElement = (state, id) => (!id || id === openedElement(state) ? state : { ...state, trail: [...state.trail, id] })

/** Back to the element before; the first one closes. */
export const backElement = (state) => (state.trail.length === 0 ? state : { ...state, trail: state.trail.slice(0, -1) })

export const closeElements = (state) => (state.trail.length === 0 ? state : { ...state, trail: [] })
