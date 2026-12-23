import { ForbiddenException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GraphQLError } from 'graphql';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { GqlConfig } from '../../gql.config';
import { AuthorizationContext } from '../../interfaces/authorization.interface';
import { AuthorizationService } from '../../services/authorization.service';
import { authenticationRequired, authenticationRequiredError } from '../../services/schema.service';
import type { RiskSession } from './risk-register/store';

/** The server clock, in UTC ISO form. */
export const serverNow = (): string => new Date().toISOString();

/**
 * What every operation of a store-backed resolver service passes through: a verified user, the authorization check,
 * the user a write is stamped with, and a session of its own.
 */
export class ResolverGate<Resource extends string> {
  private readonly userRequired: boolean;

  constructor(
    private readonly neo4jDriver: any,
    private readonly configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
    private readonly logger: Logger,
    /** The coded GraphQL error of a refusal of the service's own; null for any other failure. */
    private readonly refusalOf: (error: unknown) => GraphQLError | null,
  ) {
    this.userRequired = authenticationRequired(this.configService.get<GqlConfig>('gql') ?? { enableNoauth: false });
  }

  /** A verified user first (see authenticationRequired), then the authorization check. */
  async authorize(
    auth: AuthorizationContext,
    operationType: 'query' | 'mutation',
    operationName: string,
    resourceType: Resource,
    resourceId: string | undefined,
  ): Promise<void> {
    if (this.userRequired && !auth.user) {
      this.logger.warn(`${operationName} called without authentication`);
      throw authenticationRequiredError();
    }
    const result = await this.authorizationService.checkAuthorization(auth, {
      operationType,
      operationName,
      resourceType,
      resourceId,
    });
    if (!result.allowed) throw new ForbiddenException(result.reason || `Not authorized to ${operationName}`);
  }

  /** A write is stamped with its user: refused without one (in development the auth guard supplies one). */
  async authorizeWrite(
    auth: AuthorizationContext,
    operationName: string,
    resourceType: Resource,
    resourceId: string | undefined,
  ): Promise<string> {
    await this.authorize(auth, 'mutation', operationName, resourceType, resourceId);
    const actor = (auth.user as { sub?: unknown } | undefined)?.sub;
    if (typeof actor !== 'string' || actor.length === 0) {
      this.logger.warn(`${operationName} called without a user to stamp`);
      throw authenticationRequiredError();
    }
    return actor;
  }

  /** Runs `work` on a fresh session, maps a refusal to its coded GraphQL error, and closes the session. */
  async withSession<T>(operationName: string, work: (session: RiskSession) => Promise<T>): Promise<T> {
    const session = this.neo4jDriver.session({ database: this.configService.get('database.name') });
    try {
      return await work(session);
    } catch (error) {
      const refusal = this.refusalOf(error);
      if (refusal) throw refusal;
      this.logger.error(`${operationName} failed`, { error: safeErrorMessage(error) });
      throw error;
    } finally {
      await session.close();
    }
  }
}
