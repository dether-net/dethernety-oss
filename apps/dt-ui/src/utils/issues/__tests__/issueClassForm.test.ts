import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CONDITIONAL, CONFIG, FLAW, GENERAL, control, shippedClass, template } from './issueClassFixtures'
import { answeredValues, classFieldLabel, classValueLabel, markRecommended, readClassForm, sameValues, type IssueClassForm } from '../issueClassForm'

const formOf = (schema: object, uischema?: object) => readClassForm({ template: template(schema, uischema) }) as IssueClassForm
const flaw = readClassForm(FLAW) as IssueClassForm

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the values of a class', () => {
  it('count as answered with false and 0, not when blank', () => {
    expect(answeredValues({ b: false, a: 0, c: ' ', d: null, e: [], f: undefined })).toEqual({ a: 0, b: false })
    expect(answeredValues({ a: 'x', b: 'y' }, ['b'])).toEqual({ b: 'y' })
  })

  it('are the same whatever their order and their blanks', () => {
    expect(sameValues({ a: '1', b: '' }, { a: '1' })).toBe(true)
    expect(sameValues({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true)
    expect(sameValues({ a: '1' }, { a: '2' })).toBe(false)
  })
})

describe('reading the fields of a class', () => {
  it('takes what the schema requires as recommended, never as required', () => {
    expect(flaw.recommended({})).toEqual(['flawType'])
    expect(flaw.schema.required).toBeUndefined()
    expect(flaw.refused({})).toEqual([])
  })

  it('names the fields whose value the schema refuses', () => {
    expect(flaw.refused({ flawType: 'trust', effort: 2 })).toEqual([])
    expect(flaw.refused({ flawType: 'other', effort: 0 })).toEqual(['flawType', 'effort'])
  })

  it('tells a class without fields from one whose template did not come or cannot be read', () => {
    expect(readClassForm(GENERAL)).toBe('none')
    expect(readClassForm({ template: null })).toBe('none')
    for (const broken of [undefined, '', '{', 'null', '{"uischema":{}}']) expect(readClassForm({ template: broken })).toBe('broken')
  })

  it('marks a recommended field in its help line, before its own', () => {
    expect(markRecommended(flaw, ['flawType']).properties!.flawType!.description).toBe('Recommended. What is wrong with the design.')
    expect(flaw.schema.properties!.flawType!.description).toBe('What is wrong with the design.')
  })

  it('labels a field by its title, or by its name in words', () => {
    expect(classFieldLabel('environment', [flaw, readClassForm(CONFIG) as IssueClassForm])).toBe('Environment')
    expect(classFieldLabel('rootCause', [flaw])).toMatch(/root cause/i)
  })
})

describe('the names of the values a field chooses from', () => {
  const choice = (value: unknown, title?: string) => ({ const: value, ...(title ? { title } : {}) })
  const form = formOf({
    type: 'object',
    definitions: { level: { type: 'number', oneOf: [choice(1, 'Low')] } },
    properties: {
      kind: { type: 'string', oneOf: [choice('no-gate', 'No gate'), choice('bare')] },
      areas: { type: 'array', items: { type: 'string', anyOf: [choice('web', 'Web pages')] } },
      level: { $ref: '#/definitions/level' },
    },
  })

  it('come from the class, for one value, a list and a reference', () => {
    expect(classValueLabel('kind', 'no-gate', [form])).toBe('No gate')
    expect(classValueLabel('areas', 'web', [form])).toBe('Web pages')
    expect(classValueLabel('level', '1', [form])).toBe('Low')
  })

  it('are the values themselves when the class does not name them', () => {
    expect(classValueLabel('kind', 'bare', [form])).toBe('bare')
    expect(classValueLabel('kind', 'retired', [form])).toBe('retired')
    expect(classValueLabel('other', 'no-gate', [form])).toBe('no-gate')
    expect(classValueLabel('kind', 'no-gate', [])).toBe('no-gate')
    expect(classValueLabel('kind', 'constructor', [form])).toBe('constructor')
    expect(classValueLabel('constructor', 'name', [form])).toBe('name')
    expect(classFieldLabel('constructor', [form])).toBe('Constructor')
  })
})

describe('fields that apply on a condition', () => {
  const conditional = readClassForm(CONDITIONAL) as IssueClassForm

  it('are fields of the class, wanted only when their part applies', () => {
    expect(conditional.keys).toEqual(['exposed', 'address', 'reason'])
    expect(classFieldLabel('address', [conditional])).toBe('Public address')
    expect(conditional.recommended({})).toEqual([])
    expect(conditional.recommended({ exposed: true })).toEqual(['address'])
    expect(conditional.refused({ exposed: true })).toEqual([])
    expect(JSON.stringify(markRecommended(conditional, ['address']))).toContain('"description":"Recommended."')
  })

  it('are found in allOf, anyOf and oneOf, inside one another and behind a reference', () => {
    const field = (key: string, over: object = {}) => ({ properties: { [key]: { type: 'string' } }, ...over })
    const form = formOf({
      type: 'object',
      definitions: { more: field('d', { required: ['d'] }) },
      ...field('a'),
      allOf: [field('b', { required: ['b'], anyOf: [field('c')] }), { $ref: '#/definitions/more' }],
      oneOf: [field('e', { required: ['e'] }), field('f', { required: ['f'] })],
    })
    expect(form.keys.sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(form.recommended({}).sort()).toEqual(['b', 'd', 'e', 'f'])
    // One choice met: the other is not wanted any more.
    expect(form.recommended({ e: 'x' }).sort()).toEqual(['b', 'd'])
    expect(form.refused({ a: 'x' })).toEqual([])
  })

  it('still have their values judged', () => {
    const form = formOf({ type: 'object', allOf: [{ properties: { n: { type: 'integer', minimum: 1 } } }] })
    expect(form.refused({ n: 0 })).toEqual(['n'])
  })
})

describe('what an issue cannot store', () => {
  it('leaves out a field that can only hold an object or a list of them, and its control', () => {
    const form = formOf(
      {
        type: 'object',
        properties: {
          name: { type: 'string' },
          owner: { type: 'object', properties: { mail: { type: 'string' } } },
          hosts: { type: 'array', items: { $ref: '#/definitions/host' } },
          tags: { type: 'array', items: { type: 'string' } },
        },
        definitions: { host: { type: 'object' } },
      },
      { type: 'VerticalLayout', elements: [control('name'), { type: 'Group', elements: [control('owner/properties/mail'), control('hosts')] }, control('tags')] },
    )
    expect(form.uneditable).toEqual(['owner', 'hosts'])
    expect(form.keys).toEqual(['name', 'tags'])
    expect(Object.keys(form.schema.properties!)).toEqual(['name', 'tags'])
    expect((form.uischema as unknown as { elements: unknown[] }).elements).toEqual([control('name'), control('tags')])
  })

  it('refuses an object, or a list with one, in a field that may hold something else too', () => {
    const form = formOf({ type: 'object', properties: { any: { title: 'Any' }, list: { type: 'array' } } })
    expect(form.refused({ any: 'x', list: ['a', 1, true] })).toEqual([])
    expect(form.refused({ any: { a: 1 }, list: ['a', {}] } as never)).toEqual(['any', 'list'])
  })
})

describe('the classes the platform ships', () => {
  it.each([
    ['vulnerability', ['cveId', 'cvssScore', 'affectedComponent', 'remediationSteps'], []],
    ['configuration-error', ['configType', 'environment', 'rootCause', 'resolutionSteps'], ['configType', 'environment']],
    ['missing-security-control', ['controlType', 'securityDomain', 'controlDescription', 'implementationPlan'], ['controlType', 'securityDomain']],
    ['design-flaw', ['flawType', 'consequence', 'recommendedChange'], ['flawType']],
  ])('%s has its fields', (directory, keys, recommended) => {
    const form = readClassForm(shippedClass(directory)) as IssueClassForm
    expect(form.keys).toEqual(keys)
    expect(form.recommended({})).toEqual(recommended)
    expect(form.uneditable).toEqual([])
  })

  it('general has none', () => {
    expect(readClassForm(shippedClass('general'))).toBe('none')
  })
})
