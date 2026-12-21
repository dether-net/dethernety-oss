import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import neo4j from 'neo4j-driver';
import { SECRECY_PERIOD_FACT, SECRET_UNTIL_FACT, writeLockClause } from '@dethernety/dt-module';
import { AuthorizationService } from '../services/authorization.service';
import { AuthorizationContext } from '../interfaces/authorization.interface';
import { ResolverMap, ResolverService } from '../interfaces/resolver.interface';
import { GqlConfig } from '../gql.config';
import { authenticationRequired, authenticationRequiredError } from '../services/schema.service';
import { safeErrorMessage } from '../../common/utils/safe-error-message';
import { isId, MAX_ID_LENGTH } from './link-limits';
import { HELD_EVALUATION, type HeldEvaluationPort } from './held-evaluation.port';

export type ProtectionFactsErrorCode = 'INCONSISTENT_VALUE' | 'OUT_OF_RANGE' | 'NOT_FOUND' | 'INVALID_INPUT';

export interface ProtectionFactsResult {
  success: boolean;
  errorCode: ProtectionFactsErrorCode | null;
  errorMessage: string | null;
}

/** The models a data item belongs to, as one list: one row whatever the item's state. */
export const DATA_ITEM_MODELS = `
MATCH (d:Data {id: $id})
MATCH (m:Model)-[:CONTAINS]->(d)
RETURN collect(DISTINCT m.id) AS modelIds`;

/**
 * The item, locked only while it still belongs to exactly the model the lookup found: the whole predicate of the lookup
 * is checked again here.
 */
export const LOCK_DATA_ITEM = `
MATCH (d:Data {id: $id})
MATCH (m:Model)-[:CONTAINS]->(d)
WITH d, collect(DISTINCT m.id) AS modelIds
WHERE modelIds = [$modelId]
${writeLockClause('d')}
RETURN d.id AS id`;

/** The item's facts, read in a statement of their own after the lock, so they are the committed values. */
export const READ_DATA_ITEM_FACTS = `
MATCH (d:Data {id: $id})
RETURN d.secrecyPeriod AS period, d.secretUntil AS until`;

/** `$set` holds only the keys the request names and the other field a value clears, a null removing its property. */
export const WRITE_DATA_ITEM_FACTS = `
MATCH (d:Data {id: $id})
SET d += $set
RETURN d.id AS id`;

const PERIODS: ReadonlySet<unknown> = new Set(SECRECY_PERIOD_FACT.values.map((v) => v.value));

/** A stored integer as a number; null for none. */
const storedYear = (value: unknown): number | null => (neo4j.isInt(value) ? neo4j.integer.toNumber(value) : typeof value === 'number' ? value : null);

const succeeded = (): ProtectionFactsResult => ({ success: true, errorCode: null, errorMessage: null });

const failed = (errorCode: ProtectionFactsErrorCode, errorMessage: string): ProtectionFactsResult => ({
  success: false,
  errorCode,
  errorMessage,
});

/** The item's one model, or the answer for an item in none or in several. */
type ModelLookup = { modelId: string } | { result: ProtectionFactsResult };

/**
 * Writes the platform's protection facts, a data item's secrecy: checked, written in one transaction under the item's one
 * model, and followed, after the commit, by a reconcile of the model's held-data findings. The fields are locked against
 * the generated mutations, so this is their only writer.
 */
@Injectable()
export class ProtectionFactsService implements ResolverService {
  private readonly logger = new Logger(ProtectionFactsService.name);
  private readonly userRequired: boolean;

  constructor(
    @Inject('NEO4J_DRIVER') private readonly neo4jDriver: any,
    private readonly configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
    @Inject(HELD_EVALUATION) private readonly heldEvaluation: HeldEvaluationPort,
  ) {
    this.userRequired = authenticationRequired(this.configService.get<GqlConfig>('gql') ?? { enableNoauth: false });
  }

  getResolvers(): ResolverMap {
    return {
      Mutation: {
        setDataProtectionFacts: async (_parent, args, context) =>
          this.setDataProtectionFacts(args ?? {}, this.authorizationService.extractAuthContext(context)),
      },
    };
  }

  /**
   * A data item's secrecy, as a period or as the last year. An argument left out stays as it is, null clears it, and a
   * value sets it and clears the other; both at once is inconsistent. Then the item's model is reconciled.
   */
  async setDataProtectionFacts(args: Record<string, unknown>, authContext: AuthorizationContext): Promise<ProtectionFactsResult> {
    const id = args.dataItemId;
    if (!isId(id)) return failed('INVALID_INPUT', `The data item id must be 1 to ${MAX_ID_LENGTH} characters`);
    this.requireUser(authContext, 'setDataProtectionFacts');
    const lookup = await this.lookUp(id, authContext, 'setDataProtectionFacts');
    if ('result' in lookup) return lookup.result;

    const hasPeriod = Object.hasOwn(args, 'secrecyPeriod');
    const hasYear = Object.hasOwn(args, 'secretUntil');
    const period = hasPeriod ? args.secrecyPeriod : undefined;
    const year = hasYear ? args.secretUntil : undefined;
    if (period != null && !PERIODS.has(period)) return failed('INVALID_INPUT', 'The secrecy period is not one of the platform values');
    if (year != null) {
      if (typeof year !== 'number' || !Number.isInteger(year)) return failed('INVALID_INPUT', 'The year must be a whole number');
      if (year < SECRET_UNTIL_FACT.minimum || year > SECRET_UNTIL_FACT.maximum) {
        return failed('OUT_OF_RANGE', `The year must be from ${SECRET_UNTIL_FACT.minimum} to ${SECRET_UNTIL_FACT.maximum}`);
      }
    }
    if (period != null && year != null) {
      return failed('INCONSISTENT_VALUE', 'A data item records a period or a year, not both');
    }

    const set: Record<string, unknown> = {};
    if (hasPeriod) {
      set.secrecyPeriod = period ?? null;
      if (period != null) set.secretUntil = null;
    }
    if (hasYear) {
      set.secretUntil = year == null ? null : (year as number);
      if (year != null) set.secrecyPeriod = null;
    }
    if (Object.keys(set).length === 0) return succeeded();

    const outcome = await this.write('setDataProtectionFacts', async (tx: any): Promise<'gone' | 'same' | 'changed'> => {
      if ((await tx.run(LOCK_DATA_ITEM, { id, modelId: lookup.modelId })).records.length === 0) return 'gone';
      const read = (await tx.run(READ_DATA_ITEM_FACTS, { id })).records[0];
      const now: Record<string, unknown> = { secrecyPeriod: read?.get('period') ?? null, secretUntil: storedYear(read?.get('until')) };
      if (Object.entries(set).every(([key, value]) => now[key] === value)) return 'same';
      // The year goes to the database as an integer, as the generated paths write it.
      const written = typeof set.secretUntil === 'number' ? { ...set, secretUntil: neo4j.int(set.secretUntil) } : set;
      await tx.run(WRITE_DATA_ITEM_FACTS, { id, set: written });
      return 'changed';
    });
    if (outcome === 'gone') return failed('NOT_FOUND', 'The data item is no longer in that one model');
    if (outcome === 'changed') await this.reconcile(lookup.modelId);
    return succeeded();
  }

  /**
   * The item's one model, authorized. None answers NOT_FOUND. Every model found is authorized before anything else is
   * answered, so an item in several models answers INVALID_INPUT only to a caller allowed every one of them, and a denial
   * looks the same whatever the item's models.
   */
  private async lookUp(id: string, authContext: AuthorizationContext, operationName: string): Promise<ModelLookup> {
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    let modelIds: string[];
    try {
      const result = await session.executeRead((tx: any) => tx.run(DATA_ITEM_MODELS, { id }));
      modelIds = ((result.records[0]?.get('modelIds') ?? []) as unknown[]).map(String);
    } finally {
      await session.close();
    }
    if (modelIds.length === 0) return { result: failed('NOT_FOUND', 'No data item with that id is in a model') };
    for (const modelId of modelIds) await this.authorize(authContext, operationName, modelId);
    if (modelIds.length > 1) return { result: failed('INVALID_INPUT', 'The data item is in more than one model') };
    return { modelId: modelIds[0] };
  }

  /** One write transaction; a database failure is logged without its values and thrown. */
  private async write<T>(operationName: string, work: (tx: any) => Promise<T>): Promise<T> {
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    try {
      return await session.executeWrite(work);
    } catch (error) {
      this.logger.error(`Failed to ${operationName}`, { error: safeErrorMessage(error) });
      throw error;
    } finally {
      await session.close();
    }
  }

  /**
   * After the commit: a failure leaves the write as it is, and is logged by the error's name and the model id only; a
   * later reconcile repairs what was missed.
   */
  private async reconcile(modelId: string): Promise<void> {
    try {
      await this.heldEvaluation.reconcileModel(modelId);
    } catch (error) {
      this.logger.warn('Held-data findings not re-evaluated after setDataProtectionFacts; a reconcile repairs them', {
        modelId,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  /** A verified user, where the deployment requires one (see authenticationRequired). */
  private requireUser(authContext: AuthorizationContext, operationName: string): void {
    if (this.userRequired && !authContext.user) {
      this.logger.warn(`${operationName} called without authentication`);
      throw authenticationRequiredError();
    }
  }

  /** The authorization check for the item's model, as the link-value operations make it. */
  private async authorize(authContext: AuthorizationContext, operationName: string, modelId: string): Promise<void> {
    const result = await this.authorizationService.checkAuthorization(authContext, {
      operationType: 'mutation',
      operationName,
      resourceType: 'Model',
      resourceId: modelId,
    });
    if (!result.allowed) throw new ForbiddenException(result.reason || `Not authorized to ${operationName}`);
  }
}
