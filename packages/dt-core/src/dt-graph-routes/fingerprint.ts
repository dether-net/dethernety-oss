/**
 * The canonical input of the `rg1` structural fingerprint: one tagged JSON line per component, boundary and flow, and
 * one for what the read dropped, sorted by code unit and joined with `\n`.
 *
 * Hashing is left to the caller (SHA-256 over the UTF-8 bytes, prefixed `rg1:`), so this subpath stays free of a crypto
 * dependency and runs unchanged in the browser.
 */
import type { RouteGraph, Sensitivity } from './types.js'
import { SENSITIVITY_ORDER } from './types.js'
import { cmp } from './graph.js'

export const FINGERPRINT_PREFIX = 'rg1:'

const orNull = (v: string | null | undefined): string | null => (typeof v === 'string' ? v : null)

function sortedSensitivities(list: readonly Sensitivity[]): Sensitivity[] {
  const set = new Set(list)
  return SENSITIVITY_ORDER.filter((s) => set.has(s))
}

/** The fingerprint lines of a route graph, sorted. */
export function routeFingerprintLines(graph: RouteGraph): string[] {
  const lines: string[] = []
  for (const c of graph.components) {
    lines.push(
      JSON.stringify([
        'c',
        c.id,
        typeof c.type === 'string' ? c.type.toLowerCase() : null,
        c.crownJewel === true,
        orNull(c.boundaryId),
        orNull(c.classId),
        orNull(c.representedModelId),
      ]),
    )
  }
  for (const b of graph.boundaries) {
    lines.push(JSON.stringify(['b', b.id, orNull(b.parentBoundaryId), orNull(b.representedModelId)]))
  }
  for (const f of graph.flows) {
    const he = f.hiddenEdge
    lines.push(
      JSON.stringify([
        'f',
        f.id,
        f.sourceId,
        f.targetId,
        he !== null,
        he ? orNull(he.kind) : null,
        he ? orNull(he.tier) : null,
        he ? orNull(he.grantedPrivilege) : null,
        sortedSensitivities(f.sensitivities),
      ]),
    )
  }
  const g = graph.readGaps
  lines.push(JSON.stringify(['g', g.droppedFlows, g.boundaryDepthCut, g.droppedElements, g.multiParent.length]))
  return lines.sort(cmp)
}

/** The string the `rg1` fingerprint hashes: the sorted lines, joined with `\n`. */
export function routeFingerprintInput(graph: RouteGraph): string {
  return routeFingerprintLines(graph).join('\n')
}
