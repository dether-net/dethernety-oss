// Evidence the platform judges itself: `element:<id>` and `exposure:<elementId>:<exposureId>`. Nothing of it comes from
// the client but the key: the server reads the name (and an exposure's score) from the model inside the write
// transaction, behind the risk's lock, and works out the anchors. The anchors then go through the same link
// statements as any evidence's, so an element or exposure of another model is refused.

import neo4j from 'neo4j-driver';
import { RISK_CAPS, RISK_ERROR_CODES, RISK_PLATFORM_SOURCE, riskOneLine } from '@dethernety/dt-module';
import { EXPOSURE_OWNER_LABELS, NATIVE_ELEMENT_LABELS, READ_NATIVE_ELEMENT, READ_NATIVE_EXPOSURE } from './cypher';
import { RiskRegisterError } from './errors';
import { Anchor, NativeEvidence, RiskOp } from './input';
import { plain } from './rows';
import type { Runner } from './store';

/** What native evidence stores on each of its edges, and the anchors it is linked on. */
export interface NativeLink {
  anchors: Anchor[];
  props: Record<string, unknown>;
}

/**
 * A name read from the model, as stored text of at most `cap` characters: on one line (control characters, which the
 * register's own text refuses, and line breaks become spaces), and a clip never splits a surrogate pair.
 */
export function frozenText(value: unknown, cap: number): string {
  const text = typeof value === 'string' ? riskOneLine(value) : '';
  if (text.length <= cap) return text;
  const clipped = text.slice(0, cap);
  const last = clipped.charCodeAt(cap - 1);
  return last >= 0xd800 && last <= 0xdbff ? clipped.slice(0, -1) : clipped;
}

/** The first label of `order` among `labels`, or null: a node's label, picked the same way whatever the engine's order. */
export function pickLabel<L extends string>(labels: Iterable<unknown>, order: readonly L[]): L | null {
  const held = new Set(labels);
  return order.find((label) => held.has(label)) ?? null;
}

/**
 * The refusal of native evidence whose element or exposure is not in the risk's model: one code and one message,
 * whether it does not exist or belongs to another model.
 */
export function nativeNotFound(where: RiskOp, kind: NativeEvidence['key']['kind']): RiskRegisterError {
  return new RiskRegisterError(RISK_ERROR_CODES.anchorNotFound, `${where}: the ${kind} of this evidence was not found in the risk's model`);
}

/**
 * Reads what native evidence links and stores, on the write transaction. An element or exposure that does not exist
 * is refused (RISK_ANCHOR_NOT_FOUND), which aborts the transaction; one of another model is refused, the same way, by
 * the link statements that follow.
 */
export async function readNativeLink(
  tx: Runner,
  evidence: NativeEvidence,
  modelId: string,
  actor: string,
  iso: string,
  where: RiskOp,
): Promise<NativeLink> {
  const stamp = { evidenceKey: evidence.evidenceKey, source: RISK_PLATFORM_SOURCE, linkedBy: actor, linkedAt: iso };
  const model: Anchor = { label: 'Model', id: modelId };
  const { key } = evidence;

  if (key.kind === 'element') {
    const res = await tx.run(READ_NATIVE_ELEMENT, { elementId: key.elementId });
    const names = new Map(res.records.map((rec) => [String(rec.get('label')), rec.get('name')]));
    const label = pickLabel(names.keys(), NATIVE_ELEMENT_LABELS);
    if (!label) throw nativeNotFound(where, key.kind);
    return {
      anchors: [{ label, id: key.elementId }, model],
      props: { ...stamp, label: frozenText(plain(names.get(label)), RISK_CAPS.label), evidenceSentence: '' },
    };
  }

  const res = await tx.run(READ_NATIVE_EXPOSURE, { exposureId: key.exposureId, elementId: key.elementId });
  let found: { rec: (typeof res.records)[number]; elementLabel: (typeof EXPOSURE_OWNER_LABELS)[number] } | null = null;
  for (const rec of res.records) {
    const labels = plain(rec.get('elementLabels'));
    const elementLabel = pickLabel(Array.isArray(labels) ? labels : [], EXPOSURE_OWNER_LABELS);
    if (elementLabel) {
      found = { rec, elementLabel };
      break;
    }
  }
  if (!found) throw nativeNotFound(where, key.kind);
  const { rec, elementLabel } = found;
  // Each name is clipped to the sentence cap before they are joined, so neither is unbounded on its own.
  const name = frozenText(plain(rec.get('name')), RISK_CAPS.evidenceSentence);
  const elementName = frozenText(plain(rec.get('elementName')), RISK_CAPS.evidenceSentence);
  // The score as stored (a driver Integer stays an integer); anything but a number is no score.
  const score = rec.get('score');
  const scoreAtLink = neo4j.isInt(score) || (typeof score === 'number' && Number.isFinite(score)) ? score : null;
  const anchors: Anchor[] = [{ label: 'Exposure', id: key.exposureId }];
  // An exposure on the model anchors on the model once; on another model's, the Exposure anchor is refused.
  if (elementLabel !== 'Model') anchors.push({ label: elementLabel, id: key.elementId });
  anchors.push(model);
  return {
    anchors,
    props: {
      ...stamp,
      label: frozenText(name, RISK_CAPS.label),
      evidenceSentence: frozenText(elementName ? `${name} on ${elementName}` : name, RISK_CAPS.evidenceSentence),
      scoreAtLink,
    },
  };
}
