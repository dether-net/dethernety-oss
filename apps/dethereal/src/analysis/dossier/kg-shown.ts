/**
 * The knowledge-graph terms the dossier showed for each model in this server process: the threat names, the
 * condition-group attribute keys that are not fields of the element's own class, and the exposure names (which are
 * never terms). The findings tools read it to refuse agent text naming one.
 *
 * Held in memory only and written nowhere, so no file ever records which knowledge-graph terms a session saw. A
 * restart forgets them, as it forgets the results the terms were shown with.
 */

import { NO_TERMS_SHOWN, type ShownTerms } from '../findings/terms.js'

interface Held {
  threatNames: Set<string>
  conditionKeys: Set<string>
  exposureNames: Set<string>
}

const byModel = new Map<string, Held>()

export interface Shown {
  threatNames?: Iterable<string>
  conditionKeys?: Iterable<string>
  exposureNames?: Iterable<string>
}

/** Adds what one answer showed for `modelId`. */
export function recordShown(modelId: string, shown: Shown): void {
  const held = byModel.get(modelId) ?? { threatNames: new Set(), conditionKeys: new Set(), exposureNames: new Set() }
  for (const key of ['threatNames', 'conditionKeys', 'exposureNames'] as const) {
    for (const term of shown[key] ?? []) if (typeof term === 'string' && term.trim()) held[key].add(term)
  }
  byModel.set(modelId, held)
}

/** What was shown for `modelId` so far, as copies the caller can't change. */
export function shownTerms(modelId: string): ShownTerms {
  const held = byModel.get(modelId)
  if (!held) return NO_TERMS_SHOWN
  return { threatNames: new Set(held.threatNames), conditionKeys: new Set(held.conditionKeys), exposureNames: new Set(held.exposureNames) }
}

/** Forgets everything shown, as a restart does. Tests only. */
export function clearShown(): void {
  byModel.clear()
}
