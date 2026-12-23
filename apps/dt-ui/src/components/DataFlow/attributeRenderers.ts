import { autocompleteOneOfEnumControlRendererEntry, extendedVuetifyRenderers } from '@jsonforms/vue-vuetify'
import { isOneOfEnumControl, rankWith } from '@jsonforms/core'
import TriStateBooleanRenderer, { triStateBooleanTester } from '@/components/DataFlow/TriStateBooleanRenderer.vue'

/** The JSON Forms renderers of a class's fields, whatever lays its categories out. */
export const attributeRenderers = () => [
  // Booleans answer Yes, No or Not answered, so an answer can be taken back.
  { tester: triStateBooleanTester, renderer: TriStateBooleanRenderer },
  // A question that lists its values both plain (`enum`) and with titles (`oneOf`) shows the titles: the library ranks
  // its two renderers the same and takes the plain one.
  { tester: rankWith(11, isOneOfEnumControl), renderer: autocompleteOneOfEnumControlRendererEntry.renderer },
  ...extendedVuetifyRenderers,
]
