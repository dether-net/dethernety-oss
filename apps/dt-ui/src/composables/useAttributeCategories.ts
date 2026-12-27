import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { createAjv, isVisible, type UISchemaElement } from '@jsonforms/core'

/**
 * A class's questions by category, from its form template, with how many of them the given answers leave open. Read by
 * the settings window's Attributes tab, which lists them, and by the attributes dialog, which asks them.
 */

const SCOPE = '#/properties/'
interface Element { type: string, scope?: string, label?: string, elements?: Element[] }
interface Property { title?: unknown, description?: unknown, format?: unknown, oneOf?: Option[], items?: { oneOf?: Option[] } }
interface Option { const?: unknown, title?: unknown }
/** A question, with its control and the layouts around it: the form shows it while each of them shows. */
interface Question { key: string, shownBy: UISchemaElement[] }
export interface AttributeCategory { index: number, label: string, uischema: UISchemaElement, questions: Question[] }

const questionsIn = (element: Element, around: UISchemaElement[] = []): Question[] => {
  const shownBy = [...around, element as unknown as UISchemaElement]
  const own = element.scope?.startsWith(SCOPE) ? [{ key: element.scope.slice(SCOPE.length), shownBy }] : []
  return [...own, ...(element.elements ?? []).flatMap(inner => questionsIn(inner, shownBy))]
}
/** One question under another: beside its guide the form is too narrow for two. */
const stacked = (element: Element): Element => ({
  ...element,
  type: element.type === 'HorizontalLayout' ? 'VerticalLayout' : element.type,
  ...(element.elements ? { elements: element.elements.map(stacked) } : {}),
})

const wordsOf = (key: string): string => {
  const words = key.replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function useAttributeCategories(
  schema: MaybeRefOrGetter<object | null | undefined>,
  uischema: MaybeRefOrGetter<UISchemaElement | null | undefined>,
  answers: MaybeRefOrGetter<object | null | undefined>,
) {
  const data = computed(() => (toValue(answers) ?? {}) as Record<string, unknown>)
  const propertyOf = (key: string): Property | undefined =>
    (toValue(schema) as { properties?: Record<string, Property> } | null | undefined)?.properties?.[key]

  /** Every category of the template; a template without them is one category. */
  const allCategories = computed<AttributeCategory[]>(() => {
    const root = toValue(uischema) as unknown as Element | null | undefined
    if (!root) return []
    const parts = root.type === 'Categorization' ? (root.elements ?? []) : [{ ...root, label: 'Attributes' }]
    return parts
      .filter(part => (part.elements ?? []).length > 0)
      .map((part, index) => ({
        index,
        label: part.label || `Category ${index + 1}`,
        uischema: { type: 'VerticalLayout', elements: (part.elements ?? []).map(stacked) } as unknown as UISchemaElement,
        questions: questionsIn(part),
      }))
  })

  // Some questions show only for some answers to another one. One the form does not show is not counted as open and has
  // no guide. Kept apart from the categories above, whose forms must not be built again on every edit.
  const ajv = createAjv()
  const shownKeys = computed(() => new Map(allCategories.value.map(category => [
    category.index,
    category.questions
      .filter(({ shownBy }) => shownBy.every(element => isVisible(element, data.value, '', ajv, undefined)))
      .map(({ key }) => key),
  ])))
  const keysOf = (category: AttributeCategory): string[] => shownKeys.value.get(category.index) ?? []
  const categories = computed(() => allCategories.value.filter(c => c.questions.length === 0 || keysOf(c).length > 0))

  const answered = (key: string): boolean => {
    const value = data.value[key]
    return value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)
  }
  const openIn = (category: AttributeCategory): number => keysOf(category).filter(key => !answered(key)).length
  const total = computed(() => categories.value.reduce((n, c) => n + keysOf(c).length, 0))
  const totalOpen = computed(() => categories.value.reduce((n, c) => n + openIn(c), 0))

  /** A question's title from the class's schema, else its key in words. */
  const titleOf = (key: string): string => {
    const title = propertyOf(key)?.title
    return typeof title === 'string' && title.trim() !== '' ? title : wordsOf(key)
  }

  /** An answer in the form's own words; null for none. */
  const answerOf = (key: string): string | null => {
    if (!answered(key)) return null
    const property = propertyOf(key)
    // A form hides what is typed in such a field, so it is not shown here either.
    if (property?.format === 'password') return 'Answered'
    const options = property?.oneOf ?? property?.items?.oneOf
    const words = (value: unknown): string => {
      if (typeof value === 'boolean') return value ? 'Yes' : 'No'
      const title = Array.isArray(options) ? options.find(option => option.const === value)?.title : undefined
      return typeof title === 'string' && title !== '' ? title : String(value)
    }
    const value = data.value[key]
    if (Array.isArray(value)) {
      return value.some(entry => typeof entry === 'object')
        ? `${value.length} ${value.length === 1 ? 'entry' : 'entries'}`
        : value.map(words).join(', ')
    }
    return typeof value === 'object' ? 'Answered' : words(value)
  }

  return { allCategories, categories, keysOf, openIn, total, totalOpen, titleOf, answerOf }
}
