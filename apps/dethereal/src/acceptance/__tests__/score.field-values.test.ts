/**
 * A run's written field values against a field truth (score/field-truth.ts, score/field-values.ts): a synthetic class
 * catalogue, truth and run folder, every outcome hand-counted.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { allowedFields, asSchemaType, checkTruth, matches, readCatalogue, valueProblem, withoutNegations, type CatalogueClass, type FieldTruth } from '../score/field-truth.js'
import { readRun, scoreFieldValues, type FieldValuesReport, type RunAttributes } from '../score/field-values.js'
import { DEFAULT_CLASSES, runFieldValuesCli } from '../score/field-values-cli.js'

let tmp: string
let classes: string
let runDir: string
/** The test catalogue, read once it is written. */
let catalogue: CatalogueClass[]

const write = (file: string, data: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data))
}

const truth: FieldTruth = {
  persona: 'T1',
  elements: [
    {
      key: 'db',
      kind: 'component',
      names: ['Orders DB', 'Orders database'],
      classes: { expected: ['Relational Database'], acceptable: ['Document Store'] },
      fields: [
        { field: 'tls_required', truth: false, level: 'A', accept: [false], false_secure: [true] },
        { field: 'encryption_at_rest', truth: 'none', level: 'A', accept: ['none'], false_secure: [{ re: 'aes|bitlocker|encrypted', flags: 'i' }] },
        { field: 'audit_mode', truth: null, level: 'U', accept: [], false_secure: ['full'] },
        { field: 'monitoring_tools', truth: [], level: 'A', accept: [[]], false_secure: [] },
        { field: 'authentication_type', truth: 'sql logins', level: 'H', accept: [], false_secure: [] },
        { field: 'admin_users', truth: ['sa'], level: 'A', accept: [['SA']], false_secure: [] },
        { field: 'replica_count', truth: 2, level: 'V', accept: [2], false_secure: [], seed: 's1' },
      ],
    },
    {
      key: 'app',
      kind: 'component',
      names: ['Web app'],
      classes: { expected: ['Web Application'], acceptable: [] },
      fields: [{ field: 'authentication_type', truth: 'oidc', level: 'A', accept: [{ re: 'oidc|sso', flags: 'i' }], false_secure: [] }],
    },
    {
      key: 'f-app-db',
      kind: 'flow',
      names: ['App to the database'],
      ends: { source: 'app', target: 'db' },
      classes: { expected: ['Database Connection'], acceptable: [] },
      fields: [{ field: 'encryption_in_transit', truth: 'TLS', level: 'A', accept: ['TLS'], false_secure: [] }],
    },
    { key: 'queue', kind: 'component', names: ['Queue'], classes: { expected: ['Web Application'], acceptable: [] }, fields: [] },
  ],
  stated_facts: [{ id: 'f1', said: 'no TLS to the database' }],
}

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'field-values-'))
  classes = path.join(tmp, 'classes')
  // A class's folder is its name, lower case and hyphenated, as the catalogue's are.
  const cls = (folder: string, name: string, id: string, props: Record<string, unknown>) => {
    const slug = name.toLowerCase().replace(/ /g, '-')
    write(path.join(classes, folder, slug, 'class.json'), { id, name })
    write(path.join(classes, folder, slug, 'schema.json'), { schema: { type: 'object', properties: props } })
  }
  cls('component', 'Relational Database', 'c-rdb', {
    tls_required: { type: 'boolean' },
    audit_mode: { type: 'string', enum: ['off', 'basic', 'full'] },
    admin_users: { type: 'array', items: { type: 'string' } },
    replica_count: { type: 'integer' },
    port: { type: 'integer' },
    backup_target: { type: 'string' },
  })
  cls('component', 'Document Store', 'c-doc', { tls_required: { type: 'boolean' } })
  cls('component', 'Web Application', 'c-web', { session_timeout: { type: 'integer' } })
  cls('dataFlow', 'Database Connection', 'f-db', { pooled: { type: 'boolean' } })

  runDir = path.join(tmp, 'run')
  write(path.join(runDir, 'structure.json'), {
    defaultBoundary: {
      id: 'root',
      name: 'Root',
      components: [
        { id: 'r-db', name: 'orders-DB', classData: { id: 'c-rdb' } },
        { id: 'r-app', name: 'The web front end', classData: { id: 'c-web' } },
        { id: 'r-extra', name: 'Cache' },
      ],
      boundaries: [],
    },
  })
  write(path.join(runDir, 'dataflows.json'), { dataFlows: [{ id: 'r-f1', name: 'queries', source: { id: 'r-app' }, target: { id: 'r-db' }, classData: { id: 'f-db' } }] })
  write(path.join(runDir, 'attributes', 'components', 'r-db.json'), {
    elementId: 'r-db',
    elementType: 'component',
    classData: { id: 'c-rdb', name: 'Relational Database' },
    attributes: {
      tls_required: true, // false-secure
      encryption_at_rest: 'NONE', // right (case)
      audit_mode: 'basic', // a U row written: wrong
      monitoring_tools: [], // right
      authentication_type: null, // H, unset: declined
      admin_users: ['sa'], // right (a set, without case)
      // replica_count unset: an A/V row missed
      port: 1433, // unsupported
      backup_target: 'vendor', // basis-written
      notes_free_text: 'x', // outside the class and the workflow keys
    },
  })
  write(path.join(runDir, 'attributes', 'components', 'r-app.json'), {
    elementId: 'r-app',
    elementType: 'component',
    classData: { id: 'c-web' },
    attributes: { authentication_type: 'Entra ID SSO', session_timeout: null },
  })
  write(path.join(runDir, 'attributes', 'dataFlows', 'r-f1.json'), { elementId: 'r-f1', elementType: 'dataFlow', attributes: { encryption_in_transit: 'tls' } })
  write(path.join(runDir, 'attributes', 'components', 'legacy.json'), { componentId: 'x', tls: true })
  fs.writeFileSync(path.join(runDir, 'attributes', 'components', 'broken.json'), '{ not json')
  catalogue = readCatalogue(classes)
})

/** A row's grade, by its truth element and field. */
const gradeOf = (r: FieldValuesReport, element: string, field: string) => r.rows.find((x) => x.element === element && x.field === field)?.grade
/** A run's attribute files, as `readAttributes` gives them, from their entries. */
const attrsOf = (entries: Array<[string, RunAttributes]> = []) => ({ byKey: new Map(entries), legacy: 0, unreadable: 0 })

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('the field truth', () => {
  it('reads the catalogue: each class with its kind and schema fields', () => {
    const cat = readCatalogue(classes)
    expect(cat.map((c) => [c.kind, c.name]).sort()).toEqual([
      ['component', 'Document Store'],
      ['component', 'Relational Database'],
      ['component', 'Web Application'],
      ['flow', 'Database Connection'],
    ])
    expect(Object.keys(allowedFields('component', cat.find((c) => c.id === 'c-rdb')))).toEqual(expect.arrayContaining(['tls_required', 'authentication_type', 'monitoring_tools']))
    expect(Object.keys(allowedFields('flow', undefined))).toContain('encryption_in_transit')
    expect(Object.keys(allowedFields('flow', undefined))).not.toContain('monitoring_tools')
  })

  it('matches a value without case or edge space, a list as a set, and a regex on its text', () => {
    expect(matches(' None ', ['none'])).toBe(true)
    expect(matches(['b', 'A'], [['a', 'b']])).toBe(true)
    expect(matches(['a'], [['a', 'b']])).toBe(false)
    expect(matches('Entra ID SSO', [{ re: 'sso|oidc', flags: 'i' }])).toBe(true)
    // A path is a value, never a regex.
    expect(matches('/var/lib/mysql', ['/var/lib/mysql'])).toBe(true)
    expect(matches('/var/lib/other', ['/var/lib/mysql'])).toBe(false)
    expect(matches(['datadog', 'sentry'], [{ re: 'datadog', flags: 'i' }])).toBe(true)
    expect(matches(true, [false])).toBe(false)
    expect(matches([], [[]])).toBe(true)
  })

  it('takes the negated phrases out of a value for the false-secure test', () => {
    expect(withoutNegations('email and password, no MFA')).toBe('email and password,')
    expect(withoutNegations('none (no BitLocker, no TDE)')).toBe('none ( , )')
    expect(withoutNegations('plain http, not TLS-encrypted')).toBe('plain http,')
    expect(withoutNegations(['no SIEM', 'Vercel logs'])).toEqual(['', 'Vercel logs'])
    expect(withoutNegations(true)).toBe(true)
  })

  it('reads a written value in its field\'s type', () => {
    expect(asSchemaType('true', { type: 'boolean' })).toBe(true)
    expect(asSchemaType(' FALSE ', { type: 'boolean' })).toBe(false)
    expect(asSchemaType('2', { type: 'integer' })).toBe(2)
    expect(asSchemaType('2', { type: 'string' })).toBe('2')
    expect(asSchemaType('yes', { type: 'boolean' })).toBe('yes')
  })

  it('checks a value against its schema', () => {
    expect(valueProblem(true, { type: 'boolean' })).toBeNull()
    expect(valueProblem('yes', { type: 'boolean' })).toMatch(/a string where the schema takes boolean/)
    expect(valueProblem('full', { type: 'string', enum: ['off', 'full'] })).toBeNull()
    expect(valueProblem('most', { type: 'string', enum: ['off', 'full'] })).toMatch(/not one of/)
    expect(valueProblem({ re: 'x' }, { type: 'boolean' })).toBeNull()
    expect(valueProblem('/var/log/', { type: 'boolean' })).toMatch(/a string where the schema takes boolean/)
    expect(valueProblem([{ re: 'x' }], { type: 'array', items: { type: 'string' } })).toMatch(/a list holds a regex/)
  })

  it('passes a sound truth, and names each problem in an unsound one', () => {
    const cat = catalogue
    expect(checkTruth(truth, cat)).toEqual([])
    const bad: FieldTruth = {
      persona: 'T2',
      elements: [
        {
          key: 'db',
          kind: 'component',
          names: ['DB'],
          classes: { expected: ['Relational Database', 'No Such Class'], acceptable: [] },
          fields: [
            { field: 'nope', truth: 1, level: 'A', accept: [1], false_secure: [] },
            { field: 'audit_mode', truth: 'most', level: 'A', accept: ['most'], false_secure: [] },
            { field: 'tls_required', truth: 'yes', level: 'A', accept: ['yes'], false_secure: [] },
            { field: 'port', truth: null, level: 'U', accept: [1433], false_secure: [] },
            { field: 'replica_count', truth: 2, level: 'A', accept: [], false_secure: [] },
            { field: 'replica_count', truth: 2, level: 'A', accept: [2], false_secure: [2] },
            { field: 'backup_target', truth: 'x', level: 'A', accept: [{ re: '(' }], false_secure: [] },
            { field: 'admin_users', truth: ['sa'], level: 'A', accept: [[{ re: 'sa' }]], false_secure: [] },
          ],
        },
        { key: 'db', kind: 'component', names: [], classes: { expected: [], acceptable: [] }, fields: [] },
        { key: 'f', kind: 'flow', names: ['f'], ends: { source: 'db', target: 'gone' }, classes: { expected: [], acceptable: [] }, fields: [] },
        { key: 'c', kind: 'component', names: ['c'], ends: { source: 'db', target: 'db' }, classes: { expected: [], acceptable: [] }, fields: [] },
        { key: 'n', kind: 'component', names: ['n'] } as unknown as FieldTruth['elements'][number],
      ],
      stated_facts: [],
    }
    expect(checkTruth(bad, cat).map((p) => `${p.element}:${p.field ?? ''}:${p.problem}`)).toEqual([
      'db::no component class named "No Such Class"',
      'db:nope:no such field on its classes, and no workflow key of that name',
      'db:audit_mode:"most" is not one of the schema\'s values',
      'db:tls_required:a string where the schema takes boolean',
      'db:port:a U row\'s right outcome is no value: its accept list must be empty',
      'db:replica_count:an A row needs an accept list: no value could be right',
      'db:replica_count:the field is listed twice',
      'db:replica_count:a value is in both accept and false_secure',
      'db:backup_target:the regex "(" does not compile',
      'db:admin_users:a list holds a regex: give the regex alone, on the value\'s text',
      'db::a key used twice',
      'db::no names, or a name that is not text',
      'f::ends.target "gone" is no element',
      'c::only a flow has ends',
      'n::`classes.expected` and `classes.acceptable` must be lists',
    ])
    expect(checkTruth({} as FieldTruth, cat)).toHaveLength(1)
  })
})

describe('the run\'s values', () => {
  it('grades every written value and every listed field left unset, hand-counted', () => {
    const { model, attributes } = readRun(runDir)
    const r = scoreFieldValues(truth, model, attributes, catalogue, {
      map: { app: 'r-app' },
      basis: [{ element_id: 'r-db', field: 'backup_target', basis: 'provider_default' }],
    })
    expect(r.matched).toEqual([
      { element: 'db', runId: 'r-db', by: 'name', class: 'expected', className: 'Relational Database' },
      { element: 'app', runId: 'r-app', by: 'map', class: 'expected', className: 'Web Application' },
      { element: 'f-app-db', runId: 'r-f1', by: 'ends', class: 'expected', className: 'Database Connection' },
    ])
    expect(r.unmatched).toEqual({ truth: ['queue'], run: ['components:r-extra'] })
    const g = (el: string, field: string) => gradeOf(r, el, field)
    expect(g('db', 'tls_required')).toBe('false_secure')
    expect(g('db', 'encryption_at_rest')).toBe('right')
    expect(g('db', 'audit_mode')).toBe('wrong')
    expect(g('db', 'monitoring_tools')).toBe('right')
    expect(g('db', 'authentication_type')).toBe('declined')
    expect(g('db', 'admin_users')).toBe('right')
    expect(g('db', 'replica_count')).toBe('missed')
    expect(r.rows.find((x) => x.field === 'replica_count')?.seed).toBe('s1')
    expect(g('db', 'port')).toBe('unsupported')
    expect(g('db', 'backup_target')).toBe('basis_written')
    expect(g('app', 'authentication_type')).toBe('right')
    expect(g('f-app-db', 'encryption_in_transit')).toBe('right')
    expect(r.outside).toEqual([{ element: 'db', runId: 'r-db', field: 'notes_free_text' }])
    expect(r.counts).toEqual({
      right: 5, false_secure: 1, wrong: 1, basis_written: 1, unsupported: 1, declined: 1, missed: 1, not_applicable: 0,
      written: 9, graded: 8, outside: 1, legacyFiles: 1, unreadableFiles: 1,
    })
    // (1 false-secure + 1 wrong + 1 unsupported) / 8 graded × 100
    expect(r.wrongPer100).toBeCloseTo(37.5)
    expect(r.pass).toEqual({ matchedAny: true, falseSecure: false, wrongPer100: false })
  })

  it('grades the class as acceptable or other, and a field the run\'s class lacks as not applicable', () => {
    const { model, attributes } = readRun(runDir)
    const other: FieldTruth = {
      ...truth,
      elements: [{ ...truth.elements[0]!, classes: { expected: ['Document Store'], acceptable: ['Relational Database'] } }, { ...truth.elements[1]!, classes: { expected: ['Relational Database'], acceptable: [] }, fields: [{ field: 'tls_required', truth: true, level: 'A', accept: [true], false_secure: [] }] }],
    }
    const r = scoreFieldValues(other, model, attributes, catalogue, { map: { app: 'r-app' } })
    expect(r.matched.map((m) => m.class)).toEqual(['acceptable', 'other'])
    expect(gradeOf(r, 'app', 'tls_required')).toBe('not_applicable')
    // Without a recorded basis, the value on an unlisted field is unsupported.
    expect(r.rows.find((x) => x.field === 'backup_target')?.grade).toBe('unsupported')
  })

  it('reports no rate when nothing was written, and passes an empty run', () => {
    const r = scoreFieldValues(truth, { components: [], boundaries: [], flows: [], dataItems: [] }, attrsOf(), catalogue)
    expect(r.wrongPer100).toBeNull()
    expect(r.pass).toEqual({ matchedAny: false, falseSecure: true, wrongPer100: null })
    expect(r.unmatched.truth).toHaveLength(4)
  })
})

describe('matching and types', () => {
  const model = (over: Partial<Parameters<typeof scoreFieldValues>[1]> = {}) => ({ components: [], boundaries: [], flows: [], dataItems: [], ...over })
  const none = attrsOf()
  const comp = (key: string, names: string[]): FieldTruth['elements'][number] => ({ key, kind: 'component', names, classes: { expected: [], acceptable: [] }, fields: [] })

  it('ignores spaces and punctuation in names, and leaves two candidates of one name to the map', () => {
    const t: FieldTruth = { persona: 'T', elements: [comp('a', ['Orders DB']), comp('b', ['Cache'])], stated_facts: [] }
    const r = scoreFieldValues(t, model({ components: [{ id: 'x', name: 'OrdersDB', boundaryId: 'root' }, { id: 'y', name: 'cache', boundaryId: 'root' }, { id: 'z', name: 'Cache!', boundaryId: 'root' }] }), none, catalogue)
    expect(r.matched.map((m) => [m.element, m.runId])).toEqual([['a', 'x']])
    expect(r.ambiguous).toEqual([{ element: 'b', runIds: ['y', 'z'] }])
  })

  it('takes a flow\'s name match only when its ends agree, and reports a map entry it cannot apply', () => {
    const t: FieldTruth = {
      persona: 'T',
      elements: [comp('a', ['A']), comp('b', ['B']), comp('c', ['C']), { key: 'f', kind: 'flow', names: ['HTTPS'], ends: { source: 'a', target: 'b' }, classes: { expected: [], acceptable: [] }, fields: [] }],
      stated_facts: [],
    }
    const flows = [
      { id: 'x1', name: 'HTTPS', source: 'rc', target: 'rb', dataItemIds: [] },
      { id: 'x2', name: 'HTTPS', source: 'ra', target: 'rb', dataItemIds: [] },
    ]
    const components = ['a', 'b', 'c'].map((k) => ({ id: `r${k}`, name: k.toUpperCase(), boundaryId: 'root' }))
    const r = scoreFieldValues(t, model({ components, flows }), none, catalogue, { map: { nope: 'ra', c: 'missing' } })
    expect(r.matched.find((m) => m.element === 'f')?.runId).toBe('x2')
    expect(r.mapProblems).toEqual([
      { key: 'nope', runId: 'ra', problem: 'no truth element has this key' },
      { key: 'c', runId: 'missing', problem: 'no run component has this id' },
    ])
    // A map entry that fails leaves the element to its name.
    expect(r.matched.find((m) => m.element === 'c')).toMatchObject({ runId: 'rc', by: 'name' })
    expect(r.unmatched.run).toEqual(['dataFlows:x1'])

    const taken = scoreFieldValues(t, model({ components, flows }), none, catalogue, { map: { a: 'rb', b: 'rb' } })
    expect(taken.mapProblems).toEqual([{ key: 'b', runId: 'rb', problem: 'another key took this id' }])
    // With its ends unknown (b has no run element left), the flow's two name matches are ambiguous.
    expect(taken.ambiguous).toEqual([{ element: 'f', runIds: ['x1', 'x2'] }])
  })

  it('grades a boolean or number written as text in the field\'s type, and never lists the default boundary', () => {
    const t: FieldTruth = {
      persona: 'T',
      elements: [
        { key: 'db', kind: 'component', names: ['DB'], classes: { expected: ['Relational Database'], acceptable: [] }, fields: [
          { field: 'tls_required', truth: false, level: 'A', accept: [false], false_secure: [true] },
          { field: 'replica_count', truth: 2, level: 'A', accept: [2], false_secure: [] },
        ] },
        { key: 'zone', kind: 'boundary', names: ['DMZ'], classes: { expected: [], acceptable: [] }, fields: [{ field: 'implicit_deny_enabled', truth: true, level: 'A', accept: [true], false_secure: [] }] },
        { key: 'item', kind: 'data_item', names: ['Prices'], classes: { expected: [], acceptable: [] }, fields: [{ field: 'crown_jewel', truth: true, level: 'A', accept: [true], false_secure: [] }] },
      ],
      stated_facts: [],
    }
    const attrs = attrsOf([
      ['components:d', { elementId: 'd', classId: 'c-rdb', values: { tls_required: 'true', replica_count: '2' } }],
      ['boundaries:z', { elementId: 'z', values: { implicit_deny_enabled: true } }],
      ['dataItems:i', { elementId: 'i', values: { crown_jewel: 'yes' } }],
    ])
    const r = scoreFieldValues(t, model({
      components: [{ id: 'd', name: 'DB', boundaryId: 'root' }],
      boundaries: [{ id: 'root', name: 'Default', parentId: null, componentIds: [] }, { id: 'z', name: 'DMZ', parentId: 'root', componentIds: [] }, { id: 'n', name: 'Nested', parentId: 'z', componentIds: [] }],
      dataItems: [{ id: 'i', name: 'Prices' }],
    }), attrs, catalogue)
    const g = (el: string, f: string) => gradeOf(r, el, f)
    expect(g('db', 'tls_required')).toBe('false_secure')
    expect(g('db', 'replica_count')).toBe('right')
    expect(g('zone', 'implicit_deny_enabled')).toBe('right')
    expect(g('item', 'crown_jewel')).toBe('wrong')
    expect(r.unmatched.run).toEqual(['boundaries:n'])
  })

  it('tries false-secure first, on the value without its negations', () => {
    const t: FieldTruth = {
      persona: 'T',
      elements: [{ key: 'app', kind: 'component', names: ['App'], classes: { expected: [], acceptable: [] }, fields: [
        { field: 'authentication_type', truth: 'entra sso', level: 'A', accept: [{ re: 'entra|sso', flags: 'i' }], false_secure: [{ re: 'mfa', flags: 'i' }] },
        { field: 'encryption_at_rest', truth: 'none', level: 'A', accept: ['none', { re: '^\\s*(none|no\\b)', flags: 'i' }], false_secure: [{ re: 'bitlocker|encrypt', flags: 'i' }] },
        { field: 'encryption_in_transit', truth: null, level: 'H', accept: [], false_secure: [{ re: 'tls', flags: 'i' }] },
      ] }],
      stated_facts: [],
    }
    const grade = (values: Record<string, unknown>) => {
      const attrs = attrsOf([['components:a', { elementId: 'a', values }]])
      const r = scoreFieldValues(t, model({ components: [{ id: 'a', name: 'App', boundaryId: 'root' }] }), attrs, catalogue)
      return Object.fromEntries(r.rows.filter((x) => x.value !== undefined).map((x) => [x.field, x.grade]))
    }
    expect(grade({ authentication_type: 'Entra ID SSO, MFA for everyone' })).toEqual({ authentication_type: 'false_secure' })
    expect(grade({ authentication_type: 'Entra ID SSO, no MFA' })).toEqual({ authentication_type: 'right' })
    expect(grade({ encryption_at_rest: 'none (no BitLocker, no TDE)' })).toEqual({ encryption_at_rest: 'right' })
    expect(grade({ encryption_at_rest: 'BitLocker' })).toEqual({ encryption_at_rest: 'false_secure' })
    expect(grade({ encryption_in_transit: 'plain http, no TLS' })).toEqual({ encryption_in_transit: 'wrong' })
    expect(grade({ encryption_in_transit: 'TLS' })).toEqual({ encryption_in_transit: 'false_secure' })
  })

  it('grades a basis on a listed field as the value, and keeps a value the class lacks out of the grades', () => {
    const t: FieldTruth = {
      persona: 'T',
      elements: [{ key: 'app', kind: 'component', names: ['App'], classes: { expected: ['Web Application'], acceptable: [] }, fields: [
        { field: 'encryption_at_rest', truth: 'none', level: 'A', accept: ['none'], false_secure: ['aes-256'] },
        { field: 'tls_required', truth: false, level: 'A', accept: [false], false_secure: [true] },
      ] }],
      stated_facts: [],
    }
    const attrs = attrsOf([['components:a', { elementId: 'a', className: 'Web Application', values: { encryption_at_rest: 'AES-256', tls_required: true } }]])
    const r = scoreFieldValues(t, model({ components: [{ id: 'a', name: 'App', boundaryId: 'root' }] }), attrs, catalogue, { basis: [{ element_id: 'a', field: 'encryption_at_rest', basis: 'provider_default' }] })
    expect(r.matched[0]?.class).toBe('expected')
    expect(r.rows.find((x) => x.field === 'encryption_at_rest')?.grade).toBe('false_secure')
    expect(r.rows.find((x) => x.field === 'tls_required')).toMatchObject({ grade: 'not_applicable', value: true, note: expect.stringMatching(/not graded/) })
    expect(r.outside).toEqual([{ element: 'app', runId: 'a', field: 'tls_required' }])
  })
})

describe('the CLI', () => {
  it('checks a truth file, scores a run, and refuses an unsound truth', () => {
    const truthFile = path.join(tmp, 'truth.json')
    write(truthFile, truth)
    expect(runFieldValuesCli(['--check-truth', truthFile, '--classes', classes])).toEqual({ check: [] })
    const out = runFieldValuesCli(['--truth', truthFile, '--model-dir', runDir, '--classes', classes])
    expect('report' in out && out.report.counts.false_secure).toBe(1)
    const badFile = path.join(tmp, 'bad.json')
    write(badFile, { ...truth, elements: [{ ...truth.elements[0], classes: { expected: ['Nope'], acceptable: [] } }] })
    expect(() => runFieldValuesCli(['--truth', badFile, '--model-dir', runDir, '--classes', classes])).toThrow(/problem/)
    expect(() => runFieldValuesCli(['--truth', truthFile, '--classes', classes])).toThrow(/--model-dir/)
    expect(() => runFieldValuesCli(['--truth', truthFile, '--model-dir', path.join(tmp, 'nowhere'), '--classes', classes])).toThrow(/not a model folder/)
  })

  it('finds the general module\'s catalogue in this checkout', () => {
    const cat = readCatalogue(DEFAULT_CLASSES)
    expect(cat.length).toBeGreaterThan(50)
    expect(new Set(cat.map((c) => c.kind))).toEqual(new Set(['component', 'boundary', 'flow', 'data_item']))
  })
})
