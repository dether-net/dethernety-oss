import { describe, it, expect } from 'vitest'
import { splitModelToZip, zipToSplitModel } from '../modelZipUtils'
import { zipSync, strToU8 } from 'fflate'

// Minimal valid SplitModel for testing
const minimalModel = {
  manifest: {
    schemaVersion: '2.0.0',
    format: 'split',
    model: { id: 'model-1', name: 'Test', defaultBoundaryId: 'b-1' },
  },
  structure: {
    defaultBoundary: {
      id: 'b-1',
      name: 'Root',
      components: [{ id: 'c-1', name: 'App', type: 'PROCESS', positionX: 0, positionY: 0 }],
      boundaries: [],
    },
  },
  dataFlows: [{ id: 'df-1', name: 'Flow 1', source: { id: 'c-1' }, target: { id: 'c-1' } }],
  dataItems: [{ id: 'di-1', name: 'User Data' }],
  attributes: {
    boundaries: {},
    components: {
      'c-1': {
        elementId: 'c-1',
        elementType: 'component',
        classData: { id: 'cls-1', name: 'Process' },
        attributes: { description: 'Main app' },
      },
    },
    dataFlows: {},
    dataItems: {},
  },
} as any

describe('modelZipUtils', () => {
  describe('round-trip', () => {
    it('should serialize and deserialize a model without data loss', () => {
      const zip = splitModelToZip(minimalModel)
      expect(zip).toBeInstanceOf(Uint8Array)
      expect(zip.length).toBeGreaterThan(0)

      const restored = zipToSplitModel(zip)
      expect(restored.manifest).toEqual(minimalModel.manifest)
      expect(restored.structure).toEqual(minimalModel.structure)
      expect(restored.dataFlows).toEqual(minimalModel.dataFlows)
      expect(restored.dataItems).toEqual(minimalModel.dataItems)
      expect(restored.attributes.components?.['c-1']).toEqual(
        minimalModel.attributes.components?.['c-1'],
      )
    })
  })

  describe('splitModelToZip', () => {
    it('should produce valid ZIP data (magic bytes PK)', () => {
      const zip = splitModelToZip(minimalModel)
      expect(zip[0]).toBe(0x50) // P
      expect(zip[1]).toBe(0x4b) // K
    })
  })

  describe('zipToSplitModel', () => {
    it('should throw for missing required files', () => {
      const incompleteZip = zipSync({
        'manifest.json': strToU8('{}'),
        // missing structure.json, dataflows.json, data-items.json
      })

      expect(() => zipToSplitModel(incompleteZip)).toThrow('Missing required file')
    })

    // A model folder as the Dethereal plugin writes it, compressed by hand.
    const pluginFolder = (over: Record<string, string> = {}, folder = '') => {
      const files: Record<string, string> = {
        'manifest.json': JSON.stringify(minimalModel.manifest),
        'structure.json': JSON.stringify(minimalModel.structure),
        'dataflows.json': JSON.stringify({ dataFlows: minimalModel.dataFlows }),
        'data-items.json': JSON.stringify({ dataItems: minimalModel.dataItems }),
        'attributes/components/c-1.json': JSON.stringify(minimalModel.attributes.components['c-1']),
        '.dethereal/state.json': '{}',
        ...over,
      }
      return Object.fromEntries(Object.entries(files).map(([name, text]) => [folder + name, strToU8(text)]))
    }

    it('reads the lists of a model folder the Dethereal plugin wrote', () => {
      expect(zipToSplitModel(zipSync(pluginFolder()))).toEqual(minimalModel)
    })

    it('reads a compressed folder, with the extra files macOS adds', () => {
      const zip = zipSync({
        ...pluginFolder({}, 'my shop/'),
        '__MACOSX/my shop/._manifest.json': strToU8('not json'),
        '__MACOSX/._my shop': strToU8('not json'),
        'my shop/attributes/components/._c-1.json': strToU8('not json'),
      })
      expect(zipToSplitModel(zip)).toEqual(minimalModel)
    })

    it('takes the scope from where the plugin keeps it, without the plugin\'s own keys', () => {
      const scope = { depth: 'deep', compliance_drivers: ['PCI DSS'], exclusions: ['Payroll'] }
      const saved = JSON.stringify({ ...scope, crown_jewels: ['c-1'] })
      const zip = zipSync(pluginFolder({ '.dethereal/scope.json': saved }, 'shop/'))
      expect(zipToSplitModel(zip).manifest.model.scope).toEqual(scope)
    })

    it('keeps the scope of an exported model', () => {
      const model = { ...minimalModel.manifest.model, scope: { depth: 'deep' } }
      const zip = splitModelToZip({ ...minimalModel, manifest: { ...minimalModel.manifest, model } })
      expect(zipToSplitModel(zip).manifest.model.scope).toEqual({ depth: 'deep' })
    })

    it('refuses an attribute file in the older format, whose values it would lose', () => {
      const old = JSON.stringify({ componentId: 'c-1', name: 'App', authentication: 'none' })
      const zip = zipSync(pluginFolder({ 'attributes/components/c-1.json': old }))
      expect(() => zipToSplitModel(zip)).toThrow('attributes/components/c-1.json is in an older format')
    })

    it('reads an archive with Windows path separators', () => {
      const files = Object.entries(pluginFolder({}, 'shop/')).map(([name, data]) => [name.replaceAll('/', '\\'), data])
      expect(zipToSplitModel(zipSync(Object.fromEntries(files)))).toEqual(minimalModel)
    })

    it('counts a stored file by its size in the archive, not by the size it declares', () => {
      const name = 'manifest.json'
      const zip = zipSync({ [name]: strToU8(' '.repeat(5000)) }, { level: 0 })
      // The central directory entry: 46 bytes, then the name. Its declared size is at byte 24.
      const entry = zip.length - 22 - name.length - 46
      const view = new DataView(zip.buffer, zip.byteOffset)
      expect(view.getUint32(entry + 24, true)).toBe(5000)
      view.setUint32(entry + 24, 0, true)
      const limits = { maxCompressedBytes: 1e9, maxEntries: 10, maxEntryBytes: 10, maxTotalBytes: 10 }
      expect(() => zipToSplitModel(zip, limits)).toThrow(/is too large/)
    })

    it('refuses a ZIP with two model folders', () => {
      const zip = zipSync({ ...pluginFolder({}, 'one/'), ...pluginFolder({}, 'two/') })
      expect(() => zipToSplitModel(zip)).toThrow('more than one model')
    })

    it('counts the files of a compressed folder against the size limit', () => {
      const limits = { maxCompressedBytes: 1e9, maxEntries: 1e6, maxEntryBytes: 1e9, maxTotalBytes: 1 }
      expect(() => zipToSplitModel(zipSync(pluginFolder({}, 'shop/')), limits)).toThrow(/total uncompressed size/)
    })

    it.each([
      ['dataflows.json', '{"flows": []}', 'dataflows.json does not hold a list of data flows.'],
      ['data-items.json', '{}', 'data-items.json does not hold a list of data items.'],
      ['manifest.json', 'null', 'manifest.json is empty.'],
      ['dataflows.json', '[{', 'dataflows.json is not valid JSON.'],
      ['attributes/components/c-1.json', '{', 'attributes/components/c-1.json is not valid JSON.'],
    ])('names the file that is wrong: %s with %s', (name, text, message) => {
      expect(() => zipToSplitModel(zipSync(pluginFolder({ [name]: text })))).toThrow(message)
    })

    it('does not pollute Object.prototype from a compressed folder', () => {
      const zip = zipSync(pluginFolder({ 'attributes/components/__proto__.json': '{"polluted":true}' }, 'shop/'))
      expect(Object.keys(zipToSplitModel(zip).attributes.components!)).toEqual(['c-1'])
      expect('polluted' in {}).toBe(false)
    })
  })

  describe('empty attributes', () => {
    it('should handle model with no attributes', () => {
      const emptyAttrsModel = {
        ...minimalModel,
        attributes: {
          boundaries: {},
          components: {},
          dataFlows: {},
          dataItems: {},
        },
      }

      const zip = splitModelToZip(emptyAttrsModel)
      const restored = zipToSplitModel(zip)
      expect(restored.attributes).toEqual({
        boundaries: {},
        components: {},
        dataFlows: {},
        dataItems: {},
      })
    })
  })

  describe('decompression limits (zip-bomb defence)', () => {
    // Generous base so a single overridden field is what trips each cap.
    const BIG = {
      maxCompressedBytes: 1_000_000_000,
      maxEntries: 1_000_000,
      maxEntryBytes: 1_000_000_000,
      maxTotalBytes: 1_000_000_000,
    }

    it('rejects an archive with too many entries before inflating', () => {
      const manyEntries = zipSync({
        'a.json': strToU8('{}'),
        'b.json': strToU8('{}'),
        'c.json': strToU8('{}'),
      })
      expect(() => zipToSplitModel(manyEntries, { ...BIG, maxEntries: 2 })).toThrow(/too many files/)
    })

    it('rejects when total uncompressed size exceeds the budget', () => {
      const zip = splitModelToZip(minimalModel)
      expect(() => zipToSplitModel(zip, { ...BIG, maxTotalBytes: 1 })).toThrow(/total uncompressed size/)
    })

    it('rejects an entry larger than the per-file budget', () => {
      const zip = splitModelToZip(minimalModel)
      expect(() => zipToSplitModel(zip, { ...BIG, maxEntryBytes: 1 })).toThrow(/is too large/)
    })

    it('rejects a raw archive larger than the compressed budget', () => {
      const zip = splitModelToZip(minimalModel)
      expect(() => zipToSplitModel(zip, { ...BIG, maxCompressedBytes: 1 })).toThrow(/too large to import/)
    })

    it('still imports a legitimate archive under the limits', () => {
      const zip = splitModelToZip(minimalModel)
      const restored = zipToSplitModel(zip, BIG)
      expect(restored.attributes.components?.['c-1']).toEqual(minimalModel.attributes.components['c-1'])
    })
  })

  describe('prototype-pollution guard', () => {
    it('does not pollute Object.prototype via a __proto__ attribute entry', () => {
      const malicious = zipSync({
        'manifest.json': strToU8(JSON.stringify(minimalModel.manifest)),
        'structure.json': strToU8(JSON.stringify(minimalModel.structure)),
        'dataflows.json': strToU8(JSON.stringify(minimalModel.dataFlows)),
        'data-items.json': strToU8(JSON.stringify(minimalModel.dataItems)),
        'attributes/components/__proto__.json': strToU8('{"polluted":true}'),
      })

      const restored = zipToSplitModel(malicious)

      // The dangerous element key is skipped, and nothing leaks onto the prototype chain.
      expect(restored.attributes.components).toEqual({})
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
      expect('polluted' in {}).toBe(false)
    })
  })
})
