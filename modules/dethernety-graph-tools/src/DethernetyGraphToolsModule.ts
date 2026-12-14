import { Logger } from '@nestjs/common';
import type { RouteGraphRead } from '@dethernety/dt-core/graph-read';
import { DTMetadata, DTModule, ModuleResolverContext, ResolverMap } from '@dethernety/dt-module';
import { parseArgs } from './args';
import { Deadline, MODEL_ID_MAX } from './bounds';
import { CONTRACT, MODULE_NAME, MODULE_VERSION, QueryName, refusal } from './contract';
import { Importer, Libs, makeLoader } from './load';
import { isTransactionTimeout, runQuery } from './run';

/** The caller's identity for the busy guard: the verified user's subject, or one shared key when auth is off. */
function callerKey(context: unknown): string {
  const sub = (context as { user?: { sub?: unknown } } | undefined)?.user?.sub;
  return typeof sub === 'string' && sub.length > 0 ? `user:${sub}` : 'anonymous';
}

const FIELDS: Record<string, QueryName> = { graphReach: 'reach', graphRoutes: 'routes', graphChokePoints: 'chokePoints' };

/**
 * Dethernety Graph Tools: three read-only graph queries over one threat model (reach, the k shortest routes and
 * choke points), each a GraphQL field that answers JSON in a String, or an in-band refusal. The contract is
 * docs/architecture/dethernety-graph-tools/query-contract.md; the engine and the model read are dt-core's.
 *
 * Read-only is this module's own discipline: the platform hands it the full driver. The read runs in a read session
 * and a read transaction, and the runner refuses any Cypher the shared read does not declare. The platform's resolver
 * timeout cancels nothing, so the work is bounded by the read caps, the engine's budget under a 25 s deadline, and the
 * measured answer size; each caller has at most one call in flight.
 *
 * The platform has no per-model authorization: any verified user can read any model through its own queries. This
 * module adds no access check of its own.
 */
class DethernetyGraphToolsModule implements DTModule {
  private databaseName: string | undefined;
  private readonly inFlight = new Set<string>();
  private readonly libs: () => Promise<Libs>;

  constructor(
    private readonly driver: any,
    private readonly log: Logger,
    importer?: Importer,
  ) {
    this.libs = makeLoader(importer);
  }

  /**
   * Fails when the platform's dt-core has no graph engine. The platform still lists the module, under its folder name
   * with its metadata unavailable; getSchemaExtension fails the same way, so the module adds no field.
   */
  async getMetadata(): Promise<DTMetadata> {
    await this.libs();
    return {
      name: MODULE_NAME,
      description: 'Read-only graph queries over one threat model: reach, the k shortest routes and choke points.',
      version: MODULE_VERSION,
      author: 'Dethernety',
    };
  }

  async getSchemaExtension(): Promise<string> {
    await this.libs();
    return /* GraphQL */ `
      extend type Query {
        """Which components can be reached from origins, as a JSON-encoded string. Read-only. See dethernety-graph-tools."""
        graphReach(modelId: ID!, args: String!): String
        """The k shortest routes from origins to targets, as a JSON-encoded string. Read-only. See dethernety-graph-tools."""
        graphRoutes(modelId: ID!, args: String!): String
        """The components every route to a target passes, as a JSON-encoded string. Read-only. See dethernety-graph-tools."""
        graphChokePoints(modelId: ID!, args: String!): String
        """The query contract and the module version, as a JSON-encoded string. Reads nothing."""
        graphToolsInfo: String
      }
    `;
  }

  getResolvers(context: ModuleResolverContext): ResolverMap {
    this.databaseName = context.databaseName;
    const Query: Record<string, unknown> = {
      graphToolsInfo: () => JSON.stringify({ contract: CONTRACT, moduleVersion: MODULE_VERSION }),
    };
    for (const [field, query] of Object.entries(FIELDS)) {
      Query[field] = (_parent: unknown, args: { modelId?: unknown; args?: unknown }, requestContext: unknown) =>
        this.answer(query, args?.modelId, args?.args, callerKey(requestContext));
    }
    return { Query } as ResolverMap;
  }

  /** One call's JSON answer. A refusal is an answer; only a fault throws, with a generic message. */
  async answer(query: QueryName, modelId: unknown, args: unknown, caller = 'anonymous', deadline = new Deadline()): Promise<string> {
    if (typeof modelId !== 'string' || modelId.length === 0 || modelId.length > MODEL_ID_MAX) return JSON.stringify(refusal('model_not_found'));
    const parsed = parseArgs(query, args);
    if (!parsed.ok) return JSON.stringify(refusal('bad_argument', parsed.detail));

    if (this.inFlight.has(caller)) return JSON.stringify(refusal('busy'));
    this.inFlight.add(caller);
    try {
      const started = Date.now();
      const libs = await this.libs();
      const out = await runQuery(libs, query, modelId, parsed.applied, () => this.read(libs, modelId, deadline), deadline);
      const text = typeof out === 'string' ? out : JSON.stringify(out);
      this.log.debug?.(`${MODULE_NAME}: ${query} answered in ${Date.now() - started} ms`);
      return text;
    } catch (err) {
      this.log.error(`${MODULE_NAME}: a ${query} call failed (${err instanceof Error ? err.name : typeof err})`);
      throw new Error('graph-tools: the query failed');
    } finally {
      this.inFlight.delete(caller);
    }
  }

  /** The shared model read, in one read transaction, running the shared read's declared Cypher only. */
  private async read(libs: Libs, modelId: string, deadline: Deadline): Promise<RouteGraphRead | null> {
    const declared: ReadonlySet<string> = new Set(Object.values(libs.read.GRAPH_READS));
    const session = this.driver.session({
      ...(this.databaseName ? { database: this.databaseName } : {}),
      defaultAccessMode: 'READ',
    });
    try {
      return await session.executeRead(
        (tx: any) =>
          libs.read.readRouteGraph(
            async (cypher, params) => {
              if (!declared.has(cypher)) throw new Error('graph-tools: refused a query the module does not declare');
              try {
                return (await tx.run(cypher, params)).records.map((r: any) => r.toObject());
              } catch (err) {
                // Memgraph reports its timeout as a transient error, which executeRead would retry past the deadline.
                if (isTransactionTimeout(err)) throw new libs.read.ReadDeadlineExceeded();
                throw err;
              }
            },
            modelId,
            { deadline: deadline.end, now: deadline.now },
          ),
        { timeout: Math.max(1, deadline.remaining()) },
      );
    } finally {
      try {
        await session.close();
      } catch (err) {
        this.log.error(`${MODULE_NAME}: closing the session failed (${err instanceof Error ? err.name : typeof err})`);
      }
    }
  }
}

export default DethernetyGraphToolsModule;
