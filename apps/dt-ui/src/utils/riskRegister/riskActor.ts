/**
 * Who did something to a risk, as its lines name them. The register stores the sign-in's subject, which is an opaque
 * id: the signed-in user reads as "you", anyone else by the start of their id, the whole id in the line's tooltip.
 */
import { RISK_COPY } from './riskCopy'

/** How many characters of another user's id a line shows. */
export const ACTOR_SHOWN = 8

export interface ActorLabel {
  /** The name the line shows. */
  text: string
  /** The whole id, when the line shows only its start; null otherwise. */
  full: string | null
}

/** An actor as a line names them: "you", "someone" when none is stored, or the id, cut to its start when long. */
export function actorLabel(id: string | null | undefined, me: string | null | undefined): ActorLabel {
  if (!id) return { text: RISK_COPY.someone, full: null }
  if (me && id === me) return { text: RISK_COPY.you, full: null }
  if (id.length <= ACTOR_SHOWN) return { text: id, full: null }
  return { text: RISK_COPY.actorShort(id.slice(0, ACTOR_SHOWN)), full: id }
}

/** The tooltip of a line that names these actors: the whole ids it cut, each once; null when it cut none. */
export function actorsTitle(...labels: ActorLabel[]): string | null {
  const full = [...new Set(labels.map((l) => l.full).filter((id): id is string => id !== null))]
  return full.length > 0 ? full.join(', ') : null
}
