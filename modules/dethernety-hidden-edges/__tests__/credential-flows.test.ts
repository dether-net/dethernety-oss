/**
 * Which flows of a credential lead somewhere: a service that only hands a secret out is not signed in to with it, and
 * a flow that is protected never hides another one that is not.
 */
import { describe, expect, it } from 'vitest';
import shipped from '../src/edge-kinds.json';
import { answerOf } from '../src/answer';
import { readKindClasses } from '../src/classes';
import { boundCandidates, candidateId, generateCandidates, matchCandidates, orderCandidates, recheckWalk } from '../src/generate';
import { verdictOf } from '../src/recheck';
import { validateTable } from '../src/table';
import { model, ModelBuilder } from './model-builder';
import path from 'node:path';

const table = validateTable(shipped);
const classes = readKindClasses(path.resolve(__dirname, '..', 'data'));
const proposed = async (b: ModelBuilder) => (await generateCandidates(b.fold(), table, {})).candidates.map((c) => `${c.source}->${c.target} ${c.tier}`).sort();

async function verdict(b: ModelBuilder, kind: string, source: string, target: string): Promise<string> {
  const m = b.fold();
  const entry = { kind, source, target, exposure_ids: [] };
  const { parts, topology } = await recheckWalk(m, table, [entry]);
  return verdictOf(m, (s, t) => topology.hasDeclaredFlow(s, t), entry, parts.get(candidateId(kind, source, target)) ?? []).verdict;
}

async function remediesOf(b: ModelBuilder, source: string, target: string): Promise<any[]> {
  const m = b.fold();
  const matched = await matchCandidates(m, table, { explain: true });
  const candidates = orderCandidates(boundCandidates(matched.candidates, m, matched.counts), m);
  const a: any = await answerOf({ contract: 3, model: m, table, tableHash: 'h', classes, matched, candidates, regime: { kg: 'kg_absent', reason: 'unavailable' }, classesCapped: 0 });
  return a.candidates.find((c: any) => c.source === source && c.target === target).explain.remedies;
}

describe('a service that hands out a secret', () => {
  /** A fetches the database password from V and uses it at D; B has the same password, and never talks to V. */
  const vault = (technique: string[], cls = 'Secret and Key Service') =>
    model()
      .boundary('SEG', 'Network Segment', null, { east_west_within_segment_restricted: false })
      .component('V', cls, 'STORE', 'SEG')
      .component('A', 'Application Service', 'PROCESS', 'SEG')
      .component('B', 'Application Service', 'PROCESS', 'SEG')
      .component('D', 'Relational Database', 'STORE', 'SEG')
      .data('K', 'User Credentials', true)
      .flow('r', 'Secret Retrieval', 'A', 'V', {}, ['K'])
      .flow('q', 'Database Query', 'A', 'D', {}, ['K'])
      .flow('p', 'Database Query', 'B', 'D', {}, ['K'])
      .exposure('x', 'V', 'Found on the service', technique);

  it('is not signed in to with it', async () => {
    expect(await proposed(vault(['T1078']))).toEqual([]);
    expect(await proposed(vault(['T1552.004']))).toEqual([]);
    expect(await proposed(vault(['T1078'], 'External Cloud Service'))).toEqual([]);
    expect(await verdict(vault(['T1078']), 'credential-reuse', 'B', 'V')).toBe('not_derived');
  });

  it('leads from the service to whatever accepts the secret', async () => {
    expect(await proposed(vault(['T1555.006', 'T1078']))).toEqual(['V->D medium']);
  });

  it('is signed in to with the same item where another flow brings it there', async () => {
    const both = vault(['T1078']).component('C', 'Application Service', 'PROCESS', 'SEG').flow('s', 'API Call', 'C', 'V', {}, ['K']);
    expect(await proposed(both)).toEqual(['B->V medium']);
  });

  it('is signed in to with another item than the one it hands out', async () => {
    const other = vault(['T1078'])
      .component('C', 'Application Service', 'PROCESS', 'SEG')
      .component('E', 'Application Service', 'PROCESS', 'SEG')
      .component('G', 'Application Service', 'PROCESS', 'SEG')
      .data('L', 'User Credentials', true)
      .flow('s', 'API Call', 'C', 'V', {}, ['L'])
      .flow('u', 'API Call', 'E', 'G', {}, ['L']);
    expect(await proposed(other)).toEqual(['E->V medium']);
  });

  it('is never where a secret taken elsewhere is used', async () => {
    const stolen = model()
      .boundary('SEG', 'Network Segment')
      .component('V', 'Secret and Key Service', 'STORE', 'SEG')
      .component('A', 'Application Service', 'PROCESS', 'SEG')
      .component('B', 'Application Service', 'PROCESS', 'SEG')
      .component('D', 'Relational Database', 'STORE', 'SEG')
      .data('K', 'User Credentials', true)
      .flow('r', 'Secret Retrieval', 'A', 'V', {}, ['K'])
      .flow('p', 'Database Query', 'B', 'D', {}, ['K'])
      .exposure('x', 'B', 'Credentials in files', ['T1552.001']);
    expect(await proposed(stolen)).toEqual([]);
  });

  it('can still use the secret itself, when the finding is on the secret', async () => {
    const leaked = model()
      .boundary('SEG', 'Network Segment')
      .component('V', 'Secret and Key Service', 'STORE', 'SEG')
      .component('A', 'Application Service', 'PROCESS', 'SEG')
      .component('D', 'Relational Database', 'STORE', 'SEG')
      .data('K', 'User Credentials', true)
      .flow('r', 'Secret Retrieval', 'A', 'V', {}, ['K'])
      .flow('q', 'Database Query', 'A', 'D', {}, ['K'])
      .exposure('x', 'K', 'Long-lived secret', ['T1552']);
    expect((await proposed(leaked)).map((c) => c.split(' ')[0])).toEqual(['V->D']);
  });
});

describe('several flows with the same credential', () => {
  const SAFE = { encryption_in_transit: 'required', server_certificate: 'trusted_ca' };
  /** A and C both send K to D, whose traffic can be sniffed; W sits beside them. */
  const sniffed = (f: Record<string, unknown>, g: Record<string, unknown>) =>
    model()
      .boundary('SEG', 'Network Segment', null, { east_west_within_segment_restricted: false })
      .component('A', 'Application Service', 'PROCESS', 'SEG')
      .component('C', 'Application Service', 'PROCESS', 'SEG')
      .component('D', 'Relational Database', 'STORE', 'SEG')
      .component('W', 'Web Server', 'PROCESS', 'SEG')
      .data('K', 'User Credentials', true)
      .flow('f', 'Database Query', 'A', 'D', f, ['K'])
      .flow('g', 'Database Query', 'C', 'D', g, ['K'])
      .exposure('x', 'D', 'Readable traffic', ['T1040']);

  it('a protected one hides no open one, whichever comes first', async () => {
    expect(await proposed(sniffed(SAFE, {}))).toEqual(['W->D medium']);
    expect(await proposed(sniffed({}, SAFE))).toEqual(['W->D medium']);
    expect(await proposed(sniffed(SAFE, SAFE))).toEqual([]);
  });

  it('the recheck looks at each of them too', async () => {
    expect(await verdict(sniffed(SAFE, {}), 'credential-capture', 'W', 'D')).toBe('holds');
    expect(await verdict(sniffed(SAFE, SAFE), 'credential-capture', 'W', 'D')).toBe('removed');
  });

  it('a remedy on one says this way only, and the path is still there once it is given', async () => {
    const on = (await remediesOf(sniffed({}, {}), 'W', 'D')).find((r) => r.set?.[0].at === 'attributes:f#encryption_in_transit');
    expect(on.outcome).toBe('this_path_only');
    expect(await proposed(sniffed({ encryption_in_transit: 'required' }, {}))).toEqual(['W->D medium']);
  });

  it('a reuse through one that is bound to its sender leaves the one that is not', async () => {
    const reused = (first: boolean, second: boolean) =>
      model()
        .boundary('SEG', 'Network Segment')
        .component('H', 'Application Service', 'PROCESS', 'SEG')
        .component('Z', 'Application Service', 'PROCESS', 'SEG')
        .component('A', 'Application Service', 'PROCESS', 'SEG')
        .component('B', 'Application Service', 'PROCESS', 'SEG')
        .component('T', 'Application Service', 'PROCESS', 'SEG')
        .data('K', 'Authentication Tokens', true)
        .flow('h', 'API Call', 'H', 'Z', {}, ['K'])
        .flow('f1', 'API Call', 'A', 'T', { sender_constrained: first }, ['K'])
        .flow('f2', 'API Call', 'B', 'T', { sender_constrained: second }, ['K'])
        .exposure('x', 'H', 'Stolen token', ['T1550.001']);
    expect(await proposed(reused(true, false))).toEqual(await proposed(reused(false, true)));
    expect(await proposed(reused(true, false))).toEqual(['H->T medium']);
    expect(await proposed(reused(true, true))).toEqual([]);
  });

  it('looks at them without costing another receiver its turn, and says once when it had to stop', async () => {
    const b = model().boundary('SEG', 'Network Segment', null, { east_west_within_segment_restricted: false }).component('H', 'Application Service', 'PROCESS', 'SEG').data('K', 'User Credentials', true);
    const name = (kind: string, i: number) => `${kind}${String(i).padStart(3, '0')}`;
    for (let i = 0; i < 150; i++) b.component(name('c', i), 'Application Service', 'PROCESS', 'SEG');
    // a hundred receivers with twelve protected flows each from H, then one with an open flow, last in every order
    for (let r = 0; r < 100; r++) {
      b.component(name('r', r), 'Application Service', 'PROCESS', 'SEG');
      for (let f = 0; f < 12; f++) b.flow(`${name('f', r)}-${name('', f)}`, 'API Call', 'H', name('r', r), SAFE, ['K']);
    }
    b.component('z', 'Application Service', 'PROCESS', 'SEG').flow('zz', 'API Call', 'H', 'z', {}, ['K']).exposure('x', 'H', 'Readable traffic', ['T1040']);
    const r = await generateCandidates(b.fold(), table, {});
    expect(r.candidates.filter((c) => c.target === 'z').length).toBeGreaterThan(5);
    expect(r.counts.pairs_over_anchor_budget).toBe(1);
  });

  it('counts a pair once, closed only when every flow is', async () => {
    const closed = async (b: ModelBuilder) => (await generateCandidates(b.fold(), table, {})).counts.excluded_by_breaker;
    expect(await closed(sniffed(SAFE, SAFE))).toBe(1);
    expect(await closed(sniffed(SAFE, {}))).toBe(0);
  });

  it('the recheck names what closed each of them', async () => {
    const m = sniffed(SAFE, SAFE).fold();
    const { parts } = await recheckWalk(m, table, [{ kind: 'credential-capture', source: 'W', target: 'D', exposure_ids: [] }]);
    const facts = [...parts.values()].flat().flatMap((p) => ('facts' in p ? (p.facts as string[]) : []));
    expect(facts).toEqual(['attributes:f#encryption_in_transit', 'attributes:g#encryption_in_transit']);
  });

  it('a remedy promises nothing another flow keeps open: an encrypted one whose certificate nobody checks', async () => {
    const intercepted = (f: Record<string, unknown>) =>
      model()
        .boundary('SEG', 'Network Segment')
        .component('A', 'Application Service', 'PROCESS', 'SEG')
        .component('C', 'Application Service', 'PROCESS', 'SEG')
        .component('D', 'Application Service', 'PROCESS', 'SEG')
        .component('W', 'Application Service', 'PROCESS', 'SEG')
        .data('K', 'User Credentials', true)
        .flow('f', 'API Call', 'A', 'D', f, ['K'])
        .flow('g', 'API Call', 'C', 'D', { encryption_in_transit: 'required' }, ['K'])
        .exposure('x', 'D', 'Interceptable traffic', ['T1557']);
    const full = (await remediesOf(intercepted({}), 'W', 'D')).find((r) => r.set?.length === 2 && r.set[1].value === 'trusted_ca');
    expect(full?.outcome).toBe('this_path_only');
    expect(await proposed(intercepted(SAFE))).toContain('W->D medium');
  });

  it('a remedy promises nothing another retrieval of the same secret keeps open', async () => {
    const fetched = (r1: Record<string, unknown>) =>
      model()
        .boundary('SEG', 'Network Segment')
        .component('A', 'Application Service', 'PROCESS', 'SEG')
        .component('C', 'Application Service', 'PROCESS', 'SEG')
        .component('D', 'Application Service', 'PROCESS', 'SEG')
        .component('V', 'Secret and Key Service', 'STORE', 'SEG')
        .component('W', 'Application Service', 'PROCESS', 'SEG')
        .data('K', 'User Credentials', true)
        .flow('r1', 'Secret Retrieval', 'A', 'V', r1, ['K'])
        .flow('r2', 'Secret Retrieval', 'C', 'V', {}, ['K'])
        .flow('s', 'Database Query', 'A', 'D', SAFE, ['K'])
        .exposure('x', 'V', 'Readable traffic', ['T1040']);
    const on = (await remediesOf(fetched({}), 'W', 'D')).filter((r) => r.set?.[0].at === 'attributes:r1#encryption_in_transit');
    expect(on.map((r) => r.outcome)).not.toContain('removes');
    expect(await proposed(fetched({ encryption_in_transit: 'required' }))).toContain('W->D medium');
  });

  it('leaves the draws, and so the choice among many receivers, as they were', async () => {
    const b = model().boundary('SEG', 'Network Segment').component('H', 'Application Service', 'PROCESS', 'SEG').component('Z', 'Application Service', 'PROCESS', 'SEG').data('K1', 'User Credentials', true).data('K2', 'User Credentials', true);
    for (let i = 0; i < 15; i++) {
      const n = String(i).padStart(2, '0');
      b.component(`a${n}`, 'Application Service', 'PROCESS', 'SEG').component(`b${n}`, 'Application Service', 'PROCESS', 'SEG');
      for (let k = 0; k < 3; k++) b.component(`s${n}${k}`, 'Application Service', 'PROCESS', 'SEG').flow(`fa${n}${k}`, 'API Call', `s${n}${k}`, `a${n}`, {}, ['K1']);
      b.flow(`fb${n}`, 'API Call', `s${n}0`, `b${n}`, {}, ['K2']);
    }
    b.flow('h1', 'API Call', 'H', 'Z', {}, ['K1']).flow('h2', 'API Call', 'H', 'Z', {}, ['K2']).exposure('x', 'H', 'Credentials in files', ['T1552.001']);
    const to = (await generateCandidates(b.fold(), table, {})).candidates.filter((c) => c.source === 'H').map((c) => c.target);
    // the receivers of one credential get as many turns as those of the other, however many flows bring it
    expect(Math.abs(to.filter((x) => x.startsWith('a')).length - to.filter((x) => x.startsWith('b')).length)).toBeLessThanOrEqual(1);
  });

  it('a recheck over many open flows draws each pair as often as before', async () => {
    const b = model().boundary('SEG', 'Network Segment').component('H', 'Application Service', 'PROCESS', 'SEG').component('T', 'Application Service', 'PROCESS', 'SEG').data('K', 'User Credentials', true);
    const name = (k: string, i: number) => `${k}${String(i).padStart(3, '0')}`;
    for (let i = 0; i < 100; i++) {
      b.component(name('o', i), 'Application Service', 'PROCESS', 'SEG').component(name('s', i), 'Application Service', 'PROCESS', 'SEG');
      b.flow(name('h', i), 'API Call', 'H', name('o', i), {}, ['K']).flow(name('t', i), 'API Call', name('s', i), 'T', {}, ['K']);
    }
    for (let i = 0; i < 21; i++) b.exposure(name('x', i), 'H', 'Credentials in files', ['T1552.001']);
    expect(await verdict(b, 'credential-reuse', 'H', 'T')).toBe('holds');
  });
});
