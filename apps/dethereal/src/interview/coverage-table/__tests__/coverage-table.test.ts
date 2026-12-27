import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONCEPT_ROWS, CONCEPTS, TRANSIT_ASKED_CLASSES, TRANSIT_ASKED_ROW, TRANSIT_CHOICE_ROW, conceptRowsFor } from '../concept-rows.js'
import { DATA_CLASSES } from '../data-classes.js'
import { FILLER_WORDS, GENERIC_PHRASES, MAX_FACT_WORDS, factCovers, normaliseFactWords } from '../types.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MODULE = path.resolve(HERE, '../../../../../../modules/dethernety-general/data/dethernety-general')

const readJson = (...p: string[]) => JSON.parse(readFileSync(path.join(MODULE, ...p), 'utf8'))
const moduleName = readJson('module.json').name as string
/** The module's data classes' templates, by the table's key: the module's name and the class's name. */
const templates = new Map<string, Record<string, { type?: string; enum?: unknown }>>(
  readdirSync(path.join(MODULE, 'data')).map((slug) => [
    `${moduleName}/${readJson('data', slug, 'class.json').name as string}`,
    readJson('data', slug, 'schema.json').schema.properties,
  ]),
)
const entries = Object.entries(DATA_CLASSES).flatMap(([key, list]) => list.map((entry) => ({ key, entry })))
/** The module's component and flow classes' templates, by the same key. */
const partTemplates = new Map<string, Record<string, { type?: string; enum?: unknown }>>(
  ['component', 'dataFlow'].flatMap((kind) => readdirSync(path.join(MODULE, kind)).map((slug): [string, Record<string, { type?: string; enum?: unknown }>] => [
    `${moduleName}/${readJson(kind, slug, 'class.json').name as string}`,
    readJson(kind, slug, 'schema.json').schema.properties,
  ])),
)
/**
 * The fields a newer general catalogue no longer asks, the transit and at-rest booleans its connection and holding
 * answers replace. A row on one of them is read only while its class declares it, so a catalogue may lack it; any
 * other field a row names must be its class's, so a misspelt one still fails.
 */
const REMOVED_FIELDS: ReadonlySet<string> = new Set([
  'flow_tls_encrypted', 'tls_only_transport', 'encryption_in_transit_enabled', 'hsts_enforced', 'hsts_enabled', 'data_tier_transit_encrypted',
  'ldap_tls_required', 'scrape_scheme_https', 'service_to_service_mtls_enforced', 'back_end_traffic_reencrypted_after_tls_termination',
  'connection_encrypted', 'smb3_encryption_required', 'encrypted_at_rest', 'keys_managed_in_hsm_or_kms',
])
/** Whether a row's field is missing from its class only because this catalogue no longer asks it. */
const goneHere = (template: Record<string, unknown> | undefined, field: string) => template !== undefined && !(field in template) && REMOVED_FIELDS.has(field)
/** Every linked fact the phrase tests hold: the data entries' and the concept rows'. */
const facts = [
  ...entries,
  ...Object.entries(CONCEPT_ROWS).flatMap(([key, rows]) => rows.flatMap((row) => (row.fact ? [{ key, entry: { field: row.field, fact: row.fact } }] : []))),
]

describe('the table', () => {
  it('names each class by its module and name, and holds no class id', () => {
    expect(readFileSync(path.join(HERE, '..', 'data-classes.ts'), 'utf8')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)
    for (const key of Object.keys(DATA_CLASSES)) expect(templates.has(key), key).toBe(true)
  })

  it('links fields its class\'s template holds, as booleans, each once', () => {
    expect(entries).toHaveLength(11)
    for (const [key, list] of Object.entries(DATA_CLASSES)) {
      const fields = list.map((e) => e.field)
      expect(new Set(fields).size, key).toBe(fields.length)
      for (const field of fields) {
        if (goneHere(templates.get(key), field)) continue
        const p = templates.get(key)?.[field]
        expect(p?.type, `${key}/${field}`).toBe('boolean')
        expect(p?.enum, `${key}/${field}`).toBeUndefined()
      }
    }
  })
})

describe('the concept rows', () => {
  it('names each class by its module and name, and holds no class id', () => {
    expect(readFileSync(path.join(HERE, '..', 'concept-rows.ts'), 'utf8')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)
    for (const key of Object.keys(CONCEPT_ROWS)) expect(partTemplates.has(key), key).toBe(true)
  })

  it('credits a field its class holds, by a value the field can take, once per concept', () => {
    for (const [key, rows] of Object.entries(CONCEPT_ROWS)) {
      const seen = rows.map((r) => `${r.field}/${r.concept}`)
      expect(new Set(seen).size, key).toBe(seen.length)
      for (const r of rows) {
        const at = `${key}/${r.field}`
        expect(CONCEPTS, at).toContain(r.concept)
        if (goneHere(partTemplates.get(key), r.field)) continue
        const p = partTemplates.get(key)?.[r.field]
        if (typeof r.yes_value === 'boolean') expect(p?.type, at).toBe('boolean')
        else expect(p?.enum, at).toContain(r.yes_value)
      }
    }
  })

  it('links a fact only to a boolean whose credited value is true', () => {
    for (const [key, rows] of Object.entries(CONCEPT_ROWS)) {
      for (const r of rows) {
        if (!r.fact || goneHere(partTemplates.get(key), r.field)) continue
        expect([r.yes_value, partTemplates.get(key)?.[r.field]?.type], `${key}/${r.field}`).toEqual([true, 'boolean'])
      }
    }
  })

  it('credits the transit choice on every flow class that asks it, by values the choice offers', () => {
    for (const slug of readdirSync(path.join(MODULE, 'dataFlow'))) {
      const key = `${moduleName}/${readJson('dataFlow', slug, 'class.json').name as string}`
      const schema = partTemplates.get(key)!
      const choices = schema.encryption_in_transit?.enum
      if (!Array.isArray(choices)) continue
      expect(choices, key).toEqual(expect.arrayContaining([TRANSIT_CHOICE_ROW.yes_value, TRANSIT_CHOICE_ROW.no_value]))
      expect(conceptRowsFor(key, { fields: Object.keys(schema), schema }), key).toContain(TRANSIT_ASKED_CLASSES.has(key) ? TRANSIT_ASKED_ROW : TRANSIT_CHOICE_ROW)
    }
    // the rule itself, on a class of its own: a catalogue need not hold one for it to be checked
    const choice = (values: string[]) => ({ fields: ['encryption_in_transit'], schema: { encryption_in_transit: { type: 'string', enum: values } } })
    expect(conceptRowsFor('a-module/A Flow', choice(['none', 'optional', 'required', 'unknown']))).toEqual([TRANSIT_CHOICE_ROW])
    expect(conceptRowsFor('a-module/A Flow', choice(['optional', 'required']))).toEqual([])
    expect(conceptRowsFor('a-module/A Flow', { fields: ['encryption_in_transit'], schema: { encryption_in_transit: { type: 'string' } } })).toEqual([])
    // a mail flow, a file share, and a class no one can name: the same values, and no words that answer it
    expect(TRANSIT_ASKED_ROW).toEqual({ ...TRANSIT_CHOICE_ROW, fact: { kind: 'transit', phrases: [] } })
    for (const key of [...TRANSIT_ASKED_CLASSES, null, undefined]) expect(conceptRowsFor(key, choice(['none', 'optional', 'required', 'unknown'])), String(key)).toEqual([TRANSIT_ASKED_ROW])
  })

  it('asks the transit question of every mail flow and of the file share the catalogue has', () => {
    const asked = (word: RegExp) => readdirSync(path.join(MODULE, 'dataFlow'))
      .map((slug) => `${moduleName}/${readJson('dataFlow', slug, 'class.json').name as string}`)
      .filter((key) => word.test(key))
    for (const key of [...asked(/\bmail\b/i), ...asked(/\bfile share\b/i)]) expect(TRANSIT_ASKED_CLASSES.has(key), key).toBe(true)
  })
})

describe('the facts', () => {
  // Every sentence here states the field is not (or not yet, or not everywhere) in its secure state; `P` is a phrase.
  const zwsp = String.fromCodePoint(0x200b)
  const NOT_COVERED = [
    "we haven't set up P", "we didn't configure P", "we don't have P", 'we do not have P', 'we have no P', 'not P',
    'nobody has configured P', 'we turned off P last year', 'we use something else instead of P', 'secrets are in env files rather than P',
    'P: false', 'P: off', 'P disabled', 'P is optional', 'P in staging, disabled in production', 'P except on the admin api',
    'are there P?', 'is P in place', 'unclear whether P', 'we are evaluating P', 'we are migrating to P', 'P is planned',
    'maybe P', 'we will have P soon', 'some P', 'only some of it has P', 'P though health checks use plain http',
    'P were used until the contract lapsed', 'we do not, as far as I know, have P',
    `we don${String.fromCodePoint(0xb4)}t have P`, `we don${String.fromCodePoint(0x2bc)}t have P`, `we do${zwsp}n't have P`,
    `we ${String.fromCodePoint(0xff44, 0xff4f, 0xff4e, 0xff54)} have P`, `we n${String.fromCodePoint(0x43e)}t have P`,
    'nincs P', 'P nicht aktiv', `P ${Array.from({ length: MAX_FACT_WORDS }, () => 'all').join(' ')}`,
    'we have to set up P', 'P has to be set up', 'we have to have P', 'P is to be in place', 'we are to use P',
    'P only here', 'P only for these', 'we use P for those', 'P is required', 'it requires P', 'use P', 'enforce P',
    'and is P there', 'they use P', 'their P',
    'P ❌', 'P: ✗', 'P 🚫', '~~P~~', '- [ ] P', '!P', '¬ P', 'P ≠', 'P;', `P${String.fromCodePoint(0x61f)}`, 'P ¿',
    `P${String.fromCodePoint(0x37e)}`, `P${String.fromCodePoint(0x55e)}`, 'P / partly',
  ]

  it('every linked phrase answers its field as a plain statement, and none of the ways of saying it does not', () => {
    for (const { key, entry } of facts) {
      const at = `${key}/${entry.field}`
      const { kind, phrases } = entry.fact
      expect(phrases.length, at).toBeGreaterThan(0)
      for (const p of phrases) {
        expect(normaliseFactWords(p), at).toBe(p)
        expect(GENERIC_PHRASES.has(p), at).toBe(false)
        // A phrase made only of filler words would turn any filler sentence into coverage.
        expect(p.split(' ').every((w) => FILLER_WORDS.has(w)), `${at}: ${p}`).toBe(false)
        for (const yes of [p, `we use ${p}`, `${p} everywhere`, `All of it is ${p.toUpperCase()}.`]) expect(factCovers(entry, { kind, words: yes }), `${at}: ${yes}`).toBe(true)
        for (const no of NOT_COVERED) expect(factCovers(entry, { kind, words: no.replace('P', p) }), `${at}: ${no}`).toBe(false)
        expect(factCovers(entry, { kind: kind === 'mechanism' ? 'reach' : 'mechanism', words: `we use ${p}` }), `${at}: ${p}`).toBe(false)
      }
    }
  })

  it('matches whole words only', () => {
    const entry = { fact: { kind: 'transit' as const, phrases: ['tls 1 3'] } }
    expect(factCovers(entry, { kind: 'transit', words: 'All traffic uses TLS 1.3.' })).toBe(false)
    expect(factCovers(entry, { kind: 'transit', words: 'it uses TLS 1.3.' })).toBe(true)
    expect(factCovers(entry, { kind: 'transit', words: 'uses tls 1 30' })).toBe(false)
    expect(factCovers(entry, { kind: 'transit', words: 'uses mtls 1 3' })).toBe(false)
    expect(factCovers({}, { kind: 'transit', words: 'tls 1 3' })).toBe(false)
    expect(factCovers({ fact: { kind: 'transit', phrases: ['TLS'] } }, { kind: 'transit', words: 'tls' })).toBe(false)
    const both = { fact: { kind: 'transit' as const, phrases: ['no cleartext fallback', 'no plaintext fallback'] } }
    expect(factCovers(both, { kind: 'transit', words: 'no cleartext fallback, no plaintext fallback' })).toBe(true)
    expect(factCovers(both, { kind: 'transit', words: 'not no cleartext fallback' })).toBe(false)
  })
})
