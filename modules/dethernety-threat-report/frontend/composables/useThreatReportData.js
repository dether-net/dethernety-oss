// frontend/composables/useThreatReportData.js — the module's data-access seam.
//
// The single place the report reads the graph, always through the host's
// dtUtils (useHostContext().utils.dtUtils) — never a module-private Apollo
// client and never a hand-rolled fetch. Holds the live structural fingerprint
// (for staleness), the live graded-coverage fetch, and ATT&CK's own notes on
// the techniques; the first two share the same dedup/cancel discipline.

import { THREAT_REPORT_FINGERPRINT, GRADED_COVERAGE, TECHNIQUE_NOTES } from '../graphql/queries.js'

// A superseded call is expected churn, not an error.
const isCancelled = (err) => err?.name === 'CancelledError' || err?.constructor?.name === 'CancelledError'

/**
 * Whether the server refused a query because its schema does not hold the field. Nothing else in the fixed queries here
 * can fail the validation, and the server masks the message, so the code tells. It stands on the platform's own error,
 * on the client's GraphQL error, or in the body of a refused HTTP request, by how the client was built.
 */
const isUnknownField = (err) => {
  const code = 'GRAPHQL_VALIDATION_FAILED'
  return err?.code === code || (err?.errors ?? []).some((e) => e?.extensions?.code === code) || String(err?.bodyText ?? '').includes(`"${code}"`)
}

/**
 * Fetch the live structural fingerprint for a model.
 *
 * Wrapped in dtUtils.withCancellableLatest keyed by model: if the report
 * re-queries (e.g. a fast Recreate) before an older call settles, the older
 * call rejects with CancelledError and we resolve to null — only the latest
 * answer drives the UI. dtUtils.performQuery additionally mutexes identical
 * concurrent (action, variables) pairs, so duplicate in-flight queries dedup.
 *
 * @param {object} dtUtils  host dtUtils (useHostContext().utils.dtUtils)
 * @param {string} modelId  the model (analysis scope) id
 * @returns {Promise<string|null>} the live fingerprint, or null if unavailable
 */
export async function fetchLiveFingerprint(dtUtils, modelId) {
  if (!dtUtils || !modelId) return null
  try {
    const data = await dtUtils.withCancellableLatest(
      `threat-report-fingerprint:${modelId}`,
      () =>
        dtUtils.performQuery({
          query: THREAT_REPORT_FINGERPRINT,
          variables: { modelId },
          action: 'threatReportFingerprint',
          fetchPolicy: 'network-only',
        }),
    )
    return data?.threatReportFingerprint ?? null
  } catch (err) {
    if (isCancelled(err)) return null
    // A real failure: don't fabricate staleness — log and fall back to null
    // (deriveLifecycle treats null live as "assume fresh").
    console.error('[threat-report] live fingerprint fetch failed:', err)
    return null
  }
}

/**
 * Fetch and parse the graded coverage facts of a model, and say why there are none:
 *  - 'ready': `facts` holds them;
 *  - 'absent': the platform does not know the field, because the coverage module is not installed;
 *  - 'failed': the read or its answer failed, so trying again can help.
 * Null when a newer read replaced this one, whose answer counts.
 *
 * @param {object} dtUtils  host dtUtils
 * @param {string} modelId  the model (analysis scope) id
 * @returns {Promise<{ state: 'ready'|'absent'|'failed', facts: object|null }|null>}
 */
export async function fetchGradedCoverage(dtUtils, modelId) {
  if (!dtUtils || !modelId) return { state: 'failed', facts: null }
  try {
    const data = await dtUtils.withCancellableLatest(`threat-report-coverage:${modelId}`, () =>
      dtUtils.performQuery({ query: GRADED_COVERAGE, variables: { modelId }, action: 'gradedCoverage', fetchPolicy: 'network-only' }),
    )
    const facts = data?.gradedCoverage ? JSON.parse(data.gradedCoverage) : null
    return facts ? { state: 'ready', facts } : { state: 'failed', facts: null }
  } catch (err) {
    if (isCancelled(err)) return null
    console.error('[threat-report] graded coverage fetch failed:', err)
    return { state: isUnknownField(err) ? 'absent' : 'failed', facts: null }
  }
}

/**
 * What ATT&CK says on each of the techniques: { parentName, mitigations: [{ id, name }] } by technique id. Null when it
 * could not be read, which the report says rather than showing a technique as if ATT&CK listed nothing.
 *
 * @param {object} dtUtils  host dtUtils
 * @param {string[]} ids    ATT&CK technique ids
 * @returns {Promise<Map<string, object>|null>}
 */
export async function fetchTechniqueNotes(dtUtils, ids) {
  if (!dtUtils || ids.length === 0) return null
  try {
    const data = await dtUtils.performQuery({ query: TECHNIQUE_NOTES, variables: { ids }, action: 'threatReportTechniqueNotes', fetchPolicy: 'cache-first' })
    return new Map(
      (data?.mitreAttackTechniques ?? []).map((t) => [
        t.attack_id,
        {
          parentName: t.parentTechnique?.[0]?.name ?? null,
          mitigations: (t.mitigations ?? []).map((m) => ({ id: m.attack_id, name: m.name })).sort((a, b) => a.name.localeCompare(b.name)),
        },
      ]),
    )
  } catch (err) {
    console.error('[threat-report] technique notes fetch failed:', err)
    return null
  }
}
