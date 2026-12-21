/**
 * The read-only `heldData` marker reaches clients on every document that reads exposures: a client decides by it
 * whether a finding may be superseded, so a read that leaves it out lets a held-data finding through as if it were not.
 */
import { describe, it, expect } from 'vitest'

import { GET_EXPOSURES, GET_EXPOSURE, GET_HELD_EXPOSURES_ABOUT } from '../dt-exposure-gql.js'

describe('heldData selection', () => {
  it.each(Object.entries({ GET_EXPOSURES, GET_EXPOSURE, GET_HELD_EXPOSURES_ABOUT }))('%s selects it', (_name, doc) => {
    // A field of its own on a line, not the `where` filter some documents also name it in.
    expect(doc.loc!.source.body).toMatch(/^\s*heldData\s*$/m)
  })
})
