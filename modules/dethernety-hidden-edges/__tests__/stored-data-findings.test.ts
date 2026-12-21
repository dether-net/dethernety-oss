/**
 * A finding about stored data sits on the element that holds the data, and names the items it is about. It exposes
 * those items only, whatever other credentials the element handles.
 */
import { describe, expect, it } from 'vitest';
import shipped from '../src/edge-kinds.json';
import { candidateId, generateCandidates, recheckWalk } from '../src/generate';
import { validateTable } from '../src/table';
import { answerFor } from './contract1-models';
import { model } from './model-builder';

const table = validateTable(shipped);
const STOLEN = 'Readable from stolen media';

/**
 * A database that receives two credentials and a configuration: Logins from Shop, which Portal holds too; Keys from Batch,
 * which Report holds too; Settings from Batch. Each credential gives one pair into the database.
 */
const store = () =>
  model()
    .boundary('AL', 'Application Layer')
    .component('Shop', 'Application Service', 'PROCESS', 'AL')
    .component('Portal', 'Web Server', 'PROCESS', 'AL')
    .component('Batch', 'Application Service', 'PROCESS', 'AL')
    .component('Report', 'Application Service', 'PROCESS', 'AL')
    .component('Ledger', 'Relational Database', 'STORE', 'AL')
    .data('Logins', 'User Credentials', true)
    .data('Keys', 'User Credentials', true)
    .data('Settings', 'System Configuration', false)
    .flow('f1', 'Database Query', 'Shop', 'Ledger', {}, ['Logins'])
    .flow('f2', 'Database Query', 'Batch', 'Ledger', {}, ['Keys', 'Settings'])
    .flow('f3', 'API Call', 'Portal', 'Shop', {}, ['Logins'])
    .flow('f4', 'API Call', 'Report', 'Batch', {}, ['Keys']);

const run = (b: ReturnType<typeof model>) => generateCandidates(b.fold(), table, {});
const pairs = (r: Awaited<ReturnType<typeof run>>) => r.candidates.map((c) => `${c.source}->${c.target}`).sort();
const onLedger = (items: string[]) => store().exposure('x', 'Ledger', STOLEN, ['T1552.001']).about('x', items);

describe('a finding about stored data', () => {
  it('exposes no credential when it is about another item, and is counted', async () => {
    const r = await run(onLedger(['Settings']));
    expect(r.candidates).toEqual([]);
    expect(r.counts.items_not_credential).toBe(1);
  });

  it('exposes the credential it is about, and no other the element handles', async () => {
    expect(pairs(await run(onLedger(['Logins'])))).toEqual(['Portal->Ledger']);
    expect(pairs(await run(onLedger(['Keys'])))).toEqual(['Report->Ledger']);
  });

  it('exposes each credential among its items', async () => {
    expect(pairs(await run(onLedger(['Logins', 'Settings'])))).toEqual(['Portal->Ledger']);
    expect(pairs(await run(onLedger(['Keys', 'Logins'])))).toEqual(['Portal->Ledger', 'Report->Ledger']);
  });

  it('goes by the items the model still has: without one of them, with none of them, or related to none', async () => {
    expect(pairs(await run(onLedger(['Logins', 'deleted'])))).toEqual(['Portal->Ledger']);
    expect((await run(onLedger(['deleted']))).candidates).toEqual([]);
    expect((await run(onLedger([]))).candidates).toEqual([]);
  });

  it('is read as any other finding where the platform does not say that it is about stored data', async () => {
    expect(pairs(await run(store().exposure('x', 'Ledger', STOLEN, ['T1552.001'])))).toEqual(['Portal->Ledger', 'Report->Ledger']);
  });

  it('exposes only its items on a boundary too', async () => {
    const onLayer = (items: string[] | null) => {
      const b = store().exposure('x', 'AL', 'Readable through the holder', ['T1552']);
      return items === null ? b : b.about('x', items);
    };
    const all = pairs(await run(onLayer(null)));
    expect(all).toContain('Portal->Ledger');
    expect(all).toContain('Report->Ledger');
    const logins = pairs(await run(onLayer(['Logins'])));
    expect(logins).toContain('Portal->Ledger');
    expect(logins).not.toContain('Report->Ledger');
    expect((await run(onLayer(['Settings']))).candidates).toEqual([]);
  });

  it('exposes only its items on an element that sends a credential', async () => {
    const onPortal = (items: string[]) => store().exposure('x', 'Portal', STOLEN, ['T1552.001']).about('x', items);
    expect(pairs(await run(onPortal(['Logins'])))).toEqual(['Portal->Ledger']);
    expect((await run(onPortal(['Keys']))).candidates).toEqual([]);
  });

  it('leaves another finding on the same element as it is', async () => {
    const r = await run(onLedger(['Settings']).exposure('y', 'Ledger', 'Exposed / static database credentials', ['T1552']));
    expect(pairs(r)).toEqual(['Portal->Ledger', 'Report->Ledger']);
    expect(r.candidates.map((c) => c.exposure_ids)).toEqual([['y'], ['y']]);
  });

  it('counts an item as a credential by its class where nobody answered', async () => {
    const unanswered = (cls: string) =>
      model()
        .boundary('AL', 'Application Layer')
        .component('Shop', 'Application Service', 'PROCESS', 'AL')
        .component('Portal', 'Web Server', 'PROCESS', 'AL')
        .component('Ledger', 'Relational Database', 'STORE', 'AL')
        .data('Item', cls, null)
        .flow('f1', 'Database Query', 'Shop', 'Ledger', {}, ['Item'])
        .flow('f3', 'API Call', 'Portal', 'Shop', {}, ['Item'])
        .exposure('x', 'Ledger', STOLEN, ['T1552.001'])
        .about('x', ['Item']);
    expect(pairs(await run(unanswered('User Credentials')))).toEqual(['Portal->Ledger']);
    expect((await run(unanswered('System Configuration'))).candidates).toEqual([]);
  });

  it('starts no other relation, whatever technique it names', async () => {
    const capture = () =>
      model()
        .boundary('SEG', 'Network Segment')
        .component('Shop', 'Application Service', 'PROCESS', 'SEG')
        .component('Helper', 'Application Service', 'PROCESS', 'SEG')
        .component('Ledger', 'Relational Database', 'STORE', 'SEG')
        .data('Logins', 'User Credentials', true)
        .flow('f1', 'Database Query', 'Shop', 'Ledger', {}, ['Logins'])
        .exposure('x', 'Ledger', STOLEN, ['T1040']);
    expect(pairs(await run(capture()))).toEqual(['Helper->Ledger']);
    expect((await run(capture().about('x', ['Logins']))).candidates).toEqual([]);
  });

  it('carries a rechecked edge only by a credential it is about', async () => {
    const edge = { kind: 'credential-reuse', source: 'Portal', target: 'Ledger', exposure_ids: ['x'] };
    const partsFor = async (items: string[]) => (await recheckWalk(onLedger(items).fold(), table, [edge])).parts.get(candidateId(edge.kind, edge.source, edge.target)) ?? [];
    expect(await partsFor(['Logins'])).toHaveLength(1);
    expect(await partsFor(['Settings'])).toEqual([]);
    expect(await partsFor(['Keys'])).toEqual([]);
  });

  it('is explained by the credential it is about', async () => {
    const { answer } = await answerFor({ name: 'stored-data', build: () => onLedger(['Logins', 'Settings']), options: {} }, 3);
    expect(answer.candidates.map((c: { explain: { parts: Array<{ item: string }> } }) => c.explain.parts.map((p) => p.item))).toEqual([['Logins']]);
  });
});
