/**
 * Test helpers for the read: a fake platform exporter (the read runs the real fetch and re-export over it), a small
 * platform model in split form, and a recorded baseline as a pull would leave it.
 */
import type { SplitModel } from '@dethernety/dt-core'
import { fingerprintSplitModel, signPlatformBaseline } from '../../../utils/platform-baseline.js'
import { renderModelFiles } from '../../../utils/directory-utils.js'
import { computeContentHash, writeSyncJson } from '../../../utils/sync-utils.js'
import type { ModelExporter } from '../../save/platform.js'

export const MODEL_ID = 'M-1'

/** A platform model: an API and a database in one boundary, a flow between them, a data item. */
export function platformModel(over: { apiAuth?: unknown; dbX?: number; withDb?: boolean; extraComponent?: boolean; apiName?: string } = {}): SplitModel {
  const components: unknown[] = [
    { id: 'P-API', name: over.apiName ?? 'API', type: 'PROCESS', positionX: 0, positionY: 0, classData: { id: 'k-app' } },
  ]
  if (over.withDb !== false) components.push({ id: 'P-DB', name: 'DB', type: 'STORE', positionX: over.dbX ?? 200, positionY: 0, classData: { id: 'k-db' } })
  if (over.extraComponent) components.push({ id: 'P-NEW', name: 'Worker', type: 'PROCESS', positionX: 400, positionY: 0 })
  return {
    manifest: { schemaVersion: '2.0.0', format: 'split', model: { id: MODEL_ID, name: 'Shop', defaultBoundaryId: 'P-ROOT' } },
    structure: { defaultBoundary: { id: 'P-ROOT', name: 'System', positionX: 0, positionY: 0, components } },
    dataFlows: over.withDb === false ? [] : [{ id: 'P-F1', name: 'Query', source: { id: 'P-API' }, target: { id: 'P-DB' } }],
    dataItems: [{ id: 'P-ORDERS', name: 'Orders' }],
    attributes: {
      components: {
        'P-API': { elementId: 'P-API', elementType: 'component', classData: { id: 'k-app' }, attributes: { authentication_type: over.apiAuth ?? 'sso' } },
        ...(over.withDb !== false ? { 'P-DB': { elementId: 'P-DB', elementType: 'component', classData: { id: 'k-db' }, attributes: { encryption_at_rest: true } } } : {}),
      },
    },
  } as unknown as SplitModel
}

export interface FakeExporter extends ModelExporter {
  calls: string[]
}

/**
 * A fake platform exporter: `exportModel` hands back `split()` (or runs `during` first, as a slow export would; or
 * throws `fail`; or answers for another model). The read runs the real fetch and re-export over it.
 */
export function fakeExporter(split: () => SplitModel, over: { during?: () => Promise<void> | void; fail?: Error; modelId?: string } = {}): FakeExporter {
  const calls: string[] = []
  return {
    calls,
    async exportModel(modelId) {
      calls.push('exportModel')
      await over.during?.()
      if (over.fail) throw over.fail
      const out = split()
      if (over.modelId) (out.manifest.model as { id: string }).id = over.modelId
      else (out.manifest.model as { id: string }).id = modelId
      return out
    },
  }
}

/** An attribute file as a pull renders it: the element's id, type and class with its attributes. */
export const attributeFile = (elementId: string, attributes: Record<string, unknown>, classId = 'k-app'): string =>
  JSON.stringify({ elementId, elementType: 'component', classData: { id: classId }, attributes }, null, 2)

/** The model as a pull would leave it: the files written, the baseline recorded and signed, the content hash kept. */
export async function pulled(dir: string, split: SplitModel, options: { baseline?: boolean } = {}): Promise<void> {
  const { promises: fs } = await import('node:fs')
  const path = await import('node:path')
  // The files exactly as a pull renders them.
  for (const [rel, content] of renderModelFiles(split)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
    await fs.writeFile(path.join(dir, rel), content)
  }
  await synced(dir, split, options)
}

/** Record the platform model as last pulled: the baseline (signed, unless `baseline: false`) and the content hash. */
export async function synced(dir: string, split: SplitModel, options: { baseline?: boolean } = {}): Promise<void> {
  const baseline = options.baseline === false ? null : (await signPlatformBaseline(dir, MODEL_ID, fingerprintSplitModel(split))).record
  await writeSyncJson(dir, {
    platform_model_id: MODEL_ID,
    last_pull_at: new Date().toISOString(),
    pull_content_hash: await computeContentHash(dir),
    platform_baseline: baseline,
  } as never)
}
