/**
 * The client of the graph-tools module (query contract 1): each query in its own operation, the model id and the
 * arguments as variables, no cache, and every answer checked by `validateAnswer` before it is typed. A failed check is
 * `refused` with `bad_answer`, never a half-typed object. A platform without the module is told apart from one whose
 * module speaks another contract through `graphToolsInfo`, which reads nothing.
 */
import * as Apollo from '@apollo/client'
import type {
  ChokePointsArgs,
  ChokePointsResult,
  GraphToolsOutcome,
  ReachArgs,
  ReachResult,
  RoutesArgs,
  RoutesResult,
} from '../dt-graph-routes/types.js'
import { CONTRACT, validateAnswer, type QueryName } from '../dt-graph-routes/validate.js'
import { GRAPH_CHOKE_POINTS, GRAPH_REACH, GRAPH_ROUTES, GRAPH_TOOLS_INFO } from './dt-graph-tools-gql.js'

/** What `available()` says about the platform's graph-tools module. */
export type GraphToolsAvailability =
  | { status: 'loaded'; contract: 1; moduleVersion: string }
  | { status: 'incompatible'; contract: number | null; moduleVersion: string | null }
  | { status: 'module_not_loaded' }

type Incompatible = Extract<GraphToolsAvailability, { status: 'incompatible' }>

/**
 * No cache: a cached answer would carry an old fingerprint. Errors throw, whatever the client's default policy: a
 * resolved error would read as an empty answer and hide `module_not_loaded` and the errors that must propagate.
 */
const QUERY_OPTIONS = { fetchPolicy: 'no-cache', errorPolicy: 'none' } as const

const FIELDS = {
  reach: { query: GRAPH_REACH, field: 'graphReach' },
  routes: { query: GRAPH_ROUTES, field: 'graphRoutes' },
  chokePoints: { query: GRAPH_CHOKE_POINTS, field: 'graphChokePoints' },
} as const

/** The `extensions.code` of each GraphQL error a failed query carries, in a GraphQL or an HTTP error body. */
function errorCodes(error: unknown): string[] {
  let errors: unknown[] = []
  if (Apollo.CombinedGraphQLErrors.is(error)) {
    errors = [...error.errors]
  } else if (Apollo.ServerError.is(error)) {
    try {
      const body = JSON.parse(error.bodyText) as { errors?: unknown }
      if (Array.isArray(body?.errors)) errors = body.errors
    } catch {
      errors = []
    }
  }
  return errors
    .map((e) => (e as { extensions?: { code?: unknown } } | null)?.extensions?.code)
    .filter((code): code is string => typeof code === 'string')
}

/** Only a schema without the field refuses dt-core's checked document at validation. */
const isValidationFailure = (error: unknown) => errorCodes(error).includes('GRAPHQL_VALIDATION_FAILED')

/** The `graphToolsInfo` answer, read as data: contract 1 with its exact keys is the only `loaded`. */
function availability(raw: unknown): Exclude<GraphToolsAvailability, { status: 'module_not_loaded' }> {
  let info: unknown = null
  try {
    info = typeof raw === 'string' ? JSON.parse(raw) : null
  } catch {
    info = null
  }
  const o = info !== null && typeof info === 'object' && !Array.isArray(info) ? (info as Record<string, unknown>) : {}
  const contract = typeof o.contract === 'number' ? o.contract : null
  const moduleVersion = typeof o.moduleVersion === 'string' ? o.moduleVersion : null
  const keys = Object.keys(o)
  if (contract === CONTRACT && moduleVersion !== null && keys.length === 2) return { status: 'loaded', contract: CONTRACT, moduleVersion }
  return { status: 'incompatible', contract, moduleVersion }
}

export class DtGraphTools {
  private apolloClient: Apollo.ApolloClient

  constructor(apolloClient: Apollo.ApolloClient) {
    this.apolloClient = apolloClient
  }

  /**
   * The components reached from the origins, forward or backward.
   * @param modelId - The model's id, sent as given: the module refuses a malformed one as `model_not_found`
   * @param args - The query's arguments (contract 1)
   */
  reach = (modelId: string, args: ReachArgs): Promise<GraphToolsOutcome<ReachResult>> => this.ask('reach', modelId, args)

  /**
   * The k shortest routes from the origins to each target.
   * @param modelId - The model's id, sent as given
   * @param args - The query's arguments (contract 1)
   */
  routes = (modelId: string, args: RoutesArgs): Promise<GraphToolsOutcome<RoutesResult>> => this.ask('routes', modelId, args)

  /**
   * The components every route from the origins to each target passes.
   * @param modelId - The model's id, sent as given
   * @param args - The query's arguments (contract 1)
   */
  chokePoints = (modelId: string, args: ChokePointsArgs): Promise<GraphToolsOutcome<ChokePointsResult>> =>
    this.ask('chokePoints', modelId, args)

  /** Whether the platform has the module, and in which contract it answers. Sends no model and reads nothing. */
  available = async (): Promise<GraphToolsAvailability> => {
    try {
      return availability(await this.info())
    } catch (error) {
      if (isValidationFailure(error)) return { status: 'module_not_loaded' }
      throw error
    }
  }

  private info = async (): Promise<unknown> => {
    const { data } = await this.apolloClient.query<{ graphToolsInfo?: unknown }>({ query: GRAPH_TOOLS_INFO, ...QUERY_OPTIONS })
    return data?.graphToolsInfo
  }

  private async ask<Q extends QueryName, T>(
    query: Q,
    modelId: string,
    args: ReachArgs | RoutesArgs | ChokePointsArgs,
  ): Promise<GraphToolsOutcome<T>> {
    // The answer is bound to the request as sent: JSON drops what the caller left undefined.
    const body = JSON.stringify({ ...args, contract: CONTRACT })
    const request = JSON.parse(body) as unknown
    let raw: unknown
    try {
      const { query: document, field } = FIELDS[query]
      const { data } = await this.apolloClient.query<Record<string, unknown>>({
        query: document,
        variables: { modelId, args: body },
        ...QUERY_OPTIONS,
      })
      raw = data?.[field]
    } catch (error) {
      if (!isValidationFailure(error)) throw error
      // The field is not on the schema: no module, or a module whose signatures differ.
      try {
        const answered = availability(await this.info())
        return answered.status === 'loaded'
          ? ({ status: 'incompatible', contract: answered.contract, moduleVersion: answered.moduleVersion } satisfies Incompatible)
          : answered
      } catch (infoError) {
        if (isValidationFailure(infoError)) return { status: 'module_not_loaded' }
        throw infoError
      }
    }
    const checked = validateAnswer(query, raw, { modelId, args: request as never })
    switch (checked.kind) {
      case 'ok':
        return { status: 'ok', result: checked.result as T }
      case 'incompatible':
        return { status: 'incompatible', contract: checked.contract, moduleVersion: checked.moduleVersion }
      case 'refused':
        return {
          status: 'refused',
          code: checked.code,
          ...(checked.detail !== undefined ? { detail: checked.detail } : {}),
          ...(checked.ids !== undefined ? { ids: checked.ids } : {}),
        }
      case 'bad_answer':
        return { status: 'refused', code: 'bad_answer', detail: checked.check }
    }
  }
}
