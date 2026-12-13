/**
 * The change set applied in memory: each op, its refusals, the cascades, the bounds, idempotency, the safe order, the
 * `unpushed` entries and the record's updates.
 */
import { describe, expect, it } from 'vitest'
import { emptyRecord, type InterviewRecord } from '../../record/schema.js'
import type { Class } from '@dethernety/dt-core'
import { applyChanges, applyRecordUpdate, classDataOf, lookupKey, type StubFilesFn, type TemplateResult } from '../apply.js'
import { ChangeRefused, parseOps } from '../ops.js'
import { remapRecord, translateId } from '../../record/remap.js'

const J = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2))

function files(extra: Record<string, unknown> = {}): Map<string, Buffer | null> {
  const m = new Map<string, Buffer | null>([
    ['manifest.json', J({ schemaVersion: '2.0.0', format: 'split', model: { id: null, name: 'Shop', description: 'A shop', defaultBoundaryId: 'b-root' }, modules: [] })],
    ['structure.json', J({ defaultBoundary: { id: 'b-root', name: 'Shop', boundaries: [{ id: 'b-app', name: 'App', positionX: 50, positionY: 50, dimensionsWidth: 250, dimensionsHeight: 250, components: [{ id: 'c-api', name: 'API', type: 'PROCESS', positionX: 50, positionY: 50 }], boundaries: [] }], components: [] } })],
    ['dataflows.json', J({ dataFlows: [] })],
    ['data-items.json', J({ dataItems: [] })],
    ['.dethereal/scope.json', null],
  ])
  for (const [k, v] of Object.entries(extra)) m.set(k, v === null ? null : J(v))
  return m
}

const stubFiles: StubFilesFn = (_t, el, cur) => {
  const before = cur ? (JSON.parse(cur.toString('utf8')) as { attributes: Record<string, unknown> }).attributes : {}
  return {
    outcome: 'generated',
    attribute: JSON.stringify({ elementId: el.id, elementType: el.elementType, elementName: el.name, classData: el.classData, attributes: { authentication_type: null, ...before } }, null, 2),
    templateFields: JSON.stringify({ fields: ['authentication_type'] }, null, 2),
    warnings: [],
  }
}
const found = (id: string): TemplateResult => ({ classData: { id, name: `Class ${id}` }, template: { id, name: `Class ${id}` } as Class })

function run(rawOps: unknown[], opts: { files?: Map<string, Buffer | null>; record?: InterviewRecord; templates?: Map<string, TemplateResult> | null; exceptedByFact?: (id: string, key: string) => boolean } = {}) {
  return applyChanges({
    ...(opts.exceptedByFact ? { exceptedByFact: opts.exceptedByFact } : {}),
    ops: parseOps(rawOps),
    files: opts.files ?? files(),
    record: opts.record ?? emptyRecord(),
    templates: opts.templates === undefined ? new Map([[lookupKey('component', 'cls-svc'), found('cls-svc')], [lookupKey('dataflow', 'cls-https'), found('cls-https')]]) : opts.templates,
    stubFiles,
  })
}
const written = (r: ReturnType<typeof run>, rel: string) => JSON.parse(r.writes.find((w) => w.rel === rel)!.content)
function refused(fn: () => unknown): Array<{ index: number | null; code: string }> {
  try {
    fn()
  } catch (err) {
    if (err instanceof ChangeRefused) return err.errors
    throw err
  }
  throw new Error('not refused')
}

const part = (id: string, extra: Record<string, unknown> = {}) => ({ op: 'element.upsert', id, kind: 'component', name: id, parent: 'b-app', position: { x: 250, y: 50 }, ...extra })

describe('element.upsert', () => {
  it('creates a part in its boundary, then updates it', () => {
    const r = run([part('c-db', { component_type: 'STORE', crown_jewel: true })])
    const comps = written(r, 'structure.json').defaultBoundary.boundaries[0].components
    expect(comps[1]).toEqual({ id: 'c-db', name: 'c-db', type: 'STORE', positionX: 250, positionY: 50, crownJewel: true })
    expect(r.record.addIds).toEqual(['c-db'])
    const moved = run([{ op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API v2', parent: 'b-root', position: { x: 400, y: 50 } }])
    const s = written(moved, 'structure.json').defaultBoundary
    expect(s.components.map((c: { id: string }) => c.id)).toEqual(['c-api'])
    expect(s.boundaries[0].components).toEqual([])
    expect(moved.unpushed).toEqual(expect.arrayContaining([{ element: 'component:c-api', class: 'properties' }, { element: 'component:c-api', class: 'structure' }, { element: 'component:c-api', class: 'layout' }]))
    // A part that was there is named with what changed on it; a new one is not.
    expect(r.summary.updated).toEqual([])
    expect(moved.summary.updated).toEqual([{ id: 'c-api', fields: ['name', 'position', 'parent'] }])
    // An upsert that changes nothing is not named; a flow is, with its ends.
    const withFlow = files({ 'dataflows.json': { dataFlows: [{ id: 'f-1', name: 'query', source: { id: 'c-api' }, target: { id: 'c-api' } }] } })
    const same = run([
      { op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API' },
      part('c-db'),
      { op: 'flow.upsert', id: 'f-1', name: 'calls', source: 'c-api', target: 'c-db', description: 'now described' },
      { op: 'flow.upsert', id: 'f-2', name: 'new', source: 'c-db', target: 'c-api', description: 'a new flow' },
    ], { files: withFlow })
    expect(same.summary.updated).toEqual([{ id: 'f-1', fields: ['name', 'description', 'ends'] }])
  })

  it('makes an outside party a component of type EXTERNAL_ENTITY, and never changes a kind', () => {
    const r = run([{ op: 'element.upsert', id: 'x-user', kind: 'external_entity', name: 'User', position: { x: 0, y: 0 } }])
    expect(written(r, 'structure.json').defaultBoundary.components[0]).toMatchObject({ id: 'x-user', type: 'EXTERNAL_ENTITY' })
    expect(refused(() => run([{ op: 'element.upsert', id: 'c-api', kind: 'external_entity', name: 'API' }]))[0]!.code).toBe('kind_changed')
    expect(refused(() => run([{ op: 'element.upsert', id: 'c-api', kind: 'boundary', name: 'API' }]))[0]!.code).toBe('kind_changed')
  })

  it('takes zone and domains on a boundary only, crown jewel on a part only', () => {
    const r = run([{ op: 'element.upsert', id: 'b-app', kind: 'boundary', name: 'App', zone: 'INTERNAL', domains: ['payments'] }])
    expect(written(r, 'structure.json').defaultBoundary.boundaries[0]).toMatchObject({ zone: 'INTERNAL', domains: ['payments'] })
    expect(r.unpushed).toContainEqual({ element: 'boundary:b-app', class: 'asset_context' })
    expect(refused(() => run([part('c-api', { zone: 'INTERNAL' })]))[0]!.code).toBe('op_invalid')
    expect(refused(() => run([{ op: 'element.upsert', id: 'b-app', kind: 'boundary', name: 'App', crown_jewel: true }]))[0]!.code).toBe('op_invalid')
  })

  it('refuses a missing parent and a boundary inside itself; a new part with no position is placed', () => {
    expect(written(run([{ op: 'element.upsert', id: 'c-x', kind: 'component', name: 'X', parent: 'b-app' }]), 'structure.json').defaultBoundary.boundaries[0].components[1])
      .toMatchObject({ id: 'c-x', positionX: 50, positionY: 250 })
    expect(refused(() => run([part('c-x', { parent: 'b-none' })]))[0]!.code).toBe('parent_not_found')
    expect(refused(() => run([
      { op: 'element.upsert', id: 'b-in', kind: 'boundary', name: 'In', parent: 'b-app' },
      { op: 'element.upsert', id: 'b-app', kind: 'boundary', name: 'App', parent: 'b-in' },
    ]))[0]!.code).toBe('boundary_cycle')
  })
})

describe('flows and data items', () => {
  it('a flow with handles between parts; its ends must be parts', () => {
    const r = run([part('c-db'), { op: 'flow.upsert', id: 'f-1', name: 'Query', source: 'c-api', target: 'c-db', source_handle: 'right', target_handle: 'left' }])
    expect(written(r, 'dataflows.json').dataFlows[0]).toEqual({ id: 'f-1', name: 'Query', source: { id: 'c-api' }, target: { id: 'c-db' }, sourceHandle: 'right', targetHandle: 'left' })
    expect(refused(() => run([{ op: 'flow.upsert', id: 'f-1', name: 'Q', source: 'c-api', target: 'c-none' }]))[0]!.code).toBe('flow_end_not_found')
    expect(refused(() => run([{ op: 'flow.upsert', id: 'f-1', name: 'Q', source: 'c-api', target: 'b-app' }]))[0]!.code).toBe('flow_end_not_found')
  })

  it('carried_by sets the item on exactly those carriers, and a remove takes it out of every one', () => {
    const r = run([{ op: 'data_item.upsert', id: 'd-card', name: 'Card', sensitivity: 'restricted', is_credential: false, carried_by: ['c-api', 'b-app'] }])
    const s = written(r, 'structure.json').defaultBoundary
    expect(s.boundaries[0].dataItemIds).toEqual(['d-card'])
    expect(s.boundaries[0].components[0].dataItemIds).toEqual(['d-card'])
    const f = files({ 'structure.json': JSON.parse(r.writes.find((w) => w.rel === 'structure.json')!.content), 'data-items.json': JSON.parse(r.writes.find((w) => w.rel === 'data-items.json')!.content) })
    const cleared = run([{ op: 'data_item.upsert', id: 'd-card', name: 'Card', carried_by: ['c-api'] }], { files: f })
    expect(written(cleared, 'structure.json').defaultBoundary.boundaries[0].dataItemIds).toEqual([])
    const gone = run([{ op: 'data_item.remove', id: 'd-card' }], { files: f })
    expect(written(gone, 'structure.json').defaultBoundary.boundaries[0].components[0].dataItemIds).toEqual([])
    expect(written(gone, 'data-items.json').dataItems).toEqual([])
    expect(refused(() => run([{ op: 'data_item.upsert', id: 'd-x', name: 'X', carried_by: ['c-none'] }]))[0]!.code).toBe('carrier_not_found')
  })
})

describe('values on holder links', () => {
  const HIGH = { dtx_example_level: 'high' }
  const LOW = { dtx_example_level: 'low' }
  /** c-api carries d-card and d-keep, b-app carries d-card, each link with its values. */
  const linked = () => files({
    'structure.json': { defaultBoundary: { id: 'b-root', name: 'Shop', components: [], boundaries: [{
      id: 'b-app', name: 'App', positionX: 50, positionY: 50, dimensionsWidth: 250, dimensionsHeight: 250, boundaries: [],
      dataItemIds: ['d-card'], dataItemLinkValues: { 'd-card': HIGH },
      components: [{ id: 'c-api', name: 'API', type: 'PROCESS', positionX: 50, positionY: 50, dataItemIds: ['d-card', 'd-keep'], dataItemLinkValues: { 'd-card': HIGH, 'd-keep': LOW } }],
    }, { id: 'b-db', name: 'DB zone', positionX: 400, positionY: 50, dimensionsWidth: 250, dimensionsHeight: 250, components: [], boundaries: [] }] } },
    'data-items.json': { dataItems: [{ id: 'd-card', name: 'Card' }, { id: 'd-keep', name: 'Keep' }] },
  })
  const app = (r: ReturnType<typeof run>) => written(r, 'structure.json').defaultBoundary.boundaries[0]

  it('an upsert of a holder, and its move to another boundary, keep its values', () => {
    const renamed = run([part('c-api', { name: 'Gateway', description: 'Edge API' })], { files: linked() })
    expect(app(renamed).components[0].dataItemLinkValues).toEqual({ 'd-card': HIGH, 'd-keep': LOW })
    const moved = run([part('c-api', { parent: 'b-db' })], { files: linked() })
    expect(written(moved, 'structure.json').defaultBoundary.boundaries[1].components[0].dataItemLinkValues).toEqual({ 'd-card': HIGH, 'd-keep': LOW })
    const boundary = run([{ op: 'element.upsert', id: 'b-app', kind: 'boundary', name: 'Application' }], { files: linked() })
    expect(app(boundary).dataItemLinkValues).toEqual({ 'd-card': HIGH })
  })

  it('carried_by that drops a carrier drops the values on that link, and the field when none are left', () => {
    const r = run([{ op: 'data_item.upsert', id: 'd-card', name: 'Card', carried_by: ['b-app'] }], { files: linked() })
    expect(app(r).components[0].dataItemIds).toEqual(['d-keep'])
    expect(app(r).components[0].dataItemLinkValues).toEqual({ 'd-keep': LOW })
    expect(app(r).dataItemLinkValues).toEqual({ 'd-card': HIGH })
    const none = run([{ op: 'data_item.upsert', id: 'd-card', name: 'Card', carried_by: ['c-api'] }], { files: linked() })
    expect(app(none).dataItemIds).toEqual([])
    expect(app(none)).not.toHaveProperty('dataItemLinkValues')
  })

  it('carried_by that adds a carrier leaves every value as it is', () => {
    const r = run([{ op: 'data_item.upsert', id: 'd-keep', name: 'Keep', carried_by: ['c-api', 'b-app'] }], { files: linked() })
    expect(app(r).dataItemIds).toEqual(['d-card', 'd-keep'])
    expect(app(r).dataItemLinkValues).toEqual({ 'd-card': HIGH })
    expect(app(r).components[0].dataItemLinkValues).toEqual({ 'd-card': HIGH, 'd-keep': LOW })
  })

  it('carried_by that adds a carrier clears values left over on it for the item, so none rides onto the new link', () => {
    const f = linked()
    const st = JSON.parse(f.get('structure.json')!.toString())
    st.defaultBoundary.boundaries[0].dataItemLinkValues = { 'd-card': HIGH, 'd-keep': HIGH }
    f.set('structure.json', J(st))
    const r = run([{ op: 'data_item.upsert', id: 'd-keep', name: 'Keep', carried_by: ['c-api', 'b-app'] }], { files: f })
    expect(app(r).dataItemIds).toEqual(['d-card', 'd-keep'])
    expect(app(r).dataItemLinkValues).toEqual({ 'd-card': HIGH })
    expect(app(r).components[0].dataItemLinkValues).toEqual({ 'd-card': HIGH, 'd-keep': LOW })
  })

  it('removing a data item drops its values from every holder, a link-less leftover included', () => {
    const f = linked()
    const st = JSON.parse(f.get('structure.json')!.toString())
    st.defaultBoundary.boundaries[1].dataItemLinkValues = { 'd-card': HIGH }
    f.set('structure.json', J(st))
    const r = run([{ op: 'data_item.remove', id: 'd-card' }], { files: f })
    expect(app(r).components[0].dataItemLinkValues).toEqual({ 'd-keep': LOW })
    expect(app(r)).not.toHaveProperty('dataItemLinkValues')
    expect(written(r, 'structure.json').defaultBoundary.boundaries[1]).not.toHaveProperty('dataItemLinkValues')
  })

  it('an op can carry no link values: the interview never writes them', () => {
    expect(refused(() => run([part('c-api', { dataItemLinkValues: { 'd-card': LOW } })], { files: linked() }))[0]!.code).toBe('op_invalid')
  })
})

describe('removals cascade', () => {
  const withFlow = () => {
    const r = run([part('c-db'), { op: 'flow.upsert', id: 'f-1', name: 'Q', source: 'c-api', target: 'c-db' }])
    return files({
      'structure.json': JSON.parse(r.writes.find((w) => w.rel === 'structure.json')!.content),
      'dataflows.json': { dataFlows: [{ id: 'f-1', name: 'Q', source: { id: 'c-api' }, target: { id: 'c-db' } }] },
      'attributes/components/c-api.json': { elementId: 'c-api', attributes: {} },
      'attributes/dataFlows/f-1.json': { elementId: 'f-1', attributes: {} },
      '.dethereal/template-fields/f-1.json': { fields: [] },
      '.dethereal/scope.json': { crown_jewel_elements: { 'Orders': ['c-api', 'c-db'] } },
    })
  }

  it('a part takes its flows, their files, its own file, and its place in the crown jewels', () => {
    const r = run([{ op: 'element.remove', id: 'c-api' }], { files: withFlow() })
    expect(written(r, 'dataflows.json').dataFlows).toEqual([])
    expect(r.removes.sort()).toEqual(['.dethereal/template-fields/f-1.json', 'attributes/components/c-api.json', 'attributes/dataFlows/f-1.json'])
    expect(written(r, '.dethereal/scope.json').crown_jewel_elements).toEqual({ Orders: ['c-db'] })
    expect(r.unpushed).toEqual(expect.arrayContaining([{ element: 'component:c-api', removed: true }, { element: 'flow:f-1', removed: true }]))
    expect(r.summary.removed).toEqual(['f-1', 'c-api'])
  })

  it('refuses a boundary that still holds something, and the model boundary', () => {
    expect(refused(() => run([{ op: 'element.remove', id: 'b-app' }]))[0]!.code).toBe('boundary_not_empty')
    expect(refused(() => run([{ op: 'element.remove', id: 'b-root' }]))[0]!.code).toBe('op_invalid')
  })

  it('a remove of an id already gone still runs its cascades: its files, its flows, its crown jewels, its record id', () => {
    const f = files({
      'attributes/components/c-old.json': { attributes: {} },
      'dataflows.json': { dataFlows: [{ id: 'f-dangling', name: 'Q', source: { id: 'c-api' }, target: { id: 'c-old' } }] },
      'attributes/dataFlows/f-dangling.json': { attributes: {} },
      '.dethereal/scope.json': { crown_jewel_elements: { Orders: ['c-old'] } },
    })
    const record = { ...emptyRecord(), ids: [{ local: 'c-old' }] }
    const r = run([{ op: 'element.remove', id: 'c-old' }], { files: f, record })
    expect(r.removes.sort()).toEqual(['attributes/components/c-old.json', 'attributes/dataFlows/f-dangling.json'])
    expect(written(r, 'dataflows.json').dataFlows).toEqual([])
    expect(written(r, '.dethereal/scope.json').crown_jewel_elements).toEqual({ Orders: [] })
    expect(r.record.dropIds).toEqual(['c-old'])
    expect(r.summary.removed).toEqual(['f-dangling', 'c-old'])
  })

  it('a data item already gone still leaves every carrier', () => {
    const st = JSON.parse(files().get('structure.json')!.toString())
    st.defaultBoundary.boundaries[0].components[0].dataItemIds = ['d-gone']
    const r = run([{ op: 'data_item.remove', id: 'd-gone' }], { files: files({ 'structure.json': st }) })
    expect(written(r, 'structure.json').defaultBoundary.boundaries[0].components[0].dataItemIds).toEqual([])
  })

  it('the files of an id an earlier commit removed go too', () => {
    const r = applyChanges({ ops: parseOps([{ op: 'manifest.set', description: 'x' }]), files: files({ 'attributes/dataFlows/f-old.json': { attributes: {} } }), record: emptyRecord(), templates: new Map(), stubFiles, leftovers: ['f-old'] })
    expect(r.removes).toEqual(['attributes/dataFlows/f-old.json'])
  })

  it('refuses a part\'s removal when an earlier op of the set changed one of its flows', () => {
    const f = files({ 'dataflows.json': { dataFlows: [{ id: 'f-1', name: 'Q', source: { id: 'c-api' }, target: { id: 'c-api' } }] } })
    // The class op names the flow, not the part, so only the cascade can see it.
    const errs = refused(() => run([{ op: 'class.set', element_id: 'f-1', class_id: 'cls-https' }, { op: 'element.remove', id: 'c-api' }], { files: f }))
    expect(errs[0]).toMatchObject({ index: 1, code: 'removed_in_set' })
  })
})

describe('classes and stubs', () => {
  it('never carries a class guide\'s security_impact into the class data it writes, at any depth or in the guide\'s string form', () => {
    const guide = [{ option_name: 'authentication_type', option_description: 'kept', security_impact: 'withheld', how_to_obtain: [{ instruction: 'look', security_impact: 'withheld' }] }]
    for (const g of [guide, JSON.stringify(guide)]) {
      const cls = { id: 'cls-svc', name: 'Service', category: 'Application Processing', module: { id: 'mod-1', name: 'general' }, guide: g, security_impact: 'withheld' } as unknown as Class
      const cd = classDataOf('cls-svc', cls)
      expect(Object.keys(cd).sort()).toEqual(['category', 'id', 'module', 'name'])
      expect(JSON.stringify(cd)).not.toContain('security_impact')
      // Set on a part, as the turn sets it: nothing it writes holds the text.
      const r = run([{ op: 'class.set', element_id: 'c-api', class_id: 'cls-svc' }], { templates: new Map([[lookupKey('component', 'cls-svc'), { classData: cd, template: cls }]]) })
      expect(r.writes.length).toBeGreaterThan(0)
      for (const w of r.writes) expect(w.content, w.rel).not.toContain('security_impact')
    }
  })

  it('sets classData from the lookup and writes the stubs', () => {
    const r = run([{ op: 'class.set', element_id: 'c-api', class_id: 'cls-svc' }])
    expect(written(r, 'structure.json').defaultBoundary.boundaries[0].components[0].classData).toEqual({ id: 'cls-svc', name: 'Class cls-svc' })
    expect(written(r, 'attributes/components/c-api.json')).toMatchObject({ elementId: 'c-api', elementType: 'component', classData: { id: 'cls-svc' } })
    expect(r.writes.map((w) => w.rel)).toContain('.dethereal/template-fields/c-api.json')
    expect(r.summary.stubs).toBe(1)
    expect(r.summary.updated).toEqual([{ id: 'c-api', fields: ['class'] }])
    expect(r.unpushed).toEqual(expect.arrayContaining([{ element: 'component:c-api', class: 'properties' }, { element: 'component:c-api', class: 'attributes' }]))
  })

  it('refuses a class missing from the lookups as changed (a class that can\'t be had is refused before, by prepare)', () => {
    expect(refused(() => run([{ op: 'class.set', element_id: 'c-api', class_id: 'cls-y' }]))[0]!.code).toBe('files_changed')
  })

  it('the dry run takes every class as found and gives the lookups by the element kind', () => {
    const r = run([{ op: 'class.set', element_id: 'c-api', class_id: 'cls-svc' }, { op: 'attributes.set', element_id: 'c-api', field: 'authentication_type', value: 'oidc' }], { templates: null })
    expect(r.lookups).toEqual([{ classId: 'cls-svc', classType: 'component', indexes: [0] }])
  })
})

describe('attributes.set', () => {
  const classed = () => {
    const r = run([{ op: 'class.set', element_id: 'c-api', class_id: 'cls-svc' }])
    return files({ 'structure.json': written(r, 'structure.json'), 'attributes/components/c-api.json': written(r, 'attributes/components/c-api.json') })
  }

  it('writes a floor value into the attribute file and the record', () => {
    const r = run([{ op: 'attributes.set', element_id: 'c-api', field: 'implicit_deny_enabled', value: true }], { files: classed() })
    expect(written(r, 'attributes/components/c-api.json').attributes.implicit_deny_enabled).toBe(true)
    expect(r.record.setValues).toEqual([{ elementId: 'c-api', field: 'implicit_deny_enabled', value: true, basis: 'change_set', source: 'change_set' }])
  })

  it('refuses an attribute file in the old flat format with its own code', () => {
    const f = classed()
    f.set('attributes/components/c-api.json', J({ componentId: 'c-api', authentication_type: 'x' }))
    expect(refused(() => run([{ op: 'attributes.set', element_id: 'c-api', field: 'encryption_at_rest', value: 'aes' }], { files: f }))[0]!.code).toBe('attribute_file_legacy')
  })

  it('needs a class first, and refuses a value an answer set', () => {
    expect(refused(() => run([{ op: 'attributes.set', element_id: 'c-api', field: 'encryption_at_rest', value: 'aes' }]))[0]!.code).toBe('class_required')
    const record = { ...emptyRecord(), values: { 'c-api': { encryption_at_rest: { basis: 'your_words', value: 'none', source: 'person', written_by_server: true as const } } } }
    expect(refused(() => run([{ op: 'attributes.set', element_id: 'c-api', field: 'encryption_at_rest', value: 'aes' }], { files: classed(), record }))[0]!.code).toBe('value_not_server_owned')
  })

  const set = (extra: Record<string, unknown> = {}) => [{ op: 'attributes.set', element_id: 'c-api', field: 'encryption_at_rest', value: 'aes', ...extra }]
  const holding = (v: Record<string, unknown>) => ({ ...emptyRecord(), values: { 'c-api': { encryption_at_rest: { value: 'old', written_by_server: true as const, ...v } } } }) as unknown as InterviewRecord

  it('writes over the server\'s own values: its change sets, a clear, a provider\'s default and a fact', () => {
    for (const [basis, source] of [['change_set', 'change_set'], ['cleared', 'turn'], ['provider_default', 'provider:aws'], ['fact', 'fact:f-1']]) {
      const r = run(set(), { files: classed(), record: holding({ basis, source }) })
      expect(written(r, 'attributes/components/c-api.json').attributes.encryption_at_rest, basis).toBe('aes')
    }
  })

  it('never writes over a person\'s answer, a value someone edited, or one in quarantine', () => {
    expect(refused(() => run(set(), { files: classed(), record: holding({ basis: 'person', source: 'person' }) }))[0]!.code).toBe('value_not_server_owned')
    expect(refused(() => run(set(), { files: classed(), record: holding({ basis: 'change_set', source: 'change_set', edited: true }) }))[0]!.code).toBe('value_not_server_owned')
    // Nor one the record holds in quarantine (a record this machine can't vouch for), whatever its basis.
    expect(refused(() => run(set(), { files: classed(), record: holding({ basis: 'fact', source: 'fact:f-1', quarantined: true }) }))[0]!.code).toBe('value_not_server_owned')
  })

  it('refuses a write a stated fact excepts, before anything else is weighed (a server-owned value included)', () => {
    const seen: Array<[string, string]> = []
    const exceptedByFact = (id: string, key: string) => {
      seen.push([id, key])
      return true
    }
    expect(refused(() => run(set(), { files: classed(), exceptedByFact }))[0]!.code).toBe('excepted_by_fact')
    expect(seen).toEqual([['c-api', 'encryption_at_rest']])
    // Over a value the set could write over otherwise, and over one it could not: the exception is what is said.
    expect(refused(() => run(set(), { files: classed(), record: holding({ basis: 'change_set', source: 'change_set' }), exceptedByFact }))[0]!.code).toBe('excepted_by_fact')
    expect(refused(() => run(set(), { files: classed(), record: holding({ basis: 'person', source: 'person' }), exceptedByFact }))[0]!.code).toBe('excepted_by_fact')
    // Without the predicate, or with it false, the same write lands.
    expect(written(run(set(), { files: classed() }), 'attributes/components/c-api.json').attributes.encryption_at_rest).toBe('aes')
    expect(written(run(set(), { files: classed(), exceptedByFact: () => false }), 'attributes/components/c-api.json').attributes.encryption_at_rest).toBe('aes')
  })

  it('records a provider\'s default as such, and refuses a basis that is not one', () => {
    const r = run(set({ basis: 'provider_default', provider: 'aws:rds' }), { files: classed() })
    expect(r.record.setValues).toEqual([{ elementId: 'c-api', field: 'encryption_at_rest', value: 'aes', basis: 'provider_default', source: 'provider:aws:rds' }])
    expect(run(set(), { files: classed() }).record.setValues[0]).toMatchObject({ basis: 'change_set', source: 'change_set' })
    for (const bad of [{ provider: 'aws' }, { basis: 'provider_default' }, { basis: 'person', provider: 'aws' }, { basis: 'provider_default', provider: 'a b' }]) {
      expect(refused(() => run(set(bad), { files: classed() }))[0]!.code, JSON.stringify(bad)).toBe('basis_invalid')
    }
  })

})

describe('the whole set', () => {
  it('gives every error, each with its index, and writes nothing', () => {
    const errs = refused(() => run([part('c-a'), { op: 'element.upsert', id: 'c-b', kind: 'component', name: 'B', zone: 'INTERNAL' }, part('c-c', { parent: 'b-none' })]))
    expect(errs.map((e) => [e.index, e.code])).toEqual([[1, 'op_invalid'], [2, 'parent_not_found']])
  })

  it('refuses a model past its element bound and its depth', () => {
    const many = Array.from({ length: 500 }, (_, i) => part(`c-${i}`))
    const big = files()
    const s = JSON.parse(big.get('structure.json')!.toString())
    s.defaultBoundary.boundaries[0].components.push(...Array.from({ length: 4600 }, (_, i) => ({ id: `e-${i}`, name: 'e', type: 'PROCESS', positionX: 0, positionY: 0 })))
    big.set('structure.json', J(s))
    expect(refused(() => run(many, { files: big })).map((e) => e.code)).toContain('model_too_large')
    const deep = Array.from({ length: 33 }, (_, i) => ({ op: 'element.upsert', id: `b-${i}`, kind: 'boundary', name: 'b', parent: i === 0 ? 'b-root' : `b-${i - 1}` }))
    expect(refused(() => run(deep)).map((e) => e.code)).toContain('model_too_deep')
  })

  it('refuses a file that would pass what the transaction reads back (8 MB), counted in bytes', () => {
    const f = files()
    const st = JSON.parse(f.get('structure.json')!.toString())
    st.defaultBoundary.description = 'x'.repeat(8 * 1024 * 1024 - 5000)
    f.set('structure.json', J(st))
    // 3000 characters, 6000 bytes: past the cap only when counted in bytes.
    const errs = refused(() => run([part('c-big', { description: '\u{E9}'.repeat(3000) })], { files: f }))
    expect(errs.map((e) => e.code)).toContain('file_too_large')
  })

  it('refuses a part that would write more files than its commit has time for', () => {
    // A classed part writes two files: 126 of them and the structure pass 250, 120 of them fit.
    const many = Array.from({ length: 126 }, (_, i) => part(`c-${i}`))
    const classed = many.map((p) => ({ op: 'class.set', element_id: p.id, class_id: 'cls-svc' }))
    expect(refused(() => run([...many, ...classed])).map((e) => e.code)).toContain('part_too_large')
    expect(() => run([...many.slice(0, 120), ...classed.slice(0, 120)])).not.toThrow()
  })

  it('refuses an id that differs only in letter case from another element', () => {
    expect(refused(() => run([part('C-API')]))[0]!.code).toBe('id_case_collision')
  })

  it('a flow may come before its parts in the set: its ends are checked after the whole set', () => {
    const r = run([{ op: 'flow.upsert', id: 'f-1', name: 'Q', source: 'c-api', target: 'c-db' }, part('c-db')])
    expect(written(r, 'dataflows.json').dataFlows).toHaveLength(1)
  })

  it('refuses a file not in the model format, never throws on it', () => {
    for (const [rel, v] of [['structure.json', {}], ['dataflows.json', { dataFlows: 'x' }], ['manifest.json', 5], ['.dethereal/scope.json', 'x'], ['data-items.json', [1]]] as const) {
      expect(refused(() => run([{ op: 'manifest.set', description: 'x' }], { files: files({ [rel]: v }) }))[0]!.code, rel).toBe('file_unreadable')
    }
  })

  it('keeps the other keys of dataflows.json and data-items.json', () => {
    const r = run([part('c-db'), { op: 'flow.upsert', id: 'f-1', name: 'Q', source: 'c-api', target: 'c-db' }], { files: files({ 'dataflows.json': { dataFlows: [], note: 'kept' } }) })
    expect(written(r, 'dataflows.json').note).toBe('kept')
  })

  it('a new id goes into the record even when the files already hold it', () => {
    const f = files()
    const r = run([{ op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API' }], { files: f })
    expect(r.record.addIds).toEqual(['c-api'])
    expect(run([{ op: 'element.upsert', id: 'c-api', kind: 'component', name: 'API' }], { files: f, record: { ...emptyRecord(), ids: [{ local: 'c-api' }] } }).record.addIds).toEqual([])
  })

  it('applied twice, writes nothing the second time', () => {
    const ops = [part('c-db'), { op: 'flow.upsert', id: 'f-1', name: 'Q', source: 'c-api', target: 'c-db' }, { op: 'class.set', element_id: 'c-api', class_id: 'cls-svc' }, { op: 'scope.set', key: 'depth', value: 'design' }]
    const first = run(ops)
    const after = files()
    for (const w of first.writes) after.set(w.rel, Buffer.from(w.content))
    const second = run(ops, { files: after })
    expect(second.writes).toEqual([])
    expect(second.removes).toEqual([])
  })

  it('stages in the safe order: attribute files first, the files that refer to them after, removals last', () => {
    const r = run([{ op: 'class.set', element_id: 'c-api', class_id: 'cls-svc' }, { op: 'manifest.set', description: 'New' }, { op: 'scope.set', key: 'depth', value: 'design' }])
    const order = r.writes.map((w) => w.rel)
    expect(order.indexOf('attributes/components/c-api.json')).toBeLessThan(order.indexOf('structure.json'))
    expect(order.indexOf('structure.json')).toBeLessThan(order.indexOf('manifest.json'))
    expect(order.at(-1)).toBe('.dethereal/scope.json')
  })

  it('never rewrites a file whose content did not change, whatever its formatting', () => {
    const f = files()
    f.set('structure.json', Buffer.from(JSON.stringify(JSON.parse(f.get('structure.json')!.toString()))))
    expect(run([{ op: 'manifest.set', description: 'Changed' }], { files: f }).writes.map((w) => w.rel)).toEqual(['manifest.json'])
  })

  it('the model\'s own entries for its description and the synced scope keys only', () => {
    expect(run([{ op: 'manifest.set', description: 'Changed' }]).unpushed).toEqual(['model:'])
    expect(run([{ op: 'scope.set', key: 'depth', value: 'design' }]).unpushed).toEqual(['model:'])
    expect(run([{ op: 'scope.set', key: 'crown_jewels', value: ['Orders'] }]).unpushed).toEqual([])
  })

  it('a new folder: the model boundary from the manifest, and manifest_required without a name', () => {
    const f = files({ 'structure.json': null, 'manifest.json': null })
    expect(refused(() => run([part('c-x', { parent: 'b-root' })], { files: f }))[0]!.code).toBe('manifest_required')
    const r = run([{ op: 'manifest.set', name: 'New model' }, { op: 'element.upsert', id: 'c-x', kind: 'component', name: 'X', position: { x: 0, y: 0 } }], { files: f, templates: null })
    expect(written(r, 'structure.json').defaultBoundary).toMatchObject({ id: 'b-dry-run', name: 'New model' })
    // The model boundary made here is recorded like the part: the first save's mapping gives it its platform id, and
    // a later turn that names it as a parent lands on the platform's.
    expect(r.record.addIds).toEqual(['b-dry-run', 'c-x'])
    const saved = remapRecord(applyRecordUpdate(emptyRecord(), r.record), new Map([['b-dry-run', 'P-ROOT'], ['c-x', 'P-X']]))
    expect(translateId(saved, 'b-dry-run', new Set(['P-ROOT', 'P-X']))).toBe('P-ROOT')
    // A model that already has its boundary records nothing for it.
    expect(run([part('c-db')]).record.addIds).toEqual(['c-db'])
  })
})

describe('the record', () => {
  it('raises unpushed_gen only for a set that changed a file, and wraps it', () => {
    const changedSet = run([part('c-db')])
    expect(changedSet.record.changed).toBe(true)
    expect(applyRecordUpdate({ ...emptyRecord(), unpushed_gen: 4 }, changedSet.record).unpushed_gen).toBe(5)
    expect(applyRecordUpdate(emptyRecord(), changedSet.record).unpushed_gen).toBe(1)
    expect(applyRecordUpdate({ ...emptyRecord(), unpushed_gen: Number.MAX_SAFE_INTEGER }, changedSet.record).unpushed_gen).toBe(1)
    const after = files()
    for (const w of changedSet.writes) after.set(w.rel, Buffer.from(w.content))
    const noop = run([part('c-db')], { files: after })
    expect(noop.record.changed).toBe(false)
    expect(applyRecordUpdate({ ...emptyRecord(), unpushed_gen: 4 }, noop.record).unpushed_gen).toBe(4)
  })

  it('keeps a cleared value through an update, and every other key', () => {
    const cleared = { basis: 'cleared', value: null, written_by_server: true as const, was_sha256: 'a'.repeat(64) }
    const record = { ...emptyRecord(), parts_reached: 2, values: { 'c-api': { encryption_at_rest: cleared } } } as unknown as InterviewRecord
    const next = applyRecordUpdate(record, { addIds: ['c-new'], dropIds: [], setValues: [{ elementId: 'c-new', field: 'monitoring_tools', value: ['siem'], basis: 'change_set', source: 'change_set' }], dropValuesFor: [] })
    expect((next.values as Record<string, Record<string, unknown>>)['c-api']!.encryption_at_rest).toEqual(cleared)
    expect((next as unknown as { parts_reached: number }).parts_reached).toBe(2)
  })

  it('a removal drops the id mapping, so the same local id later is a new element, never the old platform one', () => {
    // After a save the files name the element by its platform id; the record maps the agent's local id to it.
    const f = files()
    const st = JSON.parse(f.get('structure.json')!.toString())
    st.defaultBoundary.boundaries[0].components[0].id = 'plat-77'
    f.set('structure.json', J(st))
    const record: InterviewRecord = { ...emptyRecord(), ids: [{ local: 'c-api', platform: 'plat-77' }] }
    const removed = run([{ op: 'element.remove', id: 'plat-77' }], { files: f, record })
    expect(removed.record.dropIds).toEqual(['c-api'])
    const after = applyRecordUpdate(record, removed.record)
    expect(after.ids).toEqual([])
    // The next turn re-adds c-api: with no mapping left, the id stays local and the element is new.
    const f2 = files()
    for (const w of removed.writes) f2.set(w.rel, Buffer.from(w.content))
    const readded = run([{ op: 'element.upsert', id: 'c-api', kind: 'external_entity', name: 'API', parent: 'b-app', position: { x: 0, y: 0 } }], { files: f2, record: after })
    const s = written(readded, 'structure.json')
    const ids = JSON.stringify(s)
    expect(ids).toContain('"c-api"')
    expect(ids).not.toContain('plat-77')
    expect(readded.record.addIds).toEqual(['c-api'])
  })

  it('adds new ids, drops removed ones unless they have a platform id, and sets and drops values', () => {
    const record: InterviewRecord = { ...emptyRecord(), ids: [{ local: 'c-api', platform: 'plat-1' }, { local: 'c-old' }], values: { 'c-old': { encryption_at_rest: { basis: 'change_set', value: 'x', source: 'change_set', written_by_server: true } } } }
    const next = applyRecordUpdate(record, { addIds: ['c-new'], dropIds: ['c-old'], setValues: [{ elementId: 'c-new', field: 'encryption_at_rest', value: 'aes', basis: 'change_set', source: 'change_set' }], dropValuesFor: ['c-old'] })
    expect(next.ids).toEqual([{ local: 'c-api', platform: 'plat-1' }, { local: 'c-new' }])
    expect(next.values).toEqual({ 'c-new': { encryption_at_rest: { basis: 'change_set', value: 'aes', source: 'change_set', written_by_server: true } } })
  })
})
