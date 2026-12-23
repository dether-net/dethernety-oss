/**
 * An issue class's own fields, read from its template: the schema and uischema JSON Forms draws, which fields the class
 * recommends, and which values cannot be saved. What a schema calls `required` is a recommendation here: the form never
 * blocks on an unanswered field. A field may be declared at the top of the schema or in a part of it that applies on a
 * condition (`then`, `else`, `allOf`, `anyOf`, `oneOf`), as JSON Forms draws them.
 */
import { createAjv, Resolve, type JsonSchema, type JsonSchema7, type UISchemaElement } from '@jsonforms/core'
import type { IssueAttributeValue, IssueAttributes, IssueClassRecord } from '@dethernety/dt-core'
import { ISSUE_COPY } from './issueCopy'
import { fieldLabel } from './issueText'

/** The fields' values as the form holds them: a cleared field may be there without a value. */
export type ClassValues = Record<string, unknown>

export interface IssueClassForm {
  /** Without `required`, so an unanswered field is neither an error nor marked with an asterisk. */
  schema: JsonSchema
  uischema: UISchemaElement | undefined
  /** The names of the fields the form can hold. */
  keys: string[]
  titles: Record<string, string>
  /** What the class calls the values a field chooses from, by field and value. */
  choices: Record<string, Record<string, string>>
  /** The fields that can only hold what an issue does not store: an object, or a list of them. They are not drawn. */
  uneditable: string[]
  /** The fields the class wants, given these values. */
  recommended: (values: IssueAttributes) => string[]
  /** The fields whose value the schema refuses, or an issue does not store. */
  refused: (values: IssueAttributes) => string[]
}

const isAnswered = (value: unknown): boolean =>
  value !== undefined && value !== null && (typeof value === 'string' ? value.trim() !== '' : !Array.isArray(value) || value.length > 0)

/** The answered values alone, by name in order; those of `keys` when given. */
export function answeredValues(values: ClassValues, keys?: readonly string[]): IssueAttributes {
  return Object.fromEntries(
    Object.keys(values)
      .filter((key) => (!keys || keys.includes(key)) && isAnswered(values[key]))
      .sort()
      .map((key) => [key, values[key] as IssueAttributeValue]),
  )
}

/** Whether two sets of values answer the same. */
export const sameValues = (a: ClassValues, b: ClassValues): boolean =>
  JSON.stringify(answeredValues(a)) === JSON.stringify(answeredValues(b))

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether an issue stores this value: a text, a number, a yes or no, or a list of those. */
const isStored = (value: unknown): boolean => [value].flat().every((v) => ['string', 'number', 'boolean'].includes(typeof v))

const ONE_PART = ['then', 'else'] as const
const PARTS = ['allOf', 'anyOf', 'oneOf'] as const

/** The parts of a schema that may apply beside its own fields. */
const partsOf = (schema: JsonSchema7, of: readonly ((typeof ONE_PART)[number] | (typeof PARTS)[number])[]): JsonSchema7[] =>
  of.flatMap((key) => schema[key] ?? []).filter(isObject)

/** The schema with each of its parts put through `change`. */
function mapParts(schema: JsonSchema7, change: (part: JsonSchema7) => JsonSchema7): JsonSchema7 {
  const next: JsonSchema7 = { ...schema }
  const changed = (part: JsonSchema7) => (isObject(part) ? change(part) : part)
  for (const key of ONE_PART) if (next[key] !== undefined) next[key] = changed(next[key])
  for (const key of PARTS) if (next[key]) next[key] = next[key].map(changed)
  return next
}

/** What a schema's `$ref` names, or the schema itself. */
const resolved = (schema: JsonSchema7, root: JsonSchema7): JsonSchema7 | undefined =>
  schema.$ref ? (Resolve.schema(root, schema.$ref, root) as JsonSchema7 | undefined) : schema

/** The schema with its parts written out where they are references; a part inside itself is left out. */
function writtenOut(schema: JsonSchema7, root: JsonSchema7, within: JsonSchema7[] = []): JsonSchema7 {
  const target = resolved(schema, root)
  if (!target || within.includes(target)) return {}
  return mapParts(target, (part) => writtenOut(part, root, [...within, target]))
}

const withoutRequired = ({ required: _, ...schema }: JsonSchema7): JsonSchema7 => mapParts(schema, withoutRequired)

/** Every declaration of a field, at the top first. */
const declarations = (schema: JsonSchema7): [key: string, field: JsonSchema7][] => [
  ...Object.entries(schema.properties ?? {}),
  ...partsOf(schema, [...ONE_PART, ...PARTS]).flatMap(declarations),
]

/** The schema with its fields put through `change`, wherever they are declared; null leaves one out. */
function mapFields(schema: JsonSchema7, change: (key: string, field: JsonSchema7) => JsonSchema7 | null): JsonSchema7 {
  const next = mapParts(schema, (part) => mapFields(part, change))
  if (next.properties) {
    next.properties = Object.fromEntries(
      Object.entries(next.properties).flatMap(([key, field]) => {
        const changed = change(key, field)
        return changed ? [[key, changed]] : []
      }),
    )
  }
  return next
}

/** The names a field's schema, or the schema of its list's items, gives to the values it chooses from. */
function choicesOf(field: JsonSchema7, root: JsonSchema7): [value: string, title: string][] {
  const schema = resolved(field, root)
  if (!isObject(schema)) return []
  const items = [schema.items ?? []].flat().map((item) => resolved(item, root))
  return [schema, ...items]
    .filter(isObject)
    .flatMap((one) => partsOf(one, ['oneOf', 'anyOf']))
    .flatMap(({ const: value, title }): [string, string][] => (value !== undefined && title ? [[String(value), title]] : []))
}

/** Whether a field can hold nothing but an object or a list of objects. */
function holdsObjectsOnly(field: JsonSchema7, root: JsonSchema7, within: JsonSchema7[] = []): boolean {
  const schema = resolved(field, root)
  if (!isObject(schema) || within.includes(schema)) return false
  const inside = (part: JsonSchema7) => holdsObjectsOnly(part, root, [...within, schema])
  if (schema.type === 'object' || (!schema.type && schema.properties)) return true
  if (schema.type === 'array') return [schema.items ?? []].flat().some(inside)
  return PARTS.some((key) => {
    const parts = partsOf(schema, [key])
    return parts.length > 0 && parts.every(inside)
  })
}

/** The uischema without the controls of `keys`, and without a layout that held nothing else; null when nothing stays. */
function withoutControls(element: UISchemaElement, keys: readonly string[]): UISchemaElement | null {
  const { scope, elements } = element as { scope?: string; elements?: UISchemaElement[] }
  if (scope && keys.some((key) => `${scope}/`.startsWith(`#/properties/${key}/`))) return null
  if (!elements) return element
  const kept = elements.flatMap((one) => withoutControls(one, keys) ?? [])
  return kept.length === 0 && elements.length > 0 ? null : ({ ...element, elements: kept } as UISchemaElement)
}

/** Whether the values meet a part of a schema; a `bare` part is taken without what it calls required. */
type Applies = (part: JsonSchema7, how?: 'whole' | 'bare') => boolean

/** The names a schema calls required, in every part of it that applies to the values. */
function wantedBy(schema: JsonSchema7, applies: Applies): string[] {
  const wanted = (part: JsonSchema7) => wantedBy(part, applies)
  const conditional = schema.if === undefined ? [] : partsOf(schema, [applies(schema.if) ? 'then' : 'else'])
  const choices = (['anyOf', 'oneOf'] as const).flatMap((key) => {
    const parts = partsOf(schema, [key])
    // A choice that is met wants nothing more; until then, those the values so far do not rule out.
    return parts.some((part) => applies(part)) ? [] : parts.filter((part) => applies(part, 'bare'))
  })
  return [...(Array.isArray(schema.required) ? schema.required : []), ...[...partsOf(schema, ['allOf']), ...conditional, ...choices].flatMap(wanted)]
}

/**
 * The class's fields; 'none' when it has none, 'broken' when its template cannot be drawn: missing, empty (the platform
 * could not read it) or not a schema.
 */
export function readClassForm({ template: text }: { template?: IssueClassRecord['template'] }): IssueClassForm | 'none' | 'broken' {
  if (text === null) return 'none'
  if (!text) return 'broken'
  try {
    const template: unknown = JSON.parse(text)
    if (!isObject(template) || !isObject(template.schema)) return 'broken'
    const root = template.schema as JsonSchema7
    const whole = writtenOut(root, root)
    const fields = declarations(whole)
    if (fields.length === 0) return 'none'

    const names = [...new Set(fields.map(([key]) => key))]
    const uneditable = names.filter((name) => fields.every(([key, field]) => key !== name || holdsObjectsOnly(field, root)))
    const keys = names.filter((name) => !uneditable.includes(name))
    // Without a prototype: a field or a value may be called "constructor".
    const titles: IssueClassForm['titles'] = Object.create(null)
    const choices: IssueClassForm['choices'] = Object.create(null)
    for (const [key, field] of fields) {
      if (field.title) titles[key] ??= field.title
      for (const [value, title] of choicesOf(field, root)) (choices[key] ??= Object.create(null) as Record<string, string>)[value] ??= title
    }

    const schema = mapFields(withoutRequired(whole), (key, field) => (uneditable.includes(key) ? null : field))
    const ajv = createAjv()
    const validate = ajv.compile(schema)
    const shared = { definitions: root.definitions, $defs: (root as { $defs?: object }).$defs }
    const judge = (part: JsonSchema7): ((values: IssueAttributes) => boolean) => {
      try {
        return ajv.compile({ ...shared, ...part }) as (values: IssueAttributes) => boolean
      } catch {
        // A part that cannot be judged on its own counts as applying.
        return () => true
      }
    }
    const judges = { whole: new Map<JsonSchema7, ReturnType<typeof judge>>(), bare: new Map<JsonSchema7, ReturnType<typeof judge>>() }
    const appliesTo =
      (values: IssueAttributes): Applies =>
      (part, how = 'whole') => {
        if (!judges[how].has(part)) judges[how].set(part, judge(how === 'bare' ? withoutRequired(part) : part))
        return judges[how].get(part)!(values)
      }
    return {
      schema: schema as JsonSchema,
      uischema: isObject(template.uischema)
        ? (withoutControls(template.uischema as unknown as UISchemaElement, uneditable) ?? undefined)
        : undefined,
      keys,
      titles,
      choices,
      uneditable,
      recommended: (values) => {
        const wanted = wantedBy(whole, appliesTo(values))
        return keys.filter((key) => wanted.includes(key))
      },
      refused: (values) => {
        validate(values)
        // An error of the whole object is about a value that is missing, which never blocks.
        const refused = (validate.errors ?? []).map((error) => error.instancePath.split('/')[1])
        return keys.filter((key) => refused.includes(key) || (key in values && !isStored(values[key])))
      },
    }
  } catch (error) {
    console.error("Error reading an issue class's fields:", error)
    return 'broken'
  }
}

/** The schema with each of `missing` marked as recommended, in its help line. */
export function markRecommended(form: IssueClassForm, missing: readonly string[]): JsonSchema {
  if (missing.length === 0) return form.schema
  return mapFields(form.schema as JsonSchema7, (key, field) =>
    missing.includes(key) ? { ...field, description: [ISSUE_COPY.recommended, field.description].filter(Boolean).join(' ') } : field,
  ) as JsonSchema
}

/** A field's label: its title in the first of these classes that has it, or its name in words. */
export const classFieldLabel = (key: string, forms: readonly IssueClassForm[]): string =>
  forms.map((form) => form.titles[key]).find((title) => title) ?? fieldLabel(key)

/** A field's value in words: its name in the first of these classes that has one, or the value itself. */
export const classValueLabel = (key: string, value: string, forms: readonly IssueClassForm[]): string =>
  forms.map((form) => form.choices[key]?.[value]).find((title) => title) ?? value
