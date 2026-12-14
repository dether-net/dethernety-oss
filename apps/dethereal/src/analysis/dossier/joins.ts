/**
 * What the dossier adds from a linked local copy of the model: the scope's crown-jewel reason, and the files discovery
 * read for the element, as locators.
 *
 * A locator passes the citation rules before it is returned: the citation grammar, no secret file, nothing absolute
 * or climbing out of the project, nothing discovery listed as a secret file it did not read, and only a file
 * discovery read. One that fails is dropped and counted, never shown. A missing or unreadable file joins nothing.
 */

import { readRepoJson } from '../../utils/state-store.js'
import { entryPath, readRegistry, resolveModelDir } from '../../utils/model-registry.js'
import { platformModelOf } from '../../triage/model.js'
import { citationProblem, discoveredSources } from '../../review-module/citations.js'
import type { DossierKind } from './facts.js'

const SCOPE_FILE = '.dethereal/scope.json'
const DISCOVERY_FILE = '.dethereal/discovery.json'
const DISCOVERY_MAX_BYTES = 32 * 1024 * 1024

/** The kind discovery writes for each element kind. */
const DISCOVERY_TYPE: Record<DossierKind, string> = { component: 'component', boundary: 'boundary', flow: 'dataFlow', data_item: 'dataItem' }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The local copies the project's registry links to a model of this platform, in its order. */
export async function linkedCopies(root: string): Promise<Array<{ dir: string; modelId: string }>> {
  const registry = await readRegistry(root)
  if (registry.registry !== 'present') return []
  const out: Array<{ dir: string; modelId: string }> = []
  for (const entry of registry.entries) {
    const rel = entryPath(entry)
    if (!rel) continue
    try {
      const dir = await resolveModelDir(root, rel)
      out.push({ dir, modelId: await platformModelOf(dir) })
    } catch {
      // An entry that can't be read, or that names no model of this platform, links nothing.
    }
  }
  return out
}

/** The local copy of platform model `modelId` the project's registry links, or null. */
export async function localCopyOf(modelId: string, root: string): Promise<string | null> {
  return (await linkedCopies(root)).find((c) => c.modelId === modelId)?.dir ?? null
}

/** The crown jewels the scope maps to `elementId`, as the scope words them, in its order. */
export function jewelReasons(scope: unknown, elementId: string): string[] {
  const map = isObject(scope) ? scope.crown_jewel_elements : undefined
  if (!isObject(map)) return []
  return Object.entries(map).filter(([, ids]) => Array.isArray(ids) && ids.includes(elementId)).map(([jewel]) => jewel)
}

/** Discovery's entry for an element: the same kind, and its name, exact first, then ignoring case. */
export function discoveryEntryFor(discovery: unknown, kind: DossierKind, name: string): Record<string, unknown> | null {
  const elements = isObject(discovery) && Array.isArray(discovery.elements) ? discovery.elements.filter(isObject) : []
  const ofKind = elements.filter((e) => e.suggestedType === DISCOVERY_TYPE[kind] && typeof e.suggestedName === 'string')
  return ofKind.find((e) => e.suggestedName === name) ?? ofKind.find((e) => (e.suggestedName as string).toLowerCase() === name.toLowerCase()) ?? null
}

/** The files discovery listed as secret files and did not read. */
export function unreadSecretFiles(discovery: unknown): Set<string> {
  const listed = isObject(discovery) && Array.isArray(discovery.unreadSecretFiles) ? discovery.unreadSecretFiles : []
  return new Set(listed.filter(isObject).map((s) => s.file).filter((f): f is string => typeof f === 'string').map(plain))
}

const plain = (file: string): string => file.replace(/^(\.\/)+/, '')

/** An entry's sources as locators (`file:line`, or the file alone), each through the citation rules. */
export function sourceLocators(entry: unknown, discovered: ReadonlySet<string>, unread: ReadonlySet<string>): { locators: string[]; left_out: number } {
  const sources = isObject(entry) && Array.isArray(entry.sources) ? entry.sources.filter(isObject) : []
  const locators: string[] = []
  let leftOut = 0
  for (const s of sources) {
    if (typeof s.file !== 'string' || !s.file) continue
    const file = plain(s.file)
    const line = Number.isInteger(s.line) && (s.line as number) > 0 ? (s.line as number) : null
    const ok = citationProblem(`source:${file}:${line ?? 1}`) === null && !unread.has(file) && discovered.has(file)
    if (!ok) {
      leftOut++
      continue
    }
    const locator = line === null ? file : `${file}:${line}`
    if (!locators.includes(locator)) locators.push(locator)
  }
  return { locators, left_out: leftOut }
}

export interface LocalJoin {
  jewel_reasons: string[]
  locators: string[]
  locators_left_out: number
}

async function readLocal(dir: string, rel: string, maxBytes?: number): Promise<unknown> {
  try {
    return await readRepoJson(dir, rel, { baseDir: dir, ...(maxBytes ? { maxBytes } : {}) })
  } catch {
    return null
  }
}

/** The join for one element of the local copy in `dir` (already confined). */
export async function localJoin(dir: string, element: { id: string; kind: DossierKind; name: string }): Promise<LocalJoin> {
  const scope = await readLocal(dir, SCOPE_FILE)
  const discovery = await readLocal(dir, DISCOVERY_FILE, DISCOVERY_MAX_BYTES)
  const entry = discoveryEntryFor(discovery, element.kind, element.name)
  const { locators, left_out } = entry ? sourceLocators(entry, discoveredSources(discovery), unreadSecretFiles(discovery)) : { locators: [], left_out: 0 }
  return { jewel_reasons: jewelReasons(scope, element.id), locators, locators_left_out: left_out }
}
