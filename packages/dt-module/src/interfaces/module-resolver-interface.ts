import { Logger } from '@nestjs/common';
import type { EngineInfo } from '../engine';
import type { LinkAttributeContribution } from '../link-fields';

/**
 * Context passed to a module's getResolvers() at startup.
 * Use this to construct resolver functions that close over shared resources.
 *
 * This is NOT a per-request context. Per-request data (auth token, user)
 * arrives in the standard resolver function signature: (parent, args, context, info).
 */
export interface ModuleResolverContext {
  /** Neo4j/Memgraph driver -- same driver the module received at construction time */
  driver: any;
  /** Logger scoped to the module */
  logger: Logger;
  /**
   * Database name for session creation. `undefined` means the server's
   * default database — the only value valid on every engine out of the box
   * (Memgraph rejects sessions naming a database it doesn't have). Pass it
   * through conditionally: `databaseName ? { database: databaseName } : {}`.
   */
  databaseName?: string;
  /**
   * The graph engine behind `driver`. Rejects when the engine cannot be
   * determined, so a module never builds DDL for a guessed dialect. Optional
   * because older platforms do not supply it: call `resolveEngine(context)`,
   * which probes the driver directly when this is absent.
   */
  getEngine?: () => Promise<EngineInfo>;
  /**
   * The link-field contributions the platform accepted from its loaded modules, each with its module's prefix, as the
   * platform serves them to clients (`linkFieldContributions`). Read-only and deeply frozen. Read it when it is needed,
   * not once: a module reload changes it. A module reads another module's link fields with it, through this package's
   * `aggregateLinkEdges` and `hiddenLinkKeys`. Optional because older platforms do not supply it.
   */
  linkFieldContributions?: () => readonly LinkFieldContributionEntry[];
}

/** One accepted link-field contribution: its module's prefix and the contribution, as the platform serves it. */
export interface LinkFieldContributionEntry {
  readonly prefix: string;
  readonly contribution: LinkAttributeContribution;
}

/**
 * Map of GraphQL type names to field resolver functions.
 *
 * Example:
 *   {
 *     Query: { myField: resolverFn },
 *     Mutation: { doThing: resolverFn },
 *     MyCustomType: { computedField: resolverFn }
 *   }
 */
export interface ResolverMap {
  [typeName: string]: {
    [fieldName: string]: ResolverFunction;
  };
}

/**
 * Standard GraphQL resolver function signature.
 * The context parameter is the per-request GraphQL context (token, driver, etc.).
 */
export interface ResolverFunction {
  (parent: any, args: any, context: any, info: any): any;
}
