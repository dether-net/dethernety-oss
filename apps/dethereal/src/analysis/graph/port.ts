/**
 * The graph queries as the analysis tools call them: the four methods of dt-core's `DtGraphTools`, with the same
 * signatures, so the class satisfies this interface as it is. Tests use `StubGraphPort`; the server uses the live port.
 */

import type { ChokePointsArgs, ChokePointsResult, GraphToolsOutcome, ReachArgs, ReachResult, RoutesArgs, RoutesResult } from './contract.js'

export interface GraphPort {
  reach(modelId: string, args: ReachArgs): Promise<GraphToolsOutcome<ReachResult>>
  routes(modelId: string, args: RoutesArgs): Promise<GraphToolsOutcome<RoutesResult>>
  chokePoints(modelId: string, args: ChokePointsArgs): Promise<GraphToolsOutcome<ChokePointsResult>>
  available(): Promise<
    | { status: 'loaded'; contract: 1; moduleVersion: string }
    | { status: 'incompatible'; contract: number | null; moduleVersion: string | null }
    | { status: 'module_not_loaded' }
  >
}

/** What `available()` answers. */
export type GraphAvailability = Awaited<ReturnType<GraphPort['available']>>
