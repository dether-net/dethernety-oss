/**
 * The save's fault hook is developer-only: the shipped options drop it from the bundle (no variable name, no fault
 * kind), and only the developer build keeps it. Built here from the save tool itself, which reaches the hook.
 */
import { describe, it, expect, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'tsup'
import { devBuildDefine, shippedBuild } from '../shipped-build.js'

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const HOOK_STRINGS = ['DETHEREAL_DEV_FAULT', 'timeout_after', 'crash_at', 'throw_at']
const dirs: string[] = []

async function bundleText(define: Record<string, string>): Promise<string> {
  const cacheDir = path.join(pkgRoot, 'node_modules', '.cache')
  fs.mkdirSync(cacheDir, { recursive: true })
  const outDir = fs.mkdtempSync(path.join(cacheDir, 'dethereal-dev-fault-'))
  dirs.push(outDir)
  // The shipped options without the whole-bundle checks, which judge the server's entry, not this one.
  await build({ ...shippedBuild, esbuildPlugins: [], define, config: false, entry: { save: path.join(pkgRoot, 'src', 'tools', 'interview-save.tool.ts') }, outDir, clean: false, silent: true })
  return fs.readdirSync(outDir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(outDir, f), 'utf8')).join('\n')
}

describe('the save\'s fault hook', () => {
  afterAll(() => {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })

  it('is not in a shipped build, and is in the developer build', async () => {
    const shipped = await bundleText(shippedBuild.define as Record<string, string>)
    for (const s of HOOK_STRINGS) expect(shipped, s).not.toContain(s)
    expect(shipped).toContain('interview_save')
    const dev = await bundleText({ ...(shippedBuild.define as Record<string, string>), ...devBuildDefine })
    expect(dev).toContain('DETHEREAL_DEV_FAULT')
  }, 120_000)
})
