/**
 * The class-check questions: one per boolean or enum field of a general-module class, asked from the field's schema
 * `title`. A title states the field's own assertion, the negative ones too ("Accepts JWT alg=none"), so "yes" always
 * means `true`: no polarity is set by hand, and none can be inverted. A field is asked only where its guide has an
 * `option_description`; the guide's text itself is never shown.
 *
 * Nothing here is written anywhere: the plan is built inside `interview_plan`'s own call, and a question's id carries
 * what it was built from, so a changed template makes the old id stale.
 */
import { createHash } from 'node:crypto'
import { canonicalJson } from '../../utils/canonical-json.js'
import { GENERAL_MODULE } from '../../utils/class-key.js'
import { sha256Hex } from '../../utils/hash.js'
import { base32 } from '../facts/groups.js'
import { isObj } from '../util.js'
import type { ClassTemplates } from '../../utils/gates.js'

/** The knowledge-graph mode a plan was built in. */
export type KgMode = 'kg' | 'none'

export interface Question {
  field: string
  kind: 'boolean' | 'enum'
  /** The schema title: the say-back's short form */
  title: string
  /** The question as the person reads it */
  text: string
  /** enum: the options, as the schema holds them */
  options?: string[]
}

export interface ClassQuestions {
  classId: string
  templateHash: string
  questions: Question[]
}

/** A class as the class cache or the platform gives it. */
export interface ClassSource {
  classId: string
  /** The providing module's name */
  module?: string
  /** `{ schema: { properties } }` */
  template: unknown
  /** The guide: an array of entries, or the JSON string the platform sends */
  guide: unknown
}

/** The longest title asked; past it a title is no short statement. */
export const TITLE_MAX = 80
/** The most options an enum question shows. */
const OPTIONS_MAX = 16
/** The largest guide read. */
const GUIDE_MAX_CHARS = 4 * 1024 * 1024
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** The fields whose guide entry has an `option_description`, keyed as the class view keys them. */
function describedFields(guide: unknown): Set<string> {
  let parsed = guide
  if (typeof guide === 'string') {
    if (guide.length > GUIDE_MAX_CHARS) return new Set()
    try {
      parsed = JSON.parse(guide)
    } catch {
      return new Set()
    }
  }
  const out = new Set<string>()
  // A list, or a list under one key, as the platform returns it.
  const list = Array.isArray(parsed) ? parsed : isObj(parsed) ? Object.values(parsed).find(Array.isArray) ?? [] : []
  for (const g of list as unknown[]) {
    if (!isObj(g)) continue
    const field = str(g.attribute_name) ?? str(g.option_name)
    if (field && str(g.option_description)) out.add(field)
  }
  return out
}

/** A title the person can be asked: a short plain statement. */
const askableTitle = (t: unknown): t is string =>
  typeof t === 'string' && t.trim().length > 0 && t.trim().length <= TITLE_MAX && !t.includes('?') && !CONTROL.test(t)

export const enumOptions = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length >= 2 && v.length <= OPTIONS_MAX && v.every((o) => typeof o === 'string' && o.length > 0 && o.length <= 128 && !CONTROL.test(o)) ? (v as string[]) : null

/**
 * An enum option as the person reads it: an `_` between two single digits, the second ending the word, a point (a
 * version: `tls1_2` reads tls1.2), any other a space (`rc4_3des` reads rc4 3des, `x86_64` x86 64, `800_88` 800 88).
 */
export const optionWords = (o: string): string => o.replace(/(?<!\d)(\d)_(\d)(?=_|$)/g, '$1.$2').replace(/_/g, ' ')

/**
 * A schema title as a statement: after its first word, a word plainly title-cased (a capital, then small letters only)
 * is lower-cased; an acronym or any other mixed form is kept as written. No word is added or dropped, so the statement
 * says the same thing.
 */
export const titleWords = (t: string): string => {
  let first = true
  return t.replace(/[A-Za-z][\w&=.']*/g, (w) => {
    if (first) {
      first = false
      return w
    }
    return /^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w
  })
}

/**
 * A general-module class's questions, or null for a class outside the general module (not assessed, never refused).
 * Left out, not assessed: a field that is not boolean or enum, has no askable title, or has no guide description.
 */
export function questionBank(c: ClassSource): ClassQuestions | null {
  if (c.module !== GENERAL_MODULE) return null
  const props = isObj(c.template) && isObj(c.template.schema) && isObj(c.template.schema.properties) ? c.template.schema.properties : {}
  const described = describedFields(c.guide)
  const questions: Question[] = []
  const source: unknown[] = []
  for (const field of Object.keys(props).sort()) {
    const p = props[field]
    if (!isObj(p)) continue
    const options = enumOptions(p.enum)
    source.push({ field, title: typeof p.title === 'string' ? p.title : null, type: typeof p.type === 'string' ? p.type : null, enum: options, described: described.has(field) })
    if (!described.has(field) || !askableTitle(p.title)) continue
    const title = titleWords(p.title.trim())
    if (p.type === 'boolean' && !options) questions.push({ field, kind: 'boolean', title, text: `${title} — yes or no?` })
    else if (options) questions.push({ field, kind: 'enum', title, text: `${title} — ${options.map(optionWords).join(' / ')}?`, options })
  }
  return {
    classId: c.classId,
    templateHash: sha256Hex(canonicalJson(source)),
    questions,
  }
}

/** A question's id: stable while its class and template are. */
export function qid(c: Pick<ClassQuestions, 'classId' | 'templateHash'>, field: string): string {
  const digest = createHash('sha256').update([c.classId, c.templateHash, field].join('\u0000')).digest()
  return `q_${base32(digest).slice(0, 16)}`
}

/** A class as the class cache holds it, for the question bank; undefined when the cache has no usable entry. */
export function classSourceOf(cache: Pick<ClassTemplates, 'templates' | 'modules'>, classId: string): ClassSource | undefined {
  const t = cache.templates.get(classId)
  if (!t) return undefined
  return { classId, module: cache.modules?.get(classId)?.name, template: { schema: { properties: t.schema } }, guide: t.guide }
}
