// The model read and its fold, against a fake runner: every fold rule, the caps at the cap and one over, the
// boundary walk's depth bound, the deadline, and driver integers.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GRAPH_READS, readRouteGraph, READ_CAPS, ReadCapExceeded, ReadDeadlineExceeded, safeText, toCount } from '../index.js'
import { routeFingerprintInput } from '../../dt-graph-routes/fingerprint.js'
import { driverInteger, fakeRunner, heClass, plainClass } from './fake.js'
import type { FakeModel } from './fake.js'

const M = 'model-1'

function base(): FakeModel {
  return {
    id: M,
    roots: ['zone', 'stand'],
    boundaries: [
      { id: 'zone', name: 'Zone' },
      { id: 'inner', name: 'Inner', parents: ['zone'] },
      { id: 'stand', name: 'Stand-in', represented: ['m3', 'm2'] },
      { id: 'under', name: 'Under', parents: ['stand'] },
    ],
    components: [
      { id: 'ext', name: 'Ext', type: 'EXTERNAL_ENTITY', parents: ['zone'], classes: [['cls-b', 'B'], ['cls-a', 'A']] },
      { id: 'app', name: 'App', type: 'Process', parents: ['inner', 'zone'], classes: [['cls-p', 'P']] },
      { id: 'db', name: 'DB', type: 'STORE', crownJewel: true, parents: ['inner'], exposures: 3 },
      { id: 'deep', name: 'Deep', type: 'PROCESS', crownJewel: 'yes', parents: ['under'] },
    ],
    flows: [
      { id: 'f1', name: 'ext-app', sources: ['ext'], targets: ['app'], data: [['d1', 'RESTRICTED'], ['d2', 'PUBLIC'], ['d3', null], ['d4', 'SECRET']] },
      { id: 'f2', name: 'app-db', sources: ['app'], targets: ['db'], classes: [plainClass('c9'), heClass('he-2', { kind: 'host-escape' }), heClass('he-1', { kind: 'remote-service', tier: 'high', priv: 'admin', by: 'rule', techniques: ['T1021', 'T1021.001', 'bad', 'T1021'], sources: ['x1', 'not ok'] })] },
      { id: 'f3', name: 'db-deep', sources: ['db'], targets: ['deep'] },
    ],
  }
}

const read = (m: FakeModel, opts = {}) => readRouteGraph(fakeRunner(m), M, opts)

describe('readRouteGraph: the fold rules', () => {
  it('single values by min id, multiParent counted, stand-in from any parent, type lower-cased', async () => {
    const r = (await read(base()))!
    const c = Object.fromEntries(r.graph.components.map((x) => [x.id, x]))
    expect(c.ext).toMatchObject({ type: 'external_entity', classId: 'cls-a', className: 'A', boundaryId: 'zone', underStandIn: false, crownJewel: false })
    expect(c.app).toMatchObject({ boundaryId: 'inner', classId: 'cls-p' })
    expect(c.deep).toMatchObject({ underStandIn: true, crownJewel: false, classId: null })
    const b = Object.fromEntries(r.graph.boundaries.map((x) => [x.id, x]))
    expect(b.stand).toMatchObject({ representedModelId: 'm2', parentBoundaryId: null })
    expect(b.inner.parentBoundaryId).toBe('zone')
    expect(r.graph.readGaps).toEqual({ droppedFlows: 0, droppedElements: 0, boundaryDepthCut: 0, multiParent: ['app'] })
    expect(r.jewelExposureCounts).toEqual(new Map([['db', 3]]))
  })

  it('a Hidden Edge flow by any Hidden Edge class, facts from the min-id one, made safe', async () => {
    const f = Object.fromEntries((await read(base()))!.graph.flows.map((x) => [x.id, x]))
    expect(f.f2.hiddenEdge).toEqual({
      kind: 'remote-service',
      tier: 'high',
      grantedPrivilege: 'admin',
      proposedBy: 'rule',
      techniqueIds: ['T1021', 'T1021.001'],
      sourceExposureIds: ['x1'],
    })
    expect(f.f1.hiddenEdge).toBeNull()
  })

  it('closed facts are checked, never cut; fact id lists are capped', async () => {
    const m = base()
    const techniques = Array.from({ length: 15 }, (_, i) => `T${1000 + i}`)
    const sources = Array.from({ length: 60 }, (_, i) => `e${i}`)
    m.flows[1].classes = [heClass('he', { kind: 'Remote Service', tier: 'x'.repeat(33), priv: 'admin\n', by: 7, techniques, sources })]
    const he = (await read(m))!.graph.flows.find((x) => x.id === 'f2')!.hiddenEdge!
    expect(he).toMatchObject({ kind: null, tier: null, grantedPrivilege: null, proposedBy: null })
    expect(he.techniqueIds).toEqual(techniques.slice(0, 10))
    expect(he.sourceExposureIds).toEqual(sources.slice(0, 50))
  })

  it('sensitivities in contract order; a null or unknown level is UNCLASSIFIED; no data is an empty list', async () => {
    const f = Object.fromEntries((await read(base()))!.graph.flows.map((x) => [x.id, x]))
    expect(f.f1.sensitivities).toEqual(['PUBLIC', 'RESTRICTED', 'UNCLASSIFIED'])
    expect(f.f3.sensitivities).toEqual([])
  })

  it('the endpoint rule drops and counts every malformed flow', async () => {
    const m = base()
    m.components.push({ id: 'other', parents: ['not-in-model'] })
    m.flows.push(
      { id: 'dangling', sources: ['ext'], targets: [] },
      { id: 'two-targets', sources: ['ext'], targets: ['app', 'db'] },
      { id: 'self', sources: ['app'], targets: ['app'] },
      { id: 'out-of-model', sources: ['app'], targets: ['other'] },
      { id: 'to-data', sources: ['app'], targets: ['d1'] },
      { id: 'null-end', sources: ['app'], targets: [null] },
    )
    const r = (await read(m))!
    expect(r.graph.flows.map((x) => x.id)).toEqual(['f1', 'f2', 'f3'])
    expect(r.graph.readGaps.droppedFlows).toBe(6)
  })

  it('a malformed id drops the element and counts it; ids that name prototype members are ordinary', async () => {
    const m = base()
    m.boundaries.push({ id: 'bad boundary', parents: ['zone'] }, { id: '__proto__', parents: ['zone'] })
    m.components.push(
      { id: 'bad id', parents: ['zone'] },
      { id: 'x'.repeat(129), parents: ['zone'] },
      { id: null, parents: ['zone'] },
      { id: 'constructor', parents: ['__proto__'] },
      { id: 'kid', parents: ['bad boundary'] },
    )
    m.flows.push({ id: 'bad/flow', sources: ['ext'], targets: ['app'] }, { id: 'hasOwnProperty', sources: ['constructor'], targets: ['app'] })
    const r = (await read(m))!
    expect(r.graph.readGaps.droppedElements).toBe(5)
    expect(r.graph.components.find((x) => x.id === 'constructor')).toMatchObject({ boundaryId: '__proto__' })
    expect(r.graph.components.find((x) => x.id === 'kid')).toMatchObject({ boundaryId: null })
    expect(r.graph.flows.map((x) => x.id)).toContain('hasOwnProperty')
  })

  it('ids are deduplicated by id value: two nodes with one id fold to one element', async () => {
    const m = base()
    m.components.push({ id: 'app', name: 'App twin', type: 'process', parents: ['zone'] })
    const r = (await read(m))!
    const apps = r.graph.components.filter((x) => x.id === 'app')
    expect(apps).toHaveLength(1)
    expect(apps[0].boundaryId).toBe('inner')
    expect(r.graph.readGaps.multiParent).toContain('app')
  })

  it('names are made safe and cut to 256 code units without leaving a lone surrogate', () => {
    expect(safeText('a\u0000b\u009fc\ud800d')).toBe('a?b?c?d')
    const pair = '😀'
    expect(safeText('x'.repeat(255) + pair)).toBe('x'.repeat(255) + '?')
    expect(safeText('x'.repeat(300))).toHaveLength(256)
    expect(safeText(42)).toBe('')
  })

  it('the fold does not depend on row order', async () => {
    const m = base()
    const a = routeFingerprintInput((await read(m))!.graph)
    m.boundaries.reverse()
    m.components.reverse()
    m.flows.reverse()
    for (const c of m.components) c.parents.reverse()
    const b = routeFingerprintInput((await read(m))!.graph)
    expect(b).toBe(a)
  })

  it('two class tuples with one id are told apart by the whole tuple, never by row order', async () => {
    const withClasses = async (order: 'ab' | 'ba') => {
      const m = base()
      const hi = heClass('he-1', { kind: 'remote-service', tier: 'high' })
      const lo = heClass('he-1', { kind: 'remote-service', tier: 'low' })
      m.flows[1].classes = order === 'ab' ? [hi, lo] : [lo, hi]
      m.components[0].classes = order === 'ab' ? [['cls-a', 'A2'], ['cls-a', 'A1']] : [['cls-a', 'A1'], ['cls-a', 'A2']]
      return (await read(m))!.graph
    }
    const [ab, ba] = [await withClasses('ab'), await withClasses('ba')]
    expect(ab.flows.find((f) => f.id === 'f2')!.hiddenEdge).toEqual(ba.flows.find((f) => f.id === 'f2')!.hiddenEdge)
    expect(ab.components.find((c) => c.id === 'ext')!.className).toBe(ba.components.find((c) => c.id === 'ext')!.className)
  })
})

describe('readRouteGraph: the walk', () => {
  it('a boundary cycle ends; a root with another parent counts as multi-parent', async () => {
    const m = base()
    m.boundaries[0].parents = ['inner']
    const r = (await read(m))!
    expect(r.graph.boundaries.find((x) => x.id === 'zone')!.parentBoundaryId).toBeNull()
    expect(r.graph.readGaps.multiParent).toEqual(['app', 'zone'])
  })

  it('the parent is the min id at the shallowest level', async () => {
    const m = base()
    m.boundaries.push({ id: 'z2' }, { id: 'mid', parents: ['zone'] }, { id: 'leaf', parents: ['mid', 'z2', 'inner'] })
    m.roots.push('z2')
    const b = Object.fromEntries((await read(m))!.graph.boundaries.map((x) => [x.id, x]))
    // 'leaf' is seen at level 1 under z2 and at level 2 under mid and inner: z2 wins.
    expect(b.leaf.parentBoundaryId).toBe('z2')
  })

  it('a parent-link loop is cut at one member, so parent links never form a cycle and what lies under it keeps its nesting', async () => {
    const m = base()
    m.boundaries.push(
      { id: 'bad id', parents: ['zone'] },
      { id: 'c', parents: ['bad id', 'b'] },
      { id: 'b', parents: ['c'] },
      { id: 'a', parents: ['c'] },
      { id: 'e', parents: ['a'] },
    )
    const r = (await read(m))!
    const b = Object.fromEntries(r.graph.boundaries.map((x) => [x.id, x]))
    // The loop b ↔ c is cut at its min-id member, b.
    expect(b.b.parentBoundaryId).toBeNull()
    expect(b.c.parentBoundaryId).toBe('b')
    expect(b.a.parentBoundaryId).toBe('c')
    expect(b.e.parentBoundaryId).toBe('a')
    expect(r.graph.readGaps.droppedElements).toBe(1)
  })

  it('a boundary listed as its own parent nests in nothing, and is not counted as several parents', async () => {
    const m = base()
    m.boundaries.push({ id: 'x', parents: ['zone', 'x'] }, { id: 'y', parents: ['y', 'x'] })
    const r = (await read(m))!
    const b = Object.fromEntries(r.graph.boundaries.map((v) => [v.id, v]))
    expect(b.x.parentBoundaryId).toBe('zone')
    expect(b.y.parentBoundaryId).toBe('x')
    expect(r.graph.readGaps.multiParent).not.toContain('x')
    expect(r.graph.readGaps.multiParent).not.toContain('y')
  })

  it('a loop under another loop keeps its nesting, whatever its ids', async () => {
    // The outer loop m ↔ n behind a dropped boundary, the inner loop under n; the inner ids sort before or after.
    for (const [x, y] of [['a', 'b'], ['x', 'y']]) {
      const m = base()
      m.boundaries.push(
        { id: 'bad id', parents: ['zone'] },
        { id: 'm', parents: ['bad id', 'n'] },
        { id: 'n', parents: ['m'] },
        { id: x, parents: ['n', y] },
        { id: y, parents: [x] },
      )
      const r = (await read(m))!
      const b = Object.fromEntries(r.graph.boundaries.map((v) => [v.id, v]))
      expect(b.m.parentBoundaryId).toBeNull()
      expect(b.n.parentBoundaryId).toBe('m')
      expect(b[x].parentBoundaryId).toBe('n')
      expect(b[y].parentBoundaryId).toBe(x)
    }
  })

  it('a boundary whose only parent was dropped is top-level, and its own subtree keeps its nesting', async () => {
    const m = base()
    m.boundaries.push({ id: 'bad id', parents: ['zone'] }, { id: 'b', parents: ['bad id'] }, { id: 'c', parents: ['b'] })
    m.components.push({ id: 'in-c', parents: ['c'] })
    const r = (await read(m))!
    const b = Object.fromEntries(r.graph.boundaries.map((x) => [x.id, x]))
    expect(b.b.parentBoundaryId).toBeNull()
    expect(b.c.parentBoundaryId).toBe('b')
    expect(r.graph.components.find((x) => x.id === 'in-c')!.boundaryId).toBe('c')
    expect(r.graph.readGaps.droppedElements).toBe(1)
  })

  it('nesting past 50 levels is counted, not read', async () => {
    const m: FakeModel = { id: M, roots: ['b00'], boundaries: [{ id: 'b00' }], components: [], flows: [] }
    for (let i = 1; i <= 53; i++) m.boundaries.push({ id: `b${String(i).padStart(2, '0')}`, parents: [`b${String(i - 1).padStart(2, '0')}`] })
    m.components.push({ id: 'at50', parents: ['b50'] }, { id: 'at51', parents: ['b51'] })
    const r = (await read(m))!
    expect(r.graph.boundaries).toHaveLength(51)
    expect(r.graph.readGaps.boundaryDepthCut).toBe(1)
    expect(r.graph.components.map((x) => x.id)).toEqual(['at50'])
  })
})

describe('the reads themselves', () => {
  it('every read is capped by a literal LIMIT and picks nothing by order', () => {
    // No ORDER BY, no head(collect()), no variable-length match, no map literal collected.
    const FORBIDDEN = /ORDER BY|head\(|\[:[A-Z_]+\*|collect\(\s*(DISTINCT\s+)?\{/
    for (const bad of ['(m)<-[:BELONGS_TO*0..50]-(b)', 'head(collect(DISTINCT pb))', 'collect({ id: b.id })', 'ORDER BY b.id']) {
      expect(FORBIDDEN.test(bad), bad).toBe(true)
    }
    for (const [name, text] of Object.entries(GRAPH_READS)) {
      expect(text, name).toMatch(/LIMIT \d+\b/)
      expect(text, name).not.toMatch(FORBIDDEN)
    }
  })

  it('the subpath imports only its own folder and the engine', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..')
    let seen = 0
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      const src = readFileSync(join(dir, f), 'utf8')
      for (const m of src.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
        seen++
        expect(m[1], `${f} imports ${m[1]}`).toMatch(/^(\.\/[a-z-]+|\.\.\/dt-graph-routes\/[a-z-]+)\.js$/)
      }
      expect(src, f).not.toMatch(/\bimport\s*\(|\brequire\s*\(/)
    }
    expect(seen).toBeGreaterThan(5)
  })
})

describe('readRouteGraph: caps, deadline, integers', () => {
  const many = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)

  it('components at the cap pass; one over is refused, naming the read', async () => {
    const m = base()
    m.components = many(READ_CAPS.components, 'c').map((id) => ({ id, parents: ['zone'] }))
    expect((await read(m))!.graph.components).toHaveLength(READ_CAPS.components)
    m.components.push({ id: 'one-more', parents: ['zone'] })
    await expect(read(m)).rejects.toEqual(new ReadCapExceeded('components'))
  })

  it('flows at the cap pass; one over is refused', async () => {
    const m = base()
    m.flows = many(READ_CAPS.flows, 'f').map((id) => ({ id, sources: ['ext'], targets: ['app'] }))
    expect((await read(m))!.graph.flows).toHaveLength(READ_CAPS.flows)
    m.flows.push({ id: 'one-more', sources: ['ext'], targets: ['app'] })
    await expect(read(m)).rejects.toMatchObject({ read: 'flows' })
  })

  it('boundaries at the cap pass; one over is refused', async () => {
    const m: FakeModel = { id: M, roots: many(READ_CAPS.boundaries, 'b'), boundaries: many(READ_CAPS.boundaries, 'b').map((id) => ({ id })), components: [], flows: [] }
    expect((await read(m))!.graph.boundaries).toHaveLength(READ_CAPS.boundaries)
    m.boundaries.push({ id: 'one-more', parents: ['b0'] })
    await expect(read(m)).rejects.toMatchObject({ read: 'boundaries' })
  })

  it('Hidden Edge flows at the cap pass; one over is refused', async () => {
    const m = base()
    m.flows = many(READ_CAPS.hiddenEdgeFlows, 'h').map((id) => ({ id, sources: ['ext'], targets: ['app'], classes: [heClass('he')] }))
    expect((await read(m))!.graph.flows).toHaveLength(READ_CAPS.hiddenEdgeFlows)
    m.flows.push({ id: 'one-more', sources: ['ext'], targets: ['app'], classes: [heClass('he')] })
    await expect(read(m)).rejects.toMatchObject({ read: 'hiddenEdgeFlows' })
  })

  it('the deadline is checked between reads', async () => {
    let t = 0
    const log: string[] = []
    const run = fakeRunner(base(), log)
    const ticking = async (c: string, p: Record<string, unknown>) => {
      t += 10
      return run(c, p)
    }
    await expect(readRouteGraph(ticking, M, { deadline: 25, now: () => t })).rejects.toBeInstanceOf(ReadDeadlineExceeded)
    expect(log.length).toBeLessThan(4)
  })

  it('a deadline that passes during the last read, the jewel exposures, refuses the read', async () => {
    let t = 0
    const run = fakeRunner(base())
    const slowLast = async (c: string, p: Record<string, unknown>) => {
      const rows = await run(c, p)
      if (c === GRAPH_READS.jewelExposures) t = 100
      return rows
    }
    await expect(readRouteGraph(slowLast, M, { deadline: 50, now: () => t })).rejects.toBeInstanceOf(ReadDeadlineExceeded)
  })

  it('an unknown model reads as null', async () => {
    expect(await readRouteGraph(fakeRunner(base()), 'nope')).toBeNull()
  })

  it('counts from the driver: numbers, bigints and Integers in safe range only', () => {
    expect(toCount(3)).toBe(3)
    expect(toCount(3n)).toBe(3)
    expect(toCount(driverInteger(7))).toBe(7)
    expect(() => toCount({ inSafeRange: () => false, toNumber: () => 0 })).toThrow(TypeError)
    expect(() => toCount(-1)).toThrow(TypeError)
    expect(() => toCount(1.5)).toThrow(TypeError)
  })
})
