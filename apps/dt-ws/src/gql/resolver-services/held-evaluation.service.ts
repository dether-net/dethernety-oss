import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HELD_EVALUATION_REVISION, coerceNeoInt } from '@dethernety/dt-module';
import type { DTModule, Exposure, HeldInput } from '@dethernety/dt-module';
import { safeErrorMessage } from '../../common/utils/safe-error-message';
import { ModuleRegistryService } from '../module-management-services/module-registry.service';
import { ModuleManagementService } from '../module-management-services/module-management.service';
import { DatabaseSession, DatabaseTransaction } from '../interfaces/set-instantiation-attributes.interface';
import { SetInstantiationAttributesService } from './set-instantiation-attributes.service';
import type { HeldEvaluationPort } from './held-evaluation.port';
import {
  ALL_MODEL_IDS_CYPHER,
  MODELS_WITH_MODULE_DATA_CLASSES_CYPHER,
  HOLDERS_NAMING_ITEM_CYPHER,
  ITEM_HOLDERS_CYPHER,
  ITEM_MODELS_CYPHER,
  LOCK_ITEMS_CYPHER,
  MODEL_HOLDER_IDS_CYPHER,
  ORPHANED_HELD_CYPHER,
  HolderInSeveralModelsError,
  clearHeldStampsCypher,
  deleteObsoleteHeldCypher,
  flipHeldStaleCypher,
  lockHolderCypher,
  markHeldCypher,
  readHolderState,
  removeOrphanedHeldCypher,
  writeHeldStampsCypher,
} from './held/held-cypher';
import type { HolderLabel, HolderState } from './held/held-cypher';
import { heldPairHasNoFinding } from './held/held-input';
import { judgedDeclarations, judgedDeclarationsHash } from './held/held-judged';
import type { JudgedDeclaration } from './held/held-judged';
import { mergeHeldResults } from './held/held-merge';
import type { MergedHeldFinding } from './held/held-merge';
import {
  HolderPlan,
  PlannedUnit,
  heldFindingsToFlag,
  heldFindingsToFlagOnFailure,
  planHolder,
  unitIsStale,
} from './held/held-plan';
import { heldEvaluatorPart, heldNamesHash, heldStampEntry, heldStampPrefix, pairEntryFor, stampedByNewerRevision } from './held/held-stamp';
import { compareIds, sameIds, sortedIds } from './held/held-ids';

/** Within one pass (one public call), the evaluator part per (module, class, stored policy hash, version, judged hash). */
type PassCache = Map<string, Promise<string | null>>;

/** The loaded judged link fields, taken once per holder right after its state is read. */
interface JudgedSnapshot {
  declarations: JudgedDeclaration[];
  hash: string;
}

/** The judged gate is closed: no held input can be read as it was meant, so nothing is evaluated or written. */
export class HeldBackError extends Error {}

/** What a held evaluation did. */
export interface HeldEvaluationResult {
  pairsEvaluated: number;
  findingsWritten: number;
  findingsDeleted: number;
}

/** A pair a caller asks to re-evaluate. */
export interface HeldPair {
  holderId: string;
  dataItemId: string;
}

/** The held write found the holder changed since it was read; it rolls back and is tried again. */
export class HeldWriteMismatch extends Error {}

/** Attempts per holder before its pairs are left for the next reconcile. */
export const HELD_WRITE_ATTEMPTS = 3;

const EMPTY: HeldEvaluationResult = { pairsEvaluated: 0, findingsWritten: 0, findingsDeleted: 0 };
const add = (a: HeldEvaluationResult, b: HeldEvaluationResult): HeldEvaluationResult => ({
  pairsEvaluated: a.pairsEvaluated + b.pairsEvaluated,
  findingsWritten: a.findingsWritten + b.findingsWritten,
  findingsDeleted: a.findingsDeleted + b.findingsDeleted,
});
const toNumber = (raw: unknown): number => Number(coerceNeoInt(raw) ?? 0);

/** How a unit is to be written, once evaluated. */
type UnitOutcome =
  | { kind: 'write'; merged: MergedHeldFinding[]; stampHash: string | null }
  | { kind: 'skip'; reason: string }
  | { kind: 'error' };

/** The module that evaluates a unit's class, or why there is none to ask. */
type UnitModule =
  | { kind: 'module'; module: DTModule; evaluates: boolean }
  | { kind: 'skip'; reason: string };

/**
 * Findings about data held by a component or boundary.
 *
 * For each (holder, data class) the holder holds items of, the data class's held-data rules are evaluated once per held
 * item, and the results become one finding per (holder, data class, name), marked `heldData` and naming the items it is
 * about. Each evaluated pair's `HANDLES` edges are stamped with what the findings were derived from, so a reconcile
 * finds what is out of date without evaluating. One short transaction per holder writes it all, after locking the
 * holder's items (ascending id) and then the holder, and after re-reading what it planned from: a holder that changed
 * meanwhile is planned again.
 *
 * Every read keeps to one model: the item in the model, and the holder in the model's tree. Nothing is evaluated or
 * written for a holder of another model.
 */
@Injectable()
export class HeldEvaluationService implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy, HeldEvaluationPort {
  private readonly logger = new Logger(HeldEvaluationService.name);
  /** Per model, the reconcile in flight and the one queued behind it. */
  private readonly reconciling = new Map<string, Promise<HeldEvaluationResult>>();
  private readonly reconcileQueued = new Map<string, Promise<HeldEvaluationResult>>();
  private sweeping: Promise<void> | null = null;
  /** What the next sweep covers: every model, or the models of these modules' data classes. */
  private pendingSweep: 'all' | Set<string> | null = null;
  private stopping = false;
  /** What held evaluation back at the last gate decision, one `name␀reason` per module by name; empty when open. */
  private heldBackBy: string[] = [];
  /** The judged declarations hash at the last install the service heard of. */
  private installedJudgedHash: string | null = null;

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: any,
    private readonly configService: ConfigService,
    private readonly moduleRegistry: ModuleRegistryService,
    private readonly setInstantiation: SetInstantiationAttributesService,
    private readonly moduleManagement: ModuleManagementService,
  ) {}

  /** The save path calls back into this service after an answer change (it cannot depend on it directly). */
  onModuleInit(): void {
    this.setInstantiation.registerHeldEvaluation(this);
  }

  /**
   * After the start-up install: sweep every model once, in the background, and after each later install the models
   * the installed modules' data classes reach. An install that changed the judged link fields, or that comes while the
   * judged gate is closed, sweeps every model: every held input and stamp depends on them.
   */
  onApplicationBootstrap(): void {
    this.installedJudgedHash = this.judged().hash;
    this.moduleManagement.onModulesInstalled((moduleNames) => {
      // The listeners run once every installed module's afterInstall has finished. A hook can write anywhere (facts
      // copied straight onto holdings and items of any class), so an install with one sweeps every model.
      const anyHook = moduleNames.some((name) => typeof this.moduleRegistry.getModuleByName(name)?.afterInstall === 'function');
      const { hash } = this.judged();
      const judgedChanged = hash !== this.installedJudgedHash;
      this.installedJudgedHash = hash;
      void this.requestSweep(anyHook || judgedChanged || this.heldBackBy.length > 0 ? 'all' : moduleNames);
    });
    void this.requestSweep('all');
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    await this.sweeping;
  }

  // ── Public API ───────────────────────────────────────────────────────────────────────────────────────

  /** Re-evaluate the held findings of the holders of these pairs, in the model. A pair outside the model is left out. */
  async reevaluatePairs(modelId: string, pairs: readonly HeldPair[]): Promise<HeldEvaluationResult> {
    const holderIds = sortedIds(new Set(pairs.map((p) => p?.holderId).filter((id): id is string => typeof id === 'string')));
    const cache: PassCache = new Map();
    let total = EMPTY;
    for (const holderId of holderIds) total = add(total, await this.evaluateHolder(modelId, holderId, cache));
    return total;
  }

  /**
   * Re-evaluate the held findings a data item feeds, in its model: those of its holders, and of the holders whose findings
   * still name it. An element of another kind feeds none: nothing.
   */
  async reevaluateElement(elementId: string): Promise<HeldEvaluationResult> {
    const modelIds = await this.read(async (tx) =>
      (await tx.run(ITEM_MODELS_CYPHER, { itemId: elementId })).records.map((r: any) => r.get('modelId') as string),
    );
    const cache: PassCache = new Map();
    let total = EMPTY;
    for (const modelId of sortedIds(modelIds)) {
      const holderIds = await this.read(async (tx) => {
        const held = (await tx.run(ITEM_HOLDERS_CYPHER, { modelId, itemId: elementId })).records.map((r: any) => r.get('holderId') as string);
        const naming = (await tx.run(HOLDERS_NAMING_ITEM_CYPHER, { modelId, itemId: elementId })).records.map((r: any) => r.get('holderId') as string);
        return sortedIds(new Set([...held, ...naming]));
      });
      for (const holderId of holderIds) total = add(total, await this.evaluateHolder(modelId, holderId, cache));
    }
    return total;
  }

  /**
   * Bring a model's held findings up to date: first the orphaned ones are removed (their data class is gone, or every
   * item they were written for is gone with none of their class left at the holder), whatever modules are loaded; then
   * every holder in its tree whose units are out of date (a missing or old stamp, stored names that differ from the
   * stamp's, a finding about an item no longer held or that lost an item to a deletion, findings with no pair left) is
   * evaluated again. At most one run per model is in flight and one queued: a call while one runs gets the queued run,
   * which starts after it, so it covers what the caller changed before calling; later calls join the queued one.
   */
  reconcileModel(modelId: string): Promise<HeldEvaluationResult> {
    const queued = this.reconcileQueued.get(modelId);
    if (queued) return queued;
    const running = this.reconciling.get(modelId);
    if (!running) return this.startReconcile(modelId);
    const next = running
      .catch(() => undefined)
      .then(() => {
        this.reconcileQueued.delete(modelId);
        return this.startReconcile(modelId);
      });
    this.reconcileQueued.set(modelId, next);
    return next;
  }

  private startReconcile(modelId: string): Promise<HeldEvaluationResult> {
    const run = this.reconcileOnce(modelId).finally(() => {
      if (this.reconciling.get(modelId) === run) this.reconciling.delete(modelId);
    });
    this.reconciling.set(modelId, run);
    return run;
  }

  private async reconcileOnce(modelId: string): Promise<HeldEvaluationResult> {
    // Reads no rule, so it runs whatever modules are loaded and whether or not the judged gate is open.
    let total: HeldEvaluationResult = { ...EMPTY, findingsDeleted: await this.removeOrphanedHeld(modelId) };
    const holderIds = await this.read(async (tx) =>
      (await tx.run(MODEL_HOLDER_IDS_CYPHER, { modelId })).records.map((r: any) => r.get('holderId') as string),
    );
    // One pass: each class's policy is checked once, not once per holder.
    const cache: PassCache = new Map();
    for (const holderId of sortedIds(holderIds)) {
      if (this.stopping) return total;
      if (await this.holderIsStale(modelId, holderId, cache)) total = add(total, await this.evaluateHolder(modelId, holderId, cache));
    }
    return total;
  }

  /**
   * Remove the model's held findings that no evaluation would keep: those whose data class is gone, and those written
   * for items of which none is left. Holder by holder, under its exclusion and its lock; a holder whose removal fails is
   * left for the next reconcile. Returns how many were removed.
   */
  private async removeOrphanedHeld(modelId: string): Promise<number> {
    let rows: { holderId: string; label: HolderLabel; ids: string[] }[];
    try {
      rows = await this.read(async (tx) =>
        (await tx.run(ORPHANED_HELD_CYPHER, { modelId })).records.map((r: any) => ({
          holderId: r.get('holderId') as string,
          label: (r.get('isBoundary') === true ? 'SecurityBoundary' : 'Component') as HolderLabel,
          ids: r.get('ids') as string[],
        })),
      );
    } catch (error) {
      // The step only tidies: a failure never stops the evaluation that follows.
      this.logger.warn('Orphaned held findings could not be read; the next reconcile retries', { modelId, error: safeErrorMessage(error) });
      return 0;
    }
    let removed = 0;
    for (const row of [...rows].sort((a, b) => compareIds(a.holderId, b.holderId))) {
      if (this.stopping) break;
      try {
        removed += await this.setInstantiation.runExclusive(row.holderId, 'held', () =>
          this.write(async (tx) => {
            await tx.run(lockHolderCypher(row.label), { holderId: row.holderId });
            const result = await tx.run(removeOrphanedHeldCypher(row.label), { holderId: row.holderId, ids: row.ids });
            return toNumber(result.records[0]?.get('removed'));
          }),
        );
      } catch (error) {
        this.logger.warn('Orphaned held findings not removed for a holder; the next reconcile retries', {
          holderId: row.holderId,
          error: safeErrorMessage(error),
        });
      }
    }
    if (removed > 0) this.logger.log('Removed orphaned held findings', { modelId, removed });
    return removed;
  }

  // ── Sweeps ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Sweep now, or once more after the sweep that is running, over the union of what was asked meanwhile. Resolves when
   * no sweep is left to run; never rejects.
   */
  requestSweep(scope: 'all' | readonly string[]): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (scope === 'all' || this.pendingSweep === 'all') this.pendingSweep = 'all';
    else this.pendingSweep = new Set([...(this.pendingSweep ?? []), ...scope]);
    if (this.sweeping) return this.sweeping;
    this.sweeping = (async () => {
      try {
        while (this.pendingSweep !== null && !this.stopping) {
          const next = this.pendingSweep;
          this.pendingSweep = null;
          await this.sweep(next);
        }
      } finally {
        this.sweeping = null;
      }
    })();
    return this.sweeping;
  }

  private async sweep(scope: 'all' | Set<string>): Promise<void> {
    const startedAt = Date.now();
    let total = EMPTY;
    let models = 0;
    let failed = 0;
    try {
      const modelIds = await this.read(async (tx) => {
        if (scope === 'all') return (await tx.run(ALL_MODEL_IDS_CYPHER, {})).records.map((r: any) => r.get('modelId') as string);
        return (await tx.run(MODELS_WITH_MODULE_DATA_CLASSES_CYPHER, { moduleNames: [...scope] })).records.map((r: any) => r.get('modelId') as string);
      });
      for (const modelId of sortedIds(new Set(modelIds))) {
        if (this.stopping) break;
        try {
          total = add(total, await this.reconcileModel(modelId));
          models++;
        } catch (error) {
          failed++;
          this.logger.warn('A model\'s held findings could not be reconciled; the next sweep tries again', { modelId, error: safeErrorMessage(error) });
        }
      }
    } catch (error) {
      this.logger.error('Held-findings sweep failed; the next install or start tries again', { error: safeErrorMessage(error) });
    }
    if (total.pairsEvaluated + total.findingsWritten + total.findingsDeleted + failed > 0) {
      this.logger.log('Held findings reconciled', { scope: scope === 'all' ? 'all' : [...scope], models, failed, ...total, durationMs: Date.now() - startedAt });
    }
  }

  // ── Evaluation context ───────────────────────────────────────────────────────────────────────────────

  /**
   * The inputs a held finding's rules evaluated now, for each of `itemIds` still in the holder's unit of `classId`:
   * the held input and the input hash the pair's stamp records (null without one), sorted by item. Null when the holder
   * is not in the model, or is in more than one; throws `HeldBackError` while the judged gate is closed.
   */
  async heldContextInputs(
    modelId: string,
    holderId: string,
    classId: string,
    itemIds: readonly string[],
  ): Promise<{ dataItemId: string; input: HeldInput; stampedHash: string | null }[] | null> {
    let state;
    try {
      state = await this.read((tx) => readHolderState(tx, modelId, holderId));
    } catch (error) {
      if (error instanceof HolderInSeveralModelsError) return null;
      throw error;
    }
    if (!state) return null;
    const { blocking, judged } = this.decide(state);
    if (blocking.length > 0) throw new HeldBackError('held evaluation is held back');
    const plan = planHolder(state, judged.declarations);
    const unit = plan.units.find((u) => u.classId === classId);
    const wanted = new Set(itemIds);
    return (unit?.pairs ?? [])
      .filter((p) => wanted.has(p.itemId))
      .map((p) => ({ dataItemId: p.itemId, input: p.input, stampedHash: pairEntryFor(p.edgeStamps, classId)?.inputHash ?? null }));
  }

  // ── One holder ───────────────────────────────────────────────────────────────────────────────────────

  /** The loaded judged link fields, as the registry serves them now. */
  private judged(): JudgedSnapshot {
    const declarations = judgedDeclarations(this.moduleRegistry.getLinkFieldContributions());
    return { declarations, hash: judgedDeclarationsHash(declarations) };
  }

  /**
   * The judged gate for a holder's state, and the judged link fields to plan it with, taken in one step right after
   * the state is read. A module an install recorded as declaring judged link fields (`state.judgedModules`, read in the
   * state's own transaction) must be loaded on the version the graph records, with its contributions accepted:
   * otherwise the judged values every held input carries cannot be read as they were meant, so no unit is evaluated or
   * written and every finding stays as it is. A module whose node is gone (uninstalled) holds nothing back.
   */
  private decide(state: HolderState): { blocking: string[]; judged: JudgedSnapshot } {
    const blockers = state.judgedModules.flatMap(({ name, version }) => {
      const reason = this.heldBackReason(name, version);
      return reason === null ? [] : [{ name, reason }];
    });
    this.noteHeldBack(blockers);
    return { blocking: blockers.map(({ name }) => name), judged: this.judged() };
  }

  /** Why a module marked as declaring judged link fields holds evaluation back, or null when it does not. */
  private heldBackReason(name: string, version: string | null): string | null {
    const loaded = this.moduleRegistry.getLoadedModuleVersion(name);
    if (!loaded) return 'not loaded';
    if (!version) return 'no recorded version';
    if (loaded !== version) return 'another version';
    return this.moduleRegistry.contributionAccepted(name) ? null : 'contributions not accepted';
  }

  /**
   * Keeps what holds held evaluation back, warning with each module's reason when it changes. When the gate opens after
   * it was closed, every model is swept: what was held back is evaluated now. The sweep is started outside every
   * element's exclusion: this runs inside the holder's, and a sweep started there would be refused at that holder.
   */
  private noteHeldBack(blockers: { name: string; reason: string }[]): void {
    const key = blockers.map(({ name, reason }) => `${name}\u0000${reason}`);
    if (sameIds(this.heldBackBy, key)) return;
    const wasClosed = this.heldBackBy.length > 0;
    this.heldBackBy = key;
    if (blockers.length > 0) {
      this.logger.warn('Held findings left as they are: a module that declares judged link fields is not loaded as the graph records it', {
        modules: blockers,
      });
    } else if (wasClosed) {
      this.logger.log('Held findings evaluated again: every module that declares judged link fields is loaded as recorded');
      this.setInstantiation.outsideExclusive(() => void this.requestSweep('all'));
    }
  }

  /**
   * The evaluator part a unit's entries carry now: the class's policy as the loaded module evaluates it, the loaded
   * module's version (agreeing with the graph's), the judged declarations hash and the held-evaluation revision. Null
   * when any cannot be named. The policy is asked once per (module, class, stored hash) in a pass.
   */
  private evaluatorPart(module: DTModule, unit: PlannedUnit, cache: PassCache, judgedHash: string): Promise<string | null> {
    const moduleName = unit.modules[0];
    const key = `${moduleName}\u0000${unit.classId}\u0000${unit.policyHash ?? ''}\u0000${unit.moduleVersion ?? ''}\u0000${judgedHash}`;
    let part = cache.get(key);
    if (!part) {
      part = this.setInstantiation
        .policyHashToStamp(module, unit.classId, unit.policyHash)
        .then((hash) =>
          heldEvaluatorPart(hash, this.moduleRegistry.getLoadedModuleVersion(moduleName), unit.moduleVersion, judgedHash, HELD_EVALUATION_REVISION),
        );
      cache.set(key, part);
    }
    return part;
  }

  /**
   * Whether any unit of the holder may be out of date. A holder that cannot be planned now is left for later, and so is
   * every holder while the judged gate is closed.
   */
  private async holderIsStale(modelId: string, holderId: string, cache: PassCache = new Map()): Promise<boolean> {
    try {
      const state = await this.read((tx) => readHolderState(tx, modelId, holderId));
      if (!state) return false;
      const { blocking, judged } = this.decide(state);
      if (blocking.length > 0) return false;
      const plan = planHolder(state, judged.declarations);
      for (const unit of plan.units) {
        const resolved = this.moduleFor(unit);
        if (unit.pairs.length > 0 && resolved.kind === 'skip') {
          // Not evaluated now, but a disposition whose input changed is still to be flagged.
          if (heldFindingsToFlagOnFailure(unit).length > 0) return true;
          continue;
        }
        const stampPart = resolved.kind === 'module' ? await this.evaluatorPart(resolved.module, unit, cache, judged.hash) : null;
        if (unitIsStale(unit, stampPart)) return true;
      }
      return false;
    } catch (error) {
      if (error instanceof HolderInSeveralModelsError) {
        this.logger.warn('A holder in more than one model is not evaluated', { holderId });
        return false;
      }
      this.logger.warn('Could not check a holder\'s held findings; left for a later reconcile', { holderId, error: safeErrorMessage(error) });
      return false;
    }
  }

  /**
   * Evaluate and write one holder's held findings, under the holder's exclusion. While the judged gate is closed,
   * nothing is evaluated or written. One snapshot of the judged link fields serves the plan, the re-plan and the
   * stamps.
   */
  private evaluateHolder(modelId: string, holderId: string, cache: PassCache = new Map()): Promise<HeldEvaluationResult> {
    return this.setInstantiation.runExclusive(holderId, 'held', async () => {
      for (let attempt = 1; attempt <= HELD_WRITE_ATTEMPTS; attempt++) {
        try {
          const state = await this.read((tx) => readHolderState(tx, modelId, holderId));
          if (!state) return EMPTY;
          // The gate and the judged link fields, decided once from this read; the write's re-read checks the marks.
          const { blocking, judged } = this.decide(state);
          if (blocking.length > 0) return EMPTY;
          const plan = planHolder(state, judged.declarations);
          const outcomes = await this.evaluatePlan(plan, cache, judged);
          return await this.write(async (tx) => {
            // The items held and those its findings relate to: unlinking one writes on it.
            await tx.run(LOCK_ITEMS_CYPHER, { itemIds: plan.lockItemIds });
            await tx.run(lockHolderCypher(plan.label), { holderId });
            const again = await readHolderState(tx, modelId, holderId);
            // Deleted, or moved out of the model, meanwhile: nothing of it to write.
            if (!again) return EMPTY;
            if (planHolder(again, judged.declarations).fingerprint !== plan.fingerprint) throw new HeldWriteMismatch('the holder changed');
            return this.writePlan(tx, plan, outcomes);
          });
        } catch (error) {
          if (error instanceof HeldWriteMismatch && attempt < HELD_WRITE_ATTEMPTS) continue;
          if (error instanceof HolderInSeveralModelsError) {
            // No model's evaluation may write on it: each would undo the other's findings, stamps and dispositions.
            this.logger.warn('A holder in more than one model is not evaluated', { holderId });
            return EMPTY;
          }
          this.logger.warn('Held findings not re-evaluated for a holder; the next reconcile repairs them', {
            holderId,
            reason: error instanceof HeldWriteMismatch ? 'changed during the write' : error instanceof Error ? error.name : 'error',
            error: safeErrorMessage(error),
          });
          return EMPTY;
        }
      }
      return EMPTY;
    });
  }

  /**
   * The module that evaluates a unit's class. A class no loaded module answers held rules for (a module without the
   * method, such as a remote one) evaluates to no findings, as a class without rules does. A module that is not loaded,
   * that evaluates only with a caller's token, or a class two modules hold, is skipped: nothing is written or stamped.
   */
  private moduleFor(unit: PlannedUnit): UnitModule {
    // An orphaned class has no module holding it, so it is skipped here too: kept, never evaluated.
    if (unit.modules.length !== 1) return { kind: 'skip', reason: unit.modules.length === 0 ? 'no module holds the class' : 'more than one module holds the class' };
    const module = this.moduleRegistry.getModuleByName(unit.modules[0]) as DTModule | undefined;
    if (!module) return { kind: 'skip', reason: 'module not loaded' };
    // An instance whose module is on another version than the graph records (a rolling deployment) leaves the unit to
    // the instance that runs the recorded one: it neither deletes nor writes under rules that may be older.
    const loaded = this.moduleRegistry.getLoadedModuleVersion(unit.modules[0]);
    if (loaded && unit.moduleVersion && loaded !== unit.moduleVersion) return { kind: 'skip', reason: 'module version differs from the graph' };
    // Likewise an instance on an older platform, once a newer one has stamped the unit.
    if (stampedByNewerRevision(unit.pairs, unit.classId, HELD_EVALUATION_REVISION)) {
      return { kind: 'skip', reason: 'stamped by a newer held-evaluation revision' };
    }
    if (typeof module.getHeldExposures !== 'function') return { kind: 'module', module, evaluates: false };
    if (module.evaluatesWithCallerTokenOnly?.() === true) return { kind: 'skip', reason: 'module evaluates only with a caller token' };
    return { kind: 'module', module, evaluates: true };
  }

  /** Evaluate every unit, outside any transaction. */
  private async evaluatePlan(plan: HolderPlan, cache: PassCache, judged: JudgedSnapshot): Promise<Map<string, UnitOutcome>> {
    const outcomes = new Map<string, UnitOutcome>();
    await Promise.all(
      plan.units.map(async (unit) => {
        if (unit.pairs.length === 0) {
          // Nothing left to evaluate: the unit's findings go.
          outcomes.set(unit.classId, { kind: 'write', merged: [], stampHash: null });
          return;
        }
        const resolved = this.moduleFor(unit);
        if (resolved.kind === 'skip') {
          outcomes.set(unit.classId, { kind: 'skip', reason: resolved.reason });
          return;
        }
        // Read before evaluating, so the stamp never names a newer policy than the one evaluated.
        const stampHash = await this.evaluatorPart(resolved.module, unit, cache, judged.hash);
        if (!resolved.evaluates) {
          outcomes.set(unit.classId, { kind: 'write', merged: [], stampHash });
          return;
        }
        try {
          // A pair the platform decides has no held finding is never sent to the module; it is written and stamped
          // like a pair whose rules returned nothing, so a finding about its item goes.
          const results = await Promise.all(
            unit.pairs.map(async (pair) => ({
              itemId: pair.itemId,
              exposures: heldPairHasNoFinding(pair.input, judged.declarations)
                ? []
                : (((await resolved.module.getHeldExposures!(pair.input, unit.classId)) ?? []) as Exposure[]),
            })),
          );
          outcomes.set(unit.classId, { kind: 'write', merged: mergeHeldResults(results), stampHash });
        } catch (error) {
          this.logger.warn('Held-data rules could not be evaluated for a unit; its findings are kept', {
            holderId: plan.holderId,
            classId: unit.classId,
            error: safeErrorMessage(error),
          });
          outcomes.set(unit.classId, { kind: 'error' });
        }
      }),
    );
    return outcomes;
  }

  /** Write a planned, evaluated holder, inside the locked transaction. */
  private async writePlan(tx: DatabaseTransaction, plan: HolderPlan, outcomes: Map<string, UnitOutcome>): Promise<HeldEvaluationResult> {
    let total = EMPTY;
    for (const unit of plan.units) {
      const outcome = outcomes.get(unit.classId);
      if (!outcome) continue;
      if (outcome.kind === 'skip' || outcome.kind === 'error') {
        // Not evaluated: findings and entries stay; a disposition whose input changed is flagged all the same.
        await this.flip(tx, plan.label, plan.holderId, heldFindingsToFlagOnFailure(unit));
        continue;
      }
      total = add(total, await this.writeUnit(tx, plan, unit, outcome.merged, outcome.stampHash));
    }
    return total;
  }

  private async writeUnit(
    tx: DatabaseTransaction,
    plan: HolderPlan,
    unit: PlannedUnit,
    merged: MergedHeldFinding[],
    stampHash: string | null,
  ): Promise<HeldEvaluationResult> {
    const { holderId, label } = plan;
    // A name a shared finding already holds is left to that finding: the held path never writes it.
    const shared = new Set(unit.sharedNames);
    const writable = merged.filter((m) => !shared.has(m.exposure.name));
    const names = writable.map((m) => m.exposure.name);
    let stored = new Set<string>();
    if (writable.length > 0) {
      const { instantiated } = await this.setInstantiation.upsertExposuresInTx(tx, {
        componentId: holderId,
        classId: unit.classId,
        exposures: writable.map((m) => m.exposure),
      });
      stored = new Set(instantiated);
    }
    // What the writer stored: a finding whose name could not be stored is not marked and not named in the stamps.
    const kept = writable.filter((m) => stored.has(m.exposure.name));
    if (kept.length > 0) {
      await tx.run(markHeldCypher(label), {
        holderId,
        classId: unit.classId,
        rows: kept.map((m) => ({ name: m.exposure.name, aboutDataIds: m.aboutDataIds })),
      });
    }
    const deleted = toNumber(
      (await tx.run(deleteObsoleteHeldCypher(label), { holderId, classId: unit.classId, names })).records[0]?.get('deleted'),
    );
    await this.flip(tx, label, holderId, heldFindingsToFlag(unit, new Map(kept.map((m) => [m.exposure.name, m.aboutDataIds]))));

    const namesAbout = new Map<string, string[]>();
    for (const m of kept) for (const id of m.aboutDataIds) namesAbout.set(id, [...(namesAbout.get(id) ?? []), m.exposure.name]);
    const classPrefix = heldStampPrefix(unit.classId);
    if (unit.pairs.length > 0) {
      await tx.run(writeHeldStampsCypher(label), {
        holderId,
        classPrefix,
        entries: unit.pairs.map((p) => ({
          itemId: p.itemId,
          entry: heldStampEntry(unit.classId, stampHash, p.hash, heldNamesHash(namesAbout.get(p.itemId) ?? [])),
        })),
      });
    }
    await tx.run(clearHeldStampsCypher(label), { holderId, classPrefix, keepItemIds: unit.pairs.map((p) => p.itemId) });
    return { pairsEvaluated: unit.pairs.length, findingsWritten: stored.size, findingsDeleted: deleted };
  }

  private async flip(tx: DatabaseTransaction, label: HolderLabel, holderId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const flipped = toNumber((await tx.run(flipHeldStaleCypher(label), { holderId, ids })).records[0]?.get('flipped'));
    if (flipped > 0) this.logger.log('Held findings flagged for review: their input changed', { holderId, flippedCount: flipped });
  }

  // ── Sessions ─────────────────────────────────────────────────────────────────────────────────────────

  private session(): DatabaseSession {
    return this.neo4jDriver.session({ database: this.configService.get('database.name') }) as DatabaseSession;
  }

  private async read<T>(work: (tx: DatabaseTransaction) => Promise<T>): Promise<T> {
    const session = this.session();
    try {
      return await session.executeRead(work);
    } finally {
      await session.close();
    }
  }

  private async write<T>(work: (tx: DatabaseTransaction) => Promise<T>): Promise<T> {
    const session = this.session();
    try {
      return await session.executeWrite(work);
    } finally {
      await session.close();
    }
  }
}
