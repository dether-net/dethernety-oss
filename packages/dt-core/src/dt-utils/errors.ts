import * as Apollo from '@apollo/client'
import { graphQLErrorCodes } from './bounded-query.js'

/**
 * Sentinel error used by `DtUtils.withCancellableLatest` to signal that a
 * newer call with the same key superseded an older one. The underlying
 * promise (e.g. a GraphQL request) still runs to completion — only the
 * stale resolved value is discarded.
 *
 * Callers can branch on `err instanceof CancelledError` to silently drop
 * stale results from fast-typing UX (autocomplete, search).
 */
export class CancelledError extends Error {
  readonly name = 'CancelledError' as const

  constructor(public readonly key: string) {
    super(`Cancelled by a newer call with key "${key}"`)
  }
}

const MAX_MESSAGE_LENGTH = 1000
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{0,63}$/

/**
 * A request the client resolved with an error and no data (a client built with
 * `errorPolicy: 'all'` resolves instead of throwing). Carries only the server's
 * message, capped in length: not the Apollo error object, whose raw response
 * body or extensions could echo request input back to whoever reads the error.
 *
 * `retryable` is true only for transport failures (a 5xx or no response at
 * all); a GraphQL error or a 4xx fails the same way on every attempt.
 *
 * `code` is the first GraphQL error's `extensions.code`, null when none
 * carries one. It reaches a production client where the message does not (the
 * server masks messages), so callers that tell refusals apart match the code.
 * On the HTTP-error path the code comes from the response body, so one that is
 * not upper-case letters, digits and underscores (at most 64) is kept as null.
 */
export class DtRequestError extends Error {
  readonly name = 'DtRequestError' as const

  public readonly code: string | null

  constructor(message: string, public readonly retryable: boolean, code: string | null = null) {
    super(
      message.length > MAX_MESSAGE_LENGTH
        ? `${message.slice(0, MAX_MESSAGE_LENGTH - 1)}…`
        : message
    )
    this.code = typeof code === 'string' && CODE_SHAPE.test(code) ? code : null
  }
}

/**
 * Any request failure as a DtRequestError, with the server's first
 * `extensions.code` (null when none carries one): a GraphQL error is not
 * retryable, an HTTP error is when its status is 5xx, and anything else (no
 * response at all) is. A DtRequestError passes through as it is.
 */
export function toDtRequestError(error: unknown): DtRequestError {
  if (error instanceof DtRequestError) return error
  const code = graphQLErrorCodes(error)[0] ?? null
  if (Apollo.CombinedGraphQLErrors.is(error)) return new DtRequestError(error.message, false, code)
  if (Apollo.ServerError.is(error)) return new DtRequestError(error.message, error.statusCode >= 500, code)
  const message = (error as { message?: unknown } | null)?.message
  return new DtRequestError(typeof message === 'string' && message !== '' ? message : 'Request failed', true, code)
}
