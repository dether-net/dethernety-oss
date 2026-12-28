import { zipSync, unzipSync, strToU8, strFromU8, type UnzipFileInfo } from 'fflate'
import type { SplitModel, ConsolidatedAttributesFile } from '@dethernety/dt-core'

const FILE_NAMES = {
  manifest: 'manifest.json',
  structure: 'structure.json',
  dataFlows: 'dataflows.json',
  dataItems: 'data-items.json',
} as const

const ATTRIBUTE_DIRS = {
  boundaries: 'attributes/boundaries',
  components: 'attributes/components',
  dataFlows: 'attributes/dataFlows',
  dataItems: 'attributes/dataItems',
} as const

// The Dethereal plugin keeps the model's scope here, not in the manifest. Its other keys are the plugin's own.
const PLUGIN_SCOPE_FILE = '.dethereal/scope.json'
const SCOPE_KEYS = ['depth', 'modeling_intent', 'compliance_drivers', 'exclusions', 'trust_assumptions'] as const

// The id field of the plugin's older attribute files, which hold their values beside it, not under `attributes`.
const OLD_FORMAT_IDS = ['componentId', 'boundaryId', 'flowId', 'dataItemId']

/**
 * Conservative decompression limits for model import. Legitimate exported models are
 * KB–MB in size; these ceilings only reject pathological archives (zip bombs, entry
 * floods, over-large files) before they can OOM/DoS the importing browser tab. Tunable.
 */
export interface ZipImportLimits {
  maxCompressedBytes: number // raw archive byte length
  maxEntries: number // number of entries in the archive
  maxEntryBytes: number // per-file uncompressed size
  maxTotalBytes: number // sum of extracted uncompressed bytes
}

const DEFAULT_ZIP_LIMITS: ZipImportLimits = {
  maxCompressedBytes: 100 * 1024 * 1024,
  maxEntries: 10_000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
}

// The exact set of entries zipToSplitModel consumes — unrecognised entries are never inflated.
const KNOWN_FILES = new Set<string>([...Object.values(FILE_NAMES), 'attributes.json', PLUGIN_SCOPE_FILE])
const ATTR_PREFIXES = Object.values(ATTRIBUTE_DIRS).map(dir => `${dir}/`)
// macOS can put a `._<name>` file beside each file it compresses; those hold no model data.
const isKnownEntry = (name: string): boolean =>
  KNOWN_FILES.has(name) ||
  ATTR_PREFIXES.some(prefix => name.startsWith(prefix) && !name.startsWith(`${prefix}._`) && name.endsWith('.json'))

// A compressed model folder has its files one level down, under the folder's name.
const withoutTopFolder = (name: string): string => name.slice(name.indexOf('/') + 1)

// Some Windows tools write `\` between folders.
const withSlashes = (name: string): string => name.replaceAll('\\', '/')

/** The model's files by their name in the model folder, whether the archive holds the files or the folder. */
function modelFiles(unzipped: Record<string, Uint8Array>): Record<string, Uint8Array> {
  const archive = Object.fromEntries(Object.entries(unzipped).map(([name, data]) => [withSlashes(name), data]))
  if (archive[FILE_NAMES.manifest]) return archive
  const manifests = Object.keys(archive).filter(name => withoutTopFolder(name) === FILE_NAMES.manifest)
  if (manifests.length > 1) {
    throw new Error('The ZIP holds more than one model. Import them one at a time.')
  }
  if (manifests.length === 0) return archive
  const folder = manifests[0].slice(0, -FILE_NAMES.manifest.length)
  return Object.fromEntries(
    Object.entries(archive)
      .filter(([name]) => name.startsWith(folder))
      .map(([name, data]) => [name.slice(folder.length), data]),
  )
}

// Keys that would mutate the prototype chain if used as a bracket-assignment target.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export function splitModelToZip(splitModel: SplitModel): Uint8Array {
  const files: Record<string, Uint8Array> = {
    [FILE_NAMES.manifest]: strToU8(JSON.stringify(splitModel.manifest, null, 2)),
    [FILE_NAMES.structure]: strToU8(JSON.stringify(splitModel.structure, null, 2)),
    [FILE_NAMES.dataFlows]: strToU8(JSON.stringify(splitModel.dataFlows, null, 2)),
    [FILE_NAMES.dataItems]: strToU8(JSON.stringify(splitModel.dataItems, null, 2)),
  }

  for (const [type, dir] of Object.entries(ATTRIBUTE_DIRS)) {
    const group = splitModel.attributes[type as keyof ConsolidatedAttributesFile]
    if (group) {
      for (const [elementId, attrs] of Object.entries(group)) {
        files[`${dir}/${elementId}.json`] = strToU8(JSON.stringify(attrs, null, 2))
      }
    }
  }

  return zipSync(files)
}

export function zipToSplitModel(zipData: Uint8Array, limits: ZipImportLimits = DEFAULT_ZIP_LIMITS): SplitModel {
  if (zipData.byteLength > limits.maxCompressedBytes) {
    throw new Error('Model archive rejected: the file is too large to import.')
  }

  // Enforce decompression limits BEFORE inflation. fflate calls this filter per entry with the
  // declared uncompressed size and pre-allocates each entry's output buffer to that size, so
  // validating originalSize up front bounds actual memory even against a spoofed header.
  // Throwing aborts the whole unzipSync; returning false skips (never inflates) that entry.
  let entryCount = 0
  let totalBytes = 0
  const archive = unzipSync(zipData, {
    filter: (file: UnzipFileInfo): boolean => {
      entryCount++
      if (entryCount > limits.maxEntries) {
        throw new Error(`Model archive rejected: too many files (limit ${limits.maxEntries}).`)
      }
      // An entry stored without compression is copied by its size in the archive, whatever size it declares.
      const size = Math.max(file.size, file.originalSize)
      if (size > limits.maxEntryBytes) {
        throw new Error(`Model archive rejected: "${file.name}" is too large.`)
      }
      // never inflate unrecognised entries
      const name = withSlashes(file.name)
      if (!isKnownEntry(name) && !isKnownEntry(withoutTopFolder(name))) return false
      totalBytes += size
      if (totalBytes > limits.maxTotalBytes) {
        throw new Error('Model archive rejected: total uncompressed size exceeds the limit.')
      }
      return true
    },
  })
  const files = modelFiles(archive)

  const readJson = (name: string): any => {
    const data = files[name]
    if (!data) {
      throw new Error(`Missing required file in ZIP: ${name}`)
    }
    let parsed: any
    try {
      parsed = JSON.parse(strFromU8(data))
    } catch {
      throw new Error(`${name} is not valid JSON.`)
    }
    if (parsed === null) throw new Error(`${name} is empty.`)
    return parsed
  }

  // The app writes a plain list, the Dethereal plugin the same list under a key.
  const readList = (name: string, key: 'dataFlows' | 'dataItems'): any[] => {
    const parsed = readJson(name)
    const list = Array.isArray(parsed) ? parsed : parsed[key]
    if (!Array.isArray(list)) {
      throw new Error(`${name} does not hold a list of ${key === 'dataFlows' ? 'data flows' : 'data items'}.`)
    }
    return list
  }

  const attributes: ConsolidatedAttributesFile = {
    boundaries: {},
    components: {},
    dataFlows: {},
    dataItems: {},
  }

  // Check for consolidated attributes.json (backward compat)
  if (files['attributes.json']) {
    const consolidated = readJson('attributes.json')
    // Copy only the known top-level keys — a blind Object.assign would let a `__proto__`
    // key in the parsed JSON mutate the prototype chain via [[Set]].
    for (const type of Object.keys(ATTRIBUTE_DIRS) as (keyof ConsolidatedAttributesFile)[]) {
      if (consolidated[type]) attributes[type] = consolidated[type]
    }
  } else {
    // Read per-element attribute files from attributes/{type}/{elementId}.json
    for (const [type, dir] of Object.entries(ATTRIBUTE_DIRS)) {
      const prefix = `${dir}/`
      for (const path of Object.keys(files)) {
        if (path.startsWith(prefix) && path.endsWith('.json')) {
          const elementId = path.slice(prefix.length, -5)
          // elementId is attacker-controlled (derived from the entry path); skip keys that
          // would pollute the prototype chain when used as a bracket-assignment target.
          if (UNSAFE_KEYS.has(elementId)) continue
          const element = readJson(path)
          if (!element.attributes && OLD_FORMAT_IDS.some(id => element[id] !== undefined)) {
            throw new Error(`${path} is in an older format that only the Dethereal plugin can read. Push the model with the plugin instead.`)
          }
          attributes[type as keyof ConsolidatedAttributesFile]![elementId] = element
        }
      }
    }
  }

  const manifest = readJson(FILE_NAMES.manifest)
  if (files[PLUGIN_SCOPE_FILE] && manifest.model) {
    const saved = readJson(PLUGIN_SCOPE_FILE)
    const present = SCOPE_KEYS.filter(key => saved[key] !== undefined)
    if (present.length > 0) manifest.model.scope = Object.fromEntries(present.map(key => [key, saved[key]]))
  }

  return {
    manifest,
    structure: readJson(FILE_NAMES.structure),
    dataFlows: readList(FILE_NAMES.dataFlows, 'dataFlows'),
    dataItems: readList(FILE_NAMES.dataItems, 'dataItems'),
    attributes,
  }
}
