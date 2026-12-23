import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthorizationService } from '../services/authorization.service';
import { AuthorizationContext } from '../interfaces/authorization.interface';
import { ResolverMap, ResolverService } from '../interfaces/resolver.interface';
import { ResolverGate, serverNow } from './shared/resolver-gate';
import { IssueError, toGraphQLError } from './shared/issues/errors';
import { IssueDetail, IssueList, IssueModelDeleteCount, IssueStore, LinkTarget } from './shared/issues/store';

type Args = Record<string, any>;

/**
 * The platform's issues: each with its links, which outlive what they point at, and its log. Reads and writes go only
 * through these fields, and every write is stamped with its user and the server's clock.
 *
 * A refusal carries a stable `extensions.code` (ISSUE_*), the only part of an error a production client receives.
 */
@Injectable()
export class IssueServiceResolverService implements ResolverService {
  private readonly logger = new Logger(IssueServiceResolverService.name);
  private readonly gate: ResolverGate<'Model' | 'Issue'>;
  private readonly store = new IssueStore();

  constructor(
    @Inject('NEO4J_DRIVER') neo4jDriver: any,
    configService: ConfigService,
    private readonly authorizationService: AuthorizationService,
  ) {
    this.gate = new ResolverGate(neo4jDriver, configService, authorizationService, this.logger, (error) =>
      error instanceof IssueError ? toGraphQLError(error) : null,
    );
  }

  getResolvers(): ResolverMap {
    const ctx = (context: any) => this.authorizationService.extractAuthContext(context);
    return {
      Query: {
        issueList: async (_parent, args, context) => this.issueList(args.modelId ?? null, ctx(context)),
        issueDetail: async (_parent, args, context) => this.issueDetail(args.id, ctx(context)),
        issueLinkTargets: async (_parent, args, context) => this.issueLinkTargets(args.ids, ctx(context)),
        issueModelDeleteCount: async (_parent, args, context) => this.issueModelDeleteCount(args.modelId, ctx(context)),
      },
      Mutation: {
        issueCreate: async (_parent, args, context) => this.issueCreate(args.input, ctx(context)),
        issueUpdate: async (_parent, args, context) => this.issueUpdate(args, ctx(context)),
        issueSetStatus: async (_parent, args, context) => this.issueSetStatus(args, ctx(context)),
        issueCloseAsDuplicates: async (_parent, args, context) => this.issueCloseAsDuplicates(args, ctx(context)),
        issueLink: async (_parent, args, context) => this.issueLink(args, ctx(context)),
        issueUnlink: async (_parent, args, context) => this.issueUnlink(args, ctx(context)),
        issueAddNote: async (_parent, args, context) => this.issueAddNote(args, ctx(context)),
        issueUpdateNote: async (_parent, args, context) => this.issueUpdateNote(args, ctx(context)),
        issueDeleteNote: async (_parent, args, context) => this.issueDeleteNote(args, ctx(context)),
        issueDelete: async (_parent, args, context) => this.issueDelete(args, ctx(context)),
      },
    };
  }

  async issueList(modelId: string | null, auth: AuthorizationContext): Promise<IssueList> {
    await this.gate.authorize(auth, 'query', 'issueList', modelId === null ? 'Issue' : 'Model', modelId ?? undefined);
    return this.gate.withSession('issueList', (s) => this.store.list(s, modelId));
  }

  async issueDetail(id: string, auth: AuthorizationContext): Promise<IssueDetail | null> {
    await this.gate.authorize(auth, 'query', 'issueDetail', 'Issue', id);
    return this.gate.withSession('issueDetail', (s) => this.store.detail(s, id));
  }

  async issueLinkTargets(ids: string[], auth: AuthorizationContext): Promise<LinkTarget[]> {
    await this.gate.authorize(auth, 'query', 'issueLinkTargets', 'Issue', undefined);
    return this.gate.withSession('issueLinkTargets', (s) => this.store.linkTargets(s, ids));
  }

  async issueModelDeleteCount(modelId: string, auth: AuthorizationContext): Promise<IssueModelDeleteCount> {
    await this.gate.authorize(auth, 'query', 'issueModelDeleteCount', 'Model', modelId);
    return this.gate.withSession('issueModelDeleteCount', (s) => this.store.modelDeleteCount(s, modelId));
  }

  async issueCreate(input: unknown, auth: AuthorizationContext): Promise<string> {
    const actor = await this.gate.authorizeWrite(auth, 'issueCreate', 'Issue', undefined);
    return this.gate.withSession('issueCreate', (s) => this.store.create(s, input, actor, serverNow));
  }

  async issueUpdate({ id, expectedRev, input }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueUpdate', 'Issue', id);
    return this.gate.withSession('issueUpdate', (s) => this.store.update(s, id, expectedRev, input, actor, serverNow));
  }

  async issueSetStatus({ id, expectedRev, status, closeReason, note }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueSetStatus', 'Issue', id);
    return this.gate.withSession('issueSetStatus', (s) =>
      this.store.setStatus(s, id, expectedRev, { status, closeReason, note }, actor, serverNow),
    );
  }

  async issueCloseAsDuplicates({ survivorId, duplicates }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueCloseAsDuplicates', 'Issue', survivorId);
    return this.gate.withSession('issueCloseAsDuplicates', (s) =>
      this.store.closeAsDuplicates(s, survivorId, duplicates, actor, serverNow),
    );
  }

  async issueLink({ id, targetIds }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueLink', 'Issue', id);
    return this.gate.withSession('issueLink', (s) => this.store.link(s, id, targetIds, actor, serverNow));
  }

  async issueUnlink({ id, linkId }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueUnlink', 'Issue', id);
    return this.gate.withSession('issueUnlink', (s) => this.store.unlink(s, id, linkId, actor, serverNow));
  }

  async issueAddNote({ id, text }: Args, auth: AuthorizationContext): Promise<string | null> {
    const actor = await this.gate.authorizeWrite(auth, 'issueAddNote', 'Issue', id);
    return this.gate.withSession('issueAddNote', (s) => this.store.addNote(s, id, text, actor, serverNow));
  }

  async issueUpdateNote({ id, entryId, text }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueUpdateNote', 'Issue', id);
    return this.gate.withSession('issueUpdateNote', (s) => this.store.updateNote(s, id, entryId, text, actor, serverNow));
  }

  async issueDeleteNote({ id, entryId }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueDeleteNote', 'Issue', id);
    const deleted = await this.gate.withSession('issueDeleteNote', (s) => this.store.deleteNote(s, id, entryId, actor, serverNow));
    // The issue's own log cannot keep this one.
    if (deleted) this.logger.log('Issue note deleted', { actor, issueId: id, entryId });
    return deleted;
  }

  async issueDelete({ id, expectedRev }: Args, auth: AuthorizationContext): Promise<boolean> {
    const actor = await this.gate.authorizeWrite(auth, 'issueDelete', 'Issue', id);
    const deleted = await this.gate.withSession('issueDelete', (s) => this.store.delete(s, id, expectedRev));
    // Its log went with it.
    if (deleted) this.logger.log('Issue deleted', { actor, issueId: id });
    return deleted;
  }
}
