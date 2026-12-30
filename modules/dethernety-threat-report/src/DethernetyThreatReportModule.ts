import { Logger } from '@nestjs/common';
import {
  DTModule,
  DTMetadata,
  ModuleResolverContext,
  ResolverMap,
  ExtendedPubSubEngine,
} from '@dethernety/dt-module';
import { AnalysisSession, AnalysisStatus } from '@dethernety/dt-core';
import type { ZoningFinding, EffectiveZone } from '@dethernety/dt-core';
import { computeZoning, type ZoningEngine } from './zoning-adapter';
import {
  OPERATION_UNAVAILABLE,
  resolveOperation,
  type OperationBlock,
  type OperationRow,
  type OperationRules,
} from './operation-adapter';
import { writeThreatReportSnapshot } from './snapshot-write';
import { type DeleteCounts, deleteModelAnalyses, MODULE_NAME } from './model-deleted';
import {
  ledgerOf,
  modelGraphOf,
  ModelTooLarge,
  readReport,
  readStructure,
  REPORT_READS,
  scopeOf,
  structureOf,
  type LedgerElement,
  type ModelGraph,
  type Row,
  type Run,
  type Structure,
} from './model-read';

/**
 * A real dynamic import of dt-core's ES modules. The module compiles to CommonJS, where tsc would turn a literal
 * `import()` into a `require()` helper that fails with `ERR_REQUIRE_ESM` (dt-core's `exports` carry only an `import`
 * condition). The `new Function` indirection keeps a genuine runtime `import()`. Every specifier is a constant, never
 * model or user input.
 */
// eslint-disable-next-line no-new-func -- intentional, see above
const dynamicImport = new Function('s', 'return import(s)') as (s: string) => Promise<any>;

/** dt-core's shared model read, loaded at run time (dt-core is ESM-only). */
type GraphReadApi = typeof import('@dethernety/dt-core/graph-read');

/**
 * The fingerprint of a model over one of the report's read caps. No report can be generated from such a model, so a
 * stored report reads stale against it, and a re-run says why it fails.
 */
const OVER_CAP_FINGERPRINT = 'model-too-large';

/**
 * Dethernety Threat Report — a read-only, query-based threat-report surface
 * over an existing threat model.
 *
 * This is a "pure" DTModule: it ships NO threat-modelling classes (no
 * components, controls, exposures, policies) and runs NO AI/LangGraph analysis.
 * It mounts entirely through the platform's *native* analysis lifecycle, with
 * zero edits to dt-ui / dt-ws / dt-core:
 *
 *   1. getMetadata().analysisClasses declares one non-AI analysis class. The
 *      module-management reconciler MERGEs the (:Module) node and creates the
 *      (:AnalysisClass) + (:Module)-[:HAS_CLASS]->(:AnalysisClass) edge, so the
 *      class appears in the "New Analysis" menu of a model's Analysis tab.
 *   2. The user creates an instance via the platform's createAnalysisIdempotent
 *      mutation (which wires (:Model)-[:ANALYZED_BY]->(:Analysis) and
 *      (:Analysis)-[:IS_INSTANCE_OF]->(:AnalysisClass) — but stores no document).
 *   3. runAnalysis() is the "generate snapshot" step: it computes a snapshot
 *      over the model and persists it as a JSON property on the standing
 *      Analysis node (the platform's createAnalysisIdempotent never writes a
 *      document field, and the default LangGraph-backed document store is NOT
 *      inherited by a plain DTModule — so the module owns persistence).
 *   4. getAnalysisStatus() returns 'idle' so the Analysis tab's "Results" action
 *      is enabled (it gates on status === 'idle').
 *   5. Opening "Results" routes to /analysisresults, which calls
 *      getDocument({ filter: { document: 'index' } }); we return the snapshot
 *      keyed by the frontend component key (REPORT_COMPONENT_KEY), which the
 *      page resolves from the component registry (loading this module's
 *      frontend on first use) and renders.
 *
 * The driver handed to the constructor is the secure, session-scoping driver;
 * resolvers and interface methods must NOT implement their own authz — the JWT
 * guard + session scoping own that.
 */

/**
 * Stable id for the single analysis class this module contributes. Stable
 * because it anchors both the (:Module)-[:HAS_CLASS]->(:AnalysisClass) edge and
 * the getDocument dispatch lookup; it must not change across deployments.
 */
const ANALYSIS_CLASS_ID = 'dethernety-threat-report-snapshot';

/**
 * Key under which the frontend bundle registers its root component
 * (see frontend/index.js). getDocument returns the snapshot under this key so
 * the analysis-results page resolves the right component. Must match exactly.
 */
const REPORT_COMPONENT_KEY = 'threat_report_dashboard';

interface SnapshotDoc {
  generated: boolean;
  modelId?: string;
  /** The model's name when the report was generated, for the export's cover. Not part of the fingerprint. Absent on a
   *  snapshot from before 2.3.0, and when the model has no name: the export shows the model id instead. */
  modelName?: string;
  generatedAt?: string;
  fingerprint?: string;
  componentCount?: number;
  boundaryCount?: number;
  /** The residual-risk ledger: every element's findings + supporting controls,
   *  gathered at generate time (the frontend aggregates/presents, pure-TS). */
  ledger?: LedgerElement[];
  /** The positional model graph (boundaries/components/flows with canvas
   *  geometry + nesting + per-flow carried sensitivity). Feeds the faithful
   *  map and the boundary-crossings engine; both pure-TS over this + the
   *  raw `ledger` (which carries each element's exposures + supporting controls,
   *  reused for crossed-boundary / on-flow posture — no separate posture query). */
  modelGraph?: ModelGraph;
  /** Computed trust-zoning block: the per-boundary declared effective zones (`effectiveZones`) + the
   *  advisory zoning findings (`findings`), computed at generate time by reusing the dt-core zoning
   *  engine over the model graph. `effectiveZones` is the DECLARED effective zone (declared/inherited/
   *  default, authoritative) — never the topological `determineZoneTier` proposal. Graceful-degrades to empty
   *  (`{ findings: [], effectiveZones: {} }`) on any adapter/engine failure so a zoning fault never
   *  takes down the ledger/modelGraph snapshot. Absent on pre-zoning snapshots — the frontend defaults it. */
  zoning?: { findings: ZoningFinding[]; effectiveZones: Record<string, EffectiveZone>; hiddenEdgeFlowsSetApart?: number };
  /** Who runs each component and boundary, resolved at generate time through dt-core's rules, and frozen with the
   *  report. `state: 'unavailable'` when the rules could not load or the zones failed: nothing is guessed. Absent on a
   *  snapshot from before 2.2.0, which the frontend says rather than showing a default. */
  operation?: OperationBlock;
}

class DethernetyThreatReportModule implements DTModule {
  private readonly logger: Logger;
  private readonly driver: any;
  /** Captured from the resolver context at startup; used by the no-context
   *  interface methods (runAnalysis/getDocument/getAnalysisStatus) to open
   *  correctly-scoped sessions. Undefined ⇒ the driver's default database. */
  private databaseName: string | undefined;

  constructor(driver: any, logger: Logger) {
    this.driver = driver;
    this.logger = logger;
  }

  getMetadata(): DTMetadata {
    return {
      name: MODULE_NAME,
      description: 'Query-based threat reporting with interactive dashboards.',
      version: '2.8.0',
      author: 'Dethernety',
      analysisClasses: [
        {
          id: ANALYSIS_CLASS_ID,
          name: 'Threat Report',
          description:
            'Where to look first in this model: its exposures, the routes to your crown jewels, the data flows that break your zone rules, and the attack techniques behind the exposures.',
          // `model_analysis` is the platform contract for a model-scoped analysis
          // creatable from the model's Analysis tab: dt-ui's New Analysis menu
          // fetches only classes of this type (layouts/default.vue →
          // fetchAnalysisClasses({ classType: 'model_analysis' })). `category`
          // is free-form and distinguishes this as a reporting analysis.
          type: 'model_analysis',
          category: 'reporting',
          icon: 'mdi-file-chart-outline',
        },
      ],
    };
  }

  /**
   * One custom query: a cheap structural fingerprint of a model's current
   * report-relevant content. The frontend compares the live fingerprint to the
   * one stored in a snapshot to detect staleness. Every field declared here has
   * a resolver in getResolvers().
   */
  getSchemaExtension(): string {
    return /* GraphQL */ `
      extend type Query {
        """Structural fingerprint of a model's current threat-report-relevant content (counts + element ids, hashed). Cheap; used for snapshot staleness detection."""
        threatReportFingerprint(modelId: ID!): String
      }
    `;
  }

  getResolvers(context: ModuleResolverContext): ResolverMap {
    // getResolvers is called once at startup — capture the database name here
    // so the no-context interface methods can open scoped sessions.
    this.databaseName = context.databaseName;

    return {
      Query: {
        threatReportFingerprint: async (_parent, args) => {
          const modelId = String(args?.modelId ?? '');
          if (!modelId) return null;
          return (await this.computeStructure(modelId))?.fingerprint ?? null;
        },
      },
    };
  }

  private session() {
    return this.driver.session(
      this.databaseName ? { database: this.databaseName } : {},
    );
  }

  /** Load dt-core's shared model read, the same way as the zoning engine below and for the same reason. */
  private async loadGraphRead(): Promise<GraphReadApi> {
    const gr = await dynamicImport('@dethernety/dt-core/graph-read');
    if (typeof gr.readGraphRows !== 'function' || typeof gr.foldGraphRows !== 'function') {
      throw new Error('@dethernety/dt-core has no shared model read');
    }
    return gr as GraphReadApi;
  }

  /**
   * Run `work` in one read transaction, with a runner that refuses any Cypher the report and the shared read do not
   * declare. A read over its cap fails the work as `ModelTooLarge`, before anything is written.
   */
  private async inReadTransaction<T>(work: (run: Run, gr: GraphReadApi) => Promise<T>): Promise<T> {
    const gr = await this.loadGraphRead();
    const declared = new Set<string>([...Object.values(gr.GRAPH_READS), ...Object.values(REPORT_READS)]);
    const session = this.driver.session({
      ...(this.databaseName ? { database: this.databaseName } : {}),
      defaultAccessMode: 'READ',
    });
    try {
      return await session.executeRead((tx: any) => {
        const run: Run = async (cypher, params) => {
          if (!declared.has(cypher)) throw new Error('threat-report: refused a query the report does not declare');
          return (await tx.run(cypher, params)).records.map((r: any) => r.toObject() as Row);
        };
        return work(run, gr);
      });
    } catch (err) {
      if (err instanceof gr.ReadCapExceeded) throw new ModelTooLarge(err.read);
      throw err;
    } finally {
      await session.close();
    }
  }

  /**
   * The model's structural digest, for the staleness check: null when no model has the id. A model now over a read cap
   * cannot have been the one a stored report was generated from, so it reads as changed, never as fresh.
   */
  private async computeStructure(modelId: string): Promise<Structure | null> {
    try {
      return await this.inReadTransaction(async (run, gr) => {
        const rows = await gr.readGraphRows(run, modelId);
        if (rows === null) return null;
        // The fold applies the Hidden Edge flow cap, so a model no run can read is never fingerprinted as readable.
        gr.foldGraphRows(rows);
        return structureOf(rows, await readStructure(run, modelId, scopeOf(rows)));
      });
    } catch (err) {
      if (err instanceof ModelTooLarge) return { fingerprint: OVER_CAP_FINGERPRINT, componentCount: 0, boundaryCount: 0 };
      throw err;
    }
  }

  /**
   * Everything a report run reads, in one read transaction: the shared model read and its fold, then the report's own
   * reads keyed by the ids it returned. Throws when no model has the id, and `ModelTooLarge` over a cap.
   */
  private async gather(modelId: string): Promise<{ structure: Structure; ledger: LedgerElement[]; modelGraph: ModelGraph; operationRows: OperationRow[]; modelName: string | null }> {
    const gathered = await this.inReadTransaction(async (run, gr) => {
      const rows = await gr.readGraphRows(run, modelId);
      if (rows === null) return null;
      const graph = gr.foldGraphRows(rows);
      return { rows, graph, reads: await readReport(run, modelId, scopeOf(rows), graph) };
    });
    if (gathered === null) throw new Error(`threat-report: cannot generate snapshot — model '${modelId}' not found`);
    const { rows, graph, reads } = gathered;
    const name = reads.modelName;
    return {
      structure: structureOf(rows, reads),
      ledger: ledgerOf(reads.ledger, reads.ledgerControls, reads.dataNodes),
      modelGraph: modelGraphOf(graph, reads),
      operationRows: reads.operationRows,
      modelName: typeof name === 'string' && name.trim() !== '' ? name : null,
    };
  }


  /** Load dt-core's operation rules, the same way as the zoning engine below and for the same reason. */
  private async loadOperationRules(): Promise<OperationRules> {
    let rules: any;
    try {
      rules = await dynamicImport('@dethernety/dt-core/operation-determination');
    } catch (subpathErr) {
      this.logger.warn('threat-report: ./operation-determination subpath import failed; falling back to the @dethernety/dt-core barrel', subpathErr as Error);
      rules = await dynamicImport('@dethernety/dt-core');
    }
    if (typeof rules.operatorOf !== 'function' || typeof rules.hostingOf !== 'function') {
      throw new Error('@dethernety/dt-core has no operation rules');
    }
    return { operatorOf: rules.operatorOf, hostingOf: rules.hostingOf };
  }

  /** Who runs each element, for the snapshot. Advisory like zoning: a fault never takes down the report, and says so. */
  private async computeOperation(modelId: string, rows: OperationRow[], modelGraph: ModelGraph, zones: Record<string, EffectiveZone>): Promise<OperationBlock> {
    try {
      const rules = await this.loadOperationRules();
      return resolveOperation(rows, modelGraph, zones, rules);
    } catch (err) {
      this.logger.warn(`threat-report: who runs each element could not be worked out for model '${modelId}'`, err as Error);
      return OPERATION_UNAVAILABLE;
    }
  }


  /**
   * Load the pure dt-core zoning engine at runtime, through the `./zone-determination` subpath, which reaches the
   * self-contained engine directly, bypassing the package barrel's Apollo/Vue-Flow deps. Returns just the three
   * functions the adapter drives.
   */
  private async loadZoningEngine(): Promise<ZoningEngine> {
    let zd: any;
    try {
      // Primary: the self-contained engine subpath (bypasses the barrel's Apollo/Vue-Flow deps).
      zd = await dynamicImport('@dethernety/dt-core/zone-determination');
    } catch (subpathErr) {
      // Fallback: a dt-core whose package.json predates the ./zone-determination subpath export
      // (a stale published/baked build) throws ERR_PACKAGE_PATH_NOT_EXPORTED. The main barrel
      // re-exports the same engine functions and is always present, so fall back to it. Logged so
      // the degradation is never silent; a total failure still propagates to computeZoning's guard.
      this.logger.warn(
        'threat-report: ./zone-determination subpath import failed; falling back to the @dethernety/dt-core barrel',
        subpathErr as Error,
      );
      zd = await dynamicImport('@dethernety/dt-core');
    }
    return {
      buildZoningContext: zd.buildZoningContext,
      computeZoningFindings: zd.computeZoningFindings,
      resolveEffectiveZone: zd.resolveEffectiveZone,
    };
  }

  /**
   * "Generate snapshot." Positional args from the platform resolver are
   * (analysisId, analysisClassId, scope=elementId, pubSub, additionalParams).
   * For a model-scoped report, scope IS the model id. Computes the snapshot and
   * atomically SETs it (+ generatedAt + fingerprint) on the standing Analysis
   * node, then returns the minimal AnalysisSession.
   */
  async runAnalysis(
    analysisId: string,
    _analysisClassId: string,
    scope: string,
    _pubSub: ExtendedPubSubEngine,
    _additionalParams?: object,
  ): Promise<AnalysisSession> {
    const modelId = scope;
    // Compute BEFORE the write: a read failure, a model over a read cap among them, throws here, before any SET, so a
    // prior snapshot is left intact (keep-prior-on-partial-failure). Every read runs in one read transaction, so the
    // digest, the ledger and the model graph are of the same model state.
    const { structure, ledger, modelGraph, operationRows, modelName } = await this.gather(modelId);
    const { fingerprint, componentCount, boundaryCount } = structure;

    // Trust-zoning: reuse the dt-core engine (loaded via the ESM subpath) to compute per-boundary
    // tiers + advisory findings over the gathered graph. Advisory and additive — a fault here must
    // never take down the core snapshot, so it degrades to an empty zoning block (rendered as "no
    // findings"; the model's completeness surface is unaffected).
    let zoning: SnapshotDoc['zoning'] = { findings: [], effectiveZones: {} };
    let zoningFailed = false;
    try {
      const engine = await this.loadZoningEngine();
      zoning = computeZoning(modelGraph, engine);
    } catch (err) {
      zoningFailed = true;
      this.logger.warn(
        `threat-report: zoning computation failed for model '${modelId}'; snapshot carries an empty zoning block`,
        err as Error,
      );
    }

    // An element's operator can fall back on its zone, so without the zones it cannot be worked out.
    const operation = zoningFailed
      ? OPERATION_UNAVAILABLE
      : await this.computeOperation(modelId, operationRows, modelGraph, zoning?.effectiveZones ?? {});

    const generatedAt = new Date().toISOString();
    const doc: SnapshotDoc = {
      generated: true,
      modelId,
      ...(modelName ? { modelName } : {}),
      generatedAt,
      fingerprint,
      componentCount,
      boundaryCount,
      ledger,
      modelGraph,
      zoning,
      operation,
    };

    const session = this.session();
    try {
      // A missing Analysis node must fail loud, not report success.
      const written = await writeThreatReportSnapshot(session, {
        analysisId,
        doc: JSON.stringify(doc),
        generatedAt,
        fingerprint,
      });
      if (!written) {
        const message = `threat-report: cannot generate snapshot — Analysis node '${analysisId}' not found`;
        this.logger.error(message);
        throw new Error(message);
      }
    } finally {
      await session.close();
    }

    return { sessionId: analysisId };
  }

  /**
   * Static 'idle' status. A report is not a long-running run; reporting 'idle'
   * keeps the Analysis tab's "Results" action enabled (it gates on
   * status === 'idle'). hasDocument reflects whether a snapshot has been
   * persisted, so the UI can tell a never-run report (Ready) from a completed
   * one (Done), and updatedAt is when that report was generated — one cheap
   * indexed single-node lookup, called on every listing.
   */
  async getAnalysisStatus(id: string): Promise<AnalysisStatus> {
    let hasDocument = false;
    let updatedAt = '';
    const session = this.session();
    try {
      const r = await session.run(
        `MATCH (a:Analysis {id: $id})
         RETURN a.threatReportDoc IS NOT NULL AS hasDoc, a.threatReportGeneratedAt AS generatedAt`,
        { id },
      );
      hasDocument = r.records[0]?.get('hasDoc') ?? false;
      const generatedAt = r.records[0]?.get('generatedAt');
      if (typeof generatedAt === 'string') updatedAt = generatedAt;
    } catch (err) {
      // A status read should never flip the row to the error fallback; default
      // to no document and '', but log so a persistently unhealthy DB is observable.
      this.logger.debug(`threat-report: status lookup failed for ${id}`, err);
    } finally {
      await session.close();
    }
    return {
      createdAt: '',
      updatedAt,
      status: 'idle',
      hasDocument,
      interrupts: {},
      messages: [],
      metadata: {},
    };
  }

  /** A deleted model takes this module's reports with it, on the platform's own delete transaction. */
  async onModelDeleted(tx: any, _modelId: string, analysisIds: string[]): Promise<DeleteCounts> {
    return deleteModelAnalyses(tx, analysisIds);
  }

  /**
   * Read the persisted snapshot back. Positional args from the platform
   * resolver are (scope=elementId, analysisId, analysisClassId, filter); the
   * document is keyed to the Analysis instance, so we read by analysisId.
   * Returns the snapshot under REPORT_COMPONENT_KEY (the first non-`metadata.*`
   * key the analysis-results page uses to resolve the component). A
   * never-generated instance returns a { generated: false } signal so the
   * component still resolves and can show an empty state.
   */
  async getDocument(
    _scope: string,
    analysisId: string,
    _analysisClassId: string,
    _filter: object,
  ): Promise<object> {
    const session = this.session();
    try {
      const result = await session.run(
        `MATCH (a:Analysis {id: $analysisId})
         RETURN a.threatReportDoc AS doc`,
        { analysisId },
      );
      const raw = result.records[0]?.get('doc');
      if (!raw) {
        return { [REPORT_COMPONENT_KEY]: { generated: false } as SnapshotDoc };
      }
      let parsed: SnapshotDoc;
      try {
        parsed = JSON.parse(raw) as SnapshotDoc;
      } catch {
        this.logger.warn(
          `threat-report: snapshot document for Analysis '${analysisId}' failed to parse; returning empty state`,
        );
        parsed = { generated: false };
      }
      return { [REPORT_COMPONENT_KEY]: parsed };
    } finally {
      await session.close();
    }
  }
}

export default DethernetyThreatReportModule;
