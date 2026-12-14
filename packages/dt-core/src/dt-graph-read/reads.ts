/**
 * The model read behind the graph-routes engine: the structure of one model, read through a caller-supplied runner,
 * so this subpath has no driver dependency. The runner runs every read inside one read transaction; the Cypher it
 * may run is exactly `GRAPH_READS`, and a runner can refuse any other text.
 *
 * Every read is capped. The caps are constants written into the Cypher as integer literals (a Bolt parameter arrives
 * as a float, which Memgraph refuses in LIMIT), and each read asks for one row more than its cap, so a model over a
 * cap is refused before anything is computed.
 *
 * The boundary forest is walked one level at a time from the model's root boundaries, with the visited set kept
 * here: `BELONGS_TO` may form a DAG or even a cycle, and a variable-length match would enumerate paths, while this
 * visits each boundary once. No read has an ORDER BY and none picks a value with head(collect()): every choice is
 * made in the fold, by a fixed rule.
 *
 * Within each read, every OPTIONAL MATCH is aggregated before the next, so they never multiply rows, and nothing
 * collects a map literal (Memgraph and Neo4j read those differently): tuples are collected as lists.
 */

export type Row = Record<string, unknown>
/** Runs one read inside the call's read transaction and returns its rows as plain objects. */
export type Run = (cypher: string, params: Record<string, unknown>) => Promise<Row[]>

/** The read caps, named as a `model_too_large` refusal names them. */
export const READ_CAPS = {
  components: 5_000,
  boundaries: 2_000,
  flows: 10_000,
  hiddenEdgeFlows: 2_000,
  jewelExposures: 5_000,
} as const
export type ReadName = keyof typeof READ_CAPS

/** The deepest boundary nesting the walk follows: boundaries first seen deeper are counted, not read. */
export const MAX_BOUNDARY_DEPTH = 50

/** Parent links the walk reads in total; more than two per boundary is past any modelled structure. */
const BOUNDARY_LINKS_CAP = 2 * READ_CAPS.boundaries

/** The class category that makes a flow a Hidden Edge flow. */
export const HIDDEN_EDGE_CATEGORY = 'Hidden Edge'

const over = (n: number) => n + 1

export const GRAPH_READS = {
  modelExists: `
    MATCH (m:Model {id: $modelId})
    RETURN m.id AS id
    LIMIT 1`,

  rootBoundaries: `
    MATCH (:Model {id: $modelId})-[:CONTAINS]->(b:SecurityBoundary)
    RETURN DISTINCT b.id AS id
    LIMIT ${over(READ_CAPS.boundaries)}`,

  childBoundaries: `
    UNWIND $parentIds AS parentId
    MATCH (b:SecurityBoundary)-[:BELONGS_TO]->(:SecurityBoundary {id: parentId})
    RETURN DISTINCT b.id AS id, parentId
    LIMIT ${over(BOUNDARY_LINKS_CAP)}`,

  boundaries: `
    UNWIND $boundaryIds AS boundaryId
    MATCH (b:SecurityBoundary {id: boundaryId})
    WITH DISTINCT b
    LIMIT ${over(READ_CAPS.boundaries)}
    OPTIONAL MATCH (b)-[:REPRESENTS_MODEL]->(rm:Model)
    WITH b, collect(DISTINCT CASE WHEN rm IS NULL THEN NULL ELSE [rm.id] END) AS represented
    RETURN b.id AS id, b.name AS name, represented`,

  components: `
    UNWIND $boundaryIds AS boundaryId
    MATCH (c:Component)-[:BELONGS_TO]->(:SecurityBoundary {id: boundaryId})
    WITH DISTINCT c
    LIMIT ${over(READ_CAPS.components)}
    OPTIONAL MATCH (c)-[:BELONGS_TO]->(p:SecurityBoundary)
    WITH c, collect(DISTINCT CASE WHEN p IS NULL THEN NULL ELSE [p.id] END) AS parents
    OPTIONAL MATCH (c)-[:IS_INSTANCE_OF]->(cls)
    WITH c, parents, collect(DISTINCT CASE WHEN cls IS NULL THEN NULL ELSE [cls.id, cls.name] END) AS classes
    OPTIONAL MATCH (c)-[:REPRESENTS_MODEL]->(rm:Model)
    WITH c, parents, classes, collect(DISTINCT CASE WHEN rm IS NULL THEN NULL ELSE [rm.id] END) AS represented
    RETURN c.id AS id, c.name AS name, c.type AS type, c.crownJewel AS crownJewel, parents, classes, represented`,

  // Endpoints are matched unlabelled, so a flow to anything but a component is seen and dropped by the fold.
  flows: `
    UNWIND $componentIds AS componentId
    MATCH (:Component {id: componentId})-[:FLOWS]-(df:DataFlow)
    WITH DISTINCT df
    LIMIT ${over(READ_CAPS.flows)}
    OPTIONAL MATCH (s)-[:FLOWS]->(df)
    WITH df, collect(DISTINCT CASE WHEN s IS NULL THEN NULL ELSE [s.id] END) AS sources
    OPTIONAL MATCH (df)-[:FLOWS]->(t)
    WITH df, sources, collect(DISTINCT CASE WHEN t IS NULL THEN NULL ELSE [t.id] END) AS targets
    OPTIONAL MATCH (df)-[:HANDLES]->(d:Data)
    WITH df, sources, targets, collect(DISTINCT CASE WHEN d IS NULL THEN NULL ELSE [d.id, d.sensitivity] END) AS data
    OPTIONAL MATCH (df)-[r:IS_INSTANCE_OF]->(cls)
    WITH df, sources, targets, data, collect(DISTINCT CASE WHEN cls IS NULL THEN NULL ELSE
      [cls.id, cls.category, r.hidden_edge_kind, r.tier, r.granted_privilege, r.proposed_by, r.technique_ids, r.source_exposure_ids] END) AS classes
    RETURN df.id AS id, df.name AS name, sources, targets, data, classes`,

  jewelExposures: `
    UNWIND $jewelIds AS jewelId
    MATCH (c:Component {id: jewelId})
    OPTIONAL MATCH (c)-[:HAS_EXPOSURE]->(e:Exposure)
    WITH c, count(DISTINCT e) AS exposures
    RETURN c.id AS id, exposures
    LIMIT ${over(READ_CAPS.jewelExposures)}`,
} as const

export class ReadCapExceeded extends Error {
  constructor(readonly read: ReadName) {
    super(`the ${read} read is over its cap`)
    this.name = 'ReadCapExceeded'
  }
}

export class ReadDeadlineExceeded extends Error {
  constructor() {
    super('the read passed its deadline')
    this.name = 'ReadDeadlineExceeded'
  }
}

export interface ReadOptions {
  /** Epoch milliseconds after which the read stops between reads. */
  deadline?: number
  now?: () => number
}

/** Everything the reads return, before folding. */
export interface GraphRows {
  rootBoundaryIds: unknown[]
  /** [childId, parentId, level] for every parent link the walk read; level 1 is a child of a root. */
  boundaryLinks: [unknown, unknown, number][]
  /** Boundaries first seen past `MAX_BOUNDARY_DEPTH`. */
  boundaryDepthCut: number
  boundaries: Row[]
  components: Row[]
  flows: Row[]
}

const idsOf = (rows: Row[], key = 'id'): unknown[] => rows.map((r) => r[key])

function capped(read: ReadName, rows: Row[], cap: number = READ_CAPS[read]): Row[] {
  if (rows.length > cap) throw new ReadCapExceeded(read)
  return rows
}

/**
 * The deadline check, and a read with the deadline checked before and after it, so a deadline that passes during a
 * read refuses it too.
 */
function deadlineReads(run: Run, opts: ReadOptions) {
  const now = opts.now ?? Date.now
  const check = (): void => {
    if (opts.deadline !== undefined && now() >= opts.deadline) throw new ReadDeadlineExceeded()
  }
  const step = async (cypher: string, params: Record<string, unknown>): Promise<Row[]> => {
    check()
    const rows = await run(cypher, params)
    check()
    return rows
  }
  return { check, step }
}

/**
 * Reads one model's structure. Returns null when no model has the id. Throws `ReadCapExceeded` when a read is over its
 * cap and `ReadDeadlineExceeded` when the deadline passes before or during a read.
 */
export async function readGraphRows(run: Run, modelId: string, opts: ReadOptions = {}): Promise<GraphRows | null> {
  const { step } = deadlineReads(run, opts)

  if ((await step(GRAPH_READS.modelExists, { modelId })).length === 0) return null

  // The walk keys boundaries by their id value as read; the fold applies the id pattern.
  const roots = capped('boundaries', await step(GRAPH_READS.rootBoundaries, { modelId }))
  const rootBoundaryIds = idsOf(roots)
  // Roots are level 0; a boundary first seen at a level past MAX_BOUNDARY_DEPTH is counted once and not read.
  const visited = new Set<string>(rootBoundaryIds.filter((x): x is string => typeof x === 'string'))
  const boundaryLinks: [unknown, unknown, number][] = []
  let frontier = [...visited]
  let level = 1
  let boundaryDepthCut = 0
  while (frontier.length > 0) {
    const links = capped('boundaries', await step(GRAPH_READS.childBoundaries, { parentIds: frontier }), BOUNDARY_LINKS_CAP)
    const next: string[] = []
    if (level > MAX_BOUNDARY_DEPTH) {
      const cut = new Set(links.map((r) => r.id).filter((id): id is string => typeof id === 'string' && !visited.has(id)))
      boundaryDepthCut = cut.size
      break
    }
    for (const r of links) {
      // A child without a string id goes to the fold, which counts it as dropped; it is not walked.
      boundaryLinks.push([r.id, r.parentId, level])
      if (typeof r.id !== 'string') continue
      if (!visited.has(r.id)) {
        visited.add(r.id)
        next.push(r.id)
      }
    }
    if (boundaryLinks.length > BOUNDARY_LINKS_CAP) throw new ReadCapExceeded('boundaries')
    if (visited.size > READ_CAPS.boundaries) throw new ReadCapExceeded('boundaries')
    frontier = next
    level += 1
  }
  const boundaryIds = [...visited]

  const boundaries = capped('boundaries', await step(GRAPH_READS.boundaries, { boundaryIds }))
  const components = capped('components', await step(GRAPH_READS.components, { boundaryIds }))
  const componentIds = [...new Set(idsOf(components).filter((x) => typeof x === 'string'))]
  const flows = capped('flows', await step(GRAPH_READS.flows, { componentIds }))
  return { rootBoundaryIds, boundaryLinks, boundaryDepthCut, boundaries, components, flows }
}

/** Reads the exposure count of each crown jewel; one row per jewel. */
export async function readJewelExposures(run: Run, jewelIds: string[], opts: ReadOptions = {}): Promise<Row[]> {
  const { check, step } = deadlineReads(run, opts)
  check()
  if (jewelIds.length === 0) return []
  return capped('jewelExposures', await step(GRAPH_READS.jewelExposures, { jewelIds }))
}
