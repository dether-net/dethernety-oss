import { DispositionResolverService } from '../disposition-resolver.service';

/**
 * A finding about held data cannot be superseded: the refusal reads the finding under its lock, in the write's own
 * transaction, and rolls the whole write back. Every other kind, and a supersede of any other finding, goes through.
 */

const toRecord = (row: Record<string, unknown>) => ({ get: (key: string) => row[key] });

function serviceWith(held: boolean | null) {
  const statements: string[] = [];
  let committed = false;
  const tx = {
    run: jest.fn(async (query: string, params: any) => {
      statements.push(query);
      if (query.includes('dispositionLockRev')) return { records: held === null ? [] : [toRecord({ id: params.id })] };
      if (query.includes('AS held')) return { records: [toRecord({ held })] };
      if (query.includes('AS k')) return { records: [toRecord({ k: null })] };
      if (query.includes('SET n.dispositionKind')) {
        return {
          records: [
            toRecord({
              findingId: params.id,
              dispositionKind: params.kind,
              dispositionReason: params.reason,
              dispositionedBy: params.actor,
              dispositionedAt: params.now,
              dispositionStale: false,
              wasStale: false,
              oldKind: null,
            }),
          ],
        };
      }
      return { records: [] };
    }),
  };
  const session = {
    // The refusal is a throw from inside the transaction: nothing it did is committed.
    executeWrite: async (work: (t: unknown) => Promise<unknown>) => {
      const result = await work(tx);
      committed = true;
      return result;
    },
    close: async () => undefined,
  };
  const service = new DispositionResolverService(
    { session: () => session } as any,
    { get: () => undefined } as any,
    {} as any,
    { recordOperation: jest.fn() } as any,
  );
  for (const level of ['log', 'warn', 'debug', 'error'] as const) jest.spyOn((service as any).logger, level).mockImplementation(() => {});
  return { service, statements, isCommitted: () => committed };
}

const CTX = { user: { sub: 'tester' } };
const dispose = (service: DispositionResolverService, kind: any) => service.disposeExposure({ exposureId: 'e-1', kind, reason: 'because' }, CTX);

describe('superseding a finding about held data', () => {
  it('is refused, with its own code and message, and nothing is written', async () => {
    const { service, statements, isCommitted } = serviceWith(true);
    const result = await dispose(service, 'SUPERSEDED');
    expect(result).toMatchObject({ success: false, errorCode: 'VALIDATION_ERROR', errorMessage: 'A finding about held data cannot be superseded' });
    expect(isCommitted()).toBe(false);
    expect(statements.some((q) => q.includes('SET n.dispositionKind'))).toBe(false);
  });

  it('reads the finding under its lock, in the same transaction, before the write', async () => {
    const { service, statements } = serviceWith(false);
    await dispose(service, 'SUPERSEDED');
    const lock = statements.findIndex((q) => q.includes('dispositionLockRev'));
    const read = statements.findIndex((q) => q.includes('AS held'));
    const write = statements.findIndex((q) => q.includes('SET n.dispositionKind'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(read).toBeGreaterThan(lock);
    expect(write).toBeGreaterThan(read);
  });

  it('lets a supersede of any other finding through, and every other kind on a held one', async () => {
    const other = serviceWith(false);
    expect(await dispose(other.service, 'SUPERSEDED')).toMatchObject({ success: true, dispositionKind: 'SUPERSEDED' });
    for (const kind of ['NOT_APPLICABLE', 'FALSE_POSITIVE', 'COMPENSATING_CONTROL', 'RISK_ACCEPTED']) {
      const held = serviceWith(true);
      expect(await dispose(held.service, kind)).toMatchObject({ success: true, dispositionKind: kind });
      expect(held.statements.some((q) => q.includes('AS held'))).toBe(false);
    }
    // Affirming shares the lock and the read, but a held finding may be affirmed.
    const affirmed = serviceWith(true);
    expect(await dispose(affirmed.service, 'AFFIRMED')).toMatchObject({ success: true, dispositionKind: 'AFFIRMED' });
  });

  it('answers not found for a finding that does not exist', async () => {
    const { service } = serviceWith(null);
    expect(await dispose(service, 'SUPERSEDED')).toMatchObject({ success: false, errorCode: 'EXPOSURE_NOT_FOUND' });
  });

  it('answers not found, not a database error, for a finding deleted while its lock was awaited', async () => {
    const { service, statements } = serviceWith(true);
    const gone = Object.assign(new Error('Node with id 7 has been deleted in this transaction'), { code: 'Neo.ClientError.Statement.EntityNotFound' });
    (service as any).neo4jDriver = {
      session: () => ({
        executeWrite: async () => {
          throw gone;
        },
        close: async () => undefined,
      }),
    };
    expect(await dispose(service, 'SUPERSEDED')).toMatchObject({ success: false, errorCode: 'EXPOSURE_NOT_FOUND', errorMessage: 'Exposure e-1 not found' });
    expect(statements).toEqual([]);
    const other = serviceWith(true);
    (other.service as any).neo4jDriver = { session: () => ({ executeWrite: async () => { throw new Error('down'); }, close: async () => undefined }) };
    expect(await dispose(other.service, 'SUPERSEDED')).toMatchObject({ errorCode: 'DATABASE_ERROR' });
  });
});
