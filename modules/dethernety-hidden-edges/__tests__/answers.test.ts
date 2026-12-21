/**
 * Questions with several answers, and contract 3, which can say them: a breaker names the answers that count as true
 * and as false, a remedy names the answer to give, and each capture part says how the credential crosses. On the
 * shipped table, whose flow classes ask how a connection is protected in such questions.
 */
import { describe, expect, it } from 'vitest';
import shipped from '../src/edge-kinds.json';
import { answerOf } from '../src/answer';
import { readKindClasses } from '../src/classes';
import { Contract } from '../src/contract';
import { boundCandidates, generateCandidates, matchCandidates, orderCandidates } from '../src/generate';
import { TableError, validateTable } from '../src/table';
import { answerFor, SNAPSHOT_MODELS } from './contract1-models';
import { model } from './model-builder';
import path from 'node:path';

const ENCRYPTION = { true: ['required'], false: ['none'] };
const breaker = (over: Record<string, unknown>) => ({
  attributes: ['encryption_in_transit'], answers: { encryption_in_transit: ENCRYPTION }, read_from: 'flow', classes: ['API Call'],
  polarity: 'true_breaks', high_when: 'all_false', own_condition: [], clears: [], techniques: [], strength: 'removes', ...over,
});
const tableWith = (b: Record<string, unknown>) => {
  const raw = structuredClone(shipped) as any;
  raw.rows.find((r: any) => r.id === 'credential-capture/cc-1').attribute_breakers = [b];
  return raw;
};
const table = validateTable(shipped);

/** A credential on a flow with these answers, a finding on it, and a peer in its segment. */
const captured = (answers: Record<string, unknown>, technique: string | string[] = 'T1040', name = 'Found on the flow', cls = 'API Call') =>
  model()
    .boundary('SEG', 'Network Segment', null, { east_west_within_segment_restricted: false })
    .component('A', 'Application Service', 'PROCESS', 'SEG')
    .component('D', 'Application Service', 'PROCESS', 'SEG')
    .component('W', 'Web Server', 'PROCESS', 'SEG')
    .data('K', 'User Credentials', true)
    .flow('f', cls, 'A', 'D', answers, ['K'])
    .exposure('x', 'f', name, [technique].flat());
const tiers = async (b: ReturnType<typeof model>) => (await generateCandidates(b.fold(), table, {})).candidates.map((c) => `${c.source}->${c.target} ${c.tier}`);

async function answer(b: ReturnType<typeof model>, contract: Contract): Promise<any> {
  const m = b.fold();
  const matched = await matchCandidates(m, table, { explain: contract !== 1 });
  const candidates = orderCandidates(boundCandidates(matched.candidates, m, matched.counts), m);
  const classes = readKindClasses(path.resolve(__dirname, '..', 'data'));
  return answerOf({ contract, model: m, table, tableHash: 'h', classes, matched, candidates, regime: { kg: 'kg_absent', reason: 'unavailable' }, classesCapped: 0 });
}
const explained = async (b: ReturnType<typeof model>, contract: Contract) => (await answer(b, contract)).candidates[0].explain;

describe('a breaker on a question with several answers', () => {
  it('breaks on an answer that counts as true, and gates high on one that counts as false', async () => {
    expect(await tiers(captured({ encryption_in_transit: 'required' }))).toEqual([]);
    expect(await tiers(captured({ encryption_in_transit: 'none' }))).toEqual(['W->D high']);
  });

  it('reads nothing in any other answer, an answer of another type, or none', async () => {
    for (const v of ['optional', 'unknown', 'REQUIRED', true, false, 1]) expect(await tiers(captured({ encryption_in_transit: v })), String(v)).toEqual(['W->D medium']);
    expect(await tiers(captured({}))).toEqual(['W->D medium']);
  });

  it('reads a group as true only when each of its answers is: a certificate left behind under no encryption counts for nothing', async () => {
    const crossed = (encryption: string, certificate: string) => tiers(captured({ encryption_in_transit: encryption, server_certificate: certificate }, 'T1557'));
    expect(await crossed('required', 'pinned')).toEqual([]);
    expect(await crossed('required', 'trusted_ca')).toEqual([]);
    expect(await crossed('required', 'not_validated')).toEqual(['W->D medium']);
    expect(await crossed('none', 'trusted_ca')).toEqual(['W->D high']);
    expect(await crossed('optional', 'trusted_ca')).toEqual(['W->D medium']);
  });

  it('says the answer itself in a fact', async () => {
    const facts = (await explained(captured({ encryption_in_transit: 'none' }), 3)).parts[0].facts;
    expect(facts).toContainEqual({ at: ['attributes:f#encryption_in_transit'], value: 'none', effect: 'meets_gate', gate: 0 });
    const open = (await explained(captured({ encryption_in_transit: 'optional' }), 3)).parts[0].facts;
    expect(open).toContainEqual({ at: ['attributes:f#encryption_in_transit'], value: 'optional', effect: 'gate_unanswered', gate: 0, needs: 'none' });
  });

  it('is refused with answers for an attribute it does not read, none that count as true, one on both sides, or a gate nothing meets', () => {
    const refuses = (over: Record<string, unknown>, message: RegExp) =>
      expect(() => validateTable(tableWith(breaker(over)))).toThrow(message);
    refuses({ answers: { other: ENCRYPTION } }, /answers has an unknown key "other"/);
    refuses({ answers: { encryption_in_transit: { true: [], false: ['none'] } } }, /must hold 1 to/);
    refuses({ answers: { encryption_in_transit: { true: ['none'], false: ['none'] } } }, /both true and false/);
    refuses({ answers: { encryption_in_transit: { true: ['required'], false: [] } } }, /gates high/);
    refuses({ answers: {} }, /answers is empty/);
    // such a group could stay open with every question answered, and no fact would say so
    refuses({ attributes: ['encryption_in_transit', 'other'], high_when: 'any_false' }, /any_false group reads yes\/no attributes only/);
    expect(() => validateTable(tableWith(breaker({ answers: { other: ENCRYPTION } })))).toThrow(TableError);
  });
});

describe('how a connection is protected', () => {
  const REQUIRED = { encryption_in_transit: 'required', server_certificate: 'trusted_ca', mutual_tls: 'required' };
  const NULL_CIPHERS = ['Null or anonymous ciphers accepted', ['T1689', 'T1557', 'T1040']] as const;

  it('keeps a way in that other answers leave open, at medium', async () => {
    const ciphers = { ...REQUIRED, min_version: 'tls1_2', cipher_policy: 'null_or_anonymous_accepted' };
    const m = captured(ciphers, [...NULL_CIPHERS[1]], NULL_CIPHERS[0]);
    expect(await tiers(m)).toEqual(['W->D medium']);
    expect((await generateCandidates(m.fold(), table, {})).candidates[0].rows).toEqual(['credential-capture/cc-1', 'credential-capture/cc-2']);
    // mutual TLS does not lower it either, nor the first visit over plain HTTP
    const first = captured({ ...REQUIRED, hsts: 'none' }, ['T1689', 'T1557'], 'Browser can be sent to plain HTTP first', 'HTTP/S Request');
    expect(await tiers(first)).toEqual(['W->D medium']);
    // nor does a checked certificate close a protocol that does not protect what it carries
    const legacy = captured({ ...REQUIRED, min_version: 'other_legacy' }, ['T1689', 'T1557'], 'Weak protocol or cipher', 'Secure Remote Access');
    expect(await tiers(legacy)).toEqual(['W->D medium']);
  });

  it('keeps it for a finding on the component the connection ends at, too', async () => {
    const on = (answers: Record<string, unknown>) =>
      tiers(
        model()
          .boundary('SEG', 'Network Segment', null, { east_west_within_segment_restricted: false })
          .component('A', 'Application Service', 'PROCESS', 'SEG')
          .component('D', 'Application Service', 'PROCESS', 'SEG')
          .component('W', 'Web Server', 'PROCESS', 'SEG')
          .data('K', 'User Credentials', true)
          .flow('f', 'API Call', 'A', 'D', answers, ['K'])
          .exposure('x', 'D', 'Readable traffic', ['T1040']),
      );
    expect(await on({ ...REQUIRED, min_version: 'tls1_2' })).toEqual([]);
    expect(await on({ ...REQUIRED, min_version: 'tls1_2', cipher_policy: 'null_or_anonymous_accepted' })).toEqual(['W->D medium']);
  });

  it('closes it to any other finding on the same flow', async () => {
    expect(await tiers(captured({ ...REQUIRED, key_exchange: 'classical_static' }, 'T1040', 'No forward secrecy'))).toEqual([]);
    expect(await tiers(captured({ ...REQUIRED, min_version: 'below_tls1_2' }, ['T1689', 'T1557'], 'Weak protocol or cipher'))).toEqual([]);
  });

  it('counts mutual TLS for interception alone, and only with encryption required', async () => {
    expect(await tiers(captured({ encryption_in_transit: 'required', mutual_tls: 'required' }, 'T1557'))).toEqual(['W->D low']);
    expect(await tiers(captured({ encryption_in_transit: 'optional', mutual_tls: 'required' }, 'T1557'))).toEqual(['W->D medium']);
    expect(await tiers(captured({ encryption_in_transit: 'optional', mutual_tls: 'required' }, 'T1040'))).toEqual(['W->D medium']);
  });

  it('reads an encrypted log connection without mutual TLS as encrypted', async () => {
    const log = captured({ encryption_in_transit: 'required', server_certificate: 'trusted_ca', mutual_tls: 'no' }, 'T1557', 'Found on the flow', 'Log & Telemetry Collection');
    expect(await tiers(log)).toEqual([]);
    const open = captured({ encryption_in_transit: 'required', mutual_tls: 'no' }, 'T1557', 'Found on the flow', 'Log & Telemetry Collection');
    expect((await generateCandidates(open.fold(), table, {})).candidates[0].fields.transport_state).toBe('unstated');
  });

  it('says how the credential crosses from the answers', async () => {
    const state = async (answers: Record<string, unknown>) =>
      (await generateCandidates(captured(answers, [...NULL_CIPHERS[1]], NULL_CIPHERS[0]).fold(), table, {})).candidates[0].fields.transport_state;
    expect(await state({ encryption_in_transit: 'none' })).toBe('cleartext');
    // a client that can connect in plaintext can be made to
    expect(await state({ encryption_in_transit: 'optional', server_certificate: 'trusted_ca' })).toBe('cleartext');
    expect(await state({ encryption_in_transit: 'required', min_version: 'tls1_2', cipher_policy: 'null_or_anonymous_accepted' })).toBe('cleartext');
    expect(await state({ encryption_in_transit: 'required', server_certificate: 'not_validated' })).toBe('tls_unverified');
    expect(await state({ encryption_in_transit: 'required', mutual_tls: 'required' })).toBe('unstated');
    expect(await state({ encryption_in_transit: 'unknown', server_certificate: 'not_validated' })).toBe('unstated');
    expect(await state({})).toBe('unstated');
    // ciphers are asked up to TLS 1.2: an answer left behind under TLS 1.3, or under no version, says nothing
    expect(await state({ encryption_in_transit: 'required', min_version: 'tls1_3', cipher_policy: 'null_or_anonymous_accepted' })).toBe('unstated');
    expect(await state({ encryption_in_transit: 'required', cipher_policy: 'null_or_anonymous_accepted' })).toBe('unstated');
  });

  it('offers strong ciphers where null ones keep the way in open, and the edge goes', async () => {
    const ciphers = { ...REQUIRED, min_version: 'tls1_2', cipher_policy: 'null_or_anonymous_accepted' };
    const explain = await explained(captured(ciphers, [...NULL_CIPHERS[1]], NULL_CIPHERS[0]), 3);
    expect(explain.remedies).toContainEqual({
      set: [
        { at: 'attributes:f#encryption_in_transit', value: 'required' },
        { at: 'attributes:f#cipher_policy', value: 'strong_only' },
      ],
      outcome: 'removes',
    });
  });

  it('refuses a way past a breaker with no question, no answer that ends it, or one of the breaker\'s own questions', () => {
    const refuses = (bypassed_when: unknown, message: RegExp) => expect(() => validateTable(tableWith(breaker({ bypassed_when })))).toThrow(message);
    const past = { answers: { cipher_policy: ['null_or_anonymous_accepted'] }, instead: { cipher_policy: 'strong_only' } };
    expect(() => validateTable(tableWith(breaker({ bypassed_when: [past] })))).not.toThrow();
    refuses([], /bypassed_when must be an array of 1 to 8/);
    refuses([{ ...past, answers: {} }], /answers is empty/);
    refuses([{ ...past, answers: { cipher_policy: [] } }], /must hold 1 to/);
    refuses([{ ...past, instead: {} }], /instead is empty/);
    refuses([{ ...past, instead: { cipher_policy: 'null_or_anonymous_accepted' } }], /gets past the breaker/);
    refuses([{ ...past, instead: { hsts: 'none' } }], /unknown key "hsts"/);
    refuses([{ answers: { encryption_in_transit: ['none'] }, instead: { encryption_in_transit: 'required' } }], /which the breaker reads itself/);
    const { strength: _strength, ...enables } = breaker({ polarity: 'true_enables', high_when: 'ignored', bypassed_when: [past] }) as Record<string, unknown>;
    expect(() => validateTable(tableWith(enables))).toThrow(/true_enables breaker has no bypassed_when/);
  });
});

describe('contract 3', () => {
  const remedy = (explain: any) => explain.remedies.find((r: any) => r.set?.[0].at === 'attributes:f#encryption_in_transit');

  it('names the answer a remedy gives; clearing the finding that rests on it, the edge goes', async () => {
    const on = captured({ encryption_in_transit: 'none' }, 'T1040', 'Cleartext connection');
    expect(remedy(await explained(on, 3))).toEqual({ set: [{ at: 'attributes:f#encryption_in_transit', value: 'required' }], outcome: 'removes', clears_finding: 'x' });
  });

  it('names the first answer that counts, and keeps one that already does', async () => {
    const set = async (answers: Record<string, unknown>) =>
      (await explained(captured(answers, 'T1557'), 3)).remedies.find((r: any) => r.set?.[1]?.at.endsWith('#server_certificate')).set.map((s: any) => s.value);
    expect(await set({ encryption_in_transit: 'required', server_certificate: 'not_validated' })).toEqual(['required', 'trusted_ca']);
    // a pinned certificate counts too: requiring encryption is all that is left to do
    const pinned = await explained(captured({ encryption_in_transit: 'none', server_certificate: 'pinned' }, 'T1557'), 3);
    expect(pinned.remedies.filter((r: any) => r.set?.[0].at.startsWith('attributes:f#'))).toEqual([{ set: [{ at: 'attributes:f#encryption_in_transit', value: 'required' }], outcome: 'removes' }]);
  });

  it('leaves a yes/no question as it was: the locator alone, which means true', async () => {
    const sets = (await explained(captured({ encryption_in_transit: 'none' }, 'T1557'), 3)).remedies.flatMap((r: any) => r.set ?? []);
    const yesNo = sets.filter((s: any) => !('value' in s));
    expect(yesNo).toContainEqual({ at: 'attributes:SEG#east_west_within_segment_restricted' });
  });

  it('is the only one to say an answer: contract 2 leaves such a remedy out, of the total too', async () => {
    const on = captured({ encryption_in_transit: 'none' }, 'T1557');
    const [two, three] = [await explained(on, 2), await explained(on, 3)];
    expect(two.remedies.every((r: any) => !r.set || r.set.every((s: any) => Object.keys(s).join() === 'at' && !s.at.startsWith('attributes:f#')))).toBe(true);
    const answered = three.remedies.filter((r: any) => r.set?.some((s: any) => 'value' in s)).length;
    expect(answered).toBeGreaterThan(0);
    expect(two.remedies_total).toBe(three.remedies_total - answered);
  });

  it('leaves out of contract 2 a remedy that only keeps an answer it cannot say', async () => {
    const sets = async (contract: Contract) =>
      (await explained(captured({ encryption_in_transit: 'required', server_certificate: 'not_validated' }, 'T1557'), contract)).remedies.filter((r: any) => r.set?.[1]?.at.endsWith('#server_certificate'));
    expect(await sets(3)).toHaveLength(1);
    expect(await sets(2)).toEqual([]);
  });

  it('says what an open condition needs where the question has several answers, and only there; contract 2 does not', async () => {
    const open = async (answers: Record<string, unknown>, contract: Contract) =>
      (await explained(captured(answers), contract)).parts[0].facts.filter((f: any) => f.effect === 'gate_unanswered');
    expect(await open({}, 3)).toEqual([{ at: ['attributes:f#encryption_in_transit'], value: null, effect: 'gate_unanswered', gate: 0, needs: 'none' }]);
    expect(await open({}, 2)).toEqual([{ at: ['attributes:f#encryption_in_transit'], value: null, effect: 'gate_unanswered', gate: 0 }]);
    const said = (await explained(captured({ encryption_in_transit: 'none' }), 3)).parts[0].facts;
    expect(said.every((f: any) => !('needs' in f))).toBe(true);
  });

  it('says on each capture part how the credential crosses, null on any other; contract 2 has no such key', async () => {
    const unverified = captured({ encryption_in_transit: 'required', server_certificate: 'not_validated' }, 'T1557');
    expect((await explained(unverified, 3)).parts.map((p: any) => p.transport_state)).toEqual(['tls_unverified']);
    expect('transport_state' in (await explained(unverified, 2)).parts[0]).toBe(false);
    const lateral = model()
      .boundary('SEG', 'Network Segment', null, { east_west_within_segment_restricted: false })
      .component('A', 'Application Service', 'PROCESS', 'SEG')
      .component('B', 'Application Service', 'PROCESS', 'SEG')
      .exposure('y', 'SEG', 'Flat east-west traffic', ['T1021']);
    expect((await explained(lateral, 3)).parts[0].transport_state).toBeNull();
  });

  it('on the shipped table is contract 2 with the transport state and the answers, and nothing else', async () => {
    let answered = 0;
    for (const entry of SNAPSHOT_MODELS) {
      const [two, three] = [(await answerFor(entry, 2)).answer, (await answerFor(entry, 3)).answer];
      const bare = structuredClone(three);
      bare.contract = 2;
      for (const c of bare.candidates) {
        for (const p of c.explain.parts ?? []) {
          delete p.transport_state;
          for (const f of p.facts) delete f.needs;
        }
        const without = (c.explain.remedies ?? []).filter((r: any) => !r.set?.some((s: any) => 'value' in s));
        const dropped = (c.explain.remedies ?? []).length - without.length;
        answered += dropped;
        if (dropped === 0) continue;
        const other = two.candidates.find((x: any) => x.id === c.id).explain;
        if (c.explain.remedies_total > c.explain.remedies.length) {
          // past the five listed, contract 2 has room for others: what both list is the same
          for (const r of without) expect(other.remedies, entry.name).toContainEqual(r);
          expect(other.remedies_total, entry.name).toBeLessThan(c.explain.remedies_total);
          Object.assign(c.explain, { remedies: other.remedies, remedies_total: other.remedies_total });
          continue;
        }
        c.explain.remedies = without;
        c.explain.remedies_total -= dropped;
      }
      expect(bare, entry.name).toEqual(two);
      expect(Object.keys(three), entry.name).toEqual(Object.keys(two));
    }
    expect(answered).toBeGreaterThan(0);
  });
});
