/**
 * Which disposition case applies to one exposure, and what the agent says for it. The analysis never writes a
 * disposition: it names the step that does, and the person decides there. The first matching row wins:
 *
 * 1. the model has no local copy: triage needs one, so pull first or decide on the platform;
 * 2. stale: triage's stale pass re-affirms or clears it;
 * 3. pending, not created by a person: triage runs the analyst over the element's pending exposures;
 * 4. confirmed, disposed (but not superseded) or created by a person: the revisit mode, where the person gives the
 *    decision and the reason. A person's own exposure goes here, not to row 3: a proposal must not replace a decision
 *    nobody reviewed. One that is the live copy of a superseded exposure gets a line of its own, since disposing it
 *    leaves neither live;
 * 5. superseded: its live copy replaces it.
 */

import type { ModelExposureRow } from '@dethernety/dt-core'

export type CaseRow = 1 | 2 | 3 | 4 | 5

export interface DispositionCase {
  row: CaseRow
  says: string
  /** Row 4 only, for a person's copy of a superseded exposure. */
  copyOf?: string
}

/** The sentinel a supersede writes into its copy's description. */
const CUSTOM_OF = /\(custom of '([^']*)'\)/

/** The name of the exposure `row` is a supersede copy of, or null. */
export function customOf(row: Pick<ModelExposureRow, 'createdBy' | 'description'>): string | null {
  if (row.createdBy !== 'USER') return null
  return CUSTOM_OF.exec(row.description ?? '')?.[1] ?? null
}

const superseded = (row: ModelExposureRow): boolean => row.dispositionKind === 'SUPERSEDED'

/**
 * The case for `row`. `rows` are the model's exposures, to find a copy and its original on the same element;
 * `localCopy` says whether a local copy of the model is linked here.
 */
export function caseOf(row: ModelExposureRow, rows: readonly ModelExposureRow[], localCopy: boolean): DispositionCase {
  if (!localCopy) {
    return {
      row: 1,
      says: "Triage needs a local copy. Pull it with `/dethereal:sync pull`, then run triage, or decide it on the platform, in the element's exposures.",
    }
  }
  if (row.stale) return { row: 2, says: '`/dethereal:triage --stale` re-affirms or clears it.' }
  if (row.lifecycle === 'pending' && row.createdBy !== 'USER') {
    return {
      row: 3,
      says: `\`/dethereal:triage --element ${row.element.id}\` runs the analyst over that element's pending exposures; give your reason with \`edit\` when it asks.`,
    }
  }
  const sameElement = rows.filter((r) => r.element.id === row.element.id && r.id !== row.id)
  if (!superseded(row)) {
    const says =
      `Revisit it: \`/dethereal:triage --revisit ${row.id}\`. There you give the decision and reason yourself ` +
      '(`edit <n> kind: ... rationale: ...` or `clear`); the agent never composes it.'
    const original = customOf(row)
    if (original === null) return { row: 4, says }
    const found = sameElement.find((r) => superseded(r) && r.name === original)
    const named = found ? found.id : `'${original}'`
    return { row: 4, says, copyOf: `${row.id} is the live copy of ${named}; disposing it leaves neither live.` }
  }
  const copy = sameElement.find((r) => customOf(r) === row.name)
  return { row: 5, says: `Its live copy replaces it; work on the copy (${copy ? copy.id : 'not found among this model\'s exposures'}).` }
}
