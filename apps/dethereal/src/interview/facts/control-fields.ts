/**
 * A control's stated fields, checked against its control class's template, as a class's fields are: each field one the
 * template has, each value of the type the template gives it (and one of its choices, when it lists them). A field
 * with no value is not stated: it is left out, never sent as one. Nothing is fetched here: the caller has the class
 * (the stub lookup, as `class.set` has it).
 */
import type { Class } from '@dethernety/dt-core'
import { templateFieldsOf } from '../../tools/generate-attribute-stubs.tool.js'

export type ControlFieldRefusal =
  /** The class has no template this server can read. */
  | 'control_class_unusable'
  /** A field the class's template does not have. */
  | 'control_field_unknown'
  /** A value not of the field's type, or not one of its choices, or none at all. */
  | 'control_field_type'

export type ControlFieldsCheck = { ok: true } | { refused: ControlFieldRefusal; field?: string }

type Schema = { type?: unknown; enum?: unknown; items?: { type?: unknown; enum?: unknown } }

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Whether a value is of a JSON-schema type (an unknown or absent type takes any value). */
function ofType(v: unknown, type: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof v === 'string'
    case 'boolean':
      return typeof v === 'boolean'
    case 'number':
      return typeof v === 'number' && Number.isFinite(v)
    case 'integer':
      return Number.isInteger(v)
    case 'array':
      return Array.isArray(v)
    case 'object':
      return isPlain(v)
    default:
      return true
  }
}

const inChoices = (v: unknown, choices: unknown): boolean => !Array.isArray(choices) || choices.some((c) => c === v)

/** Whether one value fits its field's schema: its type, its choices, and its items' when it is a list. */
function fits(v: unknown, schema: Schema): boolean {
  if (v === null || v === undefined) return false
  if (!ofType(v, schema.type) || !inChoices(v, schema.enum)) return false
  if (Array.isArray(v) && schema.items) return v.every((x) => x !== null && ofType(x, schema.items!.type) && inChoices(x, schema.items!.enum))
  return true
}

/** Each stated field against the control class's template; the first that doesn't fit is named. */
export function checkControlFields(cls: Class | null | undefined, fields: Readonly<Record<string, unknown>>): ControlFieldsCheck {
  const keys = cls ? templateFieldsOf(cls) : null
  if (!cls || !keys) return { refused: 'control_class_unusable' }
  const props = (cls.template as { schema: { properties: Record<string, Schema> } }).schema.properties
  for (const [field, value] of Object.entries(fields)) {
    if (!Object.hasOwn(props, field)) return { refused: 'control_field_unknown', field }
    const schema = props[field]
    if (!fits(value, isPlain(schema) ? schema : {})) return { refused: 'control_field_type', field }
  }
  return { ok: true }
}
