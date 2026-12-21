import type { HeldInput } from '@dethernety/dt-module';
import { buildHeldInput, heldHolderType, heldInputHash } from './held-input';
import type { HeldFindingRow, HolderLabel, HolderState } from './held-cypher';
import type { JudgedDeclaration } from './held-judged';
import { compareIds, sameIds, sortedIds } from './held-ids';
import { HELD_STAMP_PROPERTY, heldNamesHash, isHeldEntryCurrent, pairEntryFor } from './held-stamp';

/** One pair of a unit, with its input and the stamps its edges hold. */
export interface PlannedPair {
  itemId: string;
  input: HeldInput;
  hash: string;
  edgeStamps: unknown[];
}

/** One (holder, data class): its evaluated pairs and the held findings it has now. */
export interface PlannedUnit {
  classId: string;
  /** The class's stored policy hash. */
  policyHash: string | null;
  /** The modules that hold the class (one, normally). */
  modules: string[];
  /** A module dropped the class: the unit is never evaluated, and its findings and entries are kept. */
  orphaned: boolean;
  /** The graph's version of the class's single module (what its last install wrote); null when not one module. */
  moduleVersion: string | null;
  pairs: PlannedPair[];
  /** Its held findings with the holder as their only element. */
  findings: HeldFindingRow[];
  /** Names of its held findings also connected to another element: never written by the held path. */
  sharedNames: string[];
}

export interface HolderPlan {
  holderId: string;
  label: HolderLabel;
  units: PlannedUnit[];
  /**
   * The items a write locks, before the holder: those held, and those its held findings are related to, whose
   * relations the write may remove. Sorted.
   */
  lockItemIds: string[];
  /** Equal for two reads that would plan the same write. */
  fingerprint: string;
}

/**
 * Plan a holder's held evaluation from its state. `judged`: the loaded judged link fields, whose values are each pair's
 * holding. Pairs left out: an item with no live data-class binding, every item of a holder whose type the held rules do
 * not cover, and a boundary pair whose item another holder inside the boundary holds. A class a module dropped is planned
 * as an orphaned unit (kept, never evaluated). A class with held findings but no pair is still a unit, so its findings
 * are removed.
 */
export function planHolder(state: HolderState, judged: readonly JudgedDeclaration[]): HolderPlan {
  const holderType = heldHolderType(state.isBoundary, state.componentType);

  const units = new Map<string, PlannedUnit>();
  const unitOf = (classId: string, policyHash: string | null, modules: string[], orphaned = false, moduleVersion: string | null = null): PlannedUnit => {
    let unit = units.get(classId);
    if (!unit) {
      unit = { classId, policyHash, modules: sortedIds(modules), orphaned, moduleVersion, pairs: [], findings: [], sharedNames: [] };
      units.set(classId, unit);
    }
    return unit;
  };

  if (holderType !== null) {
    for (const holding of state.holdings) {
      if (holding.skipped) continue;
      for (const cls of holding.classes) {
        const orphaned = cls.modules.length === 0 && cls.orphaned;
        if (cls.modules.length === 0 && !orphaned) continue;
        const input = buildHeldInput({
          edges: holding.edges,
          item: holding.fields,
          itemBinding: cls.props,
          holderType,
          judged,
        });
        unitOf(cls.classId, cls.policyHash, cls.modules, orphaned, cls.moduleVersion).pairs.push({
          itemId: holding.itemId,
          input,
          hash: heldInputHash(input),
          edgeStamps: holding.edges.map((edge) => edge[HELD_STAMP_PROPERTY]),
        });
      }
    }
  }
  for (const finding of state.findings) unitOf(finding.classId, null, []).findings.push(finding);
  for (const shared of state.sharedFindings) unitOf(shared.classId, null, []).sharedNames.push(shared.name);

  const sorted = [...units.values()].sort((a, b) => compareIds(a.classId, b.classId));
  for (const unit of sorted) {
    unit.pairs.sort((a, b) => compareIds(a.itemId, b.itemId));
    unit.findings.sort((a, b) => compareIds(a.id, b.id));
    unit.sharedNames = sortedIds(new Set(unit.sharedNames));
  }
  const itemIds = sortedIds(state.holdings.map((h) => h.itemId));
  const fingerprint = JSON.stringify({
    holderType,
    itemIds,
    // The modules that decide the judged gate: an install between the plan and the write changes them.
    judgedModules: state.judgedModules.map((m) => [m.name, m.version]),
    units: sorted.map((u) => [
      u.classId,
      u.policyHash,
      u.modules,
      u.orphaned,
      u.moduleVersion,
      u.pairs.map((p) => [p.itemId, p.hash]),
      u.findings.map((f) => [f.id, f.name, sortedIds(f.aboutDataIds), f.aboutDataCount, f.flaggable]),
      u.sharedNames,
    ]),
  });
  const lockItemIds = sortedIds(new Set([...itemIds, ...state.findings.flatMap((f) => f.aboutDataIds)]));
  return { holderId: state.holderId, label: state.label, units: sorted, lockItemIds, fingerprint };
}

/** The names of the unit's held findings about an item. */
const namesAbout = (unit: PlannedUnit, itemId: string): string[] =>
  unit.findings.filter((f) => f.aboutDataIds.includes(itemId)).map((f) => f.name);

/**
 * Whether a unit's held findings may no longer follow what they were derived from: a pair without the current entry on
 * every edge, a pair whose entry names other findings about its item than the holder has (one renamed, deleted, or
 * never stored), a finding about an item that is no longer in the unit, a finding related to fewer items than it was
 * written for (an item was deleted, its relation with it) or with no count (written before the relation), or findings
 * with no pair left. `policyHash` is the hash an evaluation would stamp now (null when it cannot be named, which is
 * never current).
 */
export function unitIsStale(unit: PlannedUnit, policyHash: string | null): boolean {
  if (unit.pairs.length === 0) return unit.findings.length > 0;
  const itemIds = new Set(unit.pairs.map((p) => p.itemId));
  if (unit.findings.some((f) => f.aboutDataIds.some((id) => !itemIds.has(id)))) return true;
  if (unit.findings.some((f) => f.aboutDataCount !== f.aboutDataIds.length)) return true;
  return unit.pairs.some((pair) => {
    const entry = pairEntryFor(pair.edgeStamps, unit.classId);
    if (!isHeldEntryCurrent(entry, policyHash, pair.hash)) return true;
    return heldNamesHash(namesAbout(unit, pair.itemId)) !== entry!.namesHash;
  });
}

/**
 * Whether an item's input changed since its pair's entry was written: a different input hash, no entry at all, or an
 * item no longer in the unit.
 */
export function inputChangedSince(unit: PlannedUnit): (itemId: string) => boolean {
  const pairs = new Map(unit.pairs.map((p) => [p.itemId, p]));
  return (itemId) => {
    const pair = pairs.get(itemId);
    if (!pair) return true;
    const entry = pairEntryFor(pair.edgeStamps, unit.classId);
    return entry === null || entry.inputHash !== pair.hash;
  };
}

/**
 * Whether a finding lost an item to a deletion: it was written for more items than it is related to now (a deleted
 * item takes its relation with it). A finding written before the count has none, and is not counted as a loss.
 */
const lostAnItem = (f: HeldFindingRow): boolean => f.aboutDataCount !== null && f.aboutDataCount !== f.aboutDataIds.length;

/**
 * The unit's held findings to flag for review after an evaluation: a finding with a disposition not yet flagged whose
 * about-list changed, that lost an item to a deletion, or one of whose items has an input other than its pair's previous
 * entry recorded (no previous entry counts as a change). Findings the rules no longer return are deleted, not flagged.
 */
export function heldFindingsToFlag(unit: PlannedUnit, newAbout: ReadonlyMap<string, readonly string[]>): string[] {
  const changed = inputChangedSince(unit);
  return unit.findings
    .filter((f) => f.flaggable && newAbout.has(f.name))
    .filter((f) => {
      const next = newAbout.get(f.name)!;
      return lostAnItem(f) || !sameIds(sortedIds(f.aboutDataIds), next) || next.some(changed);
    })
    .map((f) => f.id);
}

/**
 * The unit's held findings to flag when it was not evaluated (it failed, or was skipped): those whose items' inputs
 * changed since their entries, that name an item no longer in the unit, or that lost an item to a deletion. Nothing
 * else is written, so a reviewer is still told.
 */
export function heldFindingsToFlagOnFailure(unit: PlannedUnit): string[] {
  const changed = inputChangedSince(unit);
  return unit.findings.filter((f) => f.flaggable && (lostAnItem(f) || f.aboutDataIds.some(changed))).map((f) => f.id);
}
