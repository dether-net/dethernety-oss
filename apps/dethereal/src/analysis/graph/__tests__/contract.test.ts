/**
 * The contract types are the query contract's own: every declaration in `contract.ts` equals the declaration of the
 * same name in the contract document's `ts` blocks, and the other way round, so a change on one side without the
 * other fails here, naming the document's section. The `DtGraphTools` class there is `GraphPort` here, constructor
 * aside.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TECHNIQUE_ID_PATTERN } from '@dethernety/dt-core/graph-routes'

const DOC = path.resolve(__dirname, '../../../../../../docs/architecture/dethernety-graph-tools/query-contract.md')
const CONTRACT = path.resolve(__dirname, '../contract.ts')
const PORT = path.resolve(__dirname, '../port.ts')

interface Declaration { readonly name: string; readonly section: string; readonly text: string }

/** Comments out, `export` out, every run of white space one space. */
function normalised(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/^export /, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const START = /^(?:export )?(?:interface|type|class) ([A-Za-z_]\w*)/

/** The top-level declarations of a source: each runs from its first line to the next declaration's. */
function declarationsOf(source: string, section: string): Declaration[] {
  const out: Array<{ name: string; lines: string[] }> = []
  for (const line of source.split('\n')) {
    const m = START.exec(line)
    if (m) out.push({ name: m[1]!, lines: [line] })
    else out.at(-1)?.lines.push(line)
  }
  return out.map((d) => ({ name: d.name, section, text: normalised(d.lines.join('\n')) }))
}

/** The declarations of the document's `ts` blocks, each with the heading it sits under. */
function documentDeclarations(doc: string): Declaration[] {
  const out: Declaration[] = []
  let section = '(top)'
  let block: string[] | null = null
  for (const line of doc.split('\n')) {
    if (block) {
      if (line.startsWith('```')) {
        out.push(...declarationsOf(block.join('\n'), section))
        block = null
      } else block.push(line)
    } else if (line.startsWith('```ts')) block = []
    else if (/^#{2,3} /.test(line)) section = line.replace(/^#+ /, '')
  }
  return out
}

const docDecls = documentDeclarations(readFileSync(DOC, 'utf8'))
const codeDecls = declarationsOf(readFileSync(CONTRACT, 'utf8').replace(/^\/\*\*[\s\S]*?\*\/\n/, ''), 'contract.ts')
const portDecls = declarationsOf(readFileSync(PORT, 'utf8'), 'port.ts')

/** The members of a class or interface body: what lies between its outer braces. */
const body = (text: string) => text.slice(text.indexOf('{') + 1, text.lastIndexOf('}')).trim()

describe('the contract types match the query contract document (blob 979284de33fe0cf9a2e508bb95d1b8225a7f4438)', () => {
  const docTypes = docDecls.filter((d) => d.name !== 'DtGraphTools')

  it('finds the document\'s declarations, once each', () => {
    expect(docTypes.length).toBeGreaterThanOrEqual(20)
    const names = docDecls.map((d) => d.name)
    expect(new Set(names).size).toBe(names.length)
    for (const name of ['ReachArgs', 'OriginSpec', 'ResultCommon', 'Hop', 'ReachResult', 'GraphToolsOutcome', 'DtGraphTools']) expect(names).toContain(name)
  })

  for (const doc of docDecls.filter((d) => d.name !== 'DtGraphTools')) {
    it(`section "${doc.section}": ${doc.name}`, () => {
      const code = codeDecls.find((d) => d.name === doc.name)
      expect(code, `the contract's section "${doc.section}" declares ${doc.name}, which contract.ts lacks`).toBeDefined()
      expect(code!.text, `the contract's section "${doc.section}": ${doc.name} differs from contract.ts`).toBe(doc.text)
    })
  }

  it('declares nothing the document does not', () => {
    const extra = codeDecls.map((d) => d.name).filter((n) => !docTypes.some((d) => d.name === n))
    expect(extra, 'contract.ts declares types the contract document does not').toEqual([])
  })

  it('section "The client: DtGraphTools": GraphPort has the class\'s methods, with the same signatures', () => {
    const cls = docDecls.find((d) => d.name === 'DtGraphTools')!
    const port = portDecls.find((d) => d.name === 'GraphPort')
    expect(port).toBeDefined()
    const methods = body(cls.text).replace(/^constructor\([^)]*\) /, '')
    expect(body(port!.text), 'the contract\'s section "The client: DtGraphTools" differs from GraphPort').toBe(methods)
  })

  it("the technique pattern the client checks is the document's", () => {
    const stated = /`techniqueIds` keeps at most 10 entries matching the ATT&CK technique pattern `([^`]+)`/.exec(readFileSync(DOC, 'utf8'))
    expect(stated, 'the document no longer states the technique pattern').not.toBeNull()
    expect(TECHNIQUE_ID_PATTERN.source).toBe(stated![1])
    expect(TECHNIQUE_ID_PATTERN.flags).toBe('')
  })
})

describe('the fence reader itself', () => {
  it('sees a changed member, a dropped declaration and an added one', () => {
    const base = '## A\n\n```ts\ninterface X {\n  a: string   // note\n}\n\ntype Y = 1 | 2\n```\n'
    const read = (doc: string) => documentDeclarations(doc).map((d) => `${d.section}|${d.name}|${d.text}`)
    expect(read(base)).toEqual(['A|X|interface X { a: string }', 'A|Y|type Y = 1 | 2'])
    expect(read(base.replace('a: string', 'a: number'))).toContain('A|X|interface X { a: number }')
    expect(read(base.replace('type Y = 1 | 2\n', ''))).toEqual(['A|X|interface X { a: string }'])
    expect(read(base.replace('```\n', 'type Z = 3\n```\n'))).toContain('A|Z|type Z = 3')
    // Comments and layout are not the contract.
    expect(read(base.replace('  a: string   // note', '  a:   string'))).toEqual(read(base))
  })
})
