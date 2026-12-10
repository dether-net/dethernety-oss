/**
 * The change set's first step, with no lock held: the ops' shapes and bounds, the folder, a dry run of the whole set
 * against the files and the record as they stand (so a set that would be refused is refused before any lookup or any
 * write), the class lookups for its `class.set` ops (each class it can't have refuses here), and last, in a new
 * folder, its manifest. Nothing here writes a model file but that manifest; the class lookups may fill the gitignored
 * class cache, as the stubs tool does today. What only the stubs can tell (a stub that fails, the exact file count) is
 * checked again in the stage.
 */
import type { ApolloClient } from '@apollo/client'
import path from 'node:path'
import { ModelTreeError, validatePathConfinement } from '../../utils/path-confinement.js'
import { readChecked, StateFileError } from '../../utils/state-store.js'
import { readRecordFile } from '../record/transaction.js'
import { emptyRecord, type InterviewRecord } from '../record/schema.js'
import { stubTemplates as cStubTemplates } from '../../tools/generate-attribute-stubs.tool.js'
import { GITIGNORE_REFUSED_WARNING } from '../../utils/settlement-writers.js'
import { applyChanges, classDataOf, CORE_RELS, lookupKey, MAX_CLASSES, MODEL_FILE_MAX, SCOPE_REL, SMALL_FILE_MAX, type TemplateResult } from './apply.js'
import { checkFolder, createManifest, FolderRefused } from './first-write.js'
import { ChangeRefused, parseOps, type ChangeSetRefusal, type Op, type OpError } from './ops.js'

/** The class lookups and their templates (C's library entry): bounded by the deadline, the cache as the fallback. */
export type StubTemplatesFn = typeof cStubTemplates

/** Time kept back for the lock and the commit after the lookups. */
export const LOCK_AND_COMMIT_MS = 10_000

export interface Prepared {
  /** The confined folder. */
  dir: string
  ops: Op[]
  templates: Map<string, TemplateResult>
  /** Set when this set created the folder's manifest (not when another first set did). */
  createdManifest: boolean
  /** The lookups' warnings (a cache entry not written, a guide cleaned). */
  warnings: string[]
}

export type ChangeOutcome<T> = { ok: true; value: T } | { ok: false; code: string; errors: OpError[] }

const refusal = (code: ChangeSetRefusal, errors: OpError[]): { ok: false; code: string; errors: OpError[] } => ({ ok: false, code, errors })
const one = (code: ChangeSetRefusal, message: string) => refusal(code, [{ index: null, code, message }])

/** The core files as they stand, read without the lock (the stage reads them again under it). */
async function readCore(dir: string): Promise<Map<string, Buffer | null>> {
  const files = new Map<string, Buffer | null>()
  for (const rel of CORE_RELS) files.set(rel, await readChecked(path.join(dir, rel), rel, rel === SCOPE_REL ? SMALL_FILE_MAX : MODEL_FILE_MAX))
  return files
}

/** The record as it stands, for the dry run's checks; an unreadable one is checked against an empty record here. */
async function readRecord(dir: string): Promise<InterviewRecord> {
  return (await readRecordFile(dir).catch(() => null)) ?? emptyRecord()
}

/** Run the apply as a dry run; a refusal comes back as such. */
function dryRun(...args: Parameters<typeof applyChanges>) {
  try {
    return { ok: true as const, result: applyChanges(...args) }
  } catch (err) {
    if (err instanceof ChangeRefused) return refusal(err.errors[0]?.code ?? 'op_invalid', err.errors)
    throw err
  }
}

export async function prepareChanges(
  input: { client: ApolloClient | null; dir: string; changes: unknown; deadline: number },
  deps: { stubTemplates?: StubTemplatesFn; now?: () => number } = {},
): Promise<ChangeOutcome<Prepared>> {
  const now = deps.now ?? Date.now
  const lookUp = deps.stubTemplates ?? cStubTemplates
  let ops: Op[]
  try {
    ops = parseOps(input.changes)
  } catch (err) {
    if (err instanceof ChangeRefused) return refusal(err.errors[0]?.code ?? 'op_invalid', err.errors)
    throw err
  }
  let dir: string
  try {
    dir = await validatePathConfinement(input.dir)
  } catch {
    return one('outside_project', 'the model folder is outside the project')
  }
  try {
    const folder = await checkFolder(dir)
    // A new folder's set must name the model before anything else is looked at. (A named set whose class lookups then
    // refuse may still leave `.dethereal/` caches behind; the folder stays usable for a model.)
    const named = ops.find((o): o is Extract<Op, { op: 'manifest.set' }> => o.op === 'manifest.set' && o.name !== undefined)
    if (folder.kind === 'new' && !named?.name) return one('manifest_required', 'a new model folder needs a manifest.set with a name first')

    const files = await readCore(dir)
    const record = await readRecord(dir)
    const dry = dryRun({ ops, files, record, templates: null, stubFiles: null })
    if (!dry.ok) return dry
    const lookups = dry.result.lookups
    if (lookups.length > MAX_CLASSES) return one('too_many_classes', `at most ${MAX_CLASSES} classes in one turn`)

    const templates = new Map<string, TemplateResult>()
    const warnings: string[] = []
    if (lookups.length > 0) {
      if (!input.client) return one('not_signed_in', 'setting a class needs the platform: sign in first, or send the set without its class.set ops')
      const answer = await lookUp(input.client, dir, lookups.map(({ classId, classType }) => ({ classId, classType })), { deadline: input.deadline - LOCK_AND_COMMIT_MS })
      // As codes only. A new folder has no manifest yet, so the cache step can't write its .gitignore; the commit does.
      for (const w of answer.warnings) {
        if (w === GITIGNORE_REFUSED_WARNING) {
          if (folder.kind !== 'new') warnings.push('stub_gitignore_not_written')
        } else warnings.push(/was not updated/.test(w) ? 'stub_cache_not_written' : 'stub_lookup_warning')
      }
      if (now() > input.deadline - LOCK_AND_COMMIT_MS / 2) return one('deadline', 'the class lookups took too long; send the same turn again')
      // C's answer is by class id, the first type asked winning: a class asked as another type than this lookup's
      // was set on elements of two kinds.
      const errors: OpError[] = []
      for (const l of lookups) {
        const cls = answer.templates.get(l.classId)
        const asked = answer.classTypes.get(l.classId)
        // Only a class whose own id is the one asked for: a cached entry could name another.
        const usable = cls && typeof cls.id === 'string' && cls.id === l.classId
        if (usable && asked === l.classType) {
          templates.set(lookupKey(l.classType, l.classId), { classData: classDataOf(l.classId, cls), template: cls })
          continue
        }
        const why = usable ? 'is set on elements of two kinds in this set' : `is not on the platform, or it didn't answer, and no ${l.classType} class of that id is cached`
        for (const index of l.indexes) if (errors.length < 20) errors.push({ index, code: 'class_unresolvable', message: `class ${l.classId} ${why}` })
      }
      // Every class that can't be had refuses here, before any manifest.
      if (errors.length > 0) return refusal('class_unresolvable', errors)
    }

    let createdManifest = false
    if (folder.kind === 'new') createdManifest = await createManifest(dir, named!.name!, named!.description ?? '')
    return { ok: true, value: { dir, ops, templates, createdManifest, warnings: [...new Set(warnings)] } }
  } catch (err) {
    if (err instanceof FolderRefused) return one(err.code, err.message)
    if (err instanceof StateFileError) return one(err.code === 'too_large' ? 'file_too_large' : 'file_unreadable', `${err.file} can't be read (${err.code})`)
    if (err instanceof ModelTreeError) return one('file_unreadable', `${err.message}`)
    throw err
  }
}
