import { describe, expect, it } from 'vitest'
import { applyPatches, checkPatches, dated, sidecarSaid, type SidecarPatch } from '../sidecar-ops.js'

const apply = (sidecar: Record<string, unknown> | null, patches: SidecarPatch[]) => {
  const r = applyPatches(sidecar, patches)
  if ('errors' in r) throw new Error(JSON.stringify(r.errors))
  return r
}

describe('the sidecar ops', () => {
  it('set, add (deduplicated), remove (by object and by value) and settle', () => {
    const base = { stage: 'p1', notes: ['a'], conflicts: [{ element: 'component:API', status: 'open' }] }
    const r = apply(base, [
      { key: 'stage', op: 'set', value: 'p2' },
      { key: 'notes', op: 'add', value: 'b' },
      { key: 'notes', op: 'add', value: 'b' },
      { key: 'notes', op: 'remove', value: 'a' },
      { key: 'conflicts', op: 'settle', value: { match: { element: 'component:API' }, set: { status: 'settled' } } },
      { key: 'open_questions', op: 'add', value: { element: 'component:DB', field: 'mfa_enabled', role: 'ops' } },
    ])
    expect(r.sidecar).toEqual({
      stage: 'p2', notes: ['b'], conflicts: [{ element: 'component:API', status: 'settled' }],
      open_questions: [{ element: 'component:DB', field: 'mfa_enabled', role: 'ops' }],
    })
    expect(r.changed.sort()).toEqual(['conflicts', 'notes', 'open_questions', 'stage'])
    // Applied again, as a retry after a partial commit would: the same result, and the work reported done.
    const again = apply(r.sidecar, [
      { key: 'notes', op: 'remove', value: 'a' },
      { key: 'conflicts', op: 'settle', value: { match: { element: 'component:API', status: 'open' }, set: { status: 'settled' } } },
    ])
    expect(again.sidecar).toEqual(r.sidecar)
    expect(again.alreadyDone).toEqual([{ index: 0, code: 'already_removed' }, { index: 1, code: 'already_settled' }])
  })

  it('refuses what only the content shows wrong: not a list, ambiguous, no match', () => {
    const base = { stage: 'p1', conflicts: [{ element: 'x', status: 'open' }, { element: 'x', status: 'open', n: 2 }] }
    for (const [patch, code] of [
      [{ key: 'stage', op: 'add', value: 'x' }, 'not_a_list'],
      [{ key: 'conflicts', op: 'settle', value: { match: { element: 'x' }, set: { status: 's' } } }, 'ambiguous'],
      [{ key: 'conflicts', op: 'settle', value: { match: { element: 'y' }, set: { status: 's' } } }, 'no_match'],
    ] as Array<[SidecarPatch, string]>) {
      const r = applyPatches(base, [patch])
      expect('errors' in r && r.errors[0]!.code).toBe(code)
    }
  })

  it('refuses keys and shapes before anything is read, naming no value', () => {
    const deep: Record<string, unknown> = {}
    let at = deep
    for (let i = 0; i < 20; i++) at = (at.x = {}) as Record<string, unknown>
    const cases: Array<[SidecarPatch, string]> = [
      [{ key: 'pending', op: 'set', value: { id: 'q' } }, 'use_pending_inputs'],
      [{ key: 'unpushed', op: 'set', value: [] }, 'SIDECAR_KEY_SERVER_OWNED'],
      [{ key: 'platform_ids', op: 'set', value: {} }, 'SIDECAR_KEY_SERVER_OWNED'],
      [{ key: 'asked', op: 'add', value: {} }, 'SIDECAR_KEY_SERVER_OWNED'],
      [{ key: 'secret_plan', op: 'set', value: 'canary-value-9' }, 'SIDECAR_KEY_UNKNOWN'],
      [{ key: 'notes', op: 'add', value: deep }, 'too_deep'],
      [{ key: 'notes', op: 'add', value: { a: { b: { c: { d: JSON.parse('{"__proto__":1}') } } } } }, 'proto_key'],
      [{ key: 'notes', op: 'add', value: { constructor: 1 } }, 'proto_key'],
      [{ key: 'notes', op: 'add', value: 'x'.repeat(70 * 1024) }, 'too_large'],
      [{ key: 'notes', op: 'remove', value: {} }, 'empty_match'],
      [{ key: 'conflicts', op: 'settle', value: { match: {}, set: { a: 1 } } }, 'empty_match'],
      [{ key: 'conflicts', op: 'settle', value: { match: { a: 1 } } }, 'invalid_value'],
    ]
    for (const [patch, code] of cases) {
      const errs = checkPatches([patch])
      expect(errs, code).toEqual([{ index: 0, code }])
      expect(JSON.stringify(errs)).not.toContain('canary-value-9')
    }
  })

  it('cuts a time of day to its date in every list the counts read', () => {
    const r = apply({}, [
      { key: 'declined', op: 'add', value: { element: 'e', field: 'f', asked: '2026-12-01T10:22:01Z' } },
      { key: 'assumptions', op: 'add', value: { element: 'e', field: 'f', at: '2026-12-01T10:22:01.123+02:00', written: true } },
      { key: 'conflicts', op: 'set', value: [{ element: 'e', created_at: '2026-12-01T09:00:00Z', when: 'yesterday' }] },
    ])
    expect(r.sidecar.declined).toEqual([{ element: 'e', field: 'f', asked: '2026-12-01' }])
    expect(r.sidecar.assumptions).toEqual([{ element: 'e', field: 'f', at: '2026-12-01', written: true }])
    expect(r.sidecar.conflicts).toEqual([{ element: 'e', created_at: '2026-12-01', when: 'yesterday' }])
    expect(dated('2026-12-01T10:00:00Z')).toBe('2026-12-01T10:00:00Z')
  })
})

describe('what the sidecar ops changed, said back', () => {
  it('names an always-ask item\'s status, a list entry by its element and role, a status word; never the person\'s words', () => {
    const before = { stage: 'p4', always_ask: { 'Backups and restore': 'not_yet_asked', Logging: 'not_yet_asked' }, notes: ['the admin password is on a sticky note'] }
    const r = apply(before, [
      { key: 'stage', op: 'set', value: 'p5' },
      { key: 'always_ask', op: 'set', value: { 'Backups and restore': 'answered', Logging: 'not_yet_asked' } },
      { key: 'open_questions', op: 'add', value: { element: 'component:db-1', field: 'backup_tested', role: 'owner ops', question: 'whether restores were ever tried' } },
      { key: 'notes', op: 'add', value: 'restores never tried, per Ann' },
      { key: 'conflicts', op: 'set', value: [{ element: 'component:Admin app', status: 'open', said: 'two answers' }] },
    ])
    const lines = sidecarSaid(before, r.sidecar, r.changed, (id) => (id === 'db-1' ? 'Supabase' : id))
    expect(lines).toEqual([
      'stage → p5',
      'always_ask: Backups and restore → answered',
      'open_questions: +1 (Supabase, owner ops)',
      'notes: +1',
      'conflicts: +1 (Admin app)',
    ])
    expect(lines.join('\n')).not.toMatch(/restores|sticky|Ann|two answers|backup_tested/)
    // A settle changes an entry in place; free text set whole is named by its key.
    const settled = apply(r.sidecar, [
      { key: 'conflicts', op: 'settle', value: { match: { element: 'component:Admin app' }, set: { status: 'settled' } } },
      { key: 'zones', op: 'set', value: { dmz: 'the public web tier' } },
      { key: 'always_ask', op: 'set', value: { 'Backups and restore': 'answered, restores tested monthly', Logging: 'not_yet_asked' } },
      { key: 'status', op: 'set', value: 'live, but only for the pilot team' },
    ])
    expect(sidecarSaid(r.sidecar, settled.sidecar, settled.changed, (id) => id)).toEqual([
      'conflicts: ~1 (Admin app)', 'zones', 'always_ask: Backups and restore → changed', 'status',
    ])
  })
})
