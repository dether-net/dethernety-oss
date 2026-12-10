/**
 * The elements whose answers a push need not write again. The platform answers such a write with no change, but it
 * still evaluates the element's class anew, which is most of a large save's time.
 *
 * Nothing it would have found is lost. A class's evaluation reads only the element's answers and the class's policy;
 * binding a new class evaluates the element and stamps the policy it used, answers or none; and the platform evaluates
 * again, on its own, every binding stamped with an older policy or none, at start and after each module install. What
 * a skipped write no longer does is retry an evaluation that failed after the answers were stored: a changed answer,
 * or the platform's next sweep, does that.
 */
import type { SplitModel } from '@dethernety/dt-core'
import { fingerprintSplitModel } from '../../utils/platform-baseline.js'
import type { LiveModel } from './platform.js'

interface Classed {
  id?: unknown
  classData?: { id?: unknown } | null
}
interface BoundaryLike extends Classed {
  boundaries?: BoundaryLike[]
  components?: Classed[]
}

/** Each element's class id as a split model holds it (null: none), by element id. */
export function classIdsOf(split: SplitModel): Map<string, string | null> {
  const out = new Map<string, string | null>()
  const put = (e: Classed | null | undefined) => {
    if (typeof e?.id !== 'string') return
    const cls = e.classData?.id
    out.set(e.id, typeof cls === 'string' ? cls : null)
  }
  const walk = (b: BoundaryLike) => {
    put(b)
    for (const child of b.boundaries ?? []) walk(child)
    for (const c of b.components ?? []) put(c)
  }
  const root = split.structure?.defaultBoundary as BoundaryLike | undefined
  if (root) walk(root)
  for (const f of (split.dataFlows ?? []) as Classed[]) put(f)
  for (const d of (split.dataItems ?? []) as Classed[]) put(d)
  return out
}

/**
 * The elements of the payload the platform already holds as they are sent, as far as their answers go: the same kind,
 * bound to the class the payload names, and holding the answers the payload sends (a cleared answer's null differs).
 * An element that is new, whose class changes, or that has no class is never one of them; without a live read that
 * carries the classes there are none.
 */
export function unchangedAnswers(payload: SplitModel, live: LiveModel | null | undefined): Set<string> {
  const out = new Set<string>()
  if (!live?.classes) return out
  let sent: ReturnType<typeof fingerprintSplitModel>
  try {
    sent = fingerprintSplitModel(payload)
  } catch {
    return out
  }
  const sentClasses = classIdsOf(payload)
  for (const [id, p] of Object.entries(sent)) {
    if (p.k === 'model') continue
    const cls = sentClasses.get(id)
    if (typeof cls !== 'string') continue
    if (!Object.hasOwn(live.prints, id) || live.classes.get(id) !== cls) continue
    const held = live.prints[id]!
    if (held.k !== p.k) continue
    const field = p.k === 'data_item' ? 'item_attributes' : 'attributes'
    const answers = p.f[field]
    if (answers === undefined || answers !== held.f[field]) continue
    out.add(id)
  }
  return out
}
