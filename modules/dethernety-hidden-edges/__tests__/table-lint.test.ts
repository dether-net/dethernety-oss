/**
 * The edge-kind table checked against the repository: every technique exists in the pinned MITRE pack; every
 * anchor, breaker and control names classes the open-source catalogue has, and the questions and answers they
 * hold; every anchor has a class that emits one of its row's techniques; and every emitter locator points at
 * a finding that selects its row.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import shipped from '../src/edge-kinds.json';
import { connectionOf } from '../src/generate';
import { AttributeBreaker, type Bypass, ElementKind, EdgeKindRow, EdgeKindTable, ReadFrom, selectRows, validateTable } from '../src/table';

const OSS = path.resolve(__dirname, '..', '..', '..');
const CATALOGUE_ROOT = path.join(OSS, 'modules', 'dethernety-general', 'data');
const CATALOGUE = path.join(CATALOGUE_ROOT, 'dethernety-general');
const ATTACK_NODES = path.join(OSS, 'modules', 'mitre-frameworks', 'data', '01-attack-nodes.cypher');

const table = validateTable(shipped);

type Kind = ElementKind | 'control';
const KINDS: Kind[] = ['component', 'securityBoundary', 'dataFlow', 'data', 'control'];

interface CatalogueClass {
  kind: Kind;
  folder: string;
  name: string;
  booleans: Set<string>;
  /** The answers of each question that has several. */
  choices: Map<string, string[]>;
}

/** Every class of the open-source catalogue, by kind, with its name and questions. */
function catalogue(): CatalogueClass[] {
  const out: CatalogueClass[] = [];
  for (const kind of KINDS) {
    for (const d of readdirSync(path.join(CATALOGUE, kind), { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const dir = path.join(CATALOGUE, kind, d.name);
      const name = JSON.parse(readFileSync(path.join(dir, 'class.json'), 'utf8')).name as string;
      const props = JSON.parse(readFileSync(path.join(dir, 'schema.json'), 'utf8')).schema?.properties ?? {};
      const booleans = new Set(Object.entries(props).filter(([, p]) => (p as { type?: string }).type === 'boolean').map(([k]) => k));
      const choices = new Map(
        Object.entries(props as Record<string, { type?: string; enum?: string[] }>).flatMap(([k, p]) => (p.type === 'string' && p.enum ? [[k, p.enum] as const] : [])),
      );
      out.push({ kind, folder: d.name, name, booleans, choices });
    }
  }
  return out;
}

/** The ATT&CK technique ids the pinned pack carries, read the way the pack's own reference check reads them. */
function attackIds(): Set<string> {
  const ids = new Set<string>();
  for (const m of readFileSync(ATTACK_NODES, 'utf8').matchAll(/^MERGE \(n:MitreAttackTechnique \{attack_id: "([^"]+)"\}\)/gm)) ids.add(m[1]);
  return ids;
}

/** An ATT&CK technique reference in a policy's `exploited_by`. */
const TECHNIQUE_REF = /"label":\s*"MitreAttackTechnique",\s*"property":\s*"attack_id",\s*"value":\s*"(T\d{4}(?:\.\d{3})?)"/g;

/** Each finding definition of a policy (with the rules after it), its first and last line and the techniques it is exploited by. */
function definitions(file: string): Array<{ start: number; end: number; techniques: string[]; text: string; name: string | null }> {
  const lines = readFileSync(file, 'utf8').split('\n');
  const starts = lines.flatMap((l, i) => (/^_\w+_def\s*:=\s*\{/.test(l) ? [i + 1] : []));
  return starts.map((start, j) => {
    const end = j + 1 < starts.length ? starts[j + 1] - 1 : lines.length;
    const text = lines.slice(start - 1, end).join('\n');
    return { start, end, techniques: [...text.matchAll(TECHNIQUE_REF)].map((m) => m[1]), text, name: /"name":\s*"([^"]+)"/.exec(text)?.[1] ?? null };
  });
}

/** The answers a policy tests an attribute against, one list per place; null where the form cannot be read. */
function answersTested(text: string, attribute: string): Array<string[] | null> {
  return [...text.matchAll(new RegExp(`input\\.${attribute}\\b([^\\n]*)`, 'g'))].map(([, rest]) => {
    const one = /^\s*==\s*"([^"]*)"\s*$/.exec(rest);
    if (one) return [one[1]];
    const several = /^\s+in\s+\[([^\]]*)\]\s*$/.exec(rest);
    return several ? [...several[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]) : null;
  });
}

/**
 * Whether a policy text tests one of a breaker's attributes as not true: absent or false for a yes/no question; for
 * one with several answers, only answers that do not count as true.
 */
function testsNotTrue(b: AttributeBreaker, text: string): boolean {
  return b.attributes.some((a) => {
    const counts = b.answers?.[a]?.true;
    if (counts) return answersTested(text, a).some((tested) => tested !== null && !tested.some((x) => counts.includes(x)));
    return new RegExp(`not\\s+input\\.${a}\\b|input\\.${a}\\s*==\\s*false|input\\.${a}\\s*!=\\s*true`).test(text);
  });
}

/** The element kinds a breaker's read can land on. */
function kindsOfRead(read: ReadFrom, row: EdgeKindRow): Kind[] {
  switch (read) {
    case 'reached_end':
    case 'foothold':
      return ['component'];
    case 'flow':
      return ['dataFlow'];
    case 'credential_item':
      return ['data'];
    case 'anchor':
      return [...new Set(row.anchors.map((a) => a.kind))];
    default:
      return ['securityBoundary'];
  }
}

describe('the edge-kind table against the repository', () => {
  const ids = attackIds();
  const classes = catalogue();
  const byName = (kind: Kind, name: string) => classes.find((c) => c.kind === kind && c.name === name);

  it('reads a real MITRE pack and catalogue (not an empty checkout)', () => {
    expect(ids.size).toBeGreaterThan(500);
    expect(classes.length).toBeGreaterThan(60);
  });

  it('is settled', () => {
    expect(table.status).toBe('settled');
  });

  it('names only techniques the pinned MITRE pack carries', () => {
    const missing = table.rows.flatMap((r) =>
      [...r.techniques, r.path.default, ...r.path.from_cited, ...r.attribute_breakers.flatMap((b) => b.techniques)].filter((t) => !ids.has(t)).map((t) => `${r.id}: ${t}`),
    );
    expect(missing).toEqual([]);
  });

  it('anchors on classes the catalogue has', () => {
    const missing = table.rows.flatMap((r) => r.anchors.flatMap((a) => a.classes.filter((c) => !byName(a.kind, c)).map((c) => `${r.id}: ${a.kind} ${c}`)));
    expect(missing).toEqual([]);
  });

  it('reads each breaker attribute where a class of that kind asks it, with the answers it counts', () => {
    const problems: string[] = [];
    /** What is wrong with reading an attribute on a class: not asked, or not with these answers. */
    const misread = (cls: CatalogueClass, b: AttributeBreaker, attr: string): string | null => {
      const counted = b.answers?.[attr];
      if (!counted) return cls.booleans.has(attr) ? null : `${cls.name} has no boolean ${attr}`;
      const offered = cls.choices.get(attr);
      if (!offered) return `${cls.name} asks no ${attr} with several answers`;
      const unknown = [...counted.true, ...counted.false].filter((x) => !offered.includes(x));
      return unknown.length > 0 ? `${cls.name}: ${attr} has no answer ${unknown.join(', ')}` : null;
    };
    for (const r of table.rows) {
      for (const b of r.attribute_breakers) {
        const kinds = kindsOfRead(b.read_from, r);
        if (b.classes.length > 0) {
          for (const name of b.classes) {
            const cls = kinds.map((k) => byName(k, name)).find(Boolean);
            if (!cls) problems.push(`${r.id}: ${b.read_from} names ${name}, no ${kinds.join('/')} class`);
            else for (const attr of b.attributes) if (misread(cls, b, attr)) problems.push(`${r.id}: ${misread(cls, b, attr)}`);
          }
        } else if (!classes.some((c) => kinds.includes(c.kind) && b.attributes.every((a) => misread(c, b, a) === null))) {
          problems.push(`${r.id}: no ${kinds.join('/')} class asks ${b.attributes.join(' + ')} so`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('names control classes the catalogue has, with the attributes it reads on them', () => {
    const problems = table.rows.flatMap((r) =>
      r.control_breakers.flatMap((b) =>
        b.control_classes.flatMap((name) => {
          const cls = byName('control', name);
          if (!cls) return [`${r.id}: no control class ${name}`];
          return b.attributes_true.filter((a) => !cls.booleans.has(a)).map((a) => `${r.id}: ${name} has no boolean ${a}`);
        }),
      ),
    );
    expect(problems).toEqual([]);
  });

  it('has, for every anchor, a class that emits a technique selecting the row', () => {
    const unanchored: string[] = [];
    for (const r of table.rows) {
      for (const a of r.anchors) {
        const candidates = classes.filter((c) => c.kind === a.kind && (a.classes.length === 0 || a.classes.includes(c.name)));
        const found = candidates.some((c) => {
          const file = path.join(CATALOGUE, c.kind, c.folder, 'policies.rego');
          if (!existsSync(file)) return false;
          return definitions(file).some((d) => selectRows(table, d.techniques, a.kind, c.name).some((sel) => sel.row.id === r.id));
        });
        if (!found) unanchored.push(`${r.id}: ${a.kind} ${a.classes.join(', ') || '(any class)'}`);
      }
    }
    expect(unanchored).toEqual([]);
  });

  /** What is wrong with a table's emitter locators. */
  function locatorProblems(t: EdgeKindTable): string[] {
    const problems: string[] = [];
    for (const r of t.rows) {
      for (const locator of r.emitters) {
        const [file, line] = locator.split(':');
        const [, kind, folder] = file.split('/') as [string, ElementKind, string];
        const cls = classes.find((c) => c.kind === kind && c.folder === folder);
        if (!cls) {
          problems.push(`${r.id}: ${locator} names no class`);
          continue;
        }
        const anchors = r.anchors.filter((a) => a.kind === kind && (a.classes.length === 0 || a.classes.includes(cls.name)));
        if (anchors.length === 0) {
          problems.push(`${r.id}: ${locator} is a ${kind} class this row does not anchor on`);
          continue;
        }
        const defs = definitions(path.join(CATALOGUE_ROOT, file));
        const at = line ? defs.filter((d) => Number(line) >= d.start && Number(line) <= d.end) : defs;
        if (!at.some((d) => selectRows(t, d.techniques, kind, cls.name).some((sel) => sel.row.id === r.id))) {
          problems.push(`${r.id}: ${locator} defines no finding whose technique selects this row`);
        }
      }
    }
    return problems;
  }

  /** Every finding of the catalogue, with the rows its techniques select (as one exposure). */
  const findings = classes
    .filter((c) => c.kind !== 'control' && existsSync(path.join(CATALOGUE, c.kind, c.folder, 'policies.rego')))
    .flatMap((c) =>
      definitions(path.join(CATALOGUE, c.kind, c.folder, 'policies.rego')).map((d) => ({
        locator: `dethernety-general/${c.kind}/${c.folder}/policies.rego:${d.start}`,
        cls: c,
        def: d,
        rows: selectRows(table, d.techniques, c.kind as ElementKind, c.name).map((sel) => sel.row.id),
      })),
    );

  it('lists as own conditions exactly the findings that fire on the attribute, on an element the breaker reads it on', () => {
    const problems: string[] = [];
    for (const r of table.rows) {
      const anchorKinds = [...new Set(r.anchors.map((a) => a.kind))];
      for (const b of r.attribute_breakers) {
        const readKinds: Kind[] = b.read_from === 'anchor' ? anchorKinds : kindsOfRead(b.read_from, r);
        const expected = findings
          .filter((f) => f.rows.includes(r.id) && readKinds.includes(f.cls.kind) && b.classes.includes(f.cls.name))
          .filter((f) => testsNotTrue(b, f.def.text))
          .map((f) => `${f.cls.name}: ${f.def.name}`)
          .sort();
        const listed = b.own_condition.map((o) => `${o.class}: ${o.exposure}`).sort();
        if (JSON.stringify([...new Set(expected)]) !== JSON.stringify(listed)) {
          problems.push(`${r.id} ${b.read_from} ${b.attributes.join('+')}: expected ${expected.join(', ') || 'none'}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  /** A finding's rule bodies: each block that adds the definition, past the one that only counts the others. */
  function bodiesOf(text: string, defName: string | null): string[] {
    const def = /^(_\w+_def)\s*:=\s*\{/m.exec(text)?.[1];
    if (!def || !defName) return [];
    const block = new RegExp(`^[^\\n]*\\b(?:\\w+\\[|contains )\\s*${def}\\b[^\\n]*\\bif \\{\\n([\\s\\S]*?)\\n\\}`, 'gm');
    return [...text.matchAll(block)].map((m) => m[1]).filter((b) => !/^\s*count\(\w+\)\s*>\s*0\s*$/.test(b));
  }

  /** The rule forms the body reading cannot follow, in the rules of a finding: they would skew what it clears. */
  function unreadableForms(text: string): string[] {
    const def = /^(_\w+_def)\s*:=\s*\{/m.exec(text)?.[1];
    if (!def) return [];
    const headers = text.split('\n').filter((l) => new RegExp(`\\b${def}\\b`).test(l) && /\bif\b/.test(l));
    const problems: string[] = [];
    for (const h of headers) if (!/\bif \{\s*$/.test(h)) problems.push(`a rule not of the form "… if {" on its own line: ${h.trim()}`);
    for (const b of bodiesOf(text, 'x')) {
      if (/\belse\b/.test(b)) problems.push('a rule body with else');
      if (/#/.test(b)) problems.push('a rule body with a comment');
    }
    return problems;
  }

  it('reads every rule of a cleared finding in a form it can follow', () => {
    const problems: string[] = [];
    for (const r of table.rows) {
      for (const b of r.attribute_breakers) {
        for (const o of b.own_condition) {
          const f = findings.find((x) => x.cls.name === o.class && x.def.name === o.exposure);
          if (f) for (const p of unreadableForms(f.def.text)) problems.push(`${o.class}: ${o.exposure}: ${p}`);
        }
      }
    }
    expect([...new Set(problems)]).toEqual([]);
    // and it refuses the forms it cannot follow
    const text = ['_x_def := {', '}', 'x[_x_def] if { not input.a }', 'x[_x_def] if {', '    not input.b # stated', '} else := false', ''].join('\n');
    expect(unreadableForms(text).length).toBeGreaterThan(0);
  });

  it('lists as cleared exactly the own conditions every rule body of which tests the attributes', () => {
    const problems: string[] = [];
    let bodies = 0;
    for (const r of table.rows) {
      for (const b of r.attribute_breakers) {
        const expected = b.own_condition
          .filter((o) => {
            const f = findings.find((x) => x.cls.name === o.class && x.def.name === o.exposure);
            const found = f ? bodiesOf(f.def.text, f.def.name) : [];
            bodies += found.length;
            return found.length > 0 && found.every((body) => testsNotTrue(b, body));
          })
          .map((o) => `${o.class}: ${o.exposure}`)
          .sort();
        const listed = b.clears.map((o) => `${o.class}: ${o.exposure}`).sort();
        if (JSON.stringify(expected) !== JSON.stringify(listed)) problems.push(`${r.id} ${b.read_from} ${b.attributes.join('+')}: expected ${expected.join(', ') || 'none'}`);
      }
    }
    expect(problems).toEqual([]);
    // the reading found the rule bodies, so an empty list means none qualifies, not that none was read
    expect(bodies).toBeGreaterThan(90);
  });

  /** The flow classes that ask how the connection is protected. */
  const protectedFlows = classes.filter((c) => c.kind === 'dataFlow' && c.choices.has('encryption_in_transit'));
  /** The breakers that read it on the flow, each with its row. */
  const onConnection = table.rows.flatMap((r) => r.attribute_breakers.filter((b) => b.read_from === 'flow' && b.attributes.includes('encryption_in_transit')).map((b) => ({ r, b })));

  it('reads how a connection is protected on every flow class that asks it', () => {
    expect(protectedFlows.length).toBeGreaterThan(10);
    expect(onConnection.length).toBeGreaterThan(0);
    const names = protectedFlows.map((c) => c.name).sort();
    for (const { r, b } of onConnection) expect([...b.classes].sort(), `${r.id} ${b.attributes.join('+')}`).toEqual(names);
  });

  it('tests the answers of a question a breaker reads in a form it can follow', () => {
    const asked = [...new Set(table.rows.flatMap((r) => r.attribute_breakers.flatMap((b) => Object.keys(b.answers ?? {}))))];
    expect(asked.length).toBeGreaterThan(0);
    const unread = findings.flatMap((f) => asked.filter((a) => answersTested(f.def.text, a).includes(null)).map((a) => `${f.locator}: ${a}`));
    expect(unread).toEqual([]);
    expect(answersTested('input.a == "x"\n  input.a in ["x", "y"]\n  input.a != "x"\n  not input.a\n  input.ab == "z"', 'a')).toEqual([['x'], ['x', 'y'], null, null]);
  });

  /** The findings that can fire although a breaker's answers are true, and are rightly closed by it: by the breaker's strength, and why. */
  const CLOSED_ALL_THE_SAME: Record<string, { strengths: string[]; why: string }> = {
    'Weak protocol or cipher': { strengths: ['removes', 'lowers'], why: 'old TLS and weak suites still encrypt and check the certificate; a legacy protocol that does not is a way past' },
    'No forward secrecy': { strengths: ['removes', 'lowers'], why: "recorded traffic opens only once the server's key leaks" },
    'Server not authenticated': { strengths: ['lowers'], why: 'mutual TLS alone makes interception harder; only a checked certificate closes it' },
    'PKCE downgrade attack': { strengths: ['removes', 'lowers'], why: 'a peer in the segment has to alter the request, which the connection now protects' },
    'Phishing-driven MFA bypass via AiTM reverse proxy': { strengths: ['removes', 'lowers'], why: 'the proxy is reached by phishing, not from beside the connection' },
    'Issued private key exposed in transit': { strengths: ['removes', 'lowers'], why: 'the key crosses the connection, which now protects it' },
    'Untrusted / spoofed federation or geo-replication peer': { strengths: ['removes', 'lowers'], why: 'the connection checks the certificate and its name, so a machine beside it cannot pose as the peer; a cluster the settings let in reads what it is sent' },
    'MITM modification of events in transit': { strengths: ['removes', 'lowers'], why: 'events are altered on the way, which the connection now protects' },
  };

  /** The breakers with answers, each with the findings of its row that can fire although its answers are true, and the rule bodies that do. */
  const past = table.rows.flatMap((r) =>
    r.attribute_breakers
      .filter((b) => b.answers)
      .map((b) => {
        const readKinds: Kind[] = b.read_from === 'anchor' ? [...new Set(r.anchors.map((a) => a.kind))] : kindsOfRead(b.read_from, r);
        const on = findings
          .filter((f) => f.rows.includes(r.id) && readKinds.includes(f.cls.kind) && b.classes.includes(f.cls.name))
          .flatMap((f) => bodiesOf(f.def.text, f.def.name).filter((body) => !testsNotTrue(b, body)).map((body) => ({ f, body })));
        return { r, b, at: `${r.id} ${b.attributes.join('+')}`, on };
      }),
  );
  /** Whether a rule body fires only on answers that meet a way past: each question of it is tested, against its answers alone. */
  const meets = (body: string, w: Bypass) =>
    Object.entries(w.answers).every(([a, codes]) => answersTested(body, a).some((tested) => tested !== null && tested.every((x) => codes.includes(x))));

  it('covers every finding that can fire past a breaker, or says why the breaker still closes it', () => {
    const problems: string[] = [];
    const used = new Set<string>();
    for (const { b, at, on } of past) {
      for (const { f, body } of on) {
        if ((b.bypassed_when ?? []).some((w) => meets(body, w))) continue;
        if (CLOSED_ALL_THE_SAME[f.def.name!]?.strengths.includes(b.strength!)) used.add(f.def.name!);
        else problems.push(`${at}: ${f.cls.name}: ${f.def.name} can fire with the answers true`);
      }
    }
    expect(past.length).toBeGreaterThan(0);
    expect(problems).toEqual([]);
    expect([...used].sort()).toEqual(Object.keys(CLOSED_ALL_THE_SAME).sort());
  });

  it('names as a way past a breaker only answers a finding fires on, and one the class offers to end it', () => {
    const problems: string[] = [];
    let ways = 0;
    for (const { b, at } of past) {
      for (const w of b.bypassed_when ?? []) {
        ways += 1;
        const what = `${at}: ${Object.keys(w.answers).join('+')}`;
        // some finding of these classes fires on each of the answers, with the breaker's own answers true
        const fires = findings.some(
          (f) => b.classes.includes(f.cls.name) && f.cls.kind === 'dataFlow' &&
            bodiesOf(f.def.text, f.def.name).some(
              (body) => !testsNotTrue(b, body) && Object.entries(w.answers).every(([a, codes]) => answersTested(body, a).some((tested) => tested !== null && codes.every((x) => tested.includes(x)))),
            ),
        );
        if (!fires) problems.push(`${what} raises no finding`);
        const asking = protectedFlows.filter((c) => b.classes.includes(c.name) && Object.keys(w.answers).every((a) => c.choices.has(a)));
        if (asking.length === 0) problems.push(`${what} is asked by no class`);
        for (const c of asking) {
          for (const [a, codes] of [...Object.entries(w.answers), ...Object.entries(w.instead).map(([k, v]) => [k, [v]] as const)]) {
            for (const x of codes) if (!c.choices.get(a)!.includes(x)) problems.push(`${what}: ${c.name} has no answer ${x}`);
          }
        }
      }
    }
    expect(ways).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  it('reads a connection the same way for a finding on the flow and for one on a component', () => {
    const connection = (id: string) =>
      table.rows.find((r) => r.id === id)!.attribute_breakers.filter((b) => b.read_from === 'flow').map(({ own_condition: _own, clears: _clears, ...rest }) => rest);
    expect(connection('credential-capture/cc-1').length).toBeGreaterThan(0);
    expect(connection('credential-capture/cc-1c')).toEqual(connection('credential-capture/cc-1'));
    expect(connection('credential-capture/cc-2c')).toEqual(connection('credential-capture/cc-2'));
  });

  it('follows the form of every rule of the connection findings', () => {
    const block = findings.filter((f) => /^_connection_/.test(f.def.text));
    expect(new Set(block.map((f) => f.cls.name)).size).toBe(protectedFlows.length);
    expect(block.flatMap((f) => [...unreadableForms(f.def.text), ...(f.def.techniques.length > 0 && bodiesOf(f.def.text, f.def.name).length === 0 ? ['no rule body'] : [])].map((p) => `${f.locator}: ${p}`))).toEqual([]);
  });

  it('names in code only answers the classes offer', () => {
    for (const c of protectedFlows) {
      expect(c.choices.get('encryption_in_transit')!.sort(), c.name).toEqual(['none', 'optional', 'required', 'unknown']);
      expect(c.choices.get('server_certificate'), c.name).toContain('not_validated');
      expect(c.choices.get('cipher_policy'), c.name).toContain('null_or_anonymous_accepted');
    }
  });

  it('reads null ciphers as cleartext for exactly the versions the finding about them names', () => {
    const found = findings.filter((f) => f.def.name === 'Null or anonymous ciphers accepted');
    expect(found.map((f) => f.cls.name).sort()).toEqual(protectedFlows.map((c) => c.name).sort());
    for (const f of found) {
      const named = answersTested(f.def.text, 'min_version').flatMap((x) => x ?? []);
      const read = f.cls.choices.get('min_version')!.filter((v) => connectionOf({ encryption_in_transit: 'required', cipher_policy: 'null_or_anonymous_accepted', min_version: v }) === 'cleartext');
      expect(read.sort(), f.cls.name).toEqual(named.sort());
    }
  });

  it('has no technique entry that no finding selects (a dead entry hides a typo)', () => {
    const live = new Set(findings.flatMap((f) => f.rows.flatMap((id) => f.def.techniques.map((t) => `${id}\u0000${t}`))));
    const reach = (id: string, t: string) => live.has(`${id}\u0000${t}`) || [...live].some((k) => k.startsWith(`${id}\u0000${t}.`));
    const dead = table.rows.flatMap((r) => r.techniques.filter((t) => !reach(r.id, t)).map((t) => `${r.id}: ${t}`));
    expect(dead).toEqual([]);
  });

  it('selects rows for the catalogue as recorded (any change shows here)', async () => {
    const matrix = findings.filter((f) => f.def.techniques.length > 0).map((f) => `${f.locator} ${f.def.techniques.join(',')} -> ${f.rows.join(',') || '-'}`);
    await expect(`${matrix.join('\n')}\n`).toMatchFileSnapshot('__snapshots__/selection-matrix.txt');
  });

  it('starts only shared-credential rows from a finding about stored data, the relation that keeps to its items', () => {
    // The platform puts such a finding, judged by the data class, on the component or boundary that holds the data.
    const marker = /^held_exposures contains \w+_def\b/gm;
    const stored = findings.filter((f) => f.cls.kind === 'data' && new RegExp(marker.source, 'm').test(f.def.text));
    // every such rule of the catalogue is among them: none is lost by how it is written
    const rules = classes
      .filter((c) => c.kind === 'data')
      .flatMap((c) => readFileSync(path.join(CATALOGUE, c.kind, c.folder, 'policies.rego'), 'utf8').match(marker) ?? []);
    expect(new Set(stored.map((f) => f.locator)).size).toBeGreaterThan(0);
    expect(stored.flatMap((f) => f.def.text.match(marker) ?? []).length).toBe(rules.length);
    const selected = stored.flatMap((f) =>
      classes
        .filter((c) => c.kind === 'component' || c.kind === 'securityBoundary')
        .flatMap((c) => selectRows(table, f.def.techniques, c.kind as ElementKind, c.name).map((sel) => ({ at: `${f.locator} on ${c.name}: ${sel.row.id}`, relation: sel.row.peer_relation }))),
    );
    expect(selected.length).toBeGreaterThan(0);
    expect(selected.filter((s) => s.relation !== 'shared-credential').map((s) => s.at)).toEqual([]);
  });

  it('selects the intended row for findings whose choice is not obvious', () => {
    const at = (locator: string) => findings.find((f) => f.locator === `dethernety-general/${locator}`)?.rows;
    expect(at('securityBoundary/operating-system-host/policies.rego:159')).toEqual(['credential-reuse/cr-3']);
    expect(at('dataFlow/internal-service-communication/policies.rego:458')).toEqual(['credential-reuse/cr-3f']);
    expect(at('securityBoundary/operating-system-host/policies.rego:191')).toEqual(['remote-service/rs-2']);
    expect(at('component/relational-database/policies.rego:91')).toEqual(['credential-reuse/cr-1']);
    // T1078 here is the context of T1078.001 (default credentials), so only the default-account row is chosen.
    expect(at('component/relational-database/policies.rego:41')).toEqual(['credential-reuse/cr-2']);
    expect(at('dataFlow/message-publish-consume/policies.rego:431')).not.toContain('remote-service/rs-3f');
    expect(at('dataFlow/kerberos-authentication/policies.rego:111')).toEqual(['credential-reuse/cr-4c']);
  });

  it("checks the table's emitter locators, down to the finding at each line", () => {
    expect(locatorProblems(table)).toEqual([]);
  });

  /** The finding a locator's line starts, by name; null where none starts there. */
  const citedAt = (locator: string): string | null => {
    const [file, line] = locator.split(':');
    return definitions(path.join(CATALOGUE_ROOT, file)).find((d) => d.start === Number(line))?.name ?? null;
  };

  it('cites each finding at the line it starts, by its recorded name (a moved or swapped one shows here)', async () => {
    const cited = table.rows.flatMap((r) => r.emitters.filter((l) => l.includes(':')).map((l) => ({ id: r.id, locator: l, name: citedAt(l) })));
    expect(cited.length).toBeGreaterThan(0);
    expect(cited.filter((c) => c.name === null).map((c) => `${c.id}: ${c.locator}`)).toEqual([]);
    await expect(`${cited.map((c) => `${c.id} ${c.locator} ${c.name}`).join('\n')}\n`).toMatchFileSnapshot('__snapshots__/citations.txt');
  });

  it('refuses a locator of a kind the row does not anchor on, of an unknown class, and at a finding of another row', () => {
    const raw = JSON.parse(JSON.stringify(shipped));
    const escapeRaw = raw.rows.find((r: { id: string }) => r.id === 'host-escape/he-1');
    escapeRaw.emitters = [
      'dethernety-general/dataFlow/kerberos-authentication/policies.rego',
      'dethernety-general/securityBoundary/no-such-class/policies.rego',
      'dethernety-general/securityBoundary/container/policies.rego:1',
    ];
    const t = validateTable(raw);
    expect(locatorProblems(t)).toEqual([
      'host-escape/he-1: dethernety-general/dataFlow/kerberos-authentication/policies.rego is a dataFlow class this row does not anchor on',
      'host-escape/he-1: dethernety-general/securityBoundary/no-such-class/policies.rego names no class',
      'host-escape/he-1: dethernety-general/securityBoundary/container/policies.rego:1 defines no finding whose technique selects this row',
    ]);
  });
});
