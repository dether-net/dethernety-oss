/**
 * A graph port that answers from a script, for tests: each method gives its scripted outcomes in order, and the last
 * one again once the script runs out. Every call is recorded with its arguments, so a test can check what was asked,
 * and how many calls ran at once.
 */

import type { ChokePointsArgs, ChokePointsResult, GraphToolsOutcome, ReachArgs, ReachResult, RoutesArgs, RoutesResult } from './contract.js'
import type { GraphAvailability, GraphPort } from './port.js'

type Answer<T> = GraphToolsOutcome<T> | (() => Promise<GraphToolsOutcome<T>>)

export interface StubScript {
  readonly reach?: readonly Answer<ReachResult>[]
  readonly routes?: readonly Answer<RoutesResult>[]
  readonly chokePoints?: readonly Answer<ChokePointsResult>[]
  readonly available?: GraphAvailability
}

export type StubCall =
  | { readonly method: 'reach'; readonly modelId: string; readonly args: ReachArgs }
  | { readonly method: 'routes'; readonly modelId: string; readonly args: RoutesArgs }
  | { readonly method: 'chokePoints'; readonly modelId: string; readonly args: ChokePointsArgs }
  | { readonly method: 'available' }

const NOT_LOADED = { status: 'module_not_loaded' } as const

export class StubGraphPort implements GraphPort {
  readonly calls: StubCall[] = []
  /** The most calls that were running at the same time. */
  maxInFlight = 0
  private inFlight = 0
  private readonly used = { reach: 0, routes: 0, chokePoints: 0 }

  constructor(private readonly script: StubScript = {}) {}

  reach(modelId: string, args: ReachArgs): Promise<GraphToolsOutcome<ReachResult>> {
    this.calls.push({ method: 'reach', modelId, args: structuredClone(args) })
    return this.answer('reach', this.script.reach)
  }

  routes(modelId: string, args: RoutesArgs): Promise<GraphToolsOutcome<RoutesResult>> {
    this.calls.push({ method: 'routes', modelId, args: structuredClone(args) })
    return this.answer('routes', this.script.routes)
  }

  chokePoints(modelId: string, args: ChokePointsArgs): Promise<GraphToolsOutcome<ChokePointsResult>> {
    this.calls.push({ method: 'chokePoints', modelId, args: structuredClone(args) })
    return this.answer('chokePoints', this.script.chokePoints)
  }

  async available(): Promise<GraphAvailability> {
    this.calls.push({ method: 'available' })
    return structuredClone(this.script.available ?? NOT_LOADED)
  }

  private async answer<T>(method: 'reach' | 'routes' | 'chokePoints', answers: readonly Answer<T>[] | undefined): Promise<GraphToolsOutcome<T>> {
    const index = this.used[method]++
    const next = answers?.length ? answers[Math.min(index, answers.length - 1)]! : NOT_LOADED
    this.inFlight++
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
    try {
      return structuredClone(typeof next === 'function' ? await next() : next)
    } finally {
      this.inFlight--
    }
  }
}
