// The risk register's operations on an open session. Every mutation validates first (nothing is written on a
// refusal), takes its actor and clock from the caller (never from client arguments), and matches its target within
// scope: a risk id no model holds answers false or null, never an error that would confirm anything.
//
// A module's hook runs after the platform's own validation and a read-only pre-read, and before `executeWrite`, never
// inside the function given to it: a driver retry re-runs that function, and the hook must run once per request.

import { randomUUID } from 'crypto';
import neo4j from 'neo4j-driver';
import {
  RISK_CAPS,
  RISK_ERROR_CODES,
  RISK_PLATFORM_ORIGINS,
  RISK_PLATFORM_SOURCE,
  RISK_REFID_COLLISION_MESSAGE,
  RiskEvidenceOp,
  RiskEvidenceValue,
  isRiskPlainObject,
} from '@dethernety/dt-module';
import {
  COUNT_OTHER_KEYS,
  CREATE_RISK,
  DELETE_KEY_EDGES,
  DELETE_RISK,
  LOCK_RISK,
  MINT_REFID_READ,
  READ_REGISTER,
  READ_RISK_STATE,
  REFID_TAKEN,
  RISK_REGISTER_ALL,
  RISK_REGISTER_ALL_BY_MODELS,
  UNLINK,
  anchorLinkStatement,
  guardedWriteStatement,
} from './cypher';
import { RiskRegisterError, inputInvalid, isConflictError, isNodeGone } from './errors';
import { Anchor, RiskOp, splitEvidence, validateRefIdPrefix, validateRiskInput, validateStatus } from './input';
import { JudgedEvidence, PlatformEvidence, ResolvedEvidence, RiskJudges, RiskLog, callHook, checkOriginRule, resolveJudge } from './judge';
import { nativeNotFound, readNativeLink } from './native-evidence';
import { marksAfterMint, mintRefIdFrom } from './ref-id';
import { RiskRow, RiskSummaryRow, StoredEdge, canonicalEdges, plain, toRiskRow, toSummaryRow } from './rows';

/** What both a Session's and a managed Transaction's `run` offer. */
export interface Runner {
  run(query: string, params?: Record<string, unknown>): Promise<{ records: { get(key: string): unknown }[] }>;
}

/** The part of a driver Session the store uses. */
export interface RiskSession {
  executeRead<T>(work: (tx: Runner) => Promise<T>): Promise<T>;
  executeWrite<T>(work: (tx: Runner) => Promise<T>): Promise<T>;
}

export interface RiskStoreOptions {
  /** A new risk id; a random UUID by default. */
  newId?: () => string;
  /** The most risks the cross-model read returns; RISK_REGISTER_ALL_LIMIT by default. */
  allLimit?: number;
}

/** The most risks the cross-model read returns. */
export const RISK_REGISTER_ALL_LIMIT = 2000;
/** The most model ids the cross-model read takes. */
export const RISK_REGISTER_ALL_MAX_IDS = 500;

/** The cross-model read's answer. */
export interface RiskRegisterAll {
  risks: RiskSummaryRow[];
  /** Whether there were more risks than `limit`. */
  truncated: boolean;
  limit: number;
}

/**
 * Evidence ready to link: module evidence with the props its hook's answer gave (judged before the transaction), or
 * native evidence, whose props the platform reads from the model on the transaction.
 */
type LinkPlan = { resolved: JudgedEvidence; props: Record<string, unknown> } | { resolved: PlatformEvidence };

const asInt = (v: unknown): number => {
  const p = plain(v);
  return typeof p === 'number' ? p : Number(p ?? 0);
};

/** One stored edge of a key: its properties, and the anchor it points at. */
type KeyEdge = {
  props: Record<string, unknown>;
  anchor: string;
};

/** What a pre-read, or the read behind the lock, finds of a risk and of one key's edges. */
interface RiskState {
  modelId: string;
  origin: string | null;
  treatment: string | null;
  edges: KeyEdge[];
}

const anchorOf = (label: unknown, id: unknown): string => `${String(label ?? '')}\u0000${String(id ?? '')}`;

/** The anchors of a set of edges, or of a request, as one comparable value. */
const anchorSet = (anchors: string[]): string => JSON.stringify([...new Set(anchors)].sort());

const isScalar = (v: unknown): v is RiskEvidenceValue =>
  v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** A stored edge as the hook sees it: its scalar properties only. */
const scalarProps = (props: Record<string, unknown>): Record<string, RiskEvidenceValue> =>
  Object.fromEntries(Object.entries(props).filter((entry): entry is [string, RiskEvidenceValue] => isScalar(entry[1])));

/** A stored value that is a string; anything else, a number included, is null. */
const stringOrNull = (v: unknown): string | null => {
  const p = plain(v);
  return typeof p === 'string' ? p : null;
};

export class RiskRegisterStore {
  private readonly newId: () => string;
  private readonly allLimit: number;

  constructor(
    private readonly judges: RiskJudges,
    private readonly log: RiskLog,
    options: RiskStoreOptions = {},
  ) {
    this.newId = options.newId ?? randomUUID;
    this.allLimit = options.allLimit ?? RISK_REGISTER_ALL_LIMIT;
  }

  /**
   * Creates a risk with its seed evidence in one write transaction: the refId mint (behind the model lock), the node
   * and the evidence links commit together, so a missing anchor leaves no evidence-less risk behind. Returns the new
   * risk id, or null when there is no such model.
   */
  async create(session: RiskSession, modelId: string, rawInput: unknown, actor: string, iso: string): Promise<string | null> {
    const where: RiskOp = 'riskRegisterCreate';
    if (!modelId) return null;
    if (!isRiskPlainObject(rawInput)) throw inputInvalid(`${where}: input must be a JSON object`);
    const { evidence: rawEvidence, refIdPrefix, ...riskFields } = rawInput;
    const risk = validateRiskInput(riskFields, 'create', this.origins());
    const hintPrefix = validateRefIdPrefix(refIdPrefix);
    const resolved = rawEvidence === undefined ? null : resolveJudge(splitEvidence(rawEvidence, where), this.judges, where);
    const judged = resolved?.native === false ? resolved : null;
    const origin = risk.origin as string;
    // Native evidence is no module's, so it never satisfies a module's origin.
    checkOriginRule(origin, judged?.judge ?? null, this.judges);

    // A risk is born undecided unless the input names a treatment. A named treatment other than undecided is a
    // decision, so it is stamped at birth.
    const fields: Record<string, unknown> = { treatment: 'undecided', ...risk };
    if (fields.treatment !== 'undecided') {
      fields.treatmentSetBy = actor;
      fields.treatmentSetAt = iso;
    }
    const plan = resolved
      ? this.planOf(resolved, () => ({ op: 'create', origin, treatment: fields.treatment as string, stored: null }), actor, iso)
      : null;

    const riskId = this.newId();
    try {
      return await session.executeWrite(async (tx) => {
        const read = await tx.run(MINT_REFID_READ, { modelId });
        const rec = read.records[0];
        if (!rec) return null; // no such model: nothing created
        const rows = (plain(rec.get('rows')) ?? []) as { refId: unknown; createdAt: unknown }[];
        const storedMarks = plain(rec.get('marks'));
        const refId = mintRefIdFrom(String(plain(rec.get('modelName')) ?? ''), rows, hintPrefix, iso, storedMarks);
        const marks = marksAfterMint(storedMarks, refId);
        const created = await tx.run(CREATE_RISK, { modelId, riskId, refId, marks, fields, actor, iso });
        if (created.records.length === 0) return null;
        // One key on a risk this transaction created: within the evidence-key cap with nothing to count.
        if (plan) await this.linkEvidence(tx, riskId, modelId, plan, actor, iso, where);
        return riskId;
      });
    } catch (e) {
      if (isNodeGone(e)) return null; // a node this create depends on was deleted concurrently
      throw e;
    }
  }

  /** Edits a risk, rev-guarded. A refId edit must stay unique within the risk's model. */
  async update(session: RiskSession, riskId: string, expectedRev: number, rawInput: unknown, actor: string, iso: string): Promise<boolean> {
    const fields = validateRiskInput(rawInput, 'update', this.origins());
    // The treatment's stamp moves when the input names a treatment, the value changed or not.
    if ('treatment' in fields) {
      fields.treatmentSetBy = actor;
      fields.treatmentSetAt = iso;
    }
    const refEdit = 'refId' in fields;
    if (refEdit && riskId) {
      // A distinct, correctable refusal; the guarded write also checks, to close the window after this read.
      const taken = await session.executeRead((tx) => tx.run(REFID_TAKEN, { riskId, refId: fields.refId }));
      if (asInt(taken.records[0]?.get('n')) > 0) {
        throw new RiskRegisterError(RISK_ERROR_CODES.refIdCollision, RISK_REFID_COLLISION_MESSAGE);
      }
    }
    return this.guardedWrite(session, riskId, expectedRev, fields, actor, iso, refEdit ? (fields.refId as string) : null);
  }

  /** Opens or closes a risk, rev-guarded like an edit. */
  async setStatus(session: RiskSession, riskId: string, rawStatus: unknown, expectedRev: number, actor: string, iso: string): Promise<boolean> {
    const status = validateStatus(rawStatus);
    return this.guardedWrite(session, riskId, expectedRev, { status }, actor, iso, null);
  }

  /**
   * Links evidence of a key the risk does not carry yet. A link of a key it already carries changes nothing. For
   * module evidence: on the same anchors it answers true (a repeated link is idempotent); on any other anchor set it is
   * refused, since adding an anchor would store values the hook judged without seeing the stored ones. Native evidence
   * names its anchors by its key, so a carried native key answers true. A relink changes carried evidence. Decided
   * before the hook, from the pre-read, and again behind the risk lock, so a concurrent link of the same key in between
   * is caught too. One write transaction, so a missing second anchor leaves no half-linked evidence.
   */
  async link(session: RiskSession, riskId: string, rawEvidence: unknown, actor: string, iso: string): Promise<boolean> {
    const where: RiskOp = 'riskRegisterLink';
    if (!riskId) return false;
    const resolved = resolveJudge(splitEvidence(rawEvidence, where), this.judges, where);
    const { evidenceKey } = resolved.evidence;
    const requested = resolved.native === false ? anchorSet(resolved.evidence.anchors.map((a) => anchorOf(a.label, a.id))) : null;
    /** True when the key is already carried (module evidence: on exactly the requested anchors); a refusal otherwise. */
    const alreadyCarried = (state: RiskState): boolean => {
      if (state.edges.length === 0) return false;
      if (requested === null || anchorSet(state.edges.map((e) => e.anchor)) === requested) return true;
      throw inputInvalid(`${where}: the risk already carries this evidence; relink it to change it`);
    };
    const state = await this.readState(session, riskId, evidenceKey);
    if (!state) return false;
    if (alreadyCarried(state)) return true;
    const plan = this.planOf(resolved, () => ({ op: 'link', origin: state.origin, treatment: state.treatment, stored: null }), actor, iso);
    try {
      return await session.executeWrite(async (tx) => {
        const locked = await tx.run(LOCK_RISK, { riskId });
        if (locked.records.length === 0) return false;
        // Read again behind the lock: on Neo4j the lock statement still returns a risk the writer it waited for has
        // deleted; a new statement reads what that writer committed, a link of the same key included.
        const behind = this.stateOf(await tx.run(READ_RISK_STATE, { riskId, evidenceKey }));
        if (!behind) return false;
        if (alreadyCarried(behind)) return true;
        await this.checkKeyCap(tx, riskId, evidenceKey, where);
        await this.linkEvidence(tx, riskId, behind.modelId, plan, actor, iso, where);
        return true;
      });
    } catch (e) {
      if (isNodeGone(e)) return false;
      throw e;
    }
  }

  /** Removes every edge of the key. False when the risk is out of scope or carries no such key. */
  async unlink(session: RiskSession, riskId: string, evidenceKey: string): Promise<boolean> {
    if (!riskId || !evidenceKey) return false;
    try {
      const res = await session.executeWrite((tx) => tx.run(UNLINK, { riskId, evidenceKey }));
      return asInt(res.records[0]?.get('removed')) > 0;
    } catch (e) {
      if (isConflictError(e)) return false; // the conflict outlasted the retries: the caller reloads
      throw e;
    }
  }

  /**
   * Replaces the evidence of a key with new values in one transaction. It never adds evidence. The stored edges must
   * all carry the source that judges the key now. The hook sees the stored edges; behind the lock they are read
   * again, and if they changed since, the answer is false (reload), so the hook's judgement always matches what it
   * replaces. Native evidence takes the model's current name, score and anchors the same way a link does; an anchor
   * that is gone refuses the relink, and the stored evidence stays.
   */
  async relink(session: RiskSession, riskId: string, rawEvidence: unknown, actor: string, iso: string): Promise<boolean> {
    const where: RiskOp = 'riskRegisterRelink';
    if (!riskId) return false;
    const resolved = resolveJudge(splitEvidence(rawEvidence, where), this.judges, where);
    const { evidenceKey } = resolved.evidence;
    const source = resolved.native === false ? resolved.judge.source : RISK_PLATFORM_SOURCE;
    const state = await this.readState(session, riskId, evidenceKey);
    if (!state || state.edges.length === 0) return false;
    if (state.edges.some((edge) => edge.props.source !== source)) {
      throw new RiskRegisterError(
        RISK_ERROR_CODES.evidenceUnjudged,
        `${where}: the stored evidence of this key has another source or none; unlink it instead`,
      );
    }
    const seen = canonicalEdges(state.edges);
    const plan = this.planOf(
      resolved,
      () => ({ op: 'relink', origin: state.origin, treatment: state.treatment, stored: state.edges.map((e) => scalarProps(e.props)) }),
      actor,
      iso,
    );
    try {
      return await session.executeWrite(async (tx) => {
        const locked = await tx.run(LOCK_RISK, { riskId });
        if (locked.records.length === 0) return false;
        const behind = this.stateOf(await tx.run(READ_RISK_STATE, { riskId, evidenceKey }));
        if (!behind || behind.edges.length === 0) return false;
        // Changed since the hook judged it (values or anchors): false, the client reloads.
        if (canonicalEdges(behind.edges) !== seen) return false;
        await tx.run(DELETE_KEY_EDGES, { riskId, evidenceKey });
        await this.linkEvidence(tx, riskId, behind.modelId, plan, actor, iso, where);
        return true;
      });
    } catch (e) {
      // A lost race reads as false, as an unlink's does: the client reloads and sees what won.
      if (isNodeGone(e) || isConflictError(e)) return false;
      throw e;
    }
  }

  /** Deletes a risk and its evidence edges for good, rev-guarded. The anchors stay. */
  async delete(session: RiskSession, riskId: string, expectedRev: number): Promise<boolean> {
    if (!riskId || !Number.isInteger(expectedRev)) return false;
    try {
      const res = await session.executeWrite((tx) => tx.run(DELETE_RISK, { riskId, expectedRev: neo4j.int(expectedRev) }));
      return asInt(res.records[0]?.get('removed')) === 1;
    } catch (e) {
      if (isConflictError(e)) return false;
      throw e;
    }
  }

  /** One model's register; [] for an empty or unknown model id. */
  async read(session: RiskSession, modelId: string): Promise<RiskRow[]> {
    if (!modelId) return [];
    const res = await session.executeRead((tx) => tx.run(READ_REGISTER, { modelId }));
    return res.records.map((rec) =>
      toRiskRow(rec.get('modelId'), rec.get('modelName'), rec.get('risk') as Record<string, unknown>, (rec.get('edges') ?? []) as StoredEdge[]),
    );
  }

  /**
   * Risks across models, each with a summary of its evidence: `modelIds` absent or null reads every model; a list
   * reads those models (ids that name no model drop out), and an empty list reads nothing. At most `limit` risks, in
   * creation order; `truncated` says there were more.
   */
  async readAll(session: RiskSession, modelIds: unknown): Promise<RiskRegisterAll> {
    const limit = this.allLimit;
    let ids: string[] | null = null;
    if (modelIds !== undefined && modelIds !== null) {
      if (!Array.isArray(modelIds)) throw inputInvalid('riskRegisterAll: modelIds must be a list of ids');
      if (modelIds.length > RISK_REGISTER_ALL_MAX_IDS) {
        throw inputInvalid(`riskRegisterAll: at most ${RISK_REGISTER_ALL_MAX_IDS} model ids (got ${modelIds.length})`);
      }
      ids = [...new Set(modelIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
      if (ids.length === 0) return { risks: [], truncated: false, limit };
    }
    // One more than the cap, so a full page tells whether there were more. An integer: LIMIT refuses a float.
    const params: Record<string, unknown> = { limit: neo4j.int(limit + 1) };
    if (ids) params.modelIds = ids;
    const statement = ids ? RISK_REGISTER_ALL_BY_MODELS : RISK_REGISTER_ALL;
    const res = await session.executeRead((tx) => tx.run(statement, params));
    const rows = res.records.map((rec) =>
      toSummaryRow(rec.get('modelId'), rec.get('modelName'), rec.get('risk') as Record<string, unknown>, (rec.get('edges') ?? []) as StoredEdge[]),
    );
    return { risks: rows.slice(0, limit), truncated: rows.length > limit, limit };
  }

  /** The origins a risk may be born with: the platform's, and those the loaded modules declare. */
  private origins(): Set<string> {
    return new Set<string>([...RISK_PLATFORM_ORIGINS, ...this.judges.origins().keys()]);
  }

  private stateOf(res: { records: { get(key: string): unknown }[] }): RiskState | null {
    const rec = res.records[0];
    if (!rec) return null;
    const stored = plain(rec.get('stored'));
    const edges = (Array.isArray(stored) ? stored : []).filter(isRiskPlainObject).map((edge) => ({
      props: isRiskPlainObject(edge.props) ? edge.props : {},
      anchor: anchorOf(edge.label, edge.id),
    }));
    return {
      modelId: stringOrNull(rec.get('modelId')) ?? '',
      // Stored values of the wrong type read as none, rather than reaching a module's hook as something else.
      origin: stringOrNull(rec.get('origin')),
      treatment: stringOrNull(rec.get('treatment')),
      edges,
    };
  }

  private async readState(session: RiskSession, riskId: string, evidenceKey: string): Promise<RiskState | null> {
    return this.stateOf(await session.executeRead((tx) => tx.run(READ_RISK_STATE, { riskId, evidenceKey })));
  }

  /** The hook's values with the platform's own fields: what every edge of this evidence stores. */
  private judgedProps(
    { evidence, judge }: JudgedEvidence,
    ctx: { op: RiskEvidenceOp; origin: string | null; treatment: string | null; stored: Record<string, RiskEvidenceValue>[] | null },
    actor: string,
    iso: string,
  ): Record<string, unknown> {
    const values = callHook(judge, evidence, ctx, this.log);
    // A JS number reaches the database as a float; a whole one is sent as an integer, so it is stored as one and
    // reads back the same. A null value is not stored (`SET e += map` removes the key) and reads absent.
    const stored = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, typeof value === 'number' && Number.isSafeInteger(value) ? neo4j.int(value) : value]),
    );
    return {
      ...stored,
      evidenceKey: evidence.evidenceKey,
      source: judge.source,
      label: evidence.label,
      evidenceSentence: evidence.evidenceSentence,
      linkedBy: actor,
      linkedAt: iso,
    };
  }

  /** Resolved evidence ready to link: module evidence is judged by its hook now, before any write transaction. */
  private planOf(
    resolved: ResolvedEvidence,
    ctx: () => { op: RiskEvidenceOp; origin: string | null; treatment: string | null; stored: Record<string, RiskEvidenceValue>[] | null },
    actor: string,
    iso: string,
  ): LinkPlan {
    return resolved.native === true ? { resolved } : { resolved, props: this.judgedProps(resolved, ctx(), actor, iso) };
  }

  /**
   * Refuses a link that would take the risk past RISK_CAPS.evidenceKeys distinct keys (RISK_INPUT_INVALID). Run behind
   * the risk lock, so two links cannot both pass it.
   */
  private async checkKeyCap(tx: Runner, riskId: string, evidenceKey: string, where: RiskOp): Promise<void> {
    const res = await tx.run(COUNT_OTHER_KEYS, { riskId, evidenceKey });
    if (asInt(res.records[0]?.get('keys')) >= RISK_CAPS.evidenceKeys) {
      throw inputInvalid(`${where}: a risk carries at most ${RISK_CAPS.evidenceKeys} pieces of evidence; unlink one first`);
    }
  }

  /**
   * Links evidence on the write transaction: module evidence on its anchors with the props judged before the
   * transaction; native evidence on what the platform reads from the model inside this transaction (a driver retry
   * reads it again).
   */
  private async linkEvidence(tx: Runner, riskId: string, modelId: string, plan: LinkPlan, actor: string, iso: string, where: RiskOp): Promise<void> {
    const { evidenceKey } = plan.resolved.evidence;
    if ('props' in plan) {
      await this.linkAnchors(tx, riskId, evidenceKey, plan.resolved.evidence.anchors, plan.props, (label, missing, total) =>
        new RiskRegisterError(RISK_ERROR_CODES.anchorNotFound, `${where}: ${missing} of ${total} :${label} anchor(s) not found in the risk's model`),
      );
      return;
    }
    const { key } = plan.resolved.evidence;
    const native = await readNativeLink(tx, plan.resolved.evidence, modelId, actor, iso, where);
    // An anchor of another model is refused as one that does not exist is.
    await this.linkAnchors(tx, riskId, evidenceKey, native.anchors, native.props, () => nativeNotFound(where, key.kind));
  }

  /**
   * Links the evidence on each of its anchors, one statement per anchor label, each anchor proven to be inside the
   * risk's model. A count short of the ids throws `refusal`, which aborts the transaction: nothing of this evidence is
   * written.
   */
  private async linkAnchors(
    tx: Runner,
    riskId: string,
    evidenceKey: string,
    anchors: Anchor[],
    props: Record<string, unknown>,
    refusal: (label: string, missing: number, total: number) => RiskRegisterError,
  ): Promise<void> {
    for (const label of new Set(anchors.map((a) => a.label))) {
      const ids = [...new Set(anchors.filter((a) => a.label === label).map((a) => a.id))];
      const res = await tx.run(anchorLinkStatement(label), { riskId, ids, evidenceKey, props });
      const linked = asInt(res.records[0]?.get('linked'));
      if (linked !== ids.length) throw refusal(label, Math.max(ids.length - linked, 0), ids.length);
    }
  }

  /**
   * The rev-guarded edit: true when exactly one risk was updated. A stale rev, a lost race, a conflict past the
   * driver's retries and a risk out of scope all answer false.
   */
  private async guardedWrite(
    session: RiskSession,
    riskId: string,
    expectedRev: number,
    fields: Record<string, unknown>,
    actor: string,
    iso: string,
    uniqueRefId: string | null,
  ): Promise<boolean> {
    if (!riskId || !Number.isInteger(expectedRev)) return false;
    try {
      const params = { riskId, expectedRev: neo4j.int(expectedRev), fields, actor, iso, uniqueRefId };
      const res = await session.executeWrite((tx) => tx.run(guardedWriteStatement(uniqueRefId !== null), params));
      return res.records.length === 1;
    } catch (e) {
      if (isConflictError(e)) return false;
      throw e;
    }
  }
}
