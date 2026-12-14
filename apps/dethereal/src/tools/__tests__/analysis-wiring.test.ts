/**
 * The architecture-analysis tools as the server registers them: all five served, the findings tool reading the
 * platform through the session's client, checked for the data items' controls on the calls that read the model,
 * and manage_findings a local tool that needs no session.
 */
import { describe, expect, it } from 'vitest'
import { allTools, clientFreeTools, localTools, needsDataControls } from '../index.js'
import { LONG_TEXT_MAX, servedToolNames, TEXT_MAX, TOOL_MANIFEST } from '../manifest.js'
import { FINDING_LIMITS, findingsTool } from '../findings.tool.js'
import { manageFindingsTool } from '../manage-findings.tool.js'
import { MAX_RESTS } from '../../analysis/dossier/evidence.js'
import { TEXT_FIELDS } from '../../analysis/findings/schema.js'

const ANALYSIS = ['analysis_overview', 'analysis_graph', 'analysis_dossier', 'findings', 'manage_findings']

describe('the architecture-analysis tools, registered', () => {
  it('serves all five', () => {
    const registered = allTools.map((t) => t.name)
    for (const name of ANALYSIS) {
      expect(servedToolNames(), name).toContain(name)
      expect(registered, name).toContain(name)
    }
  })

  it('findings reads the platform through the session: without a client it says why, and changes nothing', async () => {
    expect(clientFreeTools).toContain(findingsTool)
    expect(localTools).not.toContain(findingsTool)
    const r = await findingsTool.run({ action: 'list', model_id: 'm-1' }, { debug: false, clientUnavailableReason: 'signed out' })
    expect(r.success).toBe(false)
    expect(r.data).toMatchObject({ codes: ['not_available'] })
    expect(JSON.stringify(r)).toContain('signed out')
    const bare = await findingsTool.run({ action: 'list', model_id: 'm-1' }, { debug: false })
    expect(bare.success).toBe(false)
    expect(JSON.stringify(bare)).toMatch(/sign in/)
  })

  it("checks the platform for the data items' controls on every findings call: each exports the model", () => {
    for (const action of ['add', 'list', 'recheck']) expect(needsDataControls(findingsTool, { action }), action).toBe(true)
    expect(needsDataControls(manageFindingsTool, { action: 'edit' })).toBe(false)
  })

  it("gives each finding text input a manifest kind that takes the field's own bound", () => {
    const KIND_MAX: Record<string, number> = { text: TEXT_MAX, long_text: LONG_TEXT_MAX }
    for (const name of ['findings', 'manage_findings']) {
      const inputs = TOOL_MANIFEST.find((t) => t.name === name)!.inputs
      for (const [field, max] of Object.entries(TEXT_FIELDS)) {
        expect(KIND_MAX[inputs[field]!], `${name}.${field}`).toBeGreaterThanOrEqual(max)
      }
    }
  })

  it('manage_findings writes local files only, so it runs without a session', () => {
    expect(localTools).toContain(manageFindingsTool)
    expect(clientFreeTools).toContain(manageFindingsTool)
  })

  it('caps what a finding rests on at the dossier evidence cap: one number', () => {
    expect(FINDING_LIMITS.restsOn).toBe(MAX_RESTS)
  })
})
