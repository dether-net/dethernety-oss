import { Logger } from '@nestjs/common';
import { writeLockClause } from '@dethernety/dt-module';
import { ENUMERATE_MODEL_ANALYSES, LOCK_MODEL_FOR_DELETE, ModelResolverService } from '../model-resolver.service';
import {
  DELETE_ISSUES,
  DELETE_ISSUE_ENTRIES,
  DELETE_ISSUE_LINKS,
  LOCK_ISSUES,
  READ_ISSUES_IN_NO_OTHER_MODEL,
  READ_LIVE_TARGETS,
  READ_MODEL_ISSUES,
} from '../shared/issues/cypher';
import { DELETE_MODEL_RISKS } from '../shared/risk-register/cypher';

/**
 * Model delete, through a fake transaction: the enumeration runs first, every module hook gets its ids on the same
 * transaction, and the structural delete runs last. The enumeration's reach (which analyses are the model's) is pinned
 * on the query here and on a real graph in test/integration/delete-model.e2e-spec.ts.
 *
 * Pure in-process — no DB, no Nest TestingModule (mirrors analysis-resolver.lifecycle.spec.ts).
 */

const int = (n: number) => ({ toNumber: () => n });

function makeService(modules: Record<string, unknown>, issues: string[] = []) {
  const asked: string[] = [];
  const tx = {
    run: jest.fn(async (query: string) => {
      asked.push(query);
      if (query === ENUMERATE_MODEL_ANALYSES) {
        return { records: [{ get: () => ['an-model', 'an-exposure'] }] };
      }
      if (query === READ_MODEL_ISSUES || query === READ_ISSUES_IN_NO_OTHER_MODEL) {
        return { records: issues.map((id) => ({ get: (k: string) => (k === 'id' ? id : true) })) };
      }
      if (query === READ_LIVE_TARGETS) return { records: [] };
      if ([DELETE_ISSUE_ENTRIES, DELETE_ISSUE_LINKS, DELETE_ISSUES].includes(query)) {
        return { records: [{ get: (k: string) => (k === 'nodes' ? 1 : 3) }] };
      }
      return { records: [{ get: (k: string) => (k === 'nodesDeleted' ? int(10) : int(20)) }] };
    }),
  };
  const session = { executeWrite: jest.fn(async (work: (t: unknown) => unknown) => work(tx)), close: jest.fn() };
  const neo4jDriver: any = { session: jest.fn(() => session) };
  const configService: any = { get: jest.fn().mockReturnValue(undefined) };
  const moduleRegistry: any = { getAllModules: jest.fn(() => new Map(Object.entries(modules))) };
  const authorizationService: any = { checkAuthorization: jest.fn().mockResolvedValue({ allowed: true }) };
  const svc = new ModelResolverService(neo4jDriver, configService, moduleRegistry, authorizationService);
  return { svc, tx, asked, session };
}

describe('ModelResolverService.deleteModel — hook dispatch', () => {
  it('hands every hook the enumerated ids on the same transaction, then deletes the structure', async () => {
    let askedBeforeHook = -1;
    const onModelDeleted = jest.fn().mockImplementation(async () => {
      askedBeforeHook = asked.length;
      return { nodesDeleted: 2, relationshipsDeleted: 4 };
    });
    const { svc, tx, asked, session } = makeService({ 'analysis-mod': { onModelDeleted }, 'no-hook-mod': {} });

    const stats = await svc.deleteModel('m1', {} as any);

    expect(onModelDeleted).toHaveBeenCalledWith(tx, 'm1', ['an-model', 'an-exposure']);
    // The model lock (its own statement, first), the enumeration, the model's issues (none here), its risks, then
    // (after the hooks) the structure.
    expect(asked[0]).toBe(LOCK_MODEL_FOR_DELETE);
    expect(tx.run).toHaveBeenCalledWith(LOCK_MODEL_FOR_DELETE, { modelId: 'm1' });
    expect(asked[1]).toBe(ENUMERATE_MODEL_ANALYSES);
    expect(asked[2]).toBe(READ_MODEL_ISSUES);
    expect(asked[3]).toBe(DELETE_MODEL_RISKS);
    expect(askedBeforeHook).toBe(4);
    expect(asked).toHaveLength(5);
    // Risks 10/20, structure 10/20, hook 2/4.
    expect(stats).toEqual({ nodesDeleted: 22, relationshipsDeleted: 44 });
    expect(tx.run).toHaveBeenCalledWith(DELETE_MODEL_RISKS, { modelId: 'm1' });
    expect(session.close).toHaveBeenCalled();
  });

  it('deletes the issues of the model alone before anything they are linked to, and counts them', async () => {
    const { svc, asked } = makeService({}, ['i1']);
    const stats = await svc.deleteModel('m1', {} as any);
    expect(asked.slice(2, 10)).toEqual([
      READ_MODEL_ISSUES,
      LOCK_ISSUES,
      READ_ISSUES_IN_NO_OTHER_MODEL,
      READ_LIVE_TARGETS,
      DELETE_ISSUE_ENTRIES,
      DELETE_ISSUE_LINKS,
      DELETE_ISSUES,
      DELETE_MODEL_RISKS,
    ]);
    // Issues 3/9, risks 10/20, structure 10/20.
    expect(stats).toEqual({ nodesDeleted: 23, relationshipsDeleted: 49 });
  });

  it('logs who deleted the model, or tried to', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const alice = { user: { sub: 'alice' } } as any;
    await makeService({}, ['i1']).svc.deleteModel('m1', alice);
    expect(log).toHaveBeenCalledWith('Model deleted', { actor: 'alice', modelId: 'm1', issuesDeleted: 1, nodesDeleted: 23, relationshipsDeleted: 49 });
    const failing = makeService({ bad: { onModelDeleted: () => Promise.reject(new Error('hook exploded')) } });
    await expect(failing.svc.deleteModel('m1', alice)).rejects.toThrow();
    expect(error).toHaveBeenCalledWith('Failed to delete model', expect.objectContaining({ actor: 'alice', modelId: 'm1' }));
    jest.restoreAllMocks();
  });
});

describe('LOCK_MODEL_FOR_DELETE', () => {
  it("takes dt-module's write lock on the model, the lock a risk create's mint takes", () => {
    expect(LOCK_MODEL_FOR_DELETE).toContain('MATCH (m:Model {id: $modelId})');
    expect(LOCK_MODEL_FOR_DELETE).toContain(writeLockClause('m'));
  });

  it('a model that does not exist: the delete goes on and answers {0, 0}', async () => {
    const { svc, tx } = makeService({});
    tx.run.mockImplementation(async () => ({ records: [] }));
    await expect(svc.deleteModel('nope', {} as any)).resolves.toEqual({ nodesDeleted: 0, relationshipsDeleted: 0 });
  });
});

describe('ENUMERATE_MODEL_ANALYSES', () => {
  it("follows ANALYZED_BY from the model's elements and from their exposures", () => {
    expect(ENUMERATE_MODEL_ANALYSES).toContain('OPTIONAL MATCH (el)-[:HAS_EXPOSURE]->(exp:Exposure)');
    expect(ENUMERATE_MODEL_ANALYSES).toContain('UNWIND (owned + exps) AS n');
    expect(ENUMERATE_MODEL_ANALYSES).toContain('OPTIONAL MATCH (n)-[:ANALYZED_BY]->(a:Analysis)');
  });

  it('leaves controls and countermeasures out: they are not the model\'s', () => {
    expect(ENUMERATE_MODEL_ANALYSES).not.toMatch(/Control|Countermeasure|SUPPORTS/);
  });
});
