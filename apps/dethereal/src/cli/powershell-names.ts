/**
 * What a PowerShell command names, for the secret guard. A check by name only, not a parser: the command is read once as
 * text, what is no file name in it (variables and their members, output templates) is blanked, and each word left is
 * judged as the shell fallback judges one. Nothing is opened or resolved.
 *
 * So a name the text does not hold is not seen: a read of a whole folder, a wildcard other than `.e*` and its like, a
 * name built from variables, an encoded command, a path split over a change of folder, a file secret only by its content
 * or by a reference. And a name the text only mentions (a message, a pattern, code in a here-string) counts.
 *
 * Every pattern here takes time linear in the command's length: none starts a scan again inside a run it has read.
 */
import { commandRunsKeychainSecret, commandWords, globMatches, namesSecret, pathGlobMatches, withoutTrailingSlashes } from '../utils/secret-fallback.mjs'

/** The longest PowerShell command judged, in characters. */
export const POWERSHELL_MAX_LENGTH = 256 * 1024

/** The server's own sign-in, by its last folder: the rest of a project's own `.dethernety` is no secret. */
const SERVER_SIGN_IN = '.dethernety/tokens.json'
/** The harnesses' sign-ins that no secret file's name covers. */
const HARNESS_SIGN_INS = ['.codex/auth.json', 'opencode/auth.json', 'opencode/mcp-auth.json']
/** The folders those and the well-known credential files stand in, for a path given in parts. */
const SIGN_IN_FOLDERS = new Set(['.codex', 'opencode', '.dethernety', '.aws', '.kube', '.docker'])
/** The parameters of `Join-Path` that name the next part of a path. */
const CHILD_PATH = /^-(?:Additional)?ChildPath$/i

export type PowerShellFinding =
  | { readonly kind: 'state' | 'sign-in' | 'keychain' }
  | { readonly kind: 'secret'; readonly name: string }

/** `$p =`, which leaves what follows it a command of its own. */
const ASSIGNMENT = /\$[\w:]+\s*=/g
/** A `*` that is a word of its own: a product (`2 * $a`), not a name the keychain check should match. */
const LONE_STAR = /(?<![^\s;|&()])\*(?=\s)/g

/** The command with curly quotes straightened, backticks dropped and `/` between folders, as PowerShell takes them. */
function straightened(command: string): string {
  return command
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/`\r?\n/g, ' ')
    .replace(/`/g, '')
    .replace(/\\/g, '/')
}

// ── names ────────────────────────────────────────────────────────────────────────────────────────

/** The members read off a value: `.a`, `?.a`, `::a`, `.'a-b'`, `[0]`, any number of them. */
const MEMBERS = String.raw`(?:(?:\??\.|::)(?:\w+|'[\w -]+'|"[\w -]+")|\[[^\[\]\s]*\])*`
/**
 * A variable (`$a`, `$scope:a`, `${a b}`, `env:A` with or without `$`), its name in any script, or the end of a `(…)` or
 * `[…]`, and its members. The `env:` that ends a file's name is none (`-v ./.env:/run/x`).
 */
const VALUE = new RegExp(
  String.raw`(?:(?:\$|(?<![\w./-])\b)env:/?\w+|\$(?:\w+:)?[\p{L}\p{N}_]+|\$\{[\p{L}\p{N}_: ]+\}|[)\]])` + MEMBERS,
  'giu',
)
/** What stands before a `$` that is part of a path or a string, not a value of its own. */
const IN_PATH = /[\w\-./"']/
/** An output template: `{{json .Config.Env}}`, `{.items[*].env}`. */
const TEMPLATE = /\{\{[^{}]*\}\}|\{\.[\w.*[\]]+\}/g
/** A program's own environment, in code or a search pattern. A file's name may end so too (`batch-process.env`). */
const PROCESS_ENV = /(?<![\w./-])(?:process|import\.meta)\.env(?!\w)/gi

/** The text with what is no file name blanked. The members of a value inside a path are kept: `$name.env` is a file. */
function withoutValues(text: string): string {
  const t = text.replace(TEMPLATE, ' ').replace(PROCESS_ENV, ' ')
  return t.replace(VALUE, (m: string, at: number) => {
    const next = t[at + m.length]
    const quoted = next === '"' || next === "'"
    const inPath = m[0] === ']' ? false : m[0] === ')' ? quoted : quoted || (at > 0 && IN_PATH.test(t[at - 1]!))
    const dot = m.indexOf('.')
    return inPath && dot >= 0 ? ` ${m.slice(dot)}` : ' '
  })
}

/** The text without the run of `c` it ends with. */
function withoutTrailing(text: string, c: string): string {
  let end = text.length
  while (end > 0 && text[end - 1] === c) end--
  return text.slice(0, end)
}

function judgeName(name: string): PowerShellFinding | null {
  const p = withoutTrailingSlashes(name).toLowerCase()
  if (pathGlobMatches(SERVER_SIGN_IN, p)) return { kind: 'state' }
  if (HARNESS_SIGN_INS.some((s) => pathGlobMatches(s, p))) return { kind: 'sign-in' }
  const base = p.slice(p.lastIndexOf('/') + 1)
  return namesSecret(name) || (base.startsWith('.e') && globMatches(base, '.env')) ? { kind: 'secret', name } : null
}

// ── the server's folder in the home directory ────────────────────────────────────────────────────

/**
 * Whether the text reaches `.dethernety` in the home directory, written as `~`, `$HOME`, `$env:HOME`, `$env:USERPROFILE`
 * (with braces, or as `$(…)` in a string) or the home's own path; joined by a slash, or given beside it as `Join-Path`
 * takes the two. A home held in another variable is not seen.
 */
function reachesState(text: string, home: string): boolean {
  const own = withoutTrailingSlashes(home.replace(/\\/g, '/')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const spelled = String.raw`(?:(?<!\w)~|\$\{?(?:env:)?(?:HOME|USERPROFILE)\}?${own ? `|${own}` : ''})\)?`
  const joined = String.raw`(?:["']?/["']?|(?:[\s,"']|-ChildPath:?)+/?)`
  return new RegExp(String.raw`${spelled}${joined}\.dethernety(?![\w.-])`, 'i').test(text)
}

// ── the parts of a command ───────────────────────────────────────────────────────────────────────

/** A command that lists or reads what a path names, up to the end of a path that names the whole environment. */
const ENVIRONMENT = /^(?:get-childitem|gci|dir|ls|get-item|gi|get-content|gc|cat|type)\s+(?:-(?:literal)?path[\s:]+)?["']?env:[/*]*["']?/i

/**
 * Whether the part prints the whole environment, values included, as `printenv` does; options, a redirect or a comment may
 * follow the path. One variable, some by name, or the names alone (`-Name`) are no listing.
 */
export function listsEnvironment(part: string): boolean {
  const start = ENVIRONMENT.exec(part)
  if (!start) return false
  const rest = part.slice(start[0].length).split(/\s#/, 1)[0]!.trimEnd()
  return /^(?:$|\s*[\d*]?>|\s+-)/.test(rest) && !/\s-name(?![\w-])/i.test(rest)
}

/**
 * The command's parts, each of which may be a command of its own: split at `;`, `|`, `&`, line ends and assignments, and
 * again at `(`, `)`, `{` and `}` too. Both are given, as a command's options may stand after a `$(…)` in it. A lone `env`
 * the brackets give, or one right between two `|`, is left out: it is far more often a pattern or a property
 * (`\.(key|env)$`, `token|env|key`, `{env}`) than the command.
 */
export function powerShellParts(command: string): string[] {
  const text = straightened(command).replace(ASSIGNMENT, ';').replace(/\|env(?=\|)/g, '|')
  const whole = text.split(/[;|&\r\n]/).map((p) => p.trim())
  const inner = text.split(/[;|&\r\n(){}]/).map((p) => p.trim()).filter((p) => p !== 'env')
  return [...new Set([...whole, ...inner])].filter(Boolean)
}

// ── the judgement ────────────────────────────────────────────────────────────────────────────────

/**
 * What a PowerShell command reaches that the guard refuses, or null. `every` is called between stretches of work and may
 * throw to stop it.
 */
export function powerShellFinding(command: string, home: string, every: () => void = () => undefined): PowerShellFinding | null {
  if (commandRunsKeychainSecret(command.replace(ASSIGNMENT, ';').replace(LONE_STAR, ' '))) return { kind: 'keychain' }
  every()
  // Doubled slashes and `/./` read as one, as the file system reads them.
  const text = straightened(command).replace(/\/(?:\.?\/)+/g, '/')
  if (reachesState(text, home)) return { kind: 'state' }
  const seen = new Set<string>()
  let judged = 0
  let folder = ''
  for (const word of commandWords(withoutValues(text))) {
    // `a,b`, `-Path:a`, `a::$DATA`, `k=a` and `@a` hold names beside the word as a whole.
    const pieces = word.split(/[,:=@]/)
    // A sign-in's path given in parts, as `Join-Path` and `[IO.Path]::Combine` take it: `'.aws' 'credentials'`, with
    // or without the parameter's name between them.
    for (const piece of pieces) {
      if (!piece || CHILD_PATH.test(piece)) continue
      const found = folder ? judgeName(`${folder}/${withoutTrailing(piece, '.')}`) : null
      if (found) return found
      const path = withoutTrailingSlashes(piece)
      const last = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
      folder = SIGN_IN_FOLDERS.has(last) ? last : ''
    }
    for (const piece of [word, ...pieces]) {
      if (seen.has(piece)) continue
      seen.add(piece)
      if (++judged % 1024 === 0) every()
      // Windows drops the dots a name ends with; `.env*` names `.env` too.
      const name = withoutTrailing(piece, '.')
      const stem = withoutTrailing(name, '*')
      const found = (name && judgeName(name)) || (stem && stem !== name && judgeName(stem)) || null
      if (found) return found
    }
  }
  return null
}
