import { createAjv, isVisible, type ControlElement, type UISchemaElement } from '@jsonforms/core'

/**
 * A data flow's connection answers: the attributes of its class that the class groups in its connection block, read
 * through the class's own layout. The class says which questions belong to it, which answers count, and which are the
 * caller's own; nothing here knows a question or an answer by name.
 */

/** A class as far as its form goes. */
export interface FormClass {
  id: string
  name: string
  template?: { schema?: object | null, uischema?: object | null } | null
}

export interface ConnectionQuestion {
  key: string
  title: string
  /** Its answer is about the caller, so it never goes to another flow of the same server. */
  perCaller: boolean
  /** Its values with their titles. */
  values: Map<string, string>
  /** Its control and the layouts around it, up to the block: the form shows it while each of them shows. */
  shownBy: UISchemaElement[]
}

export interface ConnectionBlock {
  questions: ConnectionQuestion[]
}

export interface ConnectionAnswer {
  key: string
  title: string
  value: string
  text: string
}

type Element = UISchemaElement & { elements?: Element[], scope?: string }
interface Property {
  title?: string
  enum?: unknown[]
  oneOf?: { const?: unknown, title?: string }[]
}

const SCOPE = '#/properties/'
const controlsIn = (element: Element, around: Element[] = []): { control: ControlElement, shownBy: Element[] }[] => {
  const shownBy = [...around, element]
  return element.type === 'Control'
    ? [{ control: element as unknown as ControlElement, shownBy }]
    : (element.elements ?? []).flatMap(inner => controlsIn(inner, shownBy))
}
const blockIn = (element: Element): Element | undefined => (element.type === 'Category' && element.options?.block === 'connection'
  ? element
  : (element.elements ?? []).map(blockIn).find(Boolean))

/** The connection block of a class; null when its layout marks none. */
export function connectionBlockOf(klass: FormClass | null | undefined): ConnectionBlock | null {
  const category = klass?.template?.uischema ? blockIn(klass.template.uischema as Element) : undefined
  if (!category) return null
  const properties = (klass?.template?.schema as { properties?: Record<string, Property> } | null | undefined)?.properties ?? {}
  const questions = controlsIn(category).flatMap(({ control, shownBy }): ConnectionQuestion[] => {
    const key = control.scope.startsWith(SCOPE) ? control.scope.slice(SCOPE.length) : ''
    const property = Object.hasOwn(properties, key) ? properties[key] : undefined
    if (!property) return []
    const titles = new Map((property.oneOf ?? []).map(option => [String(option.const), option.title ?? String(option.const)]))
    const values = (property.enum ?? [...titles.keys()]).map((value): [string, string] => [String(value), titles.get(String(value)) ?? String(value)])
    return [{ key, title: property.title ?? key, perCaller: control.options?.perCaller === true, values: new Map(values), shownBy }]
  })
  return { questions }
}

const given = (values: Record<string, unknown>, key: string): string | null => {
  const value = Object.hasOwn(values, key) ? values[key] : null
  return typeof value === 'string' && value !== '' ? value : null
}

const ajv = createAjv()

/** The answers that count, in the form's order: those whose question the form shows over these values. */
export const answersThatCount = (block: ConnectionBlock, values: Record<string, unknown>): ConnectionAnswer[] =>
  block.questions.flatMap(({ key, title, values: known, shownBy }) => {
    const value = given(values, key)
    const text = value === null ? undefined : known.get(value)
    if (value === null || text === undefined || !shownBy.every(element => isVisible(element, values, '', ajv, undefined))) return []
    return [{ key, title, value, text }]
  })

/**
 * Whether the flow holds any answer to the block; Unknown is one. An answer to a question not asked counts here too: given
 * the answers of another flow, that question could be asked again and show it.
 */
export const hasConnectionAnswer = (block: ConnectionBlock, values: Record<string, unknown>): boolean =>
  block.questions.some(({ key }) => given(values, key) !== null)

/** The answers of one flow that another flow to the same server may take: those that count and that its class can hold. */
export const sharedAnswers = (from: ConnectionBlock, values: Record<string, unknown>, to: ConnectionBlock): Record<string, string> => {
  const own = new Set(from.questions.filter(question => question.perCaller).map(question => question.key))
  const takes = new Map(to.questions.map(question => [question.key, question.values]))
  return Object.fromEntries(answersThatCount(from, values)
    .filter(({ key, value }) => !own.has(key) && takes.get(key)?.has(value))
    .map(({ key, value }) => [key, value]))
}
