/**
 * The graph port a call uses: the live port on the call's own client, or a test's stub in its place.
 */

import type { ApolloClient } from '@apollo/client'
import { liveGraphPort } from './live.js'
import type { GraphPort } from './port.js'

let stub: GraphPort | null = null

/** The port the analysis tools call, for a call made with `client`: the session's client, none without a session. */
export function graphPort(client: ApolloClient | undefined): GraphPort {
  return stub ?? liveGraphPort(client)
}

/** Tests only: answer graph calls from `port`. */
export function setGraphPort(port: GraphPort): void {
  stub = port
}

/** Tests only: back to the live port, built for each call on that call's client. */
export function resetGraphPort(): void {
  stub = null
}
