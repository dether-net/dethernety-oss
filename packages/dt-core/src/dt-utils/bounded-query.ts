import * as Apollo from '@apollo/client'

/**
 * Run a query that must answer within `timeoutMs`. At the deadline the request's signal is aborted, so the HTTP link
 * cancels the fetch, and the call rejects with `timedOut()` whether or not the link honours the signal.
 */
export async function queryWithin<T>(
  client: Apollo.ApolloClient,
  request: { query: Apollo.DocumentNode; variables: Record<string, unknown> },
  timeoutMs: number,
  timedOut: () => Error,
): Promise<{ data?: T }> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(timedOut())
    }, timeoutMs)
  })
  try {
    const answer = client.query({
      query: request.query,
      variables: request.variables,
      fetchPolicy: 'no-cache',
      context: { fetchOptions: { signal: controller.signal } },
    }) as Promise<{ data?: T }>
    return await Promise.race([answer, expired])
  } finally {
    clearTimeout(timer)
  }
}

/** The `extensions.code` of each GraphQL error a failed query carries, in a GraphQL or an HTTP error body. */
export function graphQLErrorCodes(error: unknown): string[] {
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
