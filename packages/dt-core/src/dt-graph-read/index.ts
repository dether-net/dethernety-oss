/**
 * `@dethernety/dt-core/graph-read`: the one read of a model's structure that the graph-routes engine runs on, shared by
 * the dethernety-graph-tools module and the threat report. The caller supplies the runner, so this subpath carries no
 * database driver; it runs only the Cypher in `GRAPH_READS`.
 */
import type { RouteGraph } from '../dt-graph-routes/types.js'
import { foldGraphRows, foldJewelExposures } from './fold.js'
import type { ReadOptions, Run } from './reads.js'
import { readGraphRows, readJewelExposures } from './reads.js'

export interface RouteGraphRead {
  graph: RouteGraph
  /** Exposures of any lifecycle per crown jewel; a jewel with none maps to 0. */
  jewelExposureCounts: Map<string, number>
}

/**
 * Reads and folds one model. Returns null when no model has the id. Throws `ReadCapExceeded` (naming the read) when a
 * read is over its cap, and `ReadDeadlineExceeded` when the deadline passes between reads.
 */
export async function readRouteGraph(run: Run, modelId: string, opts: ReadOptions = {}): Promise<RouteGraphRead | null> {
  const rows = await readGraphRows(run, modelId, opts)
  if (rows === null) return null
  const graph = foldGraphRows(rows)
  const jewelIds = graph.components.filter((c) => c.crownJewel).map((c) => c.id)
  const counts = foldJewelExposures(await readJewelExposures(run, jewelIds, opts))
  const jewelExposureCounts = new Map(jewelIds.map((id) => [id, counts.get(id) ?? 0]))
  return { graph, jewelExposureCounts }
}

export {
  GRAPH_READS,
  HIDDEN_EDGE_CATEGORY,
  MAX_BOUNDARY_DEPTH,
  READ_CAPS,
  ReadCapExceeded,
  ReadDeadlineExceeded,
  readGraphRows,
  readJewelExposures,
} from './reads.js'
export type { GraphRows, ReadName, ReadOptions, Row, Run } from './reads.js'
export { SOURCE_EXPOSURE_IDS_MAX, TECHNIQUE_IDS_MAX, fact, foldGraphRows, foldJewelExposures, isId, safeText, toCount } from './fold.js'
