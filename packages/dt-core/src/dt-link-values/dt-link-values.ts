import * as Apollo from '@apollo/client'
import { DtUtils } from '../dt-utils/dt-utils.js'
import type { LinkAttributeContribution, LinkValue } from './link-fields.js'
import {
  GET_LINK_FIELD_CONTRIBUTIONS,
  GET_LINK_ITEM_FIELD_VALUES,
  GET_LINK_VALUES,
  RECONCILE_HELD_FINDINGS,
  SET_LINK_VALUES,
} from './dt-link-values-gql.js'
import type { LinkScalar } from '../schemas/common.schema.js'
import type { ReconcileResult } from '../interfaces/core-types-interface.js'

export type { LinkScalar }

/** The values to set on one link between a holder (a component or a boundary) and a data item. */
export interface LinkValuesEntry {
  holderId: string
  dataItemId: string
  values: Record<string, LinkScalar>
}

/** A link module contribution, as the platform serves it. */
export interface LinkFieldContributionEntry {
  prefix: string
  contribution: LinkAttributeContribution
}

/** A data item field the holding views show beside the link fields. */
export interface LinkItemField {
  key: string
  /** An enumeration with titled values, or a number with both bounds. */
  schema: Record<string, unknown>
  /** The category label of the contribution that declares it. */
  label: string
}

/** A classified data item's holding fields. */
export interface LinkItemValues {
  dataItemId: string
  classId: string
  /** The declared fields' values the item holds; a field with no value is absent. */
  values: Record<string, LinkScalar>
  /** False for an item bound to two classes, or to a class no loaded module holds: shown, not edited. */
  writable: boolean
}

/** The holding views' item fields, and each classified item's values of them. */
export interface LinkItemFieldValues {
  fields: LinkItemField[]
  items: LinkItemValues[]
}

/** The platform's answer to one request. */
export interface SetLinkValuesAnswer {
  success: boolean
  written: number
  refusals: { index: number, code: string, keys: string[] }[]
  errorCode: string | null
  errorMessage: string | null
}

/** One refused link, by its index in the caller's list. */
export interface LinkValueRefusalEntry {
  index: number
  holderId: string
  dataItemId: string
  /**
   * A platform refusal code (INCONSISTENT_VALUE among them: a key with a show rule, the platform's or a module's, set
   * while the key its rule names does not allow it), or DUPLICATE_PAIR / TOO_LARGE when the client refused it before
   * sending.
   */
  code: string
  /** The keys concerned, as the platform masked them; never a value. */
  keys: string[]
}

/** What a run of setLinkValues did with the caller's links. */
export interface LinkValuesRunResult {
  /** Links written, over every request. */
  written: number
  /** Refused links, by the caller's index; a link refused for several reasons appears once per reason. */
  refused: LinkValueRefusalEntry[]
  /** The caller's indexes of links that were never answered: their request failed, or a request before it stopped the run. */
  unsent: number[]
  /** The platform's error code when an answer with an error and no refusals stopped the run. */
  stopCode?: string
}

/** The most links one request carries: the platform's cap. */
export const LINK_VALUES_MAX_LINKS = 500
/** The most bytes of serialised variables one request carries, under the platform's 1 MB body cap. */
export const LINK_VALUES_MAX_BYTES = 900_000
/**
 * The platform refuses at two stages, its checks and then the read inside its transaction, so a request is resent at
 * most once per stage.
 */
const MAX_RESENDS = 2

const encoder = new TextEncoder()
const byteLength = (text: string): number => encoder.encode(text).length

/** Reads and writes the values on a model's holder links. */
export class DtLinkValues {
  private dtUtils: DtUtils

  constructor(apolloClient: Apollo.ApolloClient) {
    this.dtUtils = new DtUtils(apolloClient)
  }

  /** The link fields of the loaded modules. */
  getLinkFieldContributions = async (): Promise<LinkFieldContributionEntry[]> => {
    const response = await this.dtUtils.performQuery<{ linkFieldContributions: LinkFieldContributionEntry[] }>({
      query: GET_LINK_FIELD_CONTRIBUTIONS,
      action: 'getLinkFieldContributions',
      fetchPolicy: 'network-only'
    })
    return response.linkFieldContributions ?? []
  }

  /** Every holder link of the model, or of one holder, each as one value per key. */
  getLinkValues = async (modelId: string, holderId?: string): Promise<LinkValue[]> => {
    const response = await this.dtUtils.performQuery<{ linkValues: LinkValue[] }>({
      query: GET_LINK_VALUES,
      variables: { modelId, holderId },
      action: 'getLinkValues',
      fetchPolicy: 'network-only'
    })
    return response.linkValues ?? []
  }

  /** The data item fields the holding views show, and each classified item's values of them, for one model. */
  getLinkItemFieldValues = async (modelId: string): Promise<LinkItemFieldValues> => {
    const response = await this.dtUtils.performQuery<{ linkItemFieldValues: LinkItemFieldValues }>({
      query: GET_LINK_ITEM_FIELD_VALUES,
      variables: { modelId },
      action: 'getLinkItemFieldValues',
      fetchPolicy: 'network-only'
    })
    return response.linkItemFieldValues ?? { fields: [], items: [] }
  }

  /**
   * Asks the platform to reconcile the model's held-data findings: every holding whose evaluation stamp is missing or
   * old is evaluated, and the findings about items no longer held are deleted. A failure is thrown, for the caller to
   * decide what it means (an import reports it as a warning).
   */
  reconcileHeldFindings = (modelId: string): Promise<ReconcileResult> =>
    this.dtUtils.performMutation<ReconcileResult>({
      mutation: RECONCILE_HELD_FINDINGS,
      variables: { modelId },
      dataPath: 'reconcileHeldFindings',
      action: 'reconcileHeldFindings',
    })

  /**
   * Sets values on many links, in requests of at most 500 links and 900,000 bytes, sent one after another. The
   * platform writes each request all or nothing, so:
   * - refused links are taken out and the rest of the request is sent again, at most twice;
   * - a request refused as a whole leaves its links unsent, and the run goes on;
   * - a request that fails, or answers with an error and no refusals, stops the run: its links and every later
   *   request's are unsent.
   * A pair given twice, or a link too large for any request, is refused here and never sent.
   */
  setLinkValues = async (modelId: string, links: LinkValuesEntry[]): Promise<LinkValuesRunResult> => {
    const result: LinkValuesRunResult = { written: 0, refused: [], unsent: [] }
    if (links.length === 0) return result

    const refuse = (index: number, code: string, keys: string[]) => {
      result.refused.push({ index, holderId: links[index].holderId, dataItemId: links[index].dataItemId, code, keys })
    }

    // What a request is, measured once per link: the bytes of each link with its comma, under a budget that leaves
    // room for the rest of the request.
    const budget = LINK_VALUES_MAX_BYTES - byteLength(JSON.stringify({ modelId, links: [] }))
    const outgoing = links.map(({ holderId, dataItemId, values }) => ({ holderId, dataItemId, values }))
    const pairCount = new Map<string, number>()
    for (const { holderId, dataItemId } of outgoing) {
      const pair = JSON.stringify([holderId, dataItemId])
      pairCount.set(pair, (pairCount.get(pair) ?? 0) + 1)
    }

    const chunks: number[][] = []
    let current: number[] = []
    let total = 0
    outgoing.forEach((link, index) => {
      if ((pairCount.get(JSON.stringify([link.holderId, link.dataItemId])) ?? 0) > 1) {
        refuse(index, 'DUPLICATE_PAIR', [])
        return
      }
      const size = byteLength(JSON.stringify(link)) + 1
      if (size > budget) {
        refuse(index, 'TOO_LARGE', [])
        return
      }
      if (current.length > 0 && (current.length === LINK_VALUES_MAX_LINKS || total + size > budget)) {
        chunks.push(current)
        current = []
        total = 0
      }
      current.push(index)
      total += size
    })
    if (current.length > 0) chunks.push(current)

    for (let c = 0; c < chunks.length; c++) {
      let pending = chunks[c]
      let stopped = false
      for (let resends = 0; ; resends++) {
        let answer: SetLinkValuesAnswer
        try {
          answer = await this.send(modelId, pending.map((index) => outgoing[index]))
        } catch {
          stopped = true
          break
        }
        if (answer.success) {
          result.written += answer.written
          break
        }
        if (answer.refusals.length === 0) {
          if (typeof answer.errorCode === 'string') result.stopCode = answer.errorCode
          stopped = true
          break
        }
        if (answer.refusals.some((r) => !Number.isInteger(r.index) || r.index < 0 || r.index >= pending.length)) {
          result.unsent.push(...pending)
          break
        }
        const refusedHere = new Set<number>()
        for (const r of answer.refusals) {
          refuse(pending[r.index], r.code, r.keys)
          refusedHere.add(r.index)
        }
        pending = pending.filter((_, i) => !refusedHere.has(i))
        if (pending.length === 0) break
        if (resends === MAX_RESENDS) {
          result.unsent.push(...pending)
          break
        }
      }
      if (stopped) {
        result.unsent.push(...pending, ...chunks.slice(c + 1).flat())
        break
      }
    }

    result.refused.sort((a, b) => a.index - b.index)
    result.unsent.sort((a, b) => a - b)
    return result
  }

  /** One request. Never deduplicated, and a failure's log line holds no values. */
  private send = (modelId: string, links: LinkValuesEntry[]): Promise<SetLinkValuesAnswer> =>
    this.dtUtils.performMutation<SetLinkValuesAnswer>({
      mutation: SET_LINK_VALUES,
      variables: { modelId, links },
      dataPath: 'setLinkValues',
      action: 'setLinkValues',
      deduplicationKey: false,
      logVariables: false
    })
}
