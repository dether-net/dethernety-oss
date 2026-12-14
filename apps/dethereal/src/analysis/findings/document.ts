/**
 * One findings file as a YAML document, edited in place so a person's comments and key order survive every write.
 *
 * The file:
 *
 *   version: 1
 *   platform_model_id: <the platform model's id>
 *   next_id: 4
 *   findings:
 *     - id: F-001
 *       …
 *
 * Parsing never throws on content. Every problem is a line number and a code, never the text found there, because
 * the file may come from a cloned repository. While any problem stands, every write is refused. Aliases are refused
 * outright, and the file is capped at 256 KiB before it is parsed.
 */

import { Document, LineCounter, Scalar, YAMLMap, YAMLSeq, isMap, isScalar, isSeq, parseDocument, visit, type Node } from 'yaml'
import { FINDINGS_DIR, FindingsFileError, MAX_FILE_BYTES } from './paths.js'

export const FINDINGS_VERSION = 1
const TOP_KEYS = new Set(['version', 'platform_model_id', 'next_id', 'findings'])
const ID = /^F-(\d{3,9})$/
/** The highest id number, so every id written parses back. */
export const MAX_ID = 999_999_999
/** Values are written as they are, never as aliases of one another. */
const NODE_OPTIONS = { aliasDuplicateObjects: false } as const

export interface Problem {
  line: number
  code: string
}

/** A further check on one finding entry, returning a problem code or null. */
export type EntryCheck = (entry: YAMLMap) => string | null

export interface ParseOptions {
  entryCheck?: EntryCheck
  /** Names the file in errors; relative to the working folder. */
  rel?: string
}

export function idOf(n: number): string {
  return `F-${String(n).padStart(3, '0')}`
}

export class FindingsDocument {
  private constructor(
    private readonly doc: Document,
    readonly problems: Problem[],
    private readonly rel: string,
  ) {}

  /** Parse a findings file. Problems are collected, never thrown. */
  static parse(bytes: Buffer | string, options: ParseOptions = {}): FindingsDocument {
    const rel = options.rel ?? `${FINDINGS_DIR}/?`
    const size = typeof bytes === 'string' ? Buffer.byteLength(bytes, 'utf8') : bytes.length
    if (size > MAX_FILE_BYTES) return new FindingsDocument(new Document(), [{ line: 1, code: 'too_large' }], rel)
    let text: string
    try {
      text = typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return new FindingsDocument(new Document(), [{ line: 1, code: 'not_utf8' }], rel)
    }
    const lines = new LineCounter()
    // Aliases are refused below; nothing here ever expands one (the document is never turned into plain values whole).
    const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false, uniqueKeys: true })
    const at = (offset: number | undefined) => (offset === undefined ? 1 : lines.linePos(offset).line)
    const lineOf = (node: unknown) => at((node as Node | null)?.range?.[0])
    const problems: Problem[] = [...doc.errors, ...doc.warnings].map((e) => ({ line: at(e.pos[0]), code: e.code }))
    visit(doc, {
      Alias(_, node) {
        problems.push({ line: lineOf(node), code: 'alias' })
      },
    })
    if (problems.length === 0) problems.push(...structureProblems(doc, lineOf, options.entryCheck))
    problems.sort((a, b) => a.line - b.line)
    return new FindingsDocument(doc, problems, rel)
  }

  /** A new findings file for a platform model. */
  static create(platformModelId: string, rel?: string): FindingsDocument {
    const doc = new Document({ version: FINDINGS_VERSION, platform_model_id: platformModelId, next_id: 1, findings: [] })
    ;(doc.get('findings', true) as YAMLSeq).flow = false
    doc.commentBefore = ' Findings from Dethereal\'s architecture analysis of one platform model.\n' +
      ' Edit the text by hand if you like; ids are never reused, and a file that does not parse blocks every write.'
    return new FindingsDocument(doc, [], rel ?? `${FINDINGS_DIR}/?`)
  }

  get writable(): boolean {
    return this.problems.length === 0
  }

  /** The platform model id the file claims, read even when other parts have problems; null when it can't be read. */
  get platformModelId(): string | null {
    if (!isMap(this.doc.contents)) return null
    const id = this.doc.get('platform_model_id')
    return typeof id === 'string' && id.length > 0 ? id : null
  }

  get lines(): number[] {
    return [...new Set(this.problems.map((p) => p.line))]
  }

  private entries(): YAMLMap[] {
    const seq = this.doc.get('findings', true)
    return isSeq(seq) ? (seq.items.filter((e) => isMap(e)) as YAMLMap[]) : []
  }

  ids(): string[] {
    return this.entries().map((e) => String(e.get('id')))
  }

  entry(id: string): YAMLMap | undefined {
    return this.entries().find((e) => e.get('id') === id)
  }

  private assertWritable(): void {
    if (!this.writable) throw new FindingsFileError('unparsable', this.rel, this.lines)
  }

  /**
   * The id the next finding gets: past `next_id` and past every id in the file, so an id is never reused while the
   * file keeps its `next_id`. A person who deletes the last finding and lowers `next_id` by hand can bring its number
   * back; nothing in the file remembers it then.
   */
  nextId(): number {
    const stored = Number(this.doc.get('next_id'))
    const highest = Math.max(0, ...this.ids().map((id) => Number(ID.exec(id)?.[1] ?? 0)))
    return Math.max(Number.isInteger(stored) ? stored : 1, highest + 1)
  }

  /** Append a finding; its id comes first, then `fields` in their order. Returns the id. */
  add(fields: Record<string, unknown>): string {
    this.assertWritable()
    const n = this.nextId()
    if (n > MAX_ID) throw new FindingsFileError('too_large', this.rel)
    const id = idOf(n)
    const seq = this.doc.get('findings', true) as YAMLSeq
    if (seq.items.length === 0) seq.flow = false
    const { id: _ignored, ...rest } = fields
    seq.add(this.doc.createNode({ id, ...rest }, NODE_OPTIONS))
    this.doc.set('next_id', n + 1)
    return id
  }

  /** Change fields of one finding in place; `undefined` removes a field. Comments and order are kept. */
  update(id: string, changes: Record<string, unknown>): void {
    this.assertWritable()
    const entry = this.entry(id)
    if (!entry) throw new FindingsFileError('changed', this.rel)
    for (const [key, value] of Object.entries(changes)) {
      if (key === 'id') continue
      if (value === undefined) entry.delete(key)
      else if (entry.has(key) && isScalar(entry.get(key, true)) && !isObject(value)) (entry.get(key, true) as Scalar).value = value
      else entry.set(key, this.doc.createNode(value, NODE_OPTIONS))
    }
  }

  toString(): string {
    this.assertWritable()
    return this.doc.toString({ lineWidth: 0 })
  }
}

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null
}

function structureProblems(doc: Document, lineOf: (node: unknown) => number, entryCheck?: EntryCheck): Problem[] {
  const top = doc.contents
  if (!isMap(top)) return [{ line: lineOf(top), code: 'not_a_map' }]
  const problems: Problem[] = []
  for (const pair of top.items) {
    const key = isScalar(pair.key) ? pair.key.value : undefined
    if (typeof key !== 'string' || !TOP_KEYS.has(key)) problems.push({ line: lineOf(pair.key), code: 'unknown_key' })
  }
  const field = (key: string) => top.get(key, true) as Node | undefined
  if (doc.get('version') !== FINDINGS_VERSION) problems.push({ line: lineOf(field('version') ?? top), code: 'version' })
  const modelId = doc.get('platform_model_id')
  if (typeof modelId !== 'string' || modelId.length === 0) problems.push({ line: lineOf(field('platform_model_id') ?? top), code: 'platform_model_id' })
  const next = doc.get('next_id')
  if (typeof next !== 'number' || !Number.isInteger(next) || next < 1 || next > MAX_ID + 1) problems.push({ line: lineOf(field('next_id') ?? top), code: 'next_id' })
  const seq = field('findings')
  if (!isSeq(seq)) {
    problems.push({ line: lineOf(seq ?? top), code: 'findings' })
    return problems
  }
  const seen = new Set<string>()
  for (const entry of seq.items) {
    if (!isMap(entry)) {
      problems.push({ line: lineOf(entry), code: 'entry_not_a_map' })
      continue
    }
    const id = entry.get('id')
    // One spelling per number (F-001, never F-0001), so two entries can't share a number.
    if (typeof id !== 'string' || !ID.test(id) || idOf(Number(ID.exec(id)?.[1])) !== id) {
      problems.push({ line: lineOf(entry.get('id', true) ?? entry), code: 'entry_id' })
    } else if (seen.has(id)) {
      problems.push({ line: lineOf(entry.get('id', true)), code: 'duplicate_id' })
    } else {
      seen.add(id)
    }
    const code = entryCheck?.(entry)
    if (code) problems.push({ line: lineOf(entry), code })
  }
  return problems
}
