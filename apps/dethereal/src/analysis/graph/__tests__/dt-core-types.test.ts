/**
 * Our pinned copy of the contract and dt-core's types say the same: each pair is assignable both ways, so dt-core's
 * client and our renderers hand each other the same objects. The compiler checks this file; the test only names it.
 */

import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  DtGraphTools,
  GraphToolsAvailability,
  GraphToolsBoundaryRef,
  GraphToolsCapped,
  GraphToolsChokePointsArgs,
  GraphToolsChokePointsResult,
  GraphToolsEdgeRef,
  GraphToolsElementRef,
  GraphToolsGaps,
  GraphToolsHiddenEdgeFlow,
  GraphToolsHop,
  GraphToolsOriginSpec,
  GraphToolsOutcome as DtOutcome,
  GraphToolsReachArgs,
  GraphToolsReachResult,
  GraphToolsRefusalCode,
  GraphToolsRoute,
  GraphToolsRouteOutcome,
  GraphToolsRoutesArgs,
  GraphToolsRoutesResult,
  GraphToolsSensitivity,
  GraphToolsTargetSpec,
} from '@dethernety/dt-core'
import type * as C from '../contract.js'
import type { GraphAvailability, GraphPort } from '../port.js'

/** True when each type is assignable to the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

describe("the pinned contract and dt-core's graph-tools types", () => {
  it('match pair by pair, and DtGraphTools is a GraphPort', () => {
    expectTypeOf<Same<C.ReachArgs, GraphToolsReachArgs>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.RoutesArgs, GraphToolsRoutesArgs>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.ChokePointsArgs, GraphToolsChokePointsArgs>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.OriginSpec, GraphToolsOriginSpec>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.TargetSpec, GraphToolsTargetSpec>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.ElementRef, GraphToolsElementRef>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.BoundaryRef, GraphToolsBoundaryRef>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.EdgeRef, GraphToolsEdgeRef>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.Sensitivity, GraphToolsSensitivity>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.HiddenEdgeFlow, GraphToolsHiddenEdgeFlow>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.Gaps, GraphToolsGaps>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.Capped<string>, GraphToolsCapped<string>>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.Hop, GraphToolsHop>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.Route, GraphToolsRoute>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.Outcome, GraphToolsRouteOutcome>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.RefusalCode, GraphToolsRefusalCode>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.ReachResult, GraphToolsReachResult>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.RoutesResult, GraphToolsRoutesResult>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.ChokePointsResult, GraphToolsChokePointsResult>>().toEqualTypeOf<true>()
    expectTypeOf<Same<C.GraphToolsOutcome<C.ReachResult>, DtOutcome<GraphToolsReachResult>>>().toEqualTypeOf<true>()
    expectTypeOf<Same<GraphAvailability, GraphToolsAvailability>>().toEqualTypeOf<true>()
    expectTypeOf<DtGraphTools>().toMatchTypeOf<GraphPort>()
    expect(true).toBe(true)
  })
})
