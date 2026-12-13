/**
 * The save's platform calls, behind one interface so a test can fake them and the dev fault hook can stand in front:
 * the live model (its prints, for the change check and the delete count), one element's live answers (for a clear's
 * check and its read-back), and the update itself. Each call is made with no lock held.
 */
import type { ApolloClient } from '@apollo/client'
import { DtClass, DtControl, DtImportSplit, DtModel, DtUpdateSplit, type SplitModel, type UnresolvedClass, type UnresolvedControl } from '@dethernety/dt-core'
import { ELEMENT_ID } from '../changes/ops.js'
import { checkFolderChoice, materialiseFolder, type FolderChoice, type FolderRefusal } from '../../tools/list-folders.tool.js'
import { exportSplitModel, fingerprintSplitModel, type PlatformPrints } from '../../utils/platform-baseline.js'
import { PLATFORM_ID } from '../../utils/platform-settings.js'
import { GATE_CHECK, MAX_GATE_CHECKS } from './entry.js'
import { classIdsOf } from './answers.js'

export type ElementKind = 'component' | 'boundary' | 'flow' | 'data_item'

/** The live model as the save reads it. */
export interface LiveModel {
  prints: PlatformPrints
  /** The default boundary: never deleted by an update, so never counted as a deletion. */
  defaultBoundaryId: string | null
  /** Each element's class id (null: none), by element id: what tells the push which answers it need not write. */
  classes?: ReadonlyMap<string, string | null>
}

export interface UpdatePushOptions {
  /** Elements the platform holds with the class and answers the push sends: their answers are not written again. */
  unchangedAnswers?: ReadonlySet<string>
}

export interface UpdateOutcome {
  success: boolean
  /** Local id → platform id for the elements the push wrote (ids by their charset), for the re-export's remap. */
  idMapping?: Map<string, string>
  /** What the push could not bind, for the re-export to keep locally (as update_model does). */
  unresolvedClasses?: UnresolvedClass[]
  unresolvedControls?: UnresolvedControl[]
}

/** A push's id mapping, kept only where both ids are element ids (the model's own entry included by its id). */
export function mappingOf(raw: unknown): Map<string, string> {
  const out = new Map<string, string>()
  if (!(raw instanceof Map)) return out
  for (const [from, to] of raw as Map<unknown, unknown>) {
    if (typeof from === 'string' && typeof to === 'string' && ELEMENT_ID.test(from) && ELEMENT_ID.test(to)) out.set(from, to)
  }
  return out
}

/** A first import's result: the model's id once it exists (with errors too), never the platform's text. */
export interface ImportOutcome {
  success: boolean
  modelId?: string
  /** The steps that failed, by name only. */
  failedSteps?: string[]
  /** Refused before the import wrote anything (so no model exists): its codes, by name. */
  refusedBeforeWrite?: string[]
  /** Local id → platform id for the elements it created. */
  idMapping?: Map<string, string>
}

/**
 * The import's own refusals that come before it writes anything: its validation, the strict control check of ids and
 * of the catalog, and the hold before the first write. Every other failure may follow a write.
 */
const BEFORE_WRITE_STEPS = new Set(['validation', 'validate', 'resolve_controls', 'before_first_write'])

/** An import result's codes when it provably wrote nothing: no model, and every error one of the steps before it. */
export function refusedBeforeWrite(result: { success?: unknown; model?: unknown; errors?: unknown }): string[] | null {
  if (result.success === true || result.model) return null
  const errors = Array.isArray(result.errors) ? (result.errors as Array<{ step?: unknown; code?: unknown }>) : []
  if (errors.length === 0 || !errors.every((e) => typeof e?.step === 'string' && BEFORE_WRITE_STEPS.has(e.step))) return null
  const codes = errors.map((e) => (typeof e.code === 'string' && GATE_CHECK.test(e.code) ? e.code : (e.step as string)))
  return [...new Set(codes)].slice(0, MAX_GATE_CHECKS)
}

/** Where the re-export reads the platform model from. */
export interface ModelExporter {
  /** The platform model as a split model, or null when the platform did not answer. */
  exportModel(modelId: string): Promise<SplitModel | null>
}

/** A live model read from a platform that has holding details but did not give them: not checked against. */
export const HOLDING_DETAILS_UNREAD = 'holding_details_unread' as const

export interface SavePlatform extends ModelExporter {
  /** The live model; null when the platform did not answer, HOLDING_DETAILS_UNREAD when it left those out. */
  liveModel(modelId: string): Promise<LiveModel | typeof HOLDING_DETAILS_UNREAD | null>
  /** One element's live answers for a class, as the platform stores them (flat keys), or null when unread. */
  liveAttributes(elementId: string, classId: string): Promise<Record<string, unknown> | null>
  /** The update push: never throws (a failure comes back as such). */
  update(modelId: string, split: SplitModel, opts?: UpdatePushOptions): Promise<UpdateOutcome>
  /** The first import's folder: the chosen one checked, or made now when it is new. */
  folder(choice: FolderChoice, split: SplitModel): Promise<{ id: string } | { refusal: FolderRefusal }>
  /** The first import: never throws. */
  importModel(split: SplitModel, folderId: string | undefined): Promise<ImportOutcome>
  /** The model's folder on the platform: its id, null when it is in none, or 'unread' when the platform did not answer. */
  modelFolder(modelId: string): Promise<string | null | 'unread'>
  /**
   * A control created with its class and name, in the folder: its id, or 'unknown' when no id came back (it may exist:
   * never created again on the save's own).
   */
  createControl(name: string, classId: string, folderId: string | undefined): Promise<string | 'unknown'>
  /** A control's stated fields set on its class (a merge: a field left out is never cleared). Whether they were set. */
  setControlAttributes(controlId: string, classId: string, fields: Record<string, unknown>): Promise<boolean>
  /** How many countermeasures the platform derived for a control, or 'unread'. */
  controlCountermeasures(controlId: string): Promise<number | 'unread'>
  /** The control attached to the elements (SUPPORTS; an edge already there is not written again). Whether all now are. */
  supportControl(controlId: string, elementIds: string[]): Promise<boolean>
}

/** The platform through the session's client. */
export function realPlatform(client: ApolloClient): SavePlatform {
  return {
    async modelFolder(modelId) {
      try {
        const m = await new DtModel(client).getModel({ modelId })
        if (!m) return 'unread'
        const id = (m.folder as { id?: unknown } | null | undefined)?.id
        return typeof id === 'string' && PLATFORM_ID.test(id) ? id : null
      } catch {
        return 'unread'
      }
    },
    async createControl(name, classId, folderId) {
      try {
        const c = await new DtControl(client).createControl({ newControl: { name } as never, classIds: [classId], folderId })
        const id = (c as { id?: unknown } | null)?.id
        return typeof id === 'string' && PLATFORM_ID.test(id) ? id : 'unknown'
      } catch {
        // The request may have reached the platform: whether the control exists is not known.
        return 'unknown'
      }
    },
    async setControlAttributes(controlId, classId, fields) {
      try {
        return (await new DtControl(client).setInstantiationAttributes({ controlId, classId, attributes: fields })).success
      } catch {
        return false
      }
    },
    async controlCountermeasures(controlId) {
      try {
        const found = await new DtControl(client).findControls({ controlId })
        const c = found.find((x) => x.id === controlId)
        if (!c) return 'unread'
        return Array.isArray((c as { countermeasures?: unknown }).countermeasures) ? (c as { countermeasures: unknown[] }).countermeasures.length : 0
      } catch {
        return 'unread'
      }
    },
    async supportControl(controlId, elementIds) {
      try {
        const c = await new DtControl(client).assignControlToElements({ controlId, elementIds }) as Record<string, unknown> | null
        if (!c) return false
        // Every element attached: one the platform does not hold is not.
        const attached = new Set(['supportedComponents', 'supportedBoundaries', 'supportedDataFlows', 'supportedData']
          .flatMap((k) => (Array.isArray(c[k]) ? (c[k] as Array<{ id?: unknown }>) : []).map((e) => e?.id)))
        return elementIds.every((id) => attached.has(id))
      } catch {
        return false
      }
    },
    // An export without the values on holder links, from a platform that has them, counts as not read: a check made with
    // it could miss a value changed on the platform, and a re-export with it would write files without them.
    async exportModel(modelId) {
      try {
        const split = await exportSplitModel(client, modelId)
        return split.linkValuesOmitted ? null : split
      } catch {
        return null
      }
    },
    async liveModel(modelId) {
      try {
        const split = await exportSplitModel(client, modelId)
        if (split.linkValuesOmitted) return HOLDING_DETAILS_UNREAD
        return { prints: fingerprintSplitModel(split), defaultBoundaryId: split.structure?.defaultBoundary?.id ?? null, classes: classIdsOf(split) }
      } catch {
        return null
      }
    },
    async liveAttributes(elementId, classId) {
      try {
        const flat = (await new DtClass(client).getAttributesFromClassRelationship({ componentId: elementId, classId })) as unknown
        return flat && typeof flat === 'object' && !Array.isArray(flat) ? (flat as Record<string, unknown>) : null
      } catch {
        return null
      }
    },
    async folder(choice, split) {
      const checked = await checkFolderChoice(client, choice)
      if ('refusal' in checked) return checked
      const made = await materialiseFolder(client, checked, split)
      return 'refusal' in made ? made : { id: made.use.id }
    },
    async importModel(split, folderId) {
      try {
        const r = await new DtImportSplit(client).importSplitModel(split, { ...(folderId ? { folderId } : {}), controlResolution: 'strict' })
        const id = (r.model as { id?: unknown } | undefined)?.id
        const failedSteps = [...new Set((r.errors ?? []).map((e: { step?: unknown }) => String(e.step)).filter((s: string) => /^[A-Za-z0-9_]{1,64}$/.test(s)))].slice(0, 20)
        const before = refusedBeforeWrite(r as { success?: unknown; model?: unknown; errors?: unknown })
        const idMapping = mappingOf((r as { idMapping?: unknown }).idMapping)
        return {
          ...(idMapping.size ? { idMapping } : {}),
          success: r.success === true && typeof id === 'string',
          ...(typeof id === 'string' && PLATFORM_ID.test(id) ? { modelId: id } : {}),
          ...(failedSteps.length ? { failedSteps } : {}),
          ...(before ? { refusedBeforeWrite: before } : {}),
        }
      } catch {
        return { success: false, failedSteps: ['import_split'] }
      }
    },
    async update(modelId, split, opts) {
      try {
        const r = await new DtUpdateSplit(client).updateFromSplitModel(modelId, split, {
          deleteOrphaned: true,
          controlResolution: 'strict',
          ...(opts?.unchangedAnswers?.size ? { unchangedAnswers: opts.unchangedAnswers } : {}),
        })
        return {
          success: r.success,
          idMapping: mappingOf(r.idMapping),
          ...(r.unresolvedClasses?.length ? { unresolvedClasses: r.unresolvedClasses } : {}),
          ...(r.unresolvedControls?.length ? { unresolvedControls: r.unresolvedControls } : {}),
        }
      } catch {
        return { success: false }
      }
    },
  }
}
