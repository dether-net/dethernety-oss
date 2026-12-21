import { BadRequestException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { HeldFindingsResolverService } from '../held-findings-resolver.service';
import { HeldBackError } from '../held-evaluation.service';

const toRecord = (row: Record<string, unknown>) => ({ get: (key: string) => row[key] });

interface Script {
  finding?: Record<string, unknown> | null;
  models?: Record<string, string[]>;
  binding?: Record<string, unknown>[];
}

const finding = (over: Record<string, unknown> = {}) => ({
  createdBy: 'SYSTEM',
  held: false,
  about: [],
  classes: [{ id: 'cls', policyHash: 'p1' }],
  parents: [{ id: 'f-1', kind: 'DataFlow' }],
  ...over,
});

function fixture(script: Script = {}, { allow = true }: { allow?: boolean } = {}) {
  const statements: Array<{ query: string; params: any }> = [];
  const tx = {
    run: jest.fn(async (query: string, params: any) => {
      statements.push({ query, params });
      if (query.includes('AS parents')) return { records: script.finding === null ? [] : [toRecord(script.finding ?? finding())] };
      if (query.includes('UNWIND $elementIds')) {
        return { records: params.elementIds.map((id: string) => toRecord({ elementId: id, modelIds: script.models?.[id] ?? ['m-1'] })) };
      }
      if (query.includes('AS bound')) return { records: (script.binding ?? [{ bound: true, props: { tls: true, dtx_example: 'x' }, modules: ['general'] }]).map(toRecord) };
      throw new Error(`unscripted statement: ${query}`);
    }),
  };
  const session = { executeRead: async (work: any) => work(tx), close: async () => undefined };
  const authorized: Array<{ operationType: string; resourceId: string }> = [];
  const auth = {
    extractAuthContext: (ctx: any) => ctx,
    checkAuthorization: jest.fn(async (_ctx: unknown, req: any) => {
      authorized.push({ operationType: req.operationType, resourceId: req.resourceId });
      return { allowed: allow, reason: allow ? undefined : 'no' };
    }),
  };
  const held = {
    reconcileModel: jest.fn(async () => ({ pairsEvaluated: 2, findingsWritten: 1, findingsDeleted: 0 })),
    heldContextInputs: jest.fn(async () => [{ dataItemId: 'd-1', input: { holding: {} }, stampedHash: 'h1' }]),
  };
  const service = new HeldFindingsResolverService(
    { session: () => session } as any,
    { get: (key: string) => (key === 'gql' ? { enableNoauth: false } : undefined) } as any,
    auth as any,
    held as any,
  );
  for (const level of ['log', 'warn', 'debug', 'error'] as const) jest.spyOn((service as any).logger, level).mockImplementation(() => {});
  return { service, statements, authorized, held };
}

const USER = { user: { id: 'u-1' } } as any;
const NO_USER = {} as any;

describe('reconcileHeldFindings', () => {
  it('requires a user and a valid id, authorizes the model as a mutation, and returns the counts', async () => {
    const { service, authorized, held } = fixture();
    await expect(service.reconcileHeldFindings('m-1', NO_USER)).rejects.toThrow();
    await expect(service.reconcileHeldFindings('', USER)).rejects.toThrow(BadRequestException);
    expect(await service.reconcileHeldFindings('m-1', USER)).toEqual({ pairsEvaluated: 2, findingsWritten: 1, findingsDeleted: 0 });
    expect(authorized).toEqual([{ operationType: 'mutation', resourceId: 'm-1' }]);
    expect(held.reconcileModel).toHaveBeenCalledWith('m-1');
  });

  it('reconciles nothing when the model is refused', async () => {
    const { service, held } = fixture({}, { allow: false });
    await expect(service.reconcileHeldFindings('m-1', USER)).rejects.toThrow(ForbiddenException);
    expect(held.reconcileModel).not.toHaveBeenCalled();
  });
});

describe('findingEvaluationContext', () => {
  it('requires a user and a valid id', async () => {
    const { service } = fixture();
    await expect(service.findingEvaluationContext('e-1', NO_USER)).rejects.toThrow();
    await expect(service.findingEvaluationContext('x'.repeat(200), USER)).rejects.toThrow(BadRequestException);
  });

  it('answers null for an id that names no finding, authorizing nothing', async () => {
    const { service, authorized } = fixture({ finding: null });
    expect(await service.findingEvaluationContext('e-1', USER)).toBeNull();
    expect(authorized).toEqual([]);
  });

  it('authorizes every model the finding\'s elements reach, as a query, before answering anything', async () => {
    const { service, authorized } = fixture({
      finding: finding({ parents: [{ id: 'a', kind: 'Component' }, { id: 'b', kind: 'Data' }] }),
      models: { a: ['m-2'], b: ['m-1'] },
    });
    expect(await service.findingEvaluationContext('e-1', USER)).toBeNull();
    expect(authorized).toEqual([
      { operationType: 'query', resourceId: 'm-1' },
      { operationType: 'query', resourceId: 'm-2' },
    ]);
    const refused = fixture({}, { allow: false });
    await expect(refused.service.findingEvaluationContext('e-1', USER)).rejects.toThrow(ForbiddenException);
    expect(refused.statements.some((s) => s.query.includes('AS bound'))).toBe(false);
  });

  it('answers null, reading no input, for every finding it cannot give a single context for', async () => {
    const cases: Array<[string, Script]> = [
      ['written by hand', { finding: finding({ createdBy: 'USER' }) }],
      ['no class', { finding: finding({ classes: [] }) }],
      ['two classes', { finding: finding({ classes: [{ id: 'a' }, { id: 'b' }] }) }],
      ['no element', { finding: finding({ parents: [] }) }],
      ['shared by two elements', { finding: finding({ parents: [{ id: 'a', kind: 'Component' }, { id: 'b', kind: 'Component' }] }) }],
      ['an element of another kind', { finding: finding({ parents: [{ id: 'c', kind: null }] }) }],
      ['an element in no model', { models: { 'f-1': [] } }],
      ['an element in two models', { models: { 'f-1': ['m-1', 'm-2'] } }],
      ['a held finding on a flow', { finding: finding({ held: true }) }],
    ];
    for (const [name, script] of cases) {
      const { service, statements, held } = fixture(script);
      expect([name, await service.findingEvaluationContext('e-1', USER)]).toEqual([name, null]);
      expect([name, statements.some((s) => s.query.includes('AS bound'))]).toEqual([name, false]);
      expect(held.heldContextInputs).not.toHaveBeenCalled();
    }
  });

  it('authorizes the model of a finding written by hand before answering null, and refuses it when not allowed', async () => {
    const allowed = fixture({ finding: finding({ createdBy: 'USER' }) });
    expect(await allowed.service.findingEvaluationContext('e-1', USER)).toBeNull();
    expect(allowed.authorized).toEqual([{ operationType: 'query', resourceId: 'm-1' }]);
    const refused = fixture({ finding: finding({ createdBy: 'USER' }) }, { allow: false });
    await expect(refused.service.findingEvaluationContext('e-1', USER)).rejects.toThrow(ForbiddenException);
  });

  it('reads the models of every supported element in one statement', async () => {
    const { service, statements } = fixture({
      finding: finding({ parents: [{ id: 'a', kind: 'Component' }, { id: 'b', kind: 'Data' }, { id: 'c', kind: null }] }),
    });
    await service.findingEvaluationContext('e-1', USER);
    const reads = statements.filter((s) => s.query.includes('UNWIND $elementIds'));
    expect(reads.map((s) => s.params.elementIds)).toEqual([['a', 'b']]);
  });

  it('gives an element finding the input its policy evaluates, through labelled reads only', async () => {
    const { service, statements } = fixture();
    const context = await service.findingEvaluationContext('e-1', USER);
    expect(context).toEqual({ kind: 'element', classId: 'cls', classPolicyHash: 'p1', inputs: [{ dataItemId: null, input: { tls: true }, stampedHash: null }] });
    for (const s of statements) expect(s.query).not.toMatch(/MATCH \((n|c)\s*\{id/);
  });

  it('gives no input when the element no longer binds the class or no module holds it', async () => {
    for (const binding of [[{ bound: false, props: {}, modules: [] }], [{ bound: true, props: { a: 1 }, modules: [] }], []]) {
      const { service } = fixture({ binding });
      expect((await service.findingEvaluationContext('e-1', USER))!.inputs).toEqual([]);
    }
  });

  it('gives the stored answers without any key the platform owns', async () => {
    const { service } = fixture({ binding: [{ bound: true, props: { tls: true, dtx_example: 'x', dethernety_x: 1 }, modules: ['general'] }] });
    expect((await service.findingEvaluationContext('e-1', USER))!.inputs).toEqual([{ dataItemId: null, input: { tls: true }, stampedHash: null }]);
  });

  it('gives a held finding the inputs of its items still held, from the held evaluation', async () => {
    const { service, held } = fixture({ finding: finding({ held: true, about: ['d-1', 'd-9'], parents: [{ id: 'h-1', kind: 'Component' }] }) });
    expect(await service.findingEvaluationContext('e-1', USER)).toEqual({
      kind: 'held',
      classId: 'cls',
      classPolicyHash: 'p1',
      inputs: [{ dataItemId: 'd-1', input: { holding: {} }, stampedHash: 'h1' }],
    });
    expect(held.heldContextInputs).toHaveBeenCalledWith('m-1', 'h-1', 'cls', ['d-1', 'd-9']);
  });

  it('answers null for a held finding whose holder the held evaluation refuses', async () => {
    const refused = fixture({ finding: finding({ held: true, parents: [{ id: 'h-1', kind: 'Component' }] }) });
    refused.held.heldContextInputs.mockResolvedValue(null as any);
    expect(await refused.service.findingEvaluationContext('e-1', USER)).toBeNull();
  });

  it('answers that the context is not available now while held evaluation is held back', async () => {
    const heldBack = fixture({ finding: finding({ held: true, parents: [{ id: 'h-1', kind: 'Component' }] }) });
    heldBack.held.heldContextInputs.mockRejectedValue(new HeldBackError('held back'));
    await expect(heldBack.service.findingEvaluationContext('e-1', USER)).rejects.toThrow(ServiceUnavailableException);
  });
});
