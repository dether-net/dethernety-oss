/**
 * The save's platform reads and an export made without the values on holder links. From a platform that has them, it
 * is not read: the check would miss a value changed on the platform, and a re-export would write files without them.
 * From a platform from before them, it lacks nothing, and reads as any export.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { richExport } from '../../../tools/__tests__/fixtures/platform-export.js'

const h = vi.hoisted(() => ({ omitted: false }))

vi.mock('@dethernety/dt-core', async (importOriginal) => {
  const actual = (await importOriginal()) as any
  class DtExportSplit {
    async exportModelToSplit() {
      const split = JSON.parse(JSON.stringify(richExport()))
      return h.omitted ? { ...split, linkValuesOmitted: true } : split
    }
  }
  return { ...actual, DtExportSplit }
})

const { realPlatform, HOLDING_DETAILS_UNREAD } = await import('../platform.js')

/** A platform that has the query: the probe's empty model id fails as it runs. */
const supporting = { query: vi.fn(async () => { throw new Error('The model id and the holder id must be 1 to 255 characters') }) }
/** A platform from before it: the probe fails validation. */
const older = {
  query: vi.fn(async () => {
    throw Object.assign(new Error('Cannot query field "linkValues" on type "Query".'), {
      errors: [{ message: 'Cannot query field "linkValues" on type "Query".', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }],
    })
  }),
}

describe('the save platform and link values that could not be read', () => {
  beforeEach(() => {
    h.omitted = false
    supporting.query.mockClear()
  })

  it('reads the live model and the export when the link values were read, without asking the platform what it has', async () => {
    const platform = realPlatform(supporting as never)
    expect(await platform.liveModel('m')).toMatchObject({ defaultBoundaryId: 'b-root' })
    expect(await platform.exportModel('m')).toMatchObject({ structure: { defaultBoundary: { id: 'b-root' } } })
    expect(supporting.query).not.toHaveBeenCalled()
  })

  it('reads neither from a platform that has them but did not give them', async () => {
    h.omitted = true
    const platform = realPlatform(supporting as never)
    expect(await platform.liveModel('m')).toBe(HOLDING_DETAILS_UNREAD)
    expect(await platform.exportModel('m')).toBeNull()
  })

  it('reads both from a platform from before them, which holds none', async () => {
    h.omitted = true
    const platform = realPlatform(older as never)
    const live = await platform.liveModel('m')
    expect(live).toMatchObject({ defaultBoundaryId: 'b-root' })
    expect(Object.values((live as { prints: Record<string, { f: Record<string, string> }> }).prints).some((p) => p.f.link_values !== undefined)).toBe(false)
    expect(await platform.exportModel('m')).not.toHaveProperty('linkValuesOmitted')
  })
})
