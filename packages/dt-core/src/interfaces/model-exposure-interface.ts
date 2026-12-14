import type { DispositionKind } from './core-types-interface.js'

/** The kind of model element an exposure is attached to. */
export type ModelExposureElementKind = 'component' | 'securityBoundary' | 'dataFlow' | 'dataItem'

/**
 * Where an exposure stands in its review: `pending` waits for a decision, `confirmed` is a live risk someone
 * accepted as real, `disposed` is muted by a disposition.
 */
export type ExposureLifecycle = 'pending' | 'confirmed' | 'disposed'

/** The CVSS-aligned attack vector the platform classifies an exposure with. */
export type ExposureAttackVector = 'NETWORK' | 'ADJACENT' | 'LOCAL' | 'PHYSICAL' | 'UNSPECIFIED'

/** One element of a model, as the model-wide exposure read lists it. */
export interface ModelExposureElement {
  id: string
  name: string
  kind: ModelExposureElementKind
}

/** One exposure of a model, with the element it is attached to. */
export interface ModelExposureRow {
  id: string
  name: string
  description: string | null
  type: string | null
  category: string | null
  score: number | null
  attackVector: ExposureAttackVector | null
  /** 'SYSTEM' (from a class) or 'USER' (hand-authored); null on legacy data */
  createdBy: string | null
  authoredBy: string | null
  dispositionKind: DispositionKind | null
  dispositionReason: string | null
  dispositionedBy: string | null
  dispositionedAt: string | null
  dispositionStale: boolean | null
  unresolvedReferences: string[] | null
  lifecycle: ExposureLifecycle
  /** True when an attribute changed since the disposition was authored */
  stale: boolean
  /** The ATT&CK technique ids that exploit it */
  attackIds: string[]
  /** The ATLAS technique ids that exploit it */
  atlasIds: string[]
  element: ModelExposureElement & { class: { id: string; name: string } | null }
}

export interface ModelExposureTotals {
  pending: number
  confirmed: number
  disposed: number
  stale: number
  user: number
  system: number
}

/** Every exposure of a model, once each, with the model's elements. */
export interface ModelExposureList {
  modelId: string
  modelName: string
  rows: ModelExposureRow[]
  totals: ModelExposureTotals
  /** Every element of the model, once each, in the order the model was read */
  elements: ModelExposureElement[]
  elementsWithoutExposures: ModelExposureElement[]
}

/** How long the model-wide exposure read may take, and how large its result may be (characters of JSON). */
export interface ModelExposureLimits {
  timeoutMs: number
  resultChars: number
}

/**
 * Why the model-wide exposure read gave no result: no such model, the read took too long, the result is too large,
 * or the platform's answer is malformed.
 */
export type ModelExposureReadErrorCode = 'model_not_found' | 'read_timed_out' | 'model_too_large' | 'bad_answer'
