/**
 * Contributed fields in a run's class cache. With a module installed that contributes fields to other modules' classes,
 * the platform serves them (`dtx_<prefix>_…`) on every class type they are offered on, and on every class it removes
 * what the class itself declares or binds under that prefix. The drift check reads a template without them; anything
 * else the cache changes is still drift.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { classCacheDrift, readModuleClasses, type ModuleClass } from '../score/model-gates.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MODULES = path.resolve(__dirname, '../../../../../modules')
const MODULE_DIRS = [
  path.join(MODULES, 'dethernety-general/data/dethernety-general'),
  path.join(MODULES, 'dethernety-hidden-edges/data/dethernety-hidden-edges'),
]
// The platform's own serving code, read from its source, as the platform runs it: the module's answer with its
// operation fields, then the contributions merged by the template resolver.
const DT_MODULE = path.resolve(__dirname, '../../../../../packages/dt-module/src')
const classes = readModuleClasses(MODULE_DIRS)

type Merge = (template: unknown, classType: string | undefined, contributions?: readonly unknown[]) => any
let platform: { withOperationFields: Merge; withContributedFields: Merge }
beforeAll(async () => {
  const operation = await import(pathToFileURL(path.join(DT_MODULE, 'operation-fields.ts')).href)
  const contributed = await import(pathToFileURL(path.join(DT_MODULE, 'contributed-fields.ts')).href)
  platform = { withOperationFields: operation.withOperationFields, withContributedFields: contributed.withContributedFields }
})

/** Two contributing modules: one on every class type it may offer fields on, one on flows only, listed out of order. */
const CONTRIBUTIONS = [
  {
    prefix: 'other',
    contributions: [
      {
        classTypes: ['dataFlow'],
        properties: { dtx_other_note: { type: 'string', title: 'Note' } },
        category: { type: 'Category', label: 'Other', elements: [{ type: 'Control', scope: '#/properties/dtx_other_note' }] },
      },
    ],
  },
  {
    prefix: 'example',
    contributions: [
      {
        classTypes: ['component', 'dataFlow', 'securityBoundary', 'control', 'data'],
        properties: {
          dtx_example_level: { type: 'string', title: 'Level', enum: ['low', 'high'] },
          dtx_example_algorithms: { type: 'array', title: 'Algorithms', items: { type: 'string' } },
        },
        category: {
          type: 'Category',
          label: 'Example',
          elements: [
            {
              type: 'VerticalLayout',
              elements: [
                { type: 'Control', scope: '#/properties/dtx_example_level' },
                { type: 'Control', scope: '#/properties/dtx_example_algorithms' },
              ],
            },
          ],
        },
      },
    ],
  },
]

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
/** A module template under the platform's name for its UI schema. */
const platformNamed = (template: any) => {
  const t = clone(template)
  if (!('uiSchema' in t)) return t
  const { uiSchema, ...rest } = t
  return { ...rest, uischema: uiSchema }
}
/** The class type the template resolver merges with: an issue class is served with none. */
const servedType = (classType: string) => (classType === 'issue' ? undefined : classType)
/** A template as the platform serves it, with the given contributions installed. */
const served = (cls: ModuleClass, contributions: readonly unknown[] = CONTRIBUTIONS) =>
  platform.withContributedFields(platform.withOperationFields(platformNamed(cls.template), cls.classType), servedType(cls.classType), contributions)
/** A class type as the run's cache spells it. */
const cacheType = (classType: string) => ({ securityBoundary: 'boundary', dataFlow: 'dataflow' } as Record<string, string>)[classType] ?? classType
const contributedKeys = (t: any): string[] => Object.keys(t?.schema?.properties ?? {}).filter((k) => k.startsWith('dtx_'))
const ofType = (classType: string) => [...classes.values()].find((c) => c.classType === classType)!

let tmp: string
let cacheDir: string
beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dethereal-contributed-')))
  cacheDir = path.join(tmp, '.dethereal', 'class-cache')
  fs.mkdirSync(cacheDir, { recursive: true })
})
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

const cache = (cls: ModuleClass, template: unknown, componentType = cls.type, id = cls.id) =>
  fs.writeFileSync(path.join(cacheDir, `${id}.json`), JSON.stringify({ classId: id, className: cls.name, classType: cacheType(cls.classType), componentType, template }))
const resetCache = () => {
  fs.rmSync(cacheDir, { recursive: true, force: true })
  fs.mkdirSync(cacheDir, { recursive: true })
}

describe('class cache drift with contributed fields', () => {
  it('reads every class the platform serves with contributed fields as the module\'s, on every class type', () => {
    expect(new Set([...classes.values()].map((c) => c.classType))).toEqual(
      new Set(['component', 'securityBoundary', 'dataFlow', 'data', 'control', 'issue']),
    )
    const extended = new Set<string>()
    for (const cls of classes.values()) {
      const t = served(cls)
      if (contributedKeys(t).length > 0) extended.add(cls.classType)
      cache(cls, t)
    }
    // The platform did add the fields on every type it offers them on: the check is not vacuous.
    expect(extended).toEqual(new Set(['component', 'securityBoundary', 'dataFlow', 'data', 'control']))
    expect(classCacheDrift(tmp, classes)).toEqual([])
  })

  it('reads a cache the platform served with no contributor installed as the module\'s too', () => {
    for (const cls of classes.values()) cache(cls, served(cls, []))
    expect(classCacheDrift(tmp, classes)).toEqual([])
  })

  it('still fails a change beside the contributed fields', () => {
    const flow = ofType('dataFlow')
    const data = ofType('data')
    const own = (t: any) => Object.keys(t.schema.properties).find((k) => !k.startsWith('dtx_') && !k.startsWith('dethernety_'))!
    const cases: Array<[ModuleClass, (t: any) => void]> = [
      [flow, (t) => { t.schema.properties[own(t)] = { ...t.schema.properties[own(t)], title: 'Changed' } }],
      // The prefix is matched with its case, as the platform does.
      [flow, (t) => { t.schema.properties.Dtx_example_extra = { type: 'string' } }],
      [flow, (t) => { t.schema.properties.DTX_example_extra = { type: 'string' } }],
      // The class's own categories come after the contributed ones: the last is always the class's own.
      [data, (t) => { t.uischema.elements.at(-1).label = 'Changed' }],
      [flow, (t) => { t.uischema.elements.at(-1).elements.shift() }],
      // A category in the contributed place that binds one of the class's own keys.
      [data, (t) => { t.uischema.elements.unshift({ type: 'Category', label: 'Example', elements: [{ type: 'Control', scope: `#/properties/${own(t)}` }] }) }],
      // A contributed-looking category after the class's own: the platform puts contributed categories before them.
      [flow, (t) => { t.uischema.elements.push({ type: 'Category', label: 'Example', elements: [{ type: 'Control', scope: '#/properties/dtx_example_level' }] }) }],
      // A null the platform never serves, in the class's own part or among the contributed categories.
      [flow, (t) => { t.uischema.elements.at(-1).elements.push(null) }],
      [data, (t) => { t.uischema.elements.unshift(null) }],
      // A root rule the platform removes whenever it adds contributed fields.
      [flow, (t) => { t.uischema.rule = { effect: 'HIDE', condition: { scope: `#/properties/${own(t)}`, schema: { const: 'x' } } } }],
    ]
    for (const [cls, change] of cases) {
      resetCache()
      const t = served(cls)
      change(t)
      cache(cls, t)
      expect(classCacheDrift(tmp, classes)).toEqual([{ classId: cls.id, reason: 'template differs' }])
    }
    resetCache()
    cache(flow, served(flow), 'PROCESS')
    expect(classCacheDrift(tmp, classes)).toEqual([{ classId: flow.id, reason: 'component type differs' }])
  })

  it('still calls a class served with contributed fields under another id moved', () => {
    const MOVED = '00000000-0000-4000-8000-0000000000ab'
    for (const cls of [ofType('component'), ofType('dataFlow')]) {
      resetCache()
      cache(cls, served(cls), cls.type, MOVED)
      expect(classCacheDrift(tmp, classes)).toEqual([{ classId: MOVED, reason: `the platform served ${cls.name} under another id` }])
    }
  })
})

describe('what the platform removes from a class itself', () => {
  /** One synthetic class of `classType`, under the module's name for its UI schema. */
  const synthetic = (classType: string, template: Record<string, unknown>): Map<string, ModuleClass> =>
    new Map([['00000000-0000-4000-8000-0000000000c1', { id: '00000000-0000-4000-8000-0000000000c1', name: 'Synthetic', classType, template }]])
  const only = (m: Map<string, ModuleClass>) => [...m.values()][0]!

  /** A class that declares and binds a key under the contributed prefix, beside one of its own. */
  const declaring = () => ({
    schema: { type: 'object', properties: { own: { type: 'string' }, dtx_example_level: { type: 'string' } }, required: ['dtx_example_level'] },
    uiSchema: {
      type: 'Categorization',
      elements: [
        { type: 'Category', label: 'Own', elements: [{ type: 'Control', scope: '#/properties/own' }, { type: 'Control', scope: '#/properties/dtx_example_level' }] },
        { type: 'Category', label: 'Planted', elements: [{ type: 'Control', scope: '#/properties/dtx_example_level' }] },
      ],
    },
  })

  it('a class\'s own contributed-prefix property, required entry and elements are not drift: the platform drops them', () => {
    for (const classType of ['dataFlow', 'issue']) {
      const local = synthetic(classType, declaring())
      for (const contributions of [CONTRIBUTIONS, []]) {
        resetCache()
        const t = served(only(local), contributions)
        expect(t.schema.required).toEqual([])
        cache(only(local), t)
        expect(classCacheDrift(tmp, local)).toEqual([])
      }
    }
  })

  /** A class whose root carries a rule and a read-only option, which the platform removes when it adds fields. */
  const ruled = () => ({
    schema: { type: 'object', properties: { own: { type: 'string' }, mode: { type: 'string' } } },
    uiSchema: {
      type: 'Categorization',
      rule: { effect: 'DISABLE', condition: { scope: '#/properties/mode', schema: { const: 'locked' } } },
      options: { readonly: true, readOnly: true, other: 1 },
      elements: [{ type: 'Category', label: 'Own', elements: [{ type: 'Control', scope: '#/properties/own' }] }],
    },
  })

  it('the root\'s rule and read-only options are not drift where the platform served contributed fields', () => {
    const local = synthetic('dataFlow', ruled())
    const t = served(only(local))
    expect(contributedKeys(t).length).toBeGreaterThan(0)
    expect(t.uischema.rule).toBeUndefined()
    expect(t.uischema.options).toEqual({ other: 1 })
    cache(only(local), t)
    expect(classCacheDrift(tmp, local)).toEqual([])
  })

  it('a changed or missing root rule is still drift where no contributed field was served', () => {
    const local = synthetic('dataFlow', ruled())
    // Served as it is, with no contributor installed: the rule and options stay, and match.
    cache(only(local), served(only(local), []))
    expect(classCacheDrift(tmp, local)).toEqual([])
    const changes: Array<(t: any) => void> = [
      (t) => { t.uischema.rule.condition.schema.const = 'open' },
      (t) => { delete t.uischema.rule },
      (t) => { delete t.uischema.options.readonly },
      // Exactly what the platform removes when it adds contributed fields, here with none added.
      (t) => {
        delete t.uischema.rule
        delete t.uischema.options.readonly
        delete t.uischema.options.readOnly
      },
    ]
    for (const change of changes) {
      resetCache()
      const t = served(only(local), [])
      expect(contributedKeys(t)).toEqual([])
      change(t)
      cache(only(local), t)
      expect(classCacheDrift(tmp, local)).toEqual([{ classId: only(local).id, reason: 'template differs' }])
    }
  })
})

describe('the contribution cleaning and the operation fields', () => {
  it('leaves every class as the module serves it when no contributor is installed', () => {
    for (const cls of classes.values()) {
      const answer = platform.withOperationFields(platformNamed(cls.template), cls.classType)
      expect(platform.withContributedFields(clone(answer), servedType(cls.classType), [])).toEqual(answer)
    }
  })
})
