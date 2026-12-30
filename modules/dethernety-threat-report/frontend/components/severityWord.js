// The word of a severity, always written; the two worst in the app's readable shades.
import { h } from 'vue'
import { EXPOSURES } from '../lib/strings.js'

export const Severity = ({ band }) => h('span', { class: { critical: 'text-red-lighten-3', high: 'text-deep-orange-lighten-2' }[band] }, EXPOSURES.severity[band])
Severity.props = ['band']
