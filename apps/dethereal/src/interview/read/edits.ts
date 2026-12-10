/**
 * The person's edits on the platform since this machine's last pull or push: the platform compared with itself, never
 * with the local files. The baseline's prints (from the last export or push) against the fetched model's prints give
 * the elements added, removed and changed, by field class. A change of position alone is never listed. With no
 * baseline this machine can trust (a clone, a lost key), nothing can be told apart: every element is listed as
 * possibly changed, and the read says so.
 */
import { MODEL_PUSH_FIELDS, platformChanges, type BaselineState, type ElementKind, type FieldClass, type PlatformPrints } from '../../utils/platform-baseline.js'

/** The most elements a read lists by name; the totals count them all. */
export const MAX_LISTED_EDITS = 100

export interface ReadEdit {
  id: string
  kind: ElementKind
  name: string
  /** The element's name at the baseline, where the person renamed it on the platform: which of the model's it is */
  was?: string
  /** The field classes that changed; none for an element added on the platform, or for a possible change */
  fields?: FieldClass[]
  change: 'edited' | 'added' | 'possibly_changed'
}

export interface ReadEdits {
  /** Elements the platform no longer holds: deleted there */
  deleted: Array<{ id: string; kind: ElementKind; name: string }>
  edits: ReadEdit[]
  /** No baseline this machine can trust: every element is listed as possibly changed */
  baseline_unavailable: boolean
}

/** What changed on the platform between the baseline and the fetched model's prints. */
export function readEdits(baseline: { state: BaselineState; elements: PlatformPrints | null }, live: PlatformPrints): ReadEdits {
  const changes = platformChanges(baseline.state, baseline.elements, live, { includeAdded: true, scope: { fields: MODEL_PUSH_FIELDS } })
  const deleted: ReadEdits['deleted'] = []
  const edits: ReadEdit[] = []
  let unavailable = baseline.state !== 'verified' || !baseline.elements
  for (const c of changes) {
    if (c.change === 'no_baseline') {
      unavailable = true
      edits.push({ id: c.id, kind: c.kind, name: c.name, change: 'possibly_changed' })
    } else if (c.change === 'deleted_on_platform') deleted.push({ id: c.id, kind: c.kind, name: c.name })
    else if (c.change === 'added_on_platform') edits.push({ id: c.id, kind: c.kind, name: c.name, change: 'added' })
    else {
      const fields = (c.fields ?? []).filter((f) => f !== 'layout')
      // A position moved and nothing else: never an edit to bring in.
      if (c.fields && c.fields.length > 0 && fields.length === 0) continue
      const was = baseline.elements?.[c.id]?.n
      edits.push({ id: c.id, kind: c.kind, name: c.name, ...(was !== undefined && was !== c.name ? { was } : {}), change: 'edited', ...(fields.length ? { fields } : {}) })
    }
  }
  return { deleted, edits, baseline_unavailable: unavailable }
}
