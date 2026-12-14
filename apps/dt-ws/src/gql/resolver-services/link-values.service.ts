import { BadRequestException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import neo4j from 'neo4j-driver';
import {
  aggregateLinkEdges,
  codePoints,
  CONTRIBUTED_KEY_PATTERN,
  LinkValue,
  normalizeLinkText,
  recordedAtKey,
  writeLockClause,
} from '@dethernety/dt-module';
import { AuthorizationService } from '../services/authorization.service';
import { AuthorizationContext } from '../interfaces/authorization.interface';
import { ResolverMap, ResolverService } from '../interfaces/resolver.interface';
import { GqlConfig } from '../gql.config';
import { authenticationRequired, authenticationRequiredError } from '../services/schema.service';
import { ModuleRegistryService } from '../module-management-services/module-registry.service';
import type { LinkFieldContribution } from '../module-management-services/attribute-contributions';
import { safeErrorMessage } from '../../common/utils/safe-error-message';
import { maskedKey } from '../../common/utils/display-text';

import { MAX_ID_LENGTH, MAX_KEYS_PER_LINK, MAX_LINKS } from './link-limits';

export { MAX_ID_LENGTH, MAX_KEYS_PER_LINK, MAX_LINKS };

export type LinkValueRefusalCode =
  | 'TOO_MANY'
  | 'INVALID_INPUT'
  | 'DUPLICATE_PAIR'
  | 'BAD_KEY'
  | 'UNREGISTERED_KEY'
  | 'INVALID_VALUE'
  | 'NOT_IN_MODEL'
  | 'NO_LINK'
  | 'NOT_A_HOLDER';

/** One problem with a request. `index` is the link's place in the request, or -1 for the request as a whole. */
export interface LinkValueRefusal {
  index: number;
  code: LinkValueRefusalCode;
  /** The keys concerned, masked and cut as in a log line; never a value. */
  keys: string[];
}

export interface SetLinkValuesResult {
  success: boolean;
  /** How many links were written. */
  written: number;
  refusals: LinkValueRefusal[];
  errorCode: string | null;
  errorMessage: string | null;
}

/** A link of a request that passed every check made before the transaction. */
export interface CheckedLink {
  index: number;
  holderId: string;
  dataItemId: string;
  /** Declared keys: the normalised value to set, or null to clear. */
  values: Record<string, unknown>;
  /** Keys no loaded module declares, given as null: cleared where the link stores them, refused where it does not. */
  clearIfStored: string[];
}

/** What the read found for one link. */
export interface LinkEdgeRow {
  i: number;
  /** Whether the model contains the item. */
  itemInModel: boolean;
  /** Whether the holder sits in the model's tree: under the boundary the model contains, at any depth, or that boundary. */
  holderInModel: boolean;
  /** Every edge from the holder to the item: whether its holder is a component or a boundary, and its properties. */
  edges: { holder: boolean; props: Record<string, unknown> }[];
}

/** The keys to set on every edge of one link, and how many edges the read saw. */
export interface PlannedWrite {
  i: number;
  holderId: string;
  dataItemId: string;
  set: Record<string, unknown>;
  edges: number;
}

/**
 * Locks the holders the request names that hold a link to an item of this model, in id order, before the read the
 * write depends on. On Neo4j a second writer waits here and then reads what the first committed; on Memgraph it
 * conflicts, and the managed transaction retries it. A holder this does not lock is refused by the read.
 */
export const LOCK_LINK_HOLDERS = `
UNWIND $holderIds AS hid
OPTIONAL MATCH (c:Component {id: hid})
OPTIONAL MATCH (b:SecurityBoundary {id: hid})
WITH hid, coalesce(c, b) AS h
WHERE h IS NOT NULL
MATCH (h)-[:HANDLES]->(:Data)<-[:CONTAINS]-(:Model {id: $modelId})
WITH DISTINCT hid, h
ORDER BY hid
${writeLockClause('h')}
RETURN hid`;

/**
 * Every link's edges, anchored at the model's item, and whether its holder sits in the model's tree. The holder is
 * found by its id under each holder label and walked up to a boundary the model contains; the answer is one flag per
 * link, taken before the edges are expanded, so a holder reached by two paths never doubles them. A link with no edge
 * collects nothing, so its edges are an empty list (collect drops nulls), never a list holding an empty map.
 */
export const READ_LINK_EDGES = `
UNWIND $links AS link
OPTIONAL MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data {id: link.dataItemId})
OPTIONAL MATCH (c:Component {id: link.holderId})
OPTIONAL MATCH (b:SecurityBoundary {id: link.holderId})
WITH link.i AS i, link.holderId AS hid, d, coalesce(c, b) AS mh
OPTIONAL MATCH p = (mh)-[:BELONGS_TO*0..]->(:SecurityBoundary)<-[:CONTAINS]-(:Model {id: $modelId})
WITH i, hid, d, count(p) > 0 AS holderInModel
OPTIONAL MATCH (h)-[r:HANDLES]->(d)
  WHERE h.id = hid
WITH i, d, holderInModel,
     collect(CASE WHEN r IS NULL THEN null
                  ELSE { holder: (h:Component OR h:SecurityBoundary), props: properties(r) } END) AS edges
RETURN i, d IS NOT NULL AS itemInModel, holderInModel, edges`;

/** The same keys on every edge of each changed link, and how many edges were written. */
export const WRITE_LINK_VALUES = `
UNWIND $writes AS w
MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data {id: w.dataItemId})
MATCH (h)-[r:HANDLES]->(d)
  WHERE h.id = w.holderId AND (h:Component OR h:SecurityBoundary)
SET r += w.set
WITH w.i AS i, count(r) AS edges
RETURN i, edges`;

/**
 * Every holder link of the model, each with its edges' properties; `$holderId` null for every holder. A holder counts
 * only when it sits in the model's tree (walked up to a boundary the model contains), each holder once, so a holder of
 * another model linked to this model's item is left out and no edge is read twice.
 */
export const READ_LINK_VALUES = `
MATCH (:Model {id: $modelId})-[:CONTAINS]->(:Data)<-[:HANDLES]-(h)
WHERE (h:Component OR h:SecurityBoundary) AND ($holderId IS NULL OR h.id = $holderId)
WITH DISTINCT h
OPTIONAL MATCH p = (h)-[:BELONGS_TO*0..]->(:SecurityBoundary)<-[:CONTAINS]-(:Model {id: $modelId})
WITH h, count(p) AS paths WHERE paths > 0
MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data)<-[r:HANDLES]-(h)
WITH h.id AS holderId, d.id AS dataItemId, collect(properties(r)) AS edges
RETURN holderId, dataItemId, edges`;

/**
 * Every class binding of the model's data items, one row per binding: its properties, and whether a module still holds
 * the class. A class two modules hold is one row, and an item with no class has none.
 */
export const READ_LINK_ITEM_FIELDS = `
MATCH (:Model {id: $modelId})-[:CONTAINS]->(d:Data)-[r:IS_INSTANCE_OF]->(t)
OPTIONAL MATCH (t)<-[:HAS_CLASS]-(mod:Module)
WITH d, r, t, count(mod) AS mods
RETURN d.id AS dataItemId, t.id AS classId, properties(r) AS props, mods > 0 AS live
ORDER BY dataItemId, classId`;

/** A field the holding views show for a data item. */
export interface LinkItemField {
  key: string;
  schema: object;
  /** The category label of the contribution that declares it. */
  label: string;
}

/** A classified data item's holding fields: the declared values it holds, and whether the views may write them. */
export interface LinkItemValues {
  dataItemId: string;
  classId: string;
  values: Record<string, unknown>;
  /** False for an item bound to two classes, or to a class no module holds any more. */
  writable: boolean;
}

export interface LinkItemFieldValues {
  fields: LinkItemField[];
  items: LinkItemValues[];
}

/** Thrown inside the write transaction when the write does not match what it read, so the whole write rolls back. */
class LinkWriteMismatch extends Error {}

const hasOwn = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A plain object: its prototype is Object's, or none, as a GraphQL JSON literal's is. */
const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

/** A driver integer as a number when it fits; any other value as it is. */
export const plainValue = (value: unknown): unknown =>
  neo4j.isInt(value) && value.inSafeRange() ? value.toNumber() : value;

const plainProps = (props: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(props).map(([key, value]) => [key, plainValue(value)]));

/** Whether an edge holds a value for the key. */
const holds = (props: Record<string, unknown>, key: string): boolean =>
  hasOwn(props, key) && props[key] !== undefined && props[key] !== null;

/** Whether some edge of the link holds a value for the key. */
const storedOnSome = (row: LinkEdgeRow, key: string): boolean => row.edges.some((edge) => holds(edge.props, key));

/** A string that is empty once normalised and trimmed: nobody can see it, so it is taken as a clear of its key. */
const isEmptiedText = (value: unknown): boolean => typeof value === 'string' && normalizeLinkText(value).trim() === '';

type LinkFieldKind = 'enum' | 'string' | 'number' | 'integer' | 'boolean';

/**
 * A declared field's kind, read as the registry reads it: `oneOf` first, so a string with `oneOf` is an enum. Unlike
 * the registry, `integer` stays its own kind. Null when it cannot be told.
 */
function kindOf(schema: Readonly<Record<string, unknown>>): LinkFieldKind | null {
  if (hasOwn(schema, 'oneOf')) return schema.type === 'string' && Array.isArray(schema.oneOf) ? 'enum' : null;
  const type = schema.type;
  return type === 'string' || type === 'number' || type === 'integer' || type === 'boolean' ? type : null;
}

/** Whether a normalised value fits its declared field. */
function fits(schema: Readonly<Record<string, unknown>>, value: unknown): boolean {
  const kind = kindOf(schema);
  switch (kind) {
    case 'enum':
      return (
        typeof value === 'string' &&
        (schema.oneOf as unknown[]).some((option) => isRecord(option) && option.const === value)
      );
    case 'string':
      return typeof value === 'string' && (typeof schema.maxLength !== 'number' || codePoints(value) <= schema.maxLength);
    case 'number':
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (kind === 'number' || Number.isInteger(value)) &&
        (typeof schema.minimum !== 'number' || value >= schema.minimum) &&
        (typeof schema.maximum !== 'number' || value <= schema.maximum)
      );
    case 'boolean':
      return typeof value === 'boolean';
    default:
      return false;
  }
}

/** The fields the loaded link contributions declare, by key. A Map, so no key is ever found on a prototype. */
export function declaredLinkFields(
  contributions: readonly LinkFieldContribution[],
): Map<string, Readonly<Record<string, unknown>>> {
  const fields = new Map<string, Readonly<Record<string, unknown>>>();
  for (const { contribution } of contributions) {
    for (const [key, schema] of Object.entries(contribution.properties)) {
      if (isRecord(schema)) fields.set(key, schema);
    }
  }
  return fields;
}

/** Collects refusals per link and code, keys in the order found, codes in the order first seen. */
class Refusals {
  private readonly list: LinkValueRefusal[] = [];

  add(index: number, code: LinkValueRefusalCode, key?: string): void {
    let refusal = this.list.find((r) => r.index === index && r.code === code);
    if (refusal === undefined) {
      refusal = { index, code, keys: [] };
      this.list.push(refusal);
    }
    if (key !== undefined) refusal.keys.push(maskedKey(key));
  }

  all(): LinkValueRefusal[] {
    return [...this.list].sort((a, b) => a.index - b.index);
  }
}

/**
 * Checks a request before any transaction: its size, its ids, a pair given twice, each key's shape before any lookup,
 * that a value is set only on a declared key, and each value against its field after normalisation. A string that is
 * empty once normalised and trimmed is a null. A null for an undeclared key of the right shape is held for the
 * transaction to decide. Every problem of every link is listed.
 */
export function checkLinkValues(
  links: unknown,
  declared: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
): { refusals: LinkValueRefusal[]; links: CheckedLink[] } {
  if (!Array.isArray(links)) return { refusals: [{ index: -1, code: 'INVALID_INPUT', keys: [] }], links: [] };
  if (links.length > MAX_LINKS) return { refusals: [{ index: -1, code: 'TOO_MANY', keys: [] }], links: [] };

  const refusals = new Refusals();
  const checked: CheckedLink[] = [];
  const firstOfPair = new Map<string, number>();

  links.forEach((input: unknown, index) => {
    if (!isRecord(input) || !isId(input.holderId) || !isId(input.dataItemId) || !isPlainObject(input.values)) {
      refusals.add(index, 'INVALID_INPUT');
      return;
    }
    const pair = JSON.stringify([input.holderId, input.dataItemId]);
    const first = firstOfPair.get(pair);
    if (first === undefined) firstOfPair.set(pair, index);
    else {
      refusals.add(first, 'DUPLICATE_PAIR');
      refusals.add(index, 'DUPLICATE_PAIR');
    }

    const entries = Object.entries(input.values);
    if (entries.length > MAX_KEYS_PER_LINK) {
      refusals.add(index, 'TOO_MANY');
      return;
    }
    const link: CheckedLink = {
      index,
      holderId: input.holderId,
      dataItemId: input.dataItemId,
      values: {},
      clearIfStored: [],
    };
    for (const [key, raw] of entries) {
      // The shape first: a key of any other shape is never looked up.
      if (!CONTRIBUTED_KEY_PATTERN.test(key)) {
        refusals.add(index, 'BAD_KEY', key);
        continue;
      }
      const field = declared.get(key);
      if (raw === null || isEmptiedText(raw)) {
        if (field === undefined) link.clearIfStored.push(key);
        else link.values[key] = null;
        continue;
      }
      if (field === undefined) {
        refusals.add(index, 'UNREGISTERED_KEY', key);
        continue;
      }
      const value = typeof raw === 'string' ? normalizeLinkText(raw) : raw;
      if (!fits(field, value)) {
        refusals.add(index, 'INVALID_VALUE', key);
        continue;
      }
      link.values[key] = value;
    }
    checked.push(link);
  });

  const all = refusals.all();
  return all.length > 0 ? { refusals: all, links: [] } : { refusals: [], links: checked };
}

/**
 * The write, from what the read found in this attempt. A link is refused when its item is not in the model, it has no
 * edge, an edge is not a holder link, its holder is not in the model's tree (with the item's code, so a client drops
 * that link and sends the rest), or a null names an undeclared key no edge holds. Otherwise a value is written
 * when any edge holds something else, so a conflicted key is written to every edge; a null, only when some edge holds
 * the key. A written key's recorded time is set to `now`, or cleared with it. A link with nothing to write is left out.
 */
export function planLinkWrites(
  links: readonly CheckedLink[],
  rows: readonly LinkEdgeRow[],
  now: string,
): { refusals: LinkValueRefusal[]; writes: PlannedWrite[] } {
  const byIndex = new Map(rows.map((row) => [row.i, row]));
  const refusals = new Refusals();
  for (const link of links) {
    const row = byIndex.get(link.index);
    if (row === undefined) throw new LinkWriteMismatch(`the read returned no row for link ${link.index}`);
    if (!row.itemInModel) refusals.add(link.index, 'NOT_IN_MODEL');
    else if (row.edges.length === 0) refusals.add(link.index, 'NO_LINK');
    else if (row.edges.some((edge) => !edge.holder)) refusals.add(link.index, 'NOT_A_HOLDER');
    else if (!row.holderInModel) refusals.add(link.index, 'NOT_IN_MODEL');
    else {
      for (const key of link.clearIfStored) {
        if (!storedOnSome(row, key)) refusals.add(link.index, 'UNREGISTERED_KEY', key);
      }
    }
  }
  const all = refusals.all();
  if (all.length > 0) return { refusals: all, writes: [] };

  const writes: PlannedWrite[] = [];
  for (const link of links) {
    const row = byIndex.get(link.index) as LinkEdgeRow;
    const set: Record<string, unknown> = {};
    const requested: [string, unknown][] = [
      ...Object.entries(link.values),
      ...link.clearIfStored.map((key): [string, unknown] => [key, null]),
    ];
    for (const [key, value] of requested) {
      const changed =
        value === null
          ? storedOnSome(row, key)
          : row.edges.some((edge) => plainValue(edge.props[key]) !== value);
      if (!changed) continue;
      set[key] = value;
      set[recordedAtKey(key)] = value === null ? null : now;
    }
    if (Object.keys(set).length > 0) {
      writes.push({ i: link.index, holderId: link.holderId, dataItemId: link.dataItemId, set, edges: row.edges.length });
    }
  }
  return { refusals: [], writes };
}

const succeeded = (written: number): SetLinkValuesResult => ({
  success: true,
  written,
  refusals: [],
  errorCode: null,
  errorMessage: null,
});

const refused = (refusals: LinkValueRefusal[]): SetLinkValuesResult => ({
  success: false,
  written: 0,
  refusals,
  errorCode: null,
  errorMessage: null,
});

const failed = (errorCode: string, errorMessage: string): SetLinkValuesResult => ({
  success: false,
  written: 0,
  refusals: [],
  errorCode,
  errorMessage,
});

/**
 * Reads and writes the values on a model's holder links. A holder link is the link between a holder (a component or a
 * boundary) and a data item: the `HANDLES` edge, which may be more than one edge for one pair. Each value is an edge
 * property named by a module's link contribution, with its recorded time beside it. They are read and written only
 * here: the edge has no properties in the GraphQL schema, so no generated query, filter or connect reaches them.
 */
@Injectable()
export class LinkValuesService implements ResolverService {
  private readonly logger = new Logger(LinkValuesService.name);
  private readonly userRequired: boolean;

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: any,
    private readonly configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
    private readonly moduleRegistry: ModuleRegistryService,
  ) {
    this.userRequired = authenticationRequired(this.configService.get<GqlConfig>('gql') ?? { enableNoauth: false });
  }

  getResolvers(): ResolverMap {
    return {
      Query: {
        linkValues: async (_parent, args, context) =>
          this.linkValues(args.modelId, args.holderId, this.authorizationService.extractAuthContext(context)),
        linkItemFieldValues: async (_parent, args, context) =>
          this.linkItemFieldValues(args.modelId, this.authorizationService.extractAuthContext(context)),
      },
      Mutation: {
        setLinkValues: async (_parent, args, context) =>
          this.setLinkValues(args.modelId, args.links, this.authorizationService.extractAuthContext(context)),
      },
    };
  }

  /** Every holder link of the model, or of one holder, each read as one value per key. */
  async linkValues(
    modelId: string,
    holderId: string | null | undefined,
    authContext: AuthorizationContext,
  ): Promise<LinkValue[]> {
    const holder = holderId ?? null;
    if (!isId(modelId) || (holder !== null && !isId(holder))) {
      throw new BadRequestException(`The model id and the holder id must be 1 to ${MAX_ID_LENGTH} characters`);
    }
    await this.authorize(authContext, 'query', 'linkValues', modelId);
    const contributions = this.moduleRegistry.getLinkFieldContributions().map((field) => field.contribution);
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    try {
      const result = await session.executeRead((tx: any) => tx.run(READ_LINK_VALUES, { modelId, holderId: holder }));
      return result.records.map((record: any) => ({
        holderId: record.get('holderId'),
        dataItemId: record.get('dataItemId'),
        ...aggregateLinkEdges((record.get('edges') as Record<string, unknown>[]).map(plainProps), contributions),
      }));
    } finally {
      await session.close();
    }
  }

  /**
   * The data item fields the holding views show (from the loaded modules' holding fields), and each classified item's
   * declared values. Only declared keys leave the server, read from the binding's properties here, never named in the
   * statement. Nothing declared: an empty answer, with no session.
   */
  async linkItemFieldValues(modelId: string, authContext: AuthorizationContext): Promise<LinkItemFieldValues> {
    if (!isId(modelId)) throw new BadRequestException(`The model id must be 1 to ${MAX_ID_LENGTH} characters`);
    await this.authorize(authContext, 'query', 'linkItemFieldValues', modelId);
    const declared = this.moduleRegistry.getLinkItemFields();
    if (declared.length === 0) return { fields: [], items: [] };
    const keys = declared.map((field) => field.key);
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    try {
      const result = await session.executeRead((tx: any) => tx.run(READ_LINK_ITEM_FIELDS, { modelId }));
      const byItem = new Map<string, LinkItemValues>();
      for (const record of result.records) {
        const dataItemId = record.get('dataItemId') as string;
        const seen = byItem.get(dataItemId);
        if (seen) {
          // Bound twice: which binding a write would reach is not one answer, so the item is shown, not edited.
          seen.writable = false;
          continue;
        }
        const props = (record.get('props') ?? {}) as Record<string, unknown>;
        // Only a scalar the holding views can show: a string, a finite number or a boolean.
        const values = Object.fromEntries(
          keys
            .filter((key) => hasOwn(props, key))
            .map((key) => [key, plainValue(props[key])] as const)
            .filter(([, value]) => typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))),
        );
        byItem.set(dataItemId, { dataItemId, classId: record.get('classId') as string, values, writable: record.get('live') === true });
      }
      return { fields: declared.map(({ key, schema, label }) => ({ key, schema, label })), items: [...byItem.values()] };
    } finally {
      await session.close();
    }
  }

  /**
   * Sets or clears values on the model's holder links, all or nothing. Checked before any transaction; then, in one
   * write transaction: lock the holders, read every link's edges, plan, write. The transaction may run more than once,
   * so everything it returns is built from that attempt's reads; only the time is taken outside it.
   */
  async setLinkValues(modelId: string, links: unknown, authContext: AuthorizationContext): Promise<SetLinkValuesResult> {
    if (!isId(modelId)) return failed('INVALID_INPUT', `The model id must be 1 to ${MAX_ID_LENGTH} characters`);
    await this.authorize(authContext, 'mutation', 'setLinkValues', modelId);

    const checked = checkLinkValues(links, declaredLinkFields(this.moduleRegistry.getLinkFieldContributions()));
    if (checked.refusals.length > 0) return refused(checked.refusals);
    if (checked.links.length === 0) return succeeded(0);

    const now = new Date().toISOString();
    const holderIds = [...new Set(checked.links.map((link) => link.holderId))].sort();
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    try {
      return await session.executeWrite(async (tx: any): Promise<SetLinkValuesResult> => {
        await tx.run(LOCK_LINK_HOLDERS, { modelId, holderIds });
        const read = await tx.run(READ_LINK_EDGES, {
          modelId,
          links: checked.links.map(({ index, holderId, dataItemId }) => ({ i: index, holderId, dataItemId })),
        });
        const rows: LinkEdgeRow[] = read.records.map((record: any) => ({
          i: plainValue(record.get('i')) as number,
          itemInModel: record.get('itemInModel') === true,
          holderInModel: record.get('holderInModel') === true,
          edges: (record.get('edges') as { holder: unknown; props: Record<string, unknown> }[]).map((edge) => ({
            holder: edge.holder === true,
            props: edge.props,
          })),
        }));
        const plan = planLinkWrites(checked.links, rows, now);
        if (plan.refusals.length > 0) return refused(plan.refusals);
        if (plan.writes.length === 0) return succeeded(0);

        const written = await tx.run(WRITE_LINK_VALUES, {
          modelId,
          writes: plan.writes.map(({ i, holderId, dataItemId, set }) => ({ i, holderId, dataItemId, set })),
        });
        const edgesWritten = new Map(
          written.records.map((record: any) => [plainValue(record.get('i')), plainValue(record.get('edges'))]),
        );
        for (const write of plan.writes) {
          if (edgesWritten.get(write.i) !== write.edges) {
            throw new LinkWriteMismatch(`link ${write.i}: the write found other edges than the read`);
          }
        }
        return succeeded(plan.writes.length);
      });
    } catch (error) {
      if (error instanceof LinkWriteMismatch) {
        this.logger.warn('Link values not written: the links changed during the write', { modelId });
        return failed('WRITE_MISMATCH', 'The links changed while they were written, so nothing was written. Try again.');
      }
      this.logger.error('Failed to set link values', { modelId, error: safeErrorMessage(error) });
      throw error;
    } finally {
      await session.close();
    }
  }

  /** A verified user first (see authenticationRequired), then the authorization check for the model. */
  private async authorize(
    authContext: AuthorizationContext,
    operationType: 'query' | 'mutation',
    operationName: string,
    modelId: string,
  ): Promise<void> {
    if (this.userRequired && !authContext.user) {
      this.logger.warn(`${operationName} called without authentication`);
      throw authenticationRequiredError();
    }
    const result = await this.authorizationService.checkAuthorization(authContext, {
      operationType,
      operationName,
      resourceType: 'Model',
      resourceId: modelId,
    });
    if (!result.allowed) throw new ForbiddenException(result.reason || `Not authorized to ${operationName}`);
  }
}
