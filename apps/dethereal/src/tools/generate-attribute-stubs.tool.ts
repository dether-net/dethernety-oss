/**
 * Generate Attribute Stubs Tool
 *
 * Deterministically writes class template attribute stubs to disk for all
 * classified elements. Replaces the fragile 5-step agent instruction sequence
 * (fetch template → extract schema → read existing → merge → write) with a
 * single tool call.
 *
 * Key behaviors:
 * - Auto-scans structure.json for classified elements (or filters by element_ids)
 * - Deduplicates class IDs — N elements with K unique classes = K GraphQL fetches
 * - Seeds template fields as null in existing attribute files (existing values always win)
 * - Writes class cache to .dethereal/class-cache/ for offline resilience
 * - Writes template field manifests to .dethereal/template-fields/ for reclassification
 * - Idempotent: running twice produces identical output
 *
 * The work is split at the network, so the interview's change set can run the
 * file part inside its own lock: `stubTemplates` fetches (and caches) the
 * templates outside any lock, and `stubFiles` decides each element's files from
 * bytes its caller reads, writing nothing itself. This tool calls both and writes
 * the result as it always has.
 */

import { z } from 'zod'
import { promises as fs } from 'fs'
import path from 'path'
import { DtClass } from '@dethernety/dt-core'
import type {
  Class,
  ClassReference,
  StructureBoundary,
  StructureComponent,
  DataFlow,
  SchemaDataItem as DataItem,
} from '@dethernety/dt-core'
import { flattenStructure } from '@dethernety/dt-core'
import type { ApolloClient } from '@apollo/client'
import { ClientDependentTool, ToolContext, ToolResult } from './base-tool.js'
import { assertRealModelTree, writeFileNoFollow, ModelTreeError } from '../utils/path-confinement.js'
import { moduleRef } from '../utils/manifest-modules.js'
import { readChecked, StateFileError } from '../utils/state-store.js'
import { withoutSecurityImpact } from '../utils/guide-redaction.js'
import { GITIGNORE_REFUSED_WARNING, keepMachineFilesOut } from '../utils/settlement-writers.js'
import {
  validatePathConfinement,
  validateElementId,
  readStructure,
  readDataFlows,
  readDataItems,
  isFlatFormat,
  normalizeFlatAttribute,
  type ElementInfo,
} from '../utils/directory-utils.js'

// =============================================================================
// Input / Output Types
// =============================================================================

const InputSchema = z.object({
  directory_path: z.string().describe('Path to the model directory'),
  element_ids: z.array(z.string()).optional()
    .describe('Specific element IDs to generate stubs for. If omitted, auto-scans all classified elements.'),
})

type GenerateStubsInput = z.infer<typeof InputSchema>

/** Largest attribute file read (as the model readers). */
const MAX_ATTRIBUTE_BYTES = 1024 * 1024
/** Largest class-cache or template-field entry read. */
const MAX_CACHE_BYTES = 4 * 1024 * 1024

/**
 * Write a cache entry. The caches are rebuilt from the platform, so an entry that
 * cannot be written (a link or special file committed in its place) is reported
 * and skipped rather than failing the whole run.
 */
async function writeCacheFile(abs: string, data: string, root: string, warnings: string[]): Promise<void> {
  try {
    await writeFileNoFollow(abs, data, root)
  } catch (err) {
    if (!(err instanceof ModelTreeError)) throw err
    warnings.push(`${path.relative(root, abs)} was not updated (${err.code.replaceAll('_', ' ')})`)
  }
}

interface GenerateStubsResult {
  generated: number
  skipped: number
  reclassified: number
  cached_classes: number
  failed: Array<{ element_id: string; reason: string }>
  warnings: string[]
}

// =============================================================================
// Internal Types
// =============================================================================

export interface ClassifiedElement {
  id: string
  name: string
  elementType: 'component' | 'boundary' | 'dataFlow' | 'dataItem'
  classData: ClassReference
}

/** Maps element type to attribute subdirectory and classType for getClassById */
const ELEMENT_TYPE_CONFIG: Record<string, { subdir: string; classType: string }> = {
  component: { subdir: 'components', classType: 'component' },
  boundary: { subdir: 'boundaries', classType: 'boundary' },
  dataFlow: { subdir: 'dataFlows', classType: 'dataflow' },
  dataItem: { subdir: 'dataItems', classType: 'data' },
}

// =============================================================================
// The network part: templates and the class cache, outside any lock
// =============================================================================

/** The most template fields a class may have, and the spelling a field name must have: templates are untrusted. */
export const TEMPLATE_FIELDS_MAX = 512
export const TEMPLATE_FIELD = /^[A-Za-z][A-Za-z0-9_]{0,127}$/
const CLASS_NAME_MAX = 256

/**
 * What runs on every call before any template is fetched: the model tree checked for links; class-cache entries an
 * older version wrote with a guide's security_impact cleaned; the class cache and the template-field lists kept out of
 * git. Returns its warnings.
 */
export async function prepareStubCaches(dirPath: string): Promise<string[]> {
  await assertRealModelTree(dirPath)
  const warnings: string[] = []
  await redactCachedGuides(path.join(dirPath, '.dethereal', 'class-cache'), dirPath, warnings)
  if ((await keepMachineFilesOut(dirPath)) === 'refused') warnings.push(GITIGNORE_REFUSED_WARNING)
  return warnings
}

/**
 * A class's template field names, checked: at most TEMPLATE_FIELDS_MAX, each spelt as a field name. Null when the class
 * has no usable template: no properties, too many, or one misspelt (a template is untrusted input).
 */
export function templateFieldsOf(cls: Class): string[] | null {
  const template = cls.template as { schema?: { properties?: unknown } } | null
  const props = template?.schema?.properties
  if (!props || typeof props !== 'object' || Array.isArray(props)) return null
  const keys = Object.keys(props)
  if (keys.length === 0 || keys.length > TEMPLATE_FIELDS_MAX || !keys.every((k) => TEMPLATE_FIELD.test(k))) return null
  return keys
}

/** A class name as it may be written: capped, without control characters. */
const className = (name: unknown): string =>
  // eslint-disable-next-line no-control-regex
  (typeof name === 'string' ? name : '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').slice(0, CLASS_NAME_MAX)

/** Whether this server can take the class's template: its fields can be written, or it has none. */
const takesTemplate = (cls: Class): boolean =>
  templateFieldsOf(cls) !== null || !Object.keys((cls.template as { schema?: { properties?: object } } | null | undefined)?.schema?.properties ?? {}).length

export interface StubTemplates {
  /** Each class had, by class id: fetched (and cached), or read from the cache when the platform could not answer */
  templates: Map<string, Class>
  /** The type each class was looked up as (the first element naming it decides), by class id */
  classTypes: Map<string, string>
  /** Each class that could not be had, by class id, with the reason */
  failed: Map<string, string>
  warnings: string[]
}

/** How many class fetches run at once. */
const FETCH_CONCURRENCY = 4

/**
 * Fetch each class once: from the platform (and cache it, its guide's security_impact left out), or from the cache
 * when the platform gives no class (no answer by `deadline`, or none at all: the platform client reports an error and a
 * class it does not have alike, so the two cannot be told apart here). A cached class is taken only when it was cached
 * as the type it is asked as. Outside any lock; never writes a model file. `prepared`: the caller already ran
 * `prepareStubCaches`. `deadline`: an epoch time in ms after which no fetch is waited for.
 */
export async function stubTemplates(
  client: ApolloClient,
  dirPath: string,
  classes: Array<{ classId: string; classType: string }>,
  options: { prepared?: boolean; deadline?: number } = {},
): Promise<StubTemplates> {
  const warnings = options.prepared ? [] : await prepareStubCaches(dirPath)
  const classCacheDir = path.join(dirPath, '.dethereal', 'class-cache')
  const unique = new Map<string, string>()
  for (const c of classes) if (!unique.has(c.classId)) unique.set(c.classId, c.classType)

  const templates = new Map<string, Class>()
  const failed = new Map<string, string>()
  const classTypes = new Map(unique)

  // Ensure cache directories exist
  await fs.mkdir(classCacheDir, { recursive: true })
  await fs.mkdir(path.join(dirPath, '.dethereal', 'template-fields'), { recursive: true })
  await assertRealModelTree(dirPath)

  const dtClass = new DtClass(client)
  type Answer = { kind: 'found'; cls: Class } | { kind: 'unanswered' }
  const ask = async (classId: string, classType: string): Promise<Answer> => {
    const left = options.deadline === undefined ? undefined : options.deadline - Date.now()
    if (left !== undefined && left <= 0) return { kind: 'unanswered' }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const fetch = dtClass.getClassById({ classId, classType }).then((cls): Answer => (cls ? { kind: 'found', cls } : { kind: 'unanswered' }))
      if (left === undefined) return await fetch
      // setTimeout takes at most 2^31 - 1 ms; a longer wait would fire at once.
      const late = new Promise<Answer>((resolve) => { timer = setTimeout(() => resolve({ kind: 'unanswered' }), Math.min(left, 2 ** 31 - 1)) })
      return await Promise.race([fetch, late])
    } catch {
      return { kind: 'unanswered' }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  // classId comes from agent-writable model files and is interpolated into class-cache paths: refuse anything
  // path-unsafe up front, then ask the platform a few at a time.
  const asked: Array<[string, string]> = []
  for (const [classId, classType] of unique) {
    try {
      validateElementId(classId)
      asked.push([classId, classType])
    } catch (err) {
      failed.set(classId, err instanceof Error ? err.message : `Invalid classId "${classId}"`)
    }
  }
  const answers = new Map<string, Answer>()
  for (let i = 0; i < asked.length; i += FETCH_CONCURRENCY) {
    const batch = asked.slice(i, i + FETCH_CONCURRENCY)
    const got = await Promise.all(batch.map(([id, type]) => ask(id, type)))
    batch.forEach(([id], k) => answers.set(id, got[k]!))
  }

  // In the order the classes were first named, so the warnings read the same on every run.
  for (const [classId, classType] of asked) {
    const answer = answers.get(classId)!
    if (answer.kind === 'found') {
      if (!takesTemplate(answer.cls)) {
        failed.set(classId, `Class ${classId} has a template this server does not take (too many fields, or a field name it cannot write)`)
        continue
      }
      const cls = { ...answer.cls, name: className(answer.cls.name) }
      templates.set(classId, cls)
      await writeClassCache(classCacheDir, classId, cls, classType, warnings)
      continue
    }
    // The platform gave no class: try the cache, as the type it is asked as
    const cached = await readClassCache(classCacheDir, classId)
    if (cached && cached.cls.type === classType && takesTemplate(cached.cls)) {
      templates.set(classId, { ...cached.cls, name: className(cached.cls.name) })
      warnings.push(
        `Class "${className(cached.cls.name)}" (${classId}) loaded from cache. Platform fetch failed — using cached template.`
      )
      if (isCacheStale(cached.cachedAt)) {
        warnings.push(
          `WARNING: Cache for class "${className(cached.cls.name)}" (${classId}) is older than 7 days. ` +
          `Re-run with platform connectivity to refresh.`
        )
      }
    } else {
      failed.set(classId, `Class ${classId} not found via getClassById(${classType}) and no cache available`)
    }
  }
  return { templates, classTypes, failed, warnings }
}

// =============================================================================
// The file part: one element, pure
// =============================================================================

/**
 * The bytes of an element's template-field list as its caller read them: null when absent; `refused` (a non-empty
 * code) when something is there that is not to be replaced (a link, a hard link, a file it could not read). A caller
 * staging the result must map every read error but an absent file to `refused` (`stubListBytes` does), or the staged
 * write's expected bytes would be wrong and every commit refused.
 */
export type StubListBytes = Buffer | null | { refused: string }

/**
 * Read an element's template-field list for stubFiles through `read` (the store's or a transaction's).
 * `replaceTooLarge`: a list too large to read is replaced (the tool, which writes without expected bytes); otherwise it
 * is refused like any other file it cannot read (a transaction, whose staged write must name the bytes it replaces).
 */
export async function stubListBytes(
  read: (rel: string, maxBytes: number) => Promise<Buffer | null>,
  elementId: string,
  options: { replaceTooLarge?: boolean } = {},
): Promise<StubListBytes> {
  validateElementId(elementId)
  const rel = `.dethereal/template-fields/${elementId}.json`
  try {
    return await read(rel, MAX_CACHE_BYTES)
  } catch (err) {
    if (err instanceof StateFileError && err.code === 'too_large' && options.replaceTooLarge) return null
    if (err instanceof StateFileError) return { refused: err.code }
    throw err
  }
}

export interface StubFileResult {
  /**
   * `generated`, `reclassified` or `skipped` as the tool counts them (`skipped`: every field already there, the file
   * rewritten all the same); `unchanged`: nothing to write; `no_template`: the class has no usable template;
   * `failed`: the element is left alone, for `reason`.
   */
  outcome: 'generated' | 'reclassified' | 'skipped' | 'unchanged' | 'no_template' | 'failed'
  /** The attribute file's new content, or null when it is not written */
  attribute: string | null
  /** The template-field list's new content, or null when it is not written */
  templateFields: string | null
  reason?: string
  warnings: string[]
}

/** The template-field list of one element, as generate_attribute_stubs writes it. */
interface TemplateFieldList {
  classId: string
  className: string
  templateFields: string[]
  generatedAt: string
}

/** A list read from untrusted bytes: only one in its shape counts. */
function listOf(bytes: Buffer): TemplateFieldList | null {
  try {
    const v = JSON.parse(bytes.toString('utf-8')) as Record<string, unknown>
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null
    if (typeof v.classId !== 'string' || !Array.isArray(v.templateFields) || !v.templateFields.every((f) => typeof f === 'string')) return null
    return { classId: v.classId, className: typeof v.className === 'string' ? v.className : '', templateFields: v.templateFields as string[], generatedAt: typeof v.generatedAt === 'string' ? v.generatedAt : '' }
  } catch {
    return null
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * One element's attribute file and template-field list, from the bytes they hold now (after any earlier change in
 * the same set): every template field seeded null where the file lacks it, existing values always kept, a flat-format
 * file normalised, and on a class change the old class's still-null fields removed. Pure: it writes nothing and reads
 * nothing; the caller writes the result, under its own lock when it has one.
 *
 * - An attribute file that is not JSON, or whose attributes are not an object, is left alone (`failed`).
 * - A template-field list that is not a regular file (`refused`) is neither trusted nor replaced; one in another shape,
 *   or too large to read, is replaced.
 * - `touchUnchanged: false` writes nothing when the file already holds every field with this element's own metadata
 *   and the list already names this class and these fields.
 */
export function stubFiles(
  template: Class,
  element: ClassifiedElement,
  currentAttributeBytes: Buffer | null,
  currentTemplateFieldsBytes: StubListBytes,
  options: { now: string; touchUnchanged?: boolean; lookup?: Map<string, ElementInfo> },
): StubFileResult {
  const warnings: string[] = []
  // element.id comes from agent-writable model files and is interpolated into attribute/template-manifest paths.
  try {
    validateElementId(element.id)
  } catch (err) {
    return { outcome: 'failed', attribute: null, templateFields: null, reason: err instanceof Error ? err.message : `Invalid element id "${element.id}"`, warnings }
  }
  const fields = templateFieldsOf(template)
  if (!fields) {
    warnings.push(`Class "${className(template.name)}" (${element.classData.id}) has no template schema properties. Skipped element "${element.name}".`)
    return { outcome: 'no_template', attribute: null, templateFields: null, warnings }
  }

  // Seed every template field as null — never with the schema's `default`.
  //
  // A schema `default` is authoring-time metadata ("what this attribute
  // usually is"), not an observation about this element. Writing it into
  // the attribute file makes an assumption indistinguishable from a
  // discovered fact: downstream (attribute file → sync → graph edge →
  // policy input) there is no field that records where a value came from.
  //
  // It also silently shrinks the enrichment checklist. The enricher's
  // contract is that null fields are the work list; a field pre-filled
  // from its default is not null, so it is skipped by construction and
  // ships as an assertion nobody made. Most template properties in a
  // typical class catalog carry a default, so the majority of every stub
  // was arriving pre-answered.
  //
  // The default is not lost — the full class template (defaults included)
  // is written to the class cache by writeClassCache(), so the
  // enricher can still consult it as a suggestion.

  const config = ELEMENT_TYPE_CONFIG[element.elementType]!
  const attrRel = `attributes/${config.subdir}/${element.id}.json`
  // Own keys only, in a map with no prototype: the file is untrusted.
  let existingAttributes: Record<string, unknown> = Object.create(null)
  let structured = false
  let existingMeta: Record<string, unknown> = {}
  if (currentAttributeBytes !== null) {
    let rawJson: unknown
    try {
      rawJson = JSON.parse(currentAttributeBytes.toString('utf-8'))
    } catch {
      return { outcome: 'failed', attribute: null, templateFields: null, reason: `${attrRel} is not valid JSON; left unchanged`, warnings }
    }
    if (!isPlainObject(rawJson)) return { outcome: 'failed', attribute: null, templateFields: null, reason: `${attrRel} is not an object; left unchanged`, warnings }
    let attrs: unknown
    if (isFlatFormat(rawJson)) {
      // Normalize flat format
      const lookup = options.lookup ?? new Map([[`${element.elementType}:${element.name}`, { id: element.id, name: element.name, elementType: element.elementType, classData: element.classData } as ElementInfo]])
      const normalized = normalizeFlatAttribute(rawJson, config.subdir, lookup, `${element.id}.json`)
      attrs = normalized ? normalized.attrs.attributes : {}
    } else {
      // Structured format
      structured = true
      existingMeta = rawJson
      attrs = rawJson.attributes ?? {}
    }
    if (!isPlainObject(attrs)) return { outcome: 'failed', attribute: null, templateFields: null, reason: `${attrRel} has attributes that are not an object; left unchanged`, warnings }
    existingAttributes = Object.assign(Object.create(null), attrs)
  }

  // The template-field list this element had: one that is not a regular file is neither trusted nor replaced.
  const listRel = `.dethereal/template-fields/${element.id}.json`
  // Anything but bytes or null is a refusal, named by its code when it has a usable one.
  const listRefused = currentTemplateFieldsBytes === null || Buffer.isBuffer(currentTemplateFieldsBytes) ? null
    : typeof (currentTemplateFieldsBytes as { refused?: unknown }).refused === 'string' && (currentTemplateFieldsBytes as { refused: string }).refused
      ? (currentTemplateFieldsBytes as { refused: string }).refused.replace(/[^a-z_]/g, '').slice(0, 32) || 'refused'
      : 'refused'
  const existingManifest = Buffer.isBuffer(currentTemplateFieldsBytes) ? listOf(currentTemplateFieldsBytes) : null

  // Reclassification detection: compare manifest classId with current classData.id
  let isReclassified = false
  if (existingManifest && existingManifest.classId !== element.classData.id) {
    // Class has changed — remove unenriched old template fields.
    //
    // "Unenriched" is identified as `=== null`, which is sound only
    // because stubs are seeded null (see above). If a
    // field were ever pre-filled from its class schema `default`, it
    // would not be null here, so a default belonging to the OLD class
    // would survive the reclassification and be reported below as an
    // "enriched value preserved" — an assumption about a class the
    // element no longer has. Keep the two behaviours in step.
    for (const oldField of new Set(existingManifest.templateFields)) {
      if (Object.hasOwn(existingAttributes, oldField) && existingAttributes[oldField] === null) {
        delete existingAttributes[oldField]
      }
    }
    isReclassified = true
    warnings.push(
      `Element "${element.name}" (${element.id}) reclassified from "${existingManifest.className}" to "${element.classData.name}". ` +
      `Unenriched template fields removed, enriched values preserved.`
    )
  }

  // Merge: existing values always win
  const mergedAttributes: Record<string, unknown> = Object.assign(Object.create(null), existingAttributes)
  let newFieldsAdded = false
  for (const key of fields) {
    if (!Object.hasOwn(mergedAttributes, key)) {
      mergedAttributes[key] = null
      newFieldsAdded = true
    }
  }

  const unchanged = !newFieldsAdded && Object.keys(existingAttributes).length > 0 && !isReclassified
  const outcome: StubFileResult['outcome'] = isReclassified ? 'reclassified' : unchanged ? 'skipped' : 'generated'
  if (listRefused) warnings.push(`${listRel} was not updated (${listRefused.replaceAll('_', ' ')})`)

  const sameMeta = structured && existingMeta.elementId === element.id && existingMeta.elementType === element.elementType &&
    existingMeta.elementName === element.name && JSON.stringify(existingMeta.classData) === JSON.stringify(element.classData)
  const sameList = !!existingManifest && existingManifest.classId === element.classData.id && existingManifest.className === element.classData.name &&
    JSON.stringify(existingManifest.templateFields) === JSON.stringify(fields)
  if (unchanged && !options.touchUnchanged && sameMeta && (sameList || listRefused)) {
    return { outcome: 'unchanged', attribute: null, templateFields: null, warnings }
  }

  // The merged attribute file in structured ElementAttributes format
  const attribute = JSON.stringify({
    elementId: element.id,
    elementType: element.elementType,
    elementName: element.name,
    classData: element.classData,
    attributes: mergedAttributes,
    modifiedAt: options.now,
  }, null, 2)
  const templateFields = listRefused ? null : JSON.stringify({
    classId: element.classData.id,
    className: element.classData.name,
    templateFields: fields,
    generatedAt: options.now,
  }, null, 2)
  return { outcome, attribute, templateFields, warnings }
}

// =============================================================================
// Tool Implementation
// =============================================================================

export class GenerateAttributeStubsTool extends ClientDependentTool<GenerateStubsInput, GenerateStubsResult> {
  readonly name = 'generate_attribute_stubs'
  readonly description = 'Deterministically write class template attribute stubs to disk for classified elements. Auto-scans structure.json, dataflows.json, and data-items.json, deduplicates classes, fetches templates via GraphQL, and merges template fields into existing attribute files (existing values always preserved). Call after classification to ensure attribute files contain the exact field names OPA policies evaluate.'
  readonly inputSchema = InputSchema

  async execute(input: GenerateStubsInput, context: ToolContext): Promise<ToolResult<GenerateStubsResult>> {
    try {
      // 1. Validate path
      const dirPath = await validatePathConfinement(input.directory_path)

      // Local, and done on every call that gets this far, whatever follows: an entry an older version wrote may still
      // hold a guide's security_impact, whether or not the model uses its class; and the class cache and the
      // template-field lists stay out of git, since this tool writes them and they are fetched again.
      const warnings: string[] = await prepareStubCaches(dirPath)

      // The server refuses a call without a platform client before it gets here; this guards a direct call.
      if (!context.apolloClient) {
        return {
          success: false,
          error: 'Apollo client not available. Please ensure you are authenticated.',
          ...(warnings.length ? { warnings } : {}),
        }
      }

      // 2. Read model files
      const structure = await readStructure(dirPath)
      const dataFlows = await readDataFlows(dirPath)
      const dataItems = await readDataItems(dirPath)
      const { boundaries, components } = flattenStructure(structure)

      // 3. Collect all classified elements
      const classifiedElements = classifiedElementsOf(boundaries, components, dataFlows, dataItems, input.element_ids)

      if (classifiedElements.length === 0) {
        return {
          success: true,
          data: { generated: 0, skipped: 0, reclassified: 0, cached_classes: 0, failed: [], warnings: [...warnings, 'No classified elements found.'] },
        }
      }

      // 4–5. The templates, once per class
      const fetched = await stubTemplates(
        context.apolloClient,
        dirPath,
        classifiedElements.flatMap((el) => (ELEMENT_TYPE_CONFIG[el.elementType] ? [{ classId: el.classData.id, classType: ELEMENT_TYPE_CONFIG[el.elementType]!.classType }] : [])),
        { prepared: true },
      )
      warnings.push(...fetched.warnings)
      // Class failures first, grouped by class in the order the classes were first named, as the tool has always listed them.
      const failed: GenerateStubsResult['failed'] = []
      for (const classId of new Set(classifiedElements.map((el) => el.classData.id))) {
        const reason = fetched.failed.get(classId)
        if (reason) for (const el of classifiedElements) if (el.classData.id === classId) failed.push({ element_id: el.id, reason })
      }

      // 6–7. Each element's files, from what is on disk now, written before the next element reads
      const lookup = stubLookup(boundaries, components, dataFlows, dataItems)
      const now = new Date().toISOString()
      let generated = 0
      let skipped = 0
      let reclassified = 0
      for (const el of classifiedElements) {
        // Skip elements whose class fetch failed
        if (failed.some(f => f.element_id === el.id)) continue
        const cls = fetched.templates.get(el.classData.id)
        if (!cls) continue
        const config = ELEMENT_TYPE_CONFIG[el.elementType]!
        let attrBytes: Buffer | null = null
        let listBytes: StubListBytes = null
        // Read without following a link or blocking on a special file. Only an absent file is created: one that cannot
        // be read is never overwritten, since its bytes exist nowhere else.
        let idOk = true
        try {
          validateElementId(el.id)
        } catch {
          idOk = false
        }
        if (idOk) {
          const attrRel = `attributes/${config.subdir}/${el.id}.json`
          try {
            attrBytes = await readChecked(path.join(dirPath, attrRel), attrRel, MAX_ATTRIBUTE_BYTES)
          } catch (err) {
            const code = err instanceof StateFileError ? err.code : 'io'
            failed.push({ element_id: el.id, reason: `${attrRel} could not be read (${code}); left unchanged` })
            continue
          }
          listBytes = await stubListBytes((rel, max) => readChecked(path.join(dirPath, rel), rel, max), el.id, { replaceTooLarge: true })
        }
        const r = stubFiles(cls, el, attrBytes, listBytes, { now, touchUnchanged: true, lookup })
        warnings.push(...r.warnings)
        if (r.outcome === 'failed') {
          failed.push({ element_id: el.id, reason: r.reason! })
          continue
        }
        if (r.outcome === 'no_template' || r.outcome === 'skipped' || r.outcome === 'unchanged') skipped++
        else if (r.outcome === 'generated') generated++
        else reclassified++
        if (r.attribute !== null) {
          const abs = path.join(dirPath, 'attributes', config.subdir, `${el.id}.json`)
          await fs.mkdir(path.dirname(abs), { recursive: true })
          await writeFileNoFollow(abs, r.attribute, dirPath)
        }
        if (r.templateFields !== null) await writeCacheFile(path.join(dirPath, '.dethereal', 'template-fields', `${el.id}.json`), r.templateFields, dirPath, warnings)
      }

      return {
        success: true,
        data: { generated, skipped, reclassified, cached_classes: fetched.templates.size, failed, warnings },
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to generate attribute stubs',
      }
    }
  }
}

// =============================================================================
// Helpers
// =============================================================================

/**
 * Collect all elements with classData from the model.
 * If elementIds is provided, filter to only those elements.
 */
export function classifiedElementsOf(
  boundaries: StructureBoundary[],
  components: StructureComponent[],
  dataFlows: DataFlow[],
  dataItems: DataItem[],
  elementIds?: string[],
): ClassifiedElement[] {
  const elements: ClassifiedElement[] = []
  const idFilter = elementIds ? new Set(elementIds) : null

  const addElements = (
    source: Array<{ id: string; name: string; classData?: ClassReference | null }>,
    elementType: ClassifiedElement['elementType'],
  ) => {
    for (const el of source) {
      if (!el.classData?.id) continue
      if (idFilter && !idFilter.has(el.id)) continue
      elements.push({
        id: el.id,
        name: el.name,
        elementType,
        classData: el.classData,
      })
    }
  }

  addElements(components, 'component')
  addElements(boundaries, 'boundary')
  addElements(dataFlows, 'dataFlow')
  addElements(dataItems, 'dataItem')

  return elements
}

/**
 * Write class cache file for offline resilience.
 */
async function writeClassCache(
  cacheDir: string,
  classId: string,
  cls: Class,
  classType: string,
  warnings: string[],
): Promise<void> {
  const cacheEntry = {
    classId,
    className: cls.name,
    classType,
    // The class's COMPONENT type (PROCESS | STORE | EXTERNAL_ENTITY), distinct
    // from `classType` above ('component' | 'boundary' | …). Persisted so an
    // offline check can compare it against the element's own declared type —
    // nothing else on disk carries it, and a STORE bound to a PROCESS class
    // was previously undetectable without the platform.
    ...(cls.type ? { componentType: cls.type } : {}),
    // The module the platform says provides the class: what manifest.json's derived module list is built from offline.
    ...(moduleRef(cls.module) ? { module: moduleRef(cls.module) } : {}),
    // Its category: the platform's export of a model leaves it out of each element's class data.
    ...(typeof cls.category === 'string' && cls.category ? { category: cls.category } : {}),
    cachedAt: new Date().toISOString(),
    template: cls.template,
    // Never a guide's security_impact: the cache sits in the model folder.
    guide: withoutSecurityImpact(cls.guide),
  }
  const cachePath = path.join(cacheDir, `${classId}.json`)
  await writeCacheFile(cachePath, JSON.stringify(cacheEntry, null, 2), path.resolve(cacheDir, '..', '..'), warnings)
}

/**
 * Rewrite each class-cache entry whose guide still holds a `security_impact`, keeping everything else. An entry that
 * cannot be read is named in a warning: it may hold such text, and nothing else would clean it.
 */
async function redactCachedGuides(cacheDir: string, root: string, warnings: string[]): Promise<void> {
  let files: string[]
  try {
    files = (await fs.readdir(cacheDir)).filter((f) => f.endsWith('.json')).sort()
  } catch {
    return
  }
  for (const f of files) {
    const rel = `.dethereal/class-cache/${f}`
    let entry: unknown
    try {
      const bytes = await readChecked(path.join(cacheDir, f), rel, MAX_CACHE_BYTES)
      if (bytes === null) continue
      entry = JSON.parse(bytes.toString('utf-8'))
    } catch {
      warnings.push(`${rel} could not be read, so guide text an older version cached may remain in it: delete it, and run generate_attribute_stubs again.`)
      continue
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Object.hasOwn(entry, 'guide')) continue
    const e = entry as Record<string, unknown>
    const guide = withoutSecurityImpact(e.guide)
    if (JSON.stringify(guide) === JSON.stringify(e.guide)) continue
    await writeCacheFile(path.join(cacheDir, f), JSON.stringify({ ...e, guide }, null, 2), root, warnings)
  }
}

/**
 * Read class cache file for offline fallback.
 * Returns the cached Class object or null if cache doesn't exist.
 */
async function readClassCache(
  cacheDir: string,
  classId: string,
): Promise<{ cls: Class; cachedAt: string } | null> {
  try {
    const cachePath = path.join(cacheDir, `${classId}.json`)
    const bytes = await readChecked(cachePath, `.dethereal/class-cache/${classId}.json`, MAX_CACHE_BYTES)
    if (bytes === null) return null
    const cached = JSON.parse(bytes.toString('utf-8')) as {
      classId: string
      className: string
      classType: string
      cachedAt: string
      template: unknown
      guide: unknown
    }
    const cls: Class = {
      id: cached.classId,
      name: cached.className,
      type: cached.classType,
      template: cached.template as Class['template'],
      guide: cached.guide as Class['guide'],
    }
    return { cls, cachedAt: cached.cachedAt }
  } catch {
    return null
  }
}

/**
 * Check if a cache entry is stale (older than 7 days).
 */
function isCacheStale(cachedAt: string): boolean {
  const cacheDate = new Date(cachedAt)
  const now = new Date()
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000
  return (now.getTime() - cacheDate.getTime()) > sevenDaysMs
}

/**
 * Build element lookup map for flat-format normalization.
 * Keys: `{elementType}:{name}` (e.g., `component:PostgreSQL`)
 */
export function stubLookup(
  boundaries: StructureBoundary[],
  components: StructureComponent[],
  dataFlows: DataFlow[],
  dataItems: DataItem[],
): Map<string, ElementInfo> {
  const lookup = new Map<string, ElementInfo>()

  for (const b of boundaries) {
    lookup.set(`boundary:${b.name}`, { id: b.id, name: b.name, elementType: 'boundary', classData: b.classData })
  }
  for (const c of components) {
    lookup.set(`component:${c.name}`, { id: c.id, name: c.name, elementType: 'component', classData: c.classData })
  }
  for (const f of dataFlows) {
    lookup.set(`dataFlow:${f.name}`, { id: f.id, name: f.name, elementType: 'dataFlow', classData: f.classData })
  }
  for (const d of dataItems) {
    lookup.set(`dataItem:${d.name}`, { id: d.id, name: d.name, elementType: 'dataItem', classData: d.classData })
  }

  return lookup
}

// Export singleton instance
export const generateAttributeStubsTool = new GenerateAttributeStubsTool()
