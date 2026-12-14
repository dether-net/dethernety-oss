/**
 * The graph port the server uses: dt-core's `DtGraphTools` on the call's own platform client, built for each call as
 * the server builds its other dt-core clients. The client comes from the session the call runs with, so a new sign-in
 * or a logout takes effect at the next call; a refused session throws, as it does for the other dt-core clients, and
 * the tool reports it. On a platform without the graph-tools module the client answers `module_not_loaded`, and the
 * analysis tools say which questions they cannot answer.
 *
 * Without a session there is no client and nothing is sent: every call fails with the sign-in message the other
 * platform tools give.
 */

import type { ApolloClient } from '@apollo/client'
import { DtGraphTools } from '@dethernety/dt-core'
import { AUTHENTICATION_REQUIRED } from '../../tools/base-tool.js'
import type { GraphPort } from './port.js'

const signInFirst = () => Promise.reject(new Error(AUTHENTICATION_REQUIRED))

/** The port without a session: it calls nothing. */
const NO_SESSION: GraphPort = { reach: signInFirst, routes: signInFirst, chokePoints: signInFirst, available: signInFirst }

/** The live port for one call: dt-core's client on `client`, or the no-session port when there is none. */
export function liveGraphPort(client: ApolloClient | undefined): GraphPort {
  return client ? new DtGraphTools(client) : NO_SESSION
}
