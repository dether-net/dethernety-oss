/**
 * Writes a model file's protection facts on the platform, for import and update alike: each data item's write is planned
 * by `itemFactWrite` over what the platform holds, and sent through the platform's own mutation. Every warning names the
 * item and the field, or the platform's error code, never a value.
 */
import { DtUtils } from '../dt-utils/dt-utils.js'
import type { ProtectionFactsResult } from '../interfaces/core-types-interface.js'
import {
  itemFactWrite,
  protectionFactWarning,
  type ItemFactInput,
  type StoredItemFacts,
} from '../schemas/protection-facts-file.js'

/** The platform's fact mutation, as the data item client gives it. */
export interface ProtectionFactsClients {
  dataItems: { setDataProtectionFacts(input: { dataItemId: string } & Partial<ItemFactInput>): Promise<ProtectionFactsResult> }
}

export interface ProtectionFactsTarget {
  /** The platform id this run gave a file's element, if any. */
  serverId: (fileId: string) => string | undefined
  /** What the platform holds for a data item, by its platform id; nothing for an element this run created. */
  stored: (serverId: string) => StoredItemFacts | undefined
  /** Whether to warn about the file's bad values here: false where the file's validation already did. */
  warnProblems: boolean
  concurrency: number
}

/** Writes the facts of the file's data items, at most `concurrency` at a time; answers the warnings. */
export async function writeProtectionFactsFromFile(
  clients: ProtectionFactsClients,
  file: { dataItems?: unknown },
  target: ProtectionFactsTarget,
): Promise<string[]> {
  const warnings: string[] = []
  const writes: (() => Promise<void>)[] = []
  const send = (fileId: string, write: () => Promise<ProtectionFactsResult>) => async () => {
    try {
      const answer = await write()
      if (!answer?.success) warnings.push(`Data item ${fileId}: its protection facts were not written (${answer?.errorCode ?? 'refused'})`)
    } catch {
      warnings.push(`Data item ${fileId}: its protection facts were not written (the platform could not be reached)`)
    }
  }
  type FileItem = { id: string; secrecy_period?: unknown; secret_until?: unknown }
  const entries = (list: unknown) => (Array.isArray(list) ? list : []).filter((e): e is FileItem => typeof e?.id === 'string')

  for (const item of entries(file.dataItems)) {
    const serverId = target.serverId(item.id)
    if (!serverId) continue
    const { write, problems } = itemFactWrite(item, target.stored(serverId))
    if (target.warnProblems) for (const p of problems) warnings.push(protectionFactWarning(item.id, p))
    if (write) writes.push(send(item.id, () => clients.dataItems.setDataProtectionFacts({ dataItemId: serverId, ...write })))
  }
  await DtUtils.runWithConcurrency(writes, target.concurrency)
  return warnings
}
