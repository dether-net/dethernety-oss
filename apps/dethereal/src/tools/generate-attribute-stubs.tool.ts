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

interface ClassifiedElement {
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
      // Everything below writes into attributes/ and .dethereal/: none of it through a link.
      await assertRealModelTree(dirPath)

      // Local, and done on every call that gets this far, whatever follows: an entry an older version wrote may still
      // hold a guide's security_impact, whether or not the model uses its class; and the class cache and the
      // template-field lists stay out of git, since this tool writes them and they are fetched again.
      const warnings: string[] = []
      const classCacheDir = path.join(dirPath, '.dethereal', 'class-cache')
      await this.redactCachedGuides(classCacheDir, dirPath, warnings)
      if ((await keepMachineFilesOut(dirPath)) === 'refused') warnings.push(GITIGNORE_REFUSED_WARNING)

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
      const classifiedElements = this.collectClassifiedElements(
        boundaries, components, dataFlows, dataItems, input.element_ids
      )

      if (classifiedElements.length === 0) {
        return {
          success: true,
          data: { generated: 0, skipped: 0, reclassified: 0, cached_classes: 0, failed: [], warnings: [...warnings, 'No classified elements found.'] },
        }
      }

      // 4. Deduplicate class IDs
      const uniqueClassIds = new Map<string, { classType: string; elementIds: string[] }>()
      for (const el of classifiedElements) {
        const config = ELEMENT_TYPE_CONFIG[el.elementType]
        if (!config) continue
        const existing = uniqueClassIds.get(el.classData.id)
        if (existing) {
          existing.elementIds.push(el.id)
        } else {
          uniqueClassIds.set(el.classData.id, {
            classType: config.classType,
            elementIds: [el.id],
          })
        }
      }

      // 5. Fetch templates for each unique class
      const dtClass = new DtClass(context.apolloClient)
      const classMap = new Map<string, Class>()
      const failed: GenerateStubsResult['failed'] = []

      // Ensure cache directories exist
      const templateFieldsDir = path.join(dirPath, '.dethereal', 'template-fields')
      await fs.mkdir(classCacheDir, { recursive: true })
      await fs.mkdir(templateFieldsDir, { recursive: true })
      await assertRealModelTree(dirPath)

      for (const [classId, { classType, elementIds }] of uniqueClassIds) {
        // classId comes from agent-writable model files and is interpolated
        // into class-cache paths — reject anything path-unsafe up front.
        try {
          validateElementId(classId)
        } catch (err) {
          for (const eid of elementIds) {
            failed.push({
              element_id: eid,
              reason: err instanceof Error ? err.message : `Invalid classId "${classId}"`,
            })
          }
          continue
        }
        // Try platform fetch first
        try {
          const cls = await dtClass.getClassById({ classId, classType })
          if (cls) {
            classMap.set(classId, cls)
            await this.writeClassCache(classCacheDir, classId, cls, classType, warnings)
            continue // Success — next class
          }
        } catch {
          // Platform fetch failed — will try cache below
        }

        // Platform returned null or threw — try cache fallback
        const cached = await this.readClassCache(classCacheDir, classId)
        if (cached) {
          classMap.set(classId, cached.cls)
          warnings.push(
            `Class "${cached.cls.name}" (${classId}) loaded from cache. Platform fetch failed — using cached template.`
          )
          if (this.isCacheStale(cached.cachedAt)) {
            warnings.push(
              `WARNING: Cache for class "${cached.cls.name}" (${classId}) is older than 7 days. ` +
              `Re-run with platform connectivity to refresh.`
            )
          }
        } else {
          for (const eid of elementIds) {
            failed.push({
              element_id: eid,
              reason: `Class ${classId} not found via getClassById(${classType}) and no cache available`,
            })
          }
        }
      }

      // 6. Build element lookup for flat-format normalization
      const elementLookup = this.buildElementLookup(boundaries, components, dataFlows, dataItems)

      // 7. Generate stubs for each element
      let generated = 0
      let skipped = 0
      let reclassified = 0

      for (const el of classifiedElements) {
        // Skip elements whose class fetch failed
        if (failed.some(f => f.element_id === el.id)) continue

        // el.id comes from agent-writable model files and is interpolated
        // into attribute/template-manifest paths — reject path-unsafe ids.
        try {
          validateElementId(el.id)
        } catch (err) {
          failed.push({
            element_id: el.id,
            reason: err instanceof Error ? err.message : `Invalid element id "${el.id}"`,
          })
          continue
        }

        const cls = classMap.get(el.classData.id)
        if (!cls) continue

        // Extract template properties
        const templateProps = this.extractTemplateProperties(cls)
        if (!templateProps) {
          warnings.push(`Class "${cls.name}" (${cls.id}) has no template schema properties. Skipped element "${el.name}".`)
          skipped++
          continue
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
        // is written to the class cache by writeClassCache() below, so the
        // enricher can still consult it as a suggestion.
        const templateFieldSeeds: Record<string, unknown> = {}
        for (const key of Object.keys(templateProps)) {
          templateFieldSeeds[key] = null
        }

        // Read existing attribute file
        const config = ELEMENT_TYPE_CONFIG[el.elementType]!
        const attrFilePath = path.join(dirPath, 'attributes', config.subdir, `${el.id}.json`)
        let existingAttributes: Record<string, unknown> = {}
        let existingMeta: { elementId?: string; elementType?: string; elementName?: string; classData?: unknown; modifiedAt?: string } = {}

        // Read without following a link or blocking on a special file. Only an
        // absent file is created: one that cannot be read is never overwritten,
        // since its bytes exist nowhere else.
        const attrRel = `attributes/${config.subdir}/${el.id}.json`
        let content: string | null
        try {
          const bytes = await readChecked(attrFilePath, attrRel, MAX_ATTRIBUTE_BYTES)
          content = bytes === null ? null : bytes.toString('utf-8')
        } catch (err) {
          const code = err instanceof StateFileError ? err.code : 'io'
          failed.push({ element_id: el.id, reason: `${attrRel} could not be read (${code}); left unchanged` })
          continue
        }
        if (content !== null) try {
          const rawJson = JSON.parse(content) as Record<string, unknown>

          if (isFlatFormat(rawJson)) {
            // Normalize flat format
            const normalized = normalizeFlatAttribute(rawJson, config.subdir, elementLookup, `${el.id}.json`)
            if (normalized) {
              existingAttributes = normalized.attrs.attributes as Record<string, unknown>
              existingMeta = {
                elementId: normalized.attrs.elementId,
                elementType: normalized.attrs.elementType,
                elementName: normalized.attrs.elementName,
                classData: normalized.attrs.classData,
              }
            }
          } else {
            // Structured format
            existingAttributes = (rawJson.attributes as Record<string, unknown>) || {}
            existingMeta = {
              elementId: rawJson.elementId as string,
              elementType: rawJson.elementType as string,
              elementName: rawJson.elementName as string,
              classData: rawJson.classData,
              modifiedAt: rawJson.modifiedAt as string,
            }
          }
        } catch {
          failed.push({ element_id: el.id, reason: `${attrRel} is not valid JSON; left unchanged` })
          continue
        }

        // Reclassification detection: compare manifest classId with current classData.id
        let isReclassified = false
        const existingManifest = await this.readManifest(templateFieldsDir, el.id)
        if (existingManifest && existingManifest.classId !== el.classData.id) {
          // Class has changed — remove unenriched old template fields.
          //
          // "Unenriched" is identified as `=== null`, which is sound only
          // because stubs are seeded null (see the seeding loop above). If a
          // field were ever pre-filled from its class schema `default`, it
          // would not be null here, so a default belonging to the OLD class
          // would survive the reclassification and be reported below as an
          // "enriched value preserved" — an assumption about a class the
          // element no longer has. Keep the two behaviours in step.
          const oldTemplateFields = new Set(existingManifest.templateFields)
          for (const oldField of oldTemplateFields) {
            if (oldField in existingAttributes && existingAttributes[oldField] === null) {
              delete existingAttributes[oldField]
            }
          }
          isReclassified = true
          reclassified++
          warnings.push(
            `Element "${el.name}" (${el.id}) reclassified from "${existingManifest.className}" to "${el.classData.name}". ` +
            `Unenriched template fields removed, enriched values preserved.`
          )
        }

        // Merge: existing values always win
        const mergedAttributes = { ...existingAttributes }
        let newFieldsAdded = false
        for (const [key, seedValue] of Object.entries(templateFieldSeeds)) {
          if (!(key in mergedAttributes)) {
            mergedAttributes[key] = seedValue
            newFieldsAdded = true
          }
        }

        if (!newFieldsAdded && Object.keys(existingAttributes).length > 0 && !isReclassified) {
          // All template fields already present and not reclassified — skip
          skipped++
        } else if (!isReclassified) {
          generated++
        }

        // Write merged attribute file in structured ElementAttributes format
        const outputAttrs = {
          elementId: el.id,
          elementType: el.elementType,
          elementName: el.name,
          classData: el.classData,
          attributes: mergedAttributes,
          modifiedAt: new Date().toISOString(),
        }

        await fs.mkdir(path.dirname(attrFilePath), { recursive: true })
        await writeFileNoFollow(attrFilePath, JSON.stringify(outputAttrs, null, 2), dirPath)

        // Write template field manifest
        const manifest = {
          classId: el.classData.id,
          className: el.classData.name,
          templateFields: Object.keys(templateFieldSeeds),
          generatedAt: new Date().toISOString(),
        }
        const manifestPath = path.join(templateFieldsDir, `${el.id}.json`)
        await writeCacheFile(manifestPath, JSON.stringify(manifest, null, 2), dirPath, warnings)
      }

      return {
        success: true,
        data: {
          generated,
          skipped,
          reclassified,
          cached_classes: classMap.size,
          failed,
          warnings,
        },
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to generate attribute stubs',
      }
    }
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  /**
   * Collect all elements with classData from the model.
   * If element_ids is provided, filter to only those elements.
   */
  private collectClassifiedElements(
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
   * Extract template properties from a class's template.
   * Returns null if the class has no usable template schema.
   */
  private extractTemplateProperties(cls: Class): Record<string, unknown> | null {
    const template = cls.template as { schema?: { properties?: Record<string, unknown> } } | null
    if (!template?.schema?.properties) return null
    const props = template.schema.properties
    if (Object.keys(props).length === 0) return null
    return props
  }

  /**
   * Write class cache file for offline resilience.
   */
  private async writeClassCache(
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
  private async redactCachedGuides(cacheDir: string, root: string, warnings: string[]): Promise<void> {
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
  private async readClassCache(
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
  private isCacheStale(cachedAt: string): boolean {
    const cacheDate = new Date(cachedAt)
    const now = new Date()
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000
    return (now.getTime() - cacheDate.getTime()) > sevenDaysMs
  }

  /**
   * Read template field manifest for an element.
   * Returns null if manifest doesn't exist.
   */
  private async readManifest(
    templateFieldsDir: string,
    elementId: string,
  ): Promise<{ classId: string; className: string; templateFields: string[]; generatedAt: string } | null> {
    try {
      const manifestPath = path.join(templateFieldsDir, `${elementId}.json`)
      const bytes = await readChecked(manifestPath, `.dethereal/template-fields/${elementId}.json`, MAX_CACHE_BYTES)
      if (bytes === null) return null
      return JSON.parse(bytes.toString('utf-8')) as {
        classId: string
        className: string
        templateFields: string[]
        generatedAt: string
      }
    } catch {
      return null
    }
  }

  /**
   * Build element lookup map for flat-format normalization.
   * Keys: `{elementType}:{name}` (e.g., `component:PostgreSQL`)
   */
  private buildElementLookup(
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
}

// Export singleton instance
export const generateAttributeStubsTool = new GenerateAttributeStubsTool()
