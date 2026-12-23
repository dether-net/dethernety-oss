import { GraphQLError } from 'graphql';
import * as race from '../risk-register/errors';
import { ISSUE_ERROR_CODES, type IssueErrorCode } from './contract';

/**
 * A refusal of the issue service, with the stable code a client matches. The resolver turns it into a GraphQLError
 * carrying the code in `extensions.code`: in production only the code reaches the client.
 */
export class IssueError extends Error {
  constructor(
    readonly code: IssueErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'IssueError';
  }
}

export const inputInvalid = (message: string): IssueError => new IssueError(ISSUE_ERROR_CODES.inputInvalid, message);
export const classNotFound = (): IssueError => new IssueError(ISSUE_ERROR_CODES.classNotFound, 'the issue class does not exist');
export const targetNotFound = (): IssueError =>
  new IssueError(ISSUE_ERROR_CODES.targetNotFound, 'a link target does not exist, or an issue cannot be linked to it');
export const duplicateInvalid = (message: string): IssueError => new IssueError(ISSUE_ERROR_CODES.duplicateInvalid, message);

export function toGraphQLError(error: IssueError): GraphQLError {
  return new GraphQLError(error.message, { extensions: { code: error.code } });
}

/** Neo4j: a node this write depends on was deleted by a concurrent transaction. A refusal never is. */
export const isNodeGone = (e: unknown): boolean => !(e instanceof IssueError) && race.isNodeGone(e);

/** A lost race on either engine (see the risk register's isConflictError). A refusal never is one. */
export const isLostRace = (e: unknown): boolean => !(e instanceof IssueError) && race.isConflictError(e);
