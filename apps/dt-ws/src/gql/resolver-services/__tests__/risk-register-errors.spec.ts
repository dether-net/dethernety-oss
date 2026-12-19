import { GraphQLError, locatedError } from 'graphql';
import { RISK_ERROR_CODES } from '@dethernety/dt-module';
import { maskedErrorCode } from '../../utils/masked-error-code';
import { RiskRegisterError, isConflictError, isNodeGone, toGraphQLError } from '../shared/risk-register/errors';

describe('isConflictError: the Memgraph conflict wording', () => {
  it('recognizes the three Memgraph conflict shapes, on message or code, case-insensitively', () => {
    expect(isConflictError(new Error('Cannot resolve conflicting transactions.'))).toBe(true);
    expect(isConflictError(new Error('SERIALIZATION error: transaction aborted'))).toBe(true);
    expect(isConflictError({ code: 'Memgraph.TransientError.MemgraphError.MemgraphError', message: 'conflicting transactions' })).toBe(true);
  });

  it('anything else propagates', () => {
    expect(isConflictError(new Error('riskRegisterUpdate: unknown input key(s): foo'))).toBe(false);
    expect(isConflictError(new Error('socket hang up'))).toBe(false);
    expect(isConflictError(null)).toBe(false);
    expect(isConflictError(undefined)).toBe(false);
  });

  it('a register refusal is never a conflict, whatever its message says', () => {
    const refusal = new RiskRegisterError(RISK_ERROR_CODES.evidenceRefused, 'riskRegisterLink: a conflict in the evidence');
    expect(isConflictError(refusal)).toBe(false);
    expect(isNodeGone(refusal)).toBe(false);
  });
});

describe('isConflictError: the Neo4j lost-race codes', () => {
  it.each([
    ['Neo.TransientError.Transaction.DeadlockDetected'],
    ['Neo.TransientError.Transaction.LockAcquisitionTimeout'],
    ['Neo.ClientError.Statement.EntityNotFound'],
  ])('maps %s', (code) => {
    expect(isConflictError({ code, message: 'lock wait ended' })).toBe(true);
  });

  it.each([
    ['Neo.TransientError.General.DatabaseUnavailable', "Database 'neo4j' is unavailable."],
    ['Neo.TransientError.General.MemoryPoolOutOfMemoryError', 'The allocation of an extra 2.0 MiB would use more than the limit'],
    ['Neo.TransientError.Transaction.MaximumTransactionLimitReached', 'Unable to start new transaction since limit of concurrently executed transactions is reached'],
    ['Neo.ClientError.Schema.ConstraintValidationFailed', 'Node(12) already exists with label `AnalyzedRisk`'],
  ])('does not map %s', (code, message) => {
    expect(isConflictError({ code, message })).toBe(false);
  });

  it('isNodeGone is EntityNotFound only', () => {
    expect(isNodeGone({ code: 'Neo.ClientError.Statement.EntityNotFound' })).toBe(true);
    expect(isNodeGone({ code: 'Neo.TransientError.Transaction.DeadlockDetected' })).toBe(false);
  });
});

describe('a register refusal on the wire', () => {
  it.each(Object.values(RISK_ERROR_CODES))('%s survives the production mask, through a located error', (code) => {
    const graphqlError = toGraphQLError(new RiskRegisterError(code, 'riskRegisterLink: the message'));
    expect(graphqlError).toBeInstanceOf(GraphQLError);
    expect(graphqlError.extensions.code).toBe(code);
    expect(graphqlError.message).toBe('riskRegisterLink: the message');
    const located = locatedError(graphqlError, undefined, ['riskRegisterLink']);
    expect(maskedErrorCode(located)).toBe(code);
    // The located error is what the client receives: the code and the message ride on it, at the field's path.
    expect(located.extensions.code).toBe(code);
    expect(located.message).toBe('riskRegisterLink: the message');
    expect(located.path).toEqual(['riskRegisterLink']);
  });
});
