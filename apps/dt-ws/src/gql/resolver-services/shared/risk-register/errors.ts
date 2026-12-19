import { GraphQLError } from 'graphql';
import { RISK_ERROR_CODES, type RiskErrorCode } from '@dethernety/dt-module';

/**
 * A refusal of the risk register, with the stable code a client matches. The resolver turns it into a GraphQLError
 * carrying the code in `extensions.code`: in production only the code reaches the client (`maskedErrorCode` keeps
 * it), in development the message too.
 */
export class RiskRegisterError extends Error {
  constructor(
    readonly code: RiskErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RiskRegisterError';
  }
}

export const inputInvalid = (message: string): RiskRegisterError =>
  new RiskRegisterError(RISK_ERROR_CODES.inputInvalid, message);

export function toGraphQLError(error: RiskRegisterError): GraphQLError {
  return new GraphQLError(error.message, { extensions: { code: error.code } });
}

/**
 * Neo4j codes that mean a lost race. Every guarded write locks its node first, so on Neo4j a concurrent writer waits,
 * and the wait ends in a deadlock or a lock timeout (only when one is configured), or, when the other writer deleted
 * the node, in EntityNotFound. Other transient errors (the database is unavailable, out of memory, a transaction
 * limit) are not a race and surface as errors.
 */
const ENTITY_NOT_FOUND = 'Neo.ClientError.Statement.EntityNotFound';
const NEO4J_LOST_RACE_CODES = new Set([
  'Neo.TransientError.Transaction.DeadlockDetected',
  'Neo.TransientError.Transaction.LockAcquisitionTimeout',
  ENTITY_NOT_FOUND,
]);

/**
 * Neo4j: a node this write depends on was deleted by a concurrent transaction (the risk or model it waited to lock,
 * or an evidence anchor between its MATCH and the MERGE). Inside `executeWrite` this is the one lost race the driver
 * does not retry (it is a client error; deadlocks and Memgraph conflicts are retried). The transaction rolls back,
 * and the answer is the same as a risk or model out of scope.
 */
export const isNodeGone = (e: unknown): boolean =>
  !(e instanceof RiskRegisterError) && (e as { code?: string })?.code === ENTITY_NOT_FOUND;

/**
 * A lost race. Memgraph runs snapshot isolation: a concurrent overlap on the same node throws a transient
 * serialization/conflict error. Neo4j makes the second writer wait for the first's lock, and only the codes above end
 * that wait in an error. To the caller either is the same outcome as a stale rev: someone else got there first,
 * reload. The Memgraph match is on its wording, so the unit spec pins it. A register refusal is never a conflict.
 */
export function isConflictError(e: unknown): boolean {
  if (e instanceof RiskRegisterError) return false;
  const code = (e as { code?: string })?.code ?? '';
  if (NEO4J_LOST_RACE_CODES.has(code)) return true;
  const s = `${code} ${(e as Error)?.message ?? ''}`.toLowerCase();
  return s.includes('conflict') || s.includes('serialization') || s.includes('cannot resolve conflicting transactions');
}
