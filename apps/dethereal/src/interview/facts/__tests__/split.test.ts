import { describe, expect, it } from 'vitest'
import { factModel, type FactClass } from '../model-view.js'
import { hopBucket, isSystemPart, namesCacheOrQueue, split, type FactScope, type Split } from '../split.js'

// A shop: a customer's browser and staff reach the web app and the admin app through an ingress; the apps use a
// database, a Redis cache and a queue; the database is copied to an export store; a payment provider and a managed
// identity provider sit outside; an unclassed worker and an "Upstream API" sit inside.
const classes = new Map<string, FactClass>([
  ['k-browser', { name: 'Web Browser / Client Application', category: 'Client Devices' }],
  ['k-admin', { name: 'Administrator', category: 'External Actors' }],
  ['k-app', { name: 'Application Service', category: 'Application Processing' }],
  ['k-db', { name: 'Relational Database', category: 'Data Storage' }],
  ['k-redis', { name: 'In-Memory Cache', category: 'Data Storage' }],
  ['k-mq', { name: 'Message Queue', category: 'Messaging' }],
  ['k-ext', { name: 'Payment Service Provider', category: 'External Services' }],
  ['k-idp', { name: 'Identity Provider', category: 'Identity & Access' }],
  ['k-lb', { name: 'Load Balancer', category: 'Network' }],
])
const comp = (id: string, type: string, classId: string | null, name = id) => ({ id, name, type, positionX: 0, positionY: 0, ...(classId ? { classData: { id: classId } } : {}) })
const structure = {
  defaultBoundary: {
    id: 'b-root', name: 'Root',
    components: [comp('customer', 'EXTERNAL_ENTITY', 'k-browser', 'Customer'), comp('staff', 'EXTERNAL_ENTITY', 'k-admin', 'Staff')],
    boundaries: [
      {
        id: 'b-vpc', name: 'VPC',
        components: [comp('ingress', 'PROCESS', 'k-lb', 'Ingress')],
        boundaries: [
          {
            id: 'b-app', name: 'App tier',
            components: [
              comp('web', 'PROCESS', 'k-app', 'Web app'), comp('admin', 'PROCESS', 'k-app', 'Admin app'),
              comp('worker', 'PROCESS', null, 'Worker'), comp('upstream', 'PROCESS', 'k-app', 'Upstream API'),
              comp('db', 'STORE', 'k-db', 'Orders DB'), comp('redis', 'STORE', 'k-redis', 'Session store'),
              comp('mq', 'PROCESS', 'k-app', 'Order queue'), comp('export', 'STORE', 'k-db', 'Nightly export'),
            ],
          },
        ],
      },
      { id: 'b-outside', name: 'Providers', components: [comp('psp', 'EXTERNAL_ENTITY', 'k-ext', 'Payments'), comp('idp', 'PROCESS', 'k-idp', 'Entra'), comp('managed-db', 'STORE', 'k-db', 'Managed DB')] },
    ],
  },
}
const flow = (id: string, source: string, target: string) => ({ id, name: id, source: { id: source }, target: { id: target } })
const flows = [
  flow('f-cust-ingress', 'customer', 'ingress'),
  flow('f-staff-ingress', 'staff', 'ingress'),
  flow('f-ingress-web', 'ingress', 'web'),
  flow('f-ingress-admin', 'ingress', 'admin'),
  flow('f-staff-admin', 'staff', 'admin'),
  flow('f-staff-idp', 'staff', 'idp'),
  flow('f-admin-idp', 'admin', 'idp'),
  flow('f-cust-web', 'customer', 'web'),
  flow('f-web-db', 'web', 'db'),
  flow('f-web-redis', 'web', 'redis'),
  flow('f-web-mq', 'web', 'mq'),
  flow('f-web-upstream', 'web', 'upstream'),
  flow('f-db-export', 'db', 'export'),
  flow('f-web-psp', 'web', 'psp'),
  flow('f-worker-db', 'worker', 'db'),
  flow('f-web-customer', 'web', 'customer'),
]
const model = factModel(structure, flows, classes)
const groups = [{ id: 'g-staff', elements: ['staff'] }, { id: 'g-cust', elements: ['customer'] }]
const run = (scope: FactScope): Split => {
  const r = split(model, scope, groups)
  if ('refusal' in r) throw new Error(r.refusal)
  return r
}

describe('a system part', () => {
  it('is classed, inside, not a cache or a queue by whole words', () => {
    expect(isSystemPart(model, 'web')).toBe(true)
    expect(isSystemPart(model, 'upstream')).toBe(true)
    expect(namesCacheOrQueue('Upstream API')).toBe(false)
    expect(isSystemPart(model, 'worker')).toBe(false)
    expect(isSystemPart(model, 'redis')).toBe(false)
    expect(isSystemPart(model, 'mq')).toBe(false)
    expect(isSystemPart(model, 'customer')).toBe(false)
    expect(isSystemPart(model, 'idp')).toBe(false)
    expect(isSystemPart(model, 'managed-db')).toBe(false)
    expect(namesCacheOrQueue('Azure Service Bus')).toBe(true)
    expect(namesCacheOrQueue('Event-Hubs ingest')).toBe(true)
  })

  it('puts a flow in its bucket', () => {
    const f = (id: string) => model.flows.get(id)!
    expect(hopBucket(model, f('f-web-db'))).toBe('internal')
    expect(hopBucket(model, f('f-ingress-web'))).toBe('crossing')
    expect(hopBucket(model, f('f-cust-ingress'))).toBe('outside')
    expect(hopBucket(model, f('f-web-psp'))).toBe('outside')
  })
})

describe('the split, per kind', () => {
  it('sign_in: processes a group reaches directly; carried only with both identity-provider flows', () => {
    expect(run({ kind: 'sign_in', user_groups: ['g-staff'] })).toMatchObject({ targets: ['admin', 'idp', 'ingress'], clearly_covered: ['admin', 'ingress'], likely_different: ['idp'] })
    expect(run({ kind: 'sign_in', user_groups: ['g-staff'], enforcing_place: 'idp' })).toMatchObject({ clearly_covered: ['admin'], likely_different: ['idp', 'ingress'] })
    // A flow from the web app to the customer is not the customer reaching it.
    expect(run({ kind: 'sign_in', user_groups: ['g-cust'] }).targets).toEqual(['ingress', 'web'])
    expect(split(model, { kind: 'sign_in', user_groups: ['g-none'] }, groups)).toEqual({ refusal: 'unknown_group' })
  })

  it('service_identity: flows between the system\'s own parts', () => {
    const s = run({ kind: 'service_identity' })
    expect(s.clearly_covered).toEqual(['f-db-export', 'f-ingress-admin', 'f-ingress-web', 'f-web-db', 'f-web-upstream'])
    for (const f of ['f-web-redis', 'f-web-mq', 'f-worker-db', 'f-admin-idp']) expect(s.likely_different).toContain(f)
    expect(s.targets).not.toContain('f-web-psp')
  })

  it('transit: per hop; into the place only; outside never without a place; both ends the system\'s own', () => {
    const noPlace = run({ kind: 'transit', hop_buckets: ['internal', 'crossing', 'outside'] })
    expect(noPlace.clearly_covered).toEqual(['f-db-export', 'f-ingress-admin', 'f-ingress-web', 'f-web-db', 'f-web-upstream'])
    expect(noPlace.likely_different).toEqual(expect.arrayContaining(['f-cust-ingress', 'f-web-redis', 'f-web-mq', 'f-web-psp']))
    expect(noPlace.buckets!.outside).toContain('f-cust-ingress')
    const ingress = run({ kind: 'transit', enforcing_place: 'ingress' })
    expect(ingress.clearly_covered).toEqual(['f-cust-ingress', 'f-staff-ingress'])
    expect(ingress.likely_different).toEqual(expect.arrayContaining(['f-ingress-web', 'f-ingress-admin']))
    expect(split(model, { kind: 'transit', enforcing_place: 'b-vpc' }, groups)).toEqual({ refusal: 'place_wrong_kind' })
  })

  it('at_rest: the system\'s stores, never a cache, a copy or a managed store', () => {
    const s = run({ kind: 'at_rest' })
    expect(s.clearly_covered).toEqual(['db'])
    expect(s.likely_different).toEqual(['export', 'managed-db', 'redis'])
  })

  it('logging: the system\'s processes, a place narrowing to those that send to it', () => {
    expect(run({ kind: 'logging' }).clearly_covered).toEqual(['admin', 'ingress', 'upstream', 'web'])
    expect(run({ kind: 'logging', enforcing_place: 'db' }).clearly_covered).toEqual(['web'])
  })

  it('reach: nothing without a place; a boundary\'s direct children with no drawn flow from outside it', () => {
    expect(run({ kind: 'reach' }).clearly_covered).toEqual([])
    const app = run({ kind: 'reach', enforcing_place: 'b-app' })
    // The web app has a flow from the customer and from the ingress (outside the app tier): likely different.
    expect(app.clearly_covered).toEqual(['db', 'export', 'upstream'])
    expect(app.likely_different).toContain('web')
    const vpc = run({ kind: 'reach', enforcing_place: 'b-vpc' })
    expect(vpc.clearly_covered).toEqual([])
    const lb = run({ kind: 'reach', enforcing_place: 'ingress' })
    // The web app is also reached by the customer directly, bypassing the ingress.
    expect(lb.clearly_covered).toEqual([])
    expect(lb.likely_different).toEqual(expect.arrayContaining(['web', 'admin']))
    // The place itself is not a part behind it: not this fact's to list.
    expect(lb.likely_different).not.toContain('ingress')
  })

  it('mechanism: downstream of the place only; nothing without one', () => {
    expect(run({ kind: 'mechanism', enforcing_place: 'web' }).clearly_covered).toEqual(['db', 'upstream'])
    expect(run({ kind: 'mechanism', enforcing_place: 'web' }).likely_different).toEqual(expect.arrayContaining(['redis', 'mq', 'psp', 'customer']))
    expect(run({ kind: 'mechanism' }).clearly_covered).toEqual([])
    expect(split(model, { kind: 'mechanism', enforcing_place: 'nope' }, groups)).toEqual({ refusal: 'place_not_in_model' })
  })

  it('sign_in: a part linked to the identity provider is not carried unless the group signs in there', () => {
    const m = factModel(
      { defaultBoundary: { id: 'r', components: [comp('u', 'EXTERNAL_ENTITY', 'k-admin'), comp('app', 'PROCESS', 'k-app'), comp('idp', 'PROCESS', 'k-idp')] } },
      [flow('f1', 'u', 'app'), flow('f2', 'app', 'idp'), flow('f3', 'idp', 'u')],
      classes,
    )
    const r = split(m, { kind: 'sign_in', user_groups: ['g'], enforcing_place: 'idp' }, [{ id: 'g', elements: ['u'] }])
    expect(r).toMatchObject({ clearly_covered: [], likely_different: ['app'] })
  })

  it('reach with a firewall: a part an outside party also reaches directly is likely different, even in a flat model', () => {
    const flat = factModel(
      { defaultBoundary: { id: 'r', components: [comp('customer', 'EXTERNAL_ENTITY', 'k-browser'), comp('fw', 'PROCESS', 'k-lb'), comp('app', 'PROCESS', 'k-app'), comp('svc', 'PROCESS', 'k-app')] } },
      [flow('f1', 'customer', 'fw'), flow('f2', 'fw', 'app'), flow('f3', 'customer', 'app'), flow('f4', 'fw', 'svc')],
      classes,
    )
    const r = split(flat, { kind: 'reach', enforcing_place: 'fw' }, [])
    expect(r).toMatchObject({ clearly_covered: ['svc'] })
    expect((r as Split).likely_different).toEqual(['app'])
  })

  it('reach: a source in a nested outside boundary is outside, at any depth', () => {
    const nested = factModel(
      {
        defaultBoundary: {
          id: 'r', components: [],
          boundaries: [{
            id: 'b-app', components: [comp('fw', 'PROCESS', 'k-lb'), comp('app', 'PROCESS', 'k-app')],
            boundaries: [{ id: 'b-partner', components: [comp('p', 'EXTERNAL_ENTITY', 'k-ext'), comp('mgd', 'PROCESS', 'k-app')], boundaries: [{ id: 'b-deep', components: [comp('deep', 'STORE', 'k-db')] }] }],
          }],
        },
      },
      [flow('f1', 'fw', 'app'), flow('f2', 'mgd', 'app'), flow('f3', 'deep', 'fw')],
      classes,
    )
    expect(isSystemPart(nested, 'deep')).toBe(false)
    expect(split(nested, { kind: 'reach', enforcing_place: 'fw' }, [])).toMatchObject({ clearly_covered: [] })
    expect(split(nested, { kind: 'reach', enforcing_place: 'b-app' }, [])).toMatchObject({ clearly_covered: [] })
  })

  it('names caches, queues and brokers by whole words, camelCase and category; copies by name; people devices never', () => {
    for (const n of ['ElastiCache Cluster', 'Amazon MQ Broker', 'Event Grid Topic', 'MSK Cluster', 'mosquitto', 'order queues', 'caches', 'SessionCache', 'OrderQueue', 'Cache / In-Memory Store']) {
      expect(namesCacheOrQueue(n), n).toBe(true)
    }
    for (const n of ['Upstream API', 'Orders DB', 'Broken-link checker', 'Streamlit app']) expect(namesCacheOrQueue(n), n).toBe(false)
    const m = factModel(
      {
        defaultBoundary: {
          id: 'r', components: [comp('staff', 'EXTERNAL_ENTITY', 'k-admin')],
          boundaries: [{
            id: 'b', components: [
              comp('sessions', 'STORE', 'k-elasti', 'Sessions'), comp('db', 'STORE', 'k-db', 'Orders'), comp('bk', 'STORE', 'k-db', 'Nightly backups'),
              comp('job', 'PROCESS', 'k-app', 'Backup job'), comp('pc', 'PROCESS', 'k-ws', 'Clinic PC'), comp('nodata', 'STORE', 'k-missing', 'Ledger'),
              comp('bus', 'STORE', 'k-msg', 'Orders'),
            ],
          }],
        },
      },
      [flow('f1', 'db', 'job'), flow('f2', 'job', 'bk'), flow('f3', 'staff', 'pc')],
      new Map<string, FactClass>([...classes, ['k-elasti', { name: 'ElastiCache', category: 'Databases' }], ['k-ws', { name: 'User Workstation / Endpoint', category: 'User Devices' }], ['k-msg', { name: 'Topic', category: 'Messaging & Integration' }]]),
    )
    expect(split(m, { kind: 'at_rest' }, [])).toMatchObject({ clearly_covered: ['db'], likely_different: ['bk', 'bus', 'nodata', 'sessions'] })
    expect(split(m, { kind: 'sign_in', user_groups: ['g'] }, [{ id: 'g', elements: ['staff'] }])).toMatchObject({ clearly_covered: [], likely_different: ['pc'] })
  })

  it('mechanism: an upstream part is never a target', () => {
    expect(run({ kind: 'mechanism', enforcing_place: 'web' }).targets).not.toContain('ingress')
  })

  it('covers nothing on a model it can\'t read exactly: a reused id, an entry with no id, a flow it can\'t read', () => {
    const base = (components: unknown[], fls: unknown[]) => factModel({ defaultBoundary: { id: 'r', components, boundaries: [{ id: 'b', components: [comp('db', 'STORE', 'k-db')] }] } }, fls, classes)
    const cases = [
      base([comp('b', 'PROCESS', 'k-app')], []),
      base([comp('db', 'PROCESS', 'k-app')], []),
      base([{ name: 'no id', type: 'PROCESS' }], []),
      base([comp('x', 'GADGET', 'k-app')], []),
      base([], [flow('f', 'db', 'db'), flow('f', 'db', 'db')]),
      base([], [{ id: 'f', source: 'db', target: { id: 'db' } }]),
      factModel({ defaultBoundary: { id: 'r', components: 'x' } }, [], classes),
      factModel({ defaultBoundary: { id: 'r', components: [] } }, 'x', classes),
    ]
    for (const [i, m] of cases.entries()) {
      expect(m.unreadable, String(i)).toBe(true)
      const r = split(m, { kind: 'at_rest' }, [])
      expect('refusal' in r ? [] : r.clearly_covered, String(i)).toEqual([])
    }
    const ok = base([], [flow('f-self', 'db', 'db')])
    expect(ok.unreadable).toBe(false)
    // A flow ending on a boundary has no component end: it reaches nothing and is outside.
    const toBoundary = base([comp('app', 'PROCESS', 'k-app')], [flow('f-b', 'app', 'b')])
    expect(hopBucket(toBoundary, toBoundary.flows.get('f-b')!)).toBe('outside')
  })

  it('never throws on a malformed model, and reads it as nothing', () => {
    const empty = factModel({ defaultBoundary: { id: 'r', components: 'x' } }, [1, null, { id: 'f' }], new Map())
    for (const kind of ['sign_in', 'service_identity', 'transit', 'at_rest', 'logging', 'reach', 'mechanism'] as const) {
      const r = split(empty, { kind }, [])
      expect('refusal' in r ? r.refusal : r.clearly_covered, kind).toEqual([])
    }
    expect(factModel(null, null, new Map()).components.size).toBe(0)
  })
})

describe('the class data from the model files', () => {
  const withClass = (classData: object) => ({ id: 'c', name: 'Hot store', type: 'STORE', positionX: 0, positionY: 0, classData })
  const one = (classData: object, more: unknown[] = []) => factModel({ defaultBoundary: { id: 'r', components: [withClass(classData), ...more] } }, [])

  it('is read from each component\'s classData when none is given', () => {
    const m = one({ id: 'k-db', name: 'Relational Database', category: 'Data Storage' })
    expect(m.classes.get('k-db')).toEqual({ name: 'Relational Database', category: 'Data Storage' })
    expect(isSystemPart(m, 'c')).toBe(true)
  })

  it('makes a class with no category not a system part: a cache classed by hand costs a named question', () => {
    const m = one({ id: 'k-memorydb', name: 'Amazon MemoryDB' })
    expect(isSystemPart(m, 'c')).toBe(false)
    const r = split(m, { kind: 'at_rest' })
    expect('refusal' in r ? null : r.likely_different).toEqual(['c'])
  })

  it('reads one class id with two different class data as a model it can\'t read exactly', () => {
    const twin = { id: 'd', name: 'Other', type: 'STORE', positionX: 0, positionY: 0, classData: { id: 'k-db', name: 'Relational Database', category: 'Key-Value & Cache' } }
    expect(one({ id: 'k-db', name: 'Relational Database', category: 'Data Storage' }, [twin]).unreadable).toBe(true)
    const same = { ...twin, classData: { id: 'k-db', name: 'Relational Database', category: 'Data Storage' } }
    expect(one({ id: 'k-db', name: 'Relational Database', category: 'Data Storage' }, [same]).unreadable).toBe(false)
    // A copy with no category (as the platform exports it) is the same class: read with none, as a pull will read it,
    // whichever copy comes first.
    const exported = { ...twin, classData: { id: 'k-db', name: 'Relational Database' } }
    for (const m of [one({ id: 'k-db', name: 'Relational Database', category: 'Data Storage' }, [exported]), one({ id: 'k-db', name: 'Relational Database' }, [same])]) {
      expect(m.unreadable).toBe(false)
      expect(m.classes.get('k-db')).toEqual({ name: 'Relational Database' })
    }
    // A name both hold and disagree on is still two classes.
    expect(one({ id: 'k-db', name: 'Relational Database' }, [{ ...twin, classData: { id: 'k-db', name: 'Document Store' } }]).unreadable).toBe(true)
  })
})

describe('the likely different, within the fact\'s scope', () => {
  it('an inside TLS fact lists no outside hop', () => {
    const r = run({ kind: 'transit', hop_buckets: ['internal'] })
    const outside = r.buckets!.outside
    expect(outside.length).toBeGreaterThan(0)
    for (const f of outside) expect(r.likely_different).not.toContain(f)
  })

  it('a logging fact sending to a sink lists no store unrelated to it', () => {
    const r = run({ kind: 'logging', enforcing_place: 'upstream' })
    // Only the web app sends to it; the stores don't.
    expect(r.likely_different.filter((id) => model.components.get(id)?.type === 'STORE')).toEqual([])
    const unplaced = run({ kind: 'logging' })
    expect(unplaced.likely_different.filter((id) => model.components.get(id)?.type === 'STORE')).toEqual([])
  })

  it('still lists an uncertain part inside the scope', () => {
    // At rest, with no place: the cache, the copy and the outside store are stores, so in scope, and uncertain.
    expect(run({ kind: 'at_rest' }).likely_different).toEqual(expect.arrayContaining(['redis', 'export']))
    // Inside hops: the web app's hop to the queue is internal and uncertain.
    expect(run({ kind: 'transit', hop_buckets: ['internal'] }).likely_different).toContain('f-web-mq')
  })
})

