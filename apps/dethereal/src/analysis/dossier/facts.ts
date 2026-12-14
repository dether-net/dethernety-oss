/**
 * The facts the dossier shows and a finding records about each element, read from one split export of the platform
 * model: the class, the crown-jewel mark, the monitoring tools, encryption and authentication, the sensitivities,
 * and the controls assigned. A held result keeps the facts it was computed on (`captureFacts`).
 *
 * A stand-in value ("unknown", "TBD", an empty string) is not recorded, and neither is a monitoring entry that says
 * there is none ("none", "n/a"): the block then says "not recorded" or "none recorded", never the stand-in.
 */

import type { ModelExposureRow, SplitModel, StructureBoundary, StructureComponent } from '@dethernety/dt-core'
import { isPlaceholderText, isStandIn } from '../../utils/lints.js'
import { isHiddenEdgeClass } from '../../hidden-edges/contract.js'
import type { ElementFacts as RecordedFacts, ElementKind } from '../findings/facts.js'
import type { FactCategory } from '../findings/schema.js'
import type { ExposureIndex } from './exposures.js'

export type DossierKind = 'component' | 'boundary' | 'flow' | 'data_item'

export interface DossierElement {
  id: string
  name: string
  kind: DossierKind
  classId: string | null
  className: string | null
  /** A flow of one of the hidden-edges module's classes. */
  hiddenEdge: boolean
  crownJewel: boolean
  /** A component outside the system: an external entity. */
  external: boolean
  parentBoundaryId: string | null
  /** A flow's ends; null for every other kind. */
  sourceId: string | null
  targetId: string | null
  /** The ids of the controls assigned to the element itself, sorted. */
  controls: string[]
  /** Real tools only, sorted. */
  monitoring: string[]
  encryptionInTransit: string | null
  encryptionAtRest: string | null
  authentication: string | null
  /** A flow's: its data items' sensitivities; a data item's: its own. Sorted, once each. */
  sensitivities: string[]
  /** The element's attribute values as the platform holds them, for a rule's evaluation. */
  attributes: Record<string, unknown>
}

export type ModelFacts = ReadonlyMap<string, DossierElement>

/** The split model's own element types (the package's top-level `DataItem` is the platform's, not the file's). */
type DataItem = SplitModel['dataItems'][number]
type DataFlow = SplitModel['dataFlows'][number]

const NO_TOOL = new Set(['none', 'n/a', 'na', ''])

const standIn = (v: string): boolean => isStandIn(v) || isPlaceholderText(v)

/** A recorded text value, or null for a missing value or a stand-in. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() && !standIn(value) ? value.trim() : null
}

function tools(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const real = value.filter((t): t is string => typeof t === 'string' && !NO_TOOL.has(t.trim().toLowerCase()) && !standIn(t))
  return [...new Set(real.map((t) => t.trim()))].sort()
}

const sortedIds = (refs: ReadonlyArray<{ id?: unknown }> | undefined): string[] =>
  [...new Set((refs ?? []).map((r) => r?.id).filter((id): id is string => typeof id === 'string'))].sort()

function attributeBag(split: SplitModel, group: 'boundaries' | 'components' | 'dataFlows' | 'dataItems', id: string, inline?: unknown): Record<string, unknown> {
  const held = split.attributes?.[group]?.[id]?.attributes ?? inline
  return held && typeof held === 'object' && !Array.isArray(held) ? { ...(held as Record<string, unknown>) } : {}
}

function element(base: Omit<DossierElement, 'monitoring' | 'encryptionInTransit' | 'encryptionAtRest' | 'authentication' | 'external'> & { external?: boolean }): DossierElement {
  const a = base.attributes
  return {
    ...base,
    external: base.external ?? false,
    monitoring: tools(a.monitoring_tools),
    encryptionInTransit: text(a.encryption_in_transit),
    encryptionAtRest: text(a.encryption_at_rest),
    authentication: text(a.authentication_type),
  }
}

/** Every element of the export by id: boundaries (the anchor included), components, flows and data items. */
export function modelFacts(split: SplitModel): ModelFacts {
  const out = new Map<string, DossierElement>()
  const items = new Map<string, DataItem>((split.dataItems ?? []).map((d) => [d.id, d]))
  const sensitivityOf = (d: DataItem | undefined): string | null => (d ? text(d.sensitivity ?? (d.attributes as Record<string, unknown> | undefined)?.sensitivity) : null)

  const walk = (b: StructureBoundary, parent: string | null): void => {
    out.set(b.id, element({
      id: b.id, name: b.name, kind: 'boundary', classId: b.classData?.id ?? null, className: b.classData?.name ?? null,
      hiddenEdge: false, crownJewel: false, parentBoundaryId: parent, sourceId: null, targetId: null,
      controls: sortedIds(b.controls), sensitivities: [], attributes: attributeBag(split, 'boundaries', b.id),
    }))
    for (const c of b.components ?? []) component(c, b.id)
    for (const child of b.boundaries ?? []) walk(child, b.id)
  }
  const component = (c: StructureComponent, parent: string): void => {
    out.set(c.id, element({
      id: c.id, name: c.name, kind: 'component', classId: c.classData?.id ?? null, className: c.classData?.name ?? null,
      hiddenEdge: false, crownJewel: c.crownJewel === true, external: c.type === 'EXTERNAL_ENTITY', parentBoundaryId: parent, sourceId: null, targetId: null,
      controls: sortedIds(c.controls), sensitivities: [], attributes: attributeBag(split, 'components', c.id),
    }))
  }
  if (split.structure?.defaultBoundary) walk(split.structure.defaultBoundary, null)

  for (const f of split.dataFlows ?? ([] as DataFlow[])) {
    const sensitivities = (f.dataItemIds ?? []).map((id) => sensitivityOf(items.get(id))).filter((s): s is string => s !== null)
    out.set(f.id, element({
      id: f.id, name: f.name, kind: 'flow', classId: f.classData?.id ?? null, className: f.classData?.name ?? null,
      hiddenEdge: isHiddenEdgeClass(f.classData), crownJewel: false, parentBoundaryId: null,
      sourceId: f.source?.id ?? null, targetId: f.target?.id ?? null,
      controls: sortedIds(f.controls), sensitivities: [...new Set(sensitivities)].sort(), attributes: attributeBag(split, 'dataFlows', f.id, f.attributes),
    }))
  }
  for (const d of items.values()) {
    const own = sensitivityOf(d)
    out.set(d.id, element({
      id: d.id, name: d.name, kind: 'data_item', classId: d.classData?.id ?? null, className: d.classData?.name ?? null,
      hiddenEdge: false, crownJewel: false, parentBoundaryId: null, sourceId: null, targetId: null,
      controls: sortedIds(d.controls), sensitivities: own ? [own] : [], attributes: attributeBag(split, 'dataItems', d.id, d.attributes),
    }))
  }
  return out
}

/** The kind a finding records: a hidden-edge flow is its own kind, since a claim resting on one rests on an inference. */
export function recordedKind(e: Pick<DossierElement, 'kind' | 'hiddenEdge'>): ElementKind {
  return e.kind === 'flow' && e.hiddenEdge ? 'hidden_flow' : e.kind
}

/**
 * What a finding records about one element, every category for every kind. `rows` are the exposures the platform
 * files under the element; their stale mark is left out, since a re-affirmation is no change to the element. A flow's
 * structure holds the sensitivities of the data it carries, and a data item's its own.
 */
export function recordedFacts(e: DossierElement, rows: readonly ModelExposureRow[]): RecordedFacts {
  return {
    kind: recordedKind(e),
    name: e.name,
    values: {
      structure: {
        class_id: e.classId,
        parent_boundary_id: e.parentBoundaryId,
        crown_jewel: e.crownJewel,
        ...(e.kind === 'flow' ? { source_id: e.sourceId, target_id: e.targetId } : {}),
        ...(e.kind === 'flow' || e.kind === 'data_item' ? { sensitivities: e.sensitivities } : {}),
      },
      controls: e.controls,
      monitoring: e.monitoring,
      encryption_authentication: {
        encryption_in_transit: e.encryptionInTransit,
        encryption_at_rest: e.encryptionAtRest,
        authentication_type: e.authentication,
      },
      exposures: rows.map((r) => ({ id: r.id, lifecycle: r.lifecycle })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    },
  }
}

/**
 * The facts a held result was computed on, so a finding citing it later can tell whether the model has changed
 * since. Raw values, held in memory only: a finding writes their digests, never these.
 */
export interface HeldFacts {
  /** Each id's facts as `recordedFacts` gives them; an id the model did not hold is left out. */
  readonly byId: Readonly<Record<string, RecordedFacts>>
  /** The categories that could not be read then; their value is null in `byId`. */
  readonly unread: readonly FactCategory[]
}

/** The facts of `ids` from one export and one exposure read; `index` null when the exposure read failed. */
export function captureFacts(model: ModelFacts, index: ExposureIndex | null, ids: readonly string[]): HeldFacts {
  const byId: Record<string, RecordedFacts> = {}
  for (const id of ids) {
    const e = model.get(id)
    if (!e || byId[id]) continue
    const facts = recordedFacts(e, index?.byElement.get(id) ?? [])
    byId[id] = index ? facts : { ...facts, values: { ...facts.values, exposures: null } }
  }
  return { byId, unread: index ? [] : ['exposures'] }
}
