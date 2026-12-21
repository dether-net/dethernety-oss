/**
 * The remedies on a captured flow, held against the flow classes' own policies: the findings are the ones the policies
 * raise on a flow's answers, and after a remedy's answers are given they are raised again. A remedy never promises more
 * than then happens, and the answers on the flow can always close a path its own connection raises.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RegoEngine } from '@dethernety/dt-module';
import shipped from '../src/edge-kinds.json';
import { answerOf } from '../src/answer';
import { readKindClasses } from '../src/classes';
import { boundCandidates, matchCandidates, orderCandidates } from '../src/generate';
import { validateTable } from '../src/table';
import { model } from './model-builder';

type Answers = Record<string, string>;
interface Finding {
  name: string;
  exploited_by: Array<{ label: string; value: string }>;
}

const table = validateTable(shipped);
const kindClasses = readKindClasses(path.resolve(__dirname, '..', 'data'));
const FLOWS = path.resolve(__dirname, '..', '..', 'dethernety-general', 'data', 'dethernety-general', 'dataFlow');
const engine = new RegoEngine();
afterAll(() => engine.dispose());

/** The flow classes that ask how the connection is protected, by name, each with its folder. */
const flows = readdirSync(FLOWS, { withFileTypes: true })
  .filter((d) => d.isDirectory() && 'encryption_in_transit' in JSON.parse(readFileSync(path.join(FLOWS, d.name, 'schema.json'), 'utf8')).schema.properties)
  .map((d) => ({ folder: d.name, name: JSON.parse(readFileSync(path.join(FLOWS, d.name, 'class.json'), 'utf8')).name as string }));
for (const f of flows) engine.register(f.folder, readFileSync(path.join(FLOWS, f.folder, 'policies.rego'), 'utf8'));

/** The findings the connection's answers raise: those a flow with every one of them sound does not have. */
const SOUND: Answers = { encryption_in_transit: 'required', min_version: 'tls1_3', key_exchange: 'post_quantum', server_certificate: 'trusted_ca', cipher_policy: 'strong_only', mutual_tls: 'required', hsts: 'one_year_or_more' };
const raised = (folder: string, answers: Answers) => engine.evaluate<Finding>(folder, 'exposures', answers);

/** Every combination of the answers given, `undefined` standing for none. */
function* combinations(questions: Array<[string, Array<string | undefined>]>): Generator<Answers> {
  if (questions.length === 0) return yield {};
  const [[name, answers], ...rest] = questions;
  for (const other of combinations(rest)) for (const a of answers) yield a === undefined ? other : { ...other, [name]: a };
}

/** The peer's path to the receiver for a flow with these answers, and its remedies on the flow; null when there is none. */
async function edge(flow: (typeof flows)[number], answers: Answers): Promise<{ tier: string; remedies: any[] } | null> {
  const sound = new Set(raised(flow.folder, SOUND).map((f) => f.name));
  const b = model()
    .boundary('SEG', 'Network Segment', null, { east_west_within_segment_restricted: false })
    .component('A', 'Application Service', 'PROCESS', 'SEG')
    .component('D', 'Application Service', 'PROCESS', 'SEG')
    .component('W', 'Web Server', 'PROCESS', 'SEG')
    .data('K', 'User Credentials', true)
    .flow('f', flow.name, 'A', 'D', answers, ['K']);
  raised(flow.folder, answers)
    .filter((f) => !sound.has(f.name))
    .forEach((f, i) => b.exposure(`x${i}`, 'f', f.name, f.exploited_by.filter((t) => t.label === 'MitreAttackTechnique').map((t) => t.value)));
  const m = b.fold();
  const matched = await matchCandidates(m, table, { explain: true });
  const candidates = orderCandidates(boundCandidates(matched.candidates, m, matched.counts), m);
  const answer: any = await answerOf({ contract: 3, model: m, table, tableHash: 'h', classes: kindClasses, matched, candidates, regime: { kg: 'kg_absent', reason: 'unavailable' }, classesCapped: 0 });
  const c = answer.candidates.find((x: any) => x.kind === 'credential-capture' && x.source === 'W' && x.target === 'D');
  return c ? { tier: c.tier, remedies: c.explain.remedies.filter((r: any) => r.set?.every((s: any) => s.at.startsWith('attributes:f#'))) } : null;
}

const RANK: Record<string, number> = { low: 0, medium: 1, high: 2 };

/** What is wrong with the remedies of every combination: a promise not kept, or a path no answer on the flow closes. */
async function problemsOf(flow: (typeof flows)[number], questions: Array<[string, Array<string | undefined>]>): Promise<{ paths: number; problems: string[] }> {
  const problems: string[] = [];
  let paths = 0;
  for (const answers of combinations(questions)) {
    const before = await edge(flow, answers);
    if (!before) continue;
    paths += 1;
    const at = `${flow.name} ${JSON.stringify(answers)}`;
    if (!before.remedies.some((r) => r.outcome === 'removes')) problems.push(`${at}: no answers close it`);
    for (const r of before.remedies) {
      if (r.outcome === 'this_path_only') continue;
      const given = Object.fromEntries(r.set.map((s: any) => [s.at.split('#')[1], s.value]));
      const after = await edge(flow, { ...answers, ...given });
      const most = r.outcome === 'removes' ? -1 : RANK[r.outcome.split(':')[1]];
      if ((after ? RANK[after.tier] : -1) > most) problems.push(`${at}: ${JSON.stringify(given)} says ${r.outcome}, and the path is ${after?.tier}`);
    }
  }
  return { paths, problems };
}

describe('a remedy on the flow keeps its promise', () => {
  it('on every combination of the connection answers, for a class that asks them all', { timeout: 120_000 }, async () => {
    const http = flows.find((f) => f.name === 'HTTP/S Request')!;
    const { paths, problems } = await problemsOf(http, [
      ['encryption_in_transit', [undefined, 'none', 'optional', 'required', 'unknown']],
      ['min_version', [undefined, 'below_tls1_2', 'tls1_2', 'tls1_3', 'other_legacy']],
      ['server_certificate', [undefined, 'trusted_ca', 'not_validated']],
      ['cipher_policy', [undefined, 'strong_only', 'weak_accepted', 'null_or_anonymous_accepted']],
      ['mutual_tls', [undefined, 'required']],
      ['hsts', [undefined, 'one_year_or_more', 'none']],
    ]);
    expect(problems.slice(0, 10)).toEqual([]);
    expect(paths).toBeGreaterThan(500);
  });

  it.each(flows.map((f) => [f.name, f] as const))('%s', { timeout: 60_000 }, async (_name, flow) => {
    const { paths, problems } = await problemsOf(flow, [
      ['encryption_in_transit', ['none', 'optional', 'required']],
      ['min_version', ['tls1_2', 'other_legacy']],
      ['server_certificate', [undefined, 'trusted_ca', 'not_validated']],
      ['cipher_policy', ['strong_only', 'null_or_anonymous_accepted']],
    ]);
    expect(problems.slice(0, 10)).toEqual([]);
    expect(paths).toBeGreaterThan(10);
  });
});
