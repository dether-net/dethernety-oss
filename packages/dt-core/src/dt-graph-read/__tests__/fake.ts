// A fake runner: answers each of GRAPH_READS from an in-memory model the way the Cypher does (DISTINCT nodes, the
// LIMIT written in the text, collected tuples), and refuses any other text.
import { GRAPH_READS } from '../reads.js'
import type { Row, Run } from '../reads.js'

export interface FakeBoundary {
  id: unknown
  name?: unknown
  parents?: unknown[]
  represented?: string[]
}
export interface FakeComponent {
  id: unknown
  name?: unknown
  type?: unknown
  crownJewel?: unknown
  parents: unknown[]
  classes?: [unknown, unknown][]
  represented?: string[]
  exposures?: number
}
export interface FakeFlow {
  id: unknown
  name?: unknown
  sources: unknown[]
  targets: unknown[]
  data?: [unknown, unknown][]
  classes?: unknown[][]
}
export interface FakeModel {
  id: string
  roots: unknown[]
  boundaries: FakeBoundary[]
  components: FakeComponent[]
  flows: FakeFlow[]
}

const limitOf = (cypher: string) => Number(/LIMIT (\d+)/.exec(cypher)![1])
const tuple = (v: unknown) => [v]

/** An exposure count the way the driver returns one. */
export function driverInteger(n: number) {
  return { low: n, high: 0, inSafeRange: () => true, toNumber: () => n }
}

export function fakeRunner(model: FakeModel, log: string[] = []): Run {
  const name = (cypher: string) => Object.entries(GRAPH_READS).find(([, text]) => text === cypher)?.[0]
  return async (cypher: string, params: Record<string, unknown>): Promise<Row[]> => {
    const read = name(cypher)
    if (!read) throw new Error('not a declared read')
    log.push(read)
    const limit = cypher.includes('LIMIT') ? limitOf(cypher) : Number.POSITIVE_INFINITY
    const ids = (k: string) => new Set(params[k] as unknown[])
    switch (read) {
      case 'modelExists':
        return params.modelId === model.id ? [{ id: model.id }] : []
      case 'rootBoundaries':
        return [...new Set(model.roots)].map((id) => ({ id })).slice(0, limit)
      case 'childBoundaries': {
        const out: Row[] = []
        const seen = new Set<string>()
        for (const parentId of params.parentIds as unknown[]) {
          for (const b of model.boundaries) {
            if (!(b.parents ?? []).includes(parentId)) continue
            const key = JSON.stringify([b.id, parentId])
            if (!seen.has(key)) {
              seen.add(key)
              out.push({ id: b.id, parentId })
            }
          }
        }
        return out.slice(0, limit)
      }
      case 'boundaries': {
        const want = ids('boundaryIds')
        return model.boundaries
          .filter((b) => want.has(b.id))
          .slice(0, limit)
          .map((b) => ({ id: b.id, name: b.name ?? null, represented: (b.represented ?? []).map(tuple) }))
      }
      case 'components': {
        const want = ids('boundaryIds')
        return model.components
          .filter((c) => c.parents.some((p) => want.has(p)))
          .slice(0, limit)
          .map((c) => ({
            id: c.id,
            name: c.name ?? null,
            type: c.type ?? null,
            crownJewel: c.crownJewel ?? null,
            parents: c.parents.map(tuple),
            classes: c.classes ?? [],
            represented: (c.represented ?? []).map(tuple),
          }))
      }
      case 'flows': {
        const want = ids('componentIds')
        return model.flows
          .filter((f) => [...f.sources, ...f.targets].some((x) => want.has(x)))
          .slice(0, limit)
          .map((f) => ({
            id: f.id,
            name: f.name ?? null,
            sources: f.sources.map(tuple),
            targets: f.targets.map(tuple),
            data: f.data ?? [],
            classes: f.classes ?? [],
          }))
      }
      case 'jewelExposures': {
        const out: Row[] = []
        for (const id of params.jewelIds as string[]) {
          for (const c of model.components) if (c.id === id) out.push({ id, exposures: driverInteger(c.exposures ?? 0) })
        }
        return out.slice(0, limit)
      }
    }
    throw new Error('unreachable')
  }
}

/** A Hidden Edge class tuple as the flows read collects it. */
export function heClass(id: string, facts: Partial<Record<'kind' | 'tier' | 'priv' | 'by', unknown>> & { techniques?: unknown; sources?: unknown } = {}) {
  return [id, 'Hidden Edge', facts.kind ?? null, facts.tier ?? null, facts.priv ?? null, facts.by ?? null, facts.techniques ?? null, facts.sources ?? null]
}

export const plainClass = (id: string) => [id, 'Data Flow', null, null, null, null, null, null]
