/**
 * The secret guard on Claude Code's PowerShell tool: a command is judged by the names its text holds. The commands are
 * in `fixtures/powershell`, one a line, in four lists: allowed, refused, and what a check by name gets wrong either way
 * (`mentioned`: refused though it reads nothing; `missed`: allowed though it reaches a secret), pinned so a change shows.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { rawEventFrom, type RawEvent } from '../config-guard.js'
import { runCli } from '../index.js'
import { POWERSHELL_MAX_LENGTH, powerShellFinding, powerShellParts } from '../powershell-names.js'
import { decideSecretAccess, type SecretGuardEnv } from '../secret-guard.js'
import { crafted } from '../../test-setup/crafted-input.js'

const HOME = '/home/dev'
// No project root, and a folder that does not exist: the text alone decides.
const env: SecretGuardEnv = { env: { HOME }, cwd: '/work/app', platform: 'linux', now: () => 0 }
const event = (tool_input: unknown) => rawEventFrom(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_input, cwd: '/work/app' }))
const decide = (raw: RawEvent, g = env) => decideSecretAccess(raw, g)
const powershell = (command: string) => decide(event({ command }))
const reason = (command: string) => {
  const d = powershell(command)
  return d.deny ? d.reason : 'allowed'
}

const commands = (list: string) =>
  readFileSync(path.join(import.meta.dirname, 'fixtures', 'powershell', `${list}.txt`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() && !line.startsWith('## '))
const wrongly = (list: string, denied: boolean) =>
  commands(list).filter((line) => powershell(line.replaceAll('⏎', '\n').replaceAll('@HOME@', HOME)).deny !== denied)

describe('a PowerShell command, by the names it holds', () => {
  it('holds each list of commands', () => {
    expect(['allowed', 'refused', 'mentioned', 'missed'].filter((list) => commands(list).length === 0)).toEqual([])
  })

  it('runs when it reaches no secret', () => {
    expect(wrongly('allowed', false)).toEqual([])
  })

  it('is refused when it reaches a secret or prints values', () => {
    expect(wrongly('refused', true)).toEqual([])
  })

  it('is refused when it only mentions a secret file', () => {
    expect(wrongly('mentioned', true)).toEqual([])
  })

  it('runs when the name is not in its text (the documented limits)', () => {
    expect(wrongly('missed', false)).toEqual([])
  })

  it('is refused with the reason that fits, and never sent to a search it would refuse', () => {
    expect(reason('Get-Content .env')).toMatch(/^dethereal-secret-guard: \.env is a secret file \(by its name\).*write it without the name\. Do not reach the file by another spelling\.$/)
    expect(reason('Get-Content .env')).not.toMatch(/grep|git ls-files/)
    expect(reason('gc ~\\.dethernety\\waiver.key')).toMatch(/own folder in the home directory/)
    expect(reason('gc ~\\.codex\\auth.json')).toMatch(/harness's own sign-in/)
    expect(reason('$p = security dump-keychain')).toMatch(/keychain/)
    expect(reason('$c = terraform output -json')).toMatch(/`terraform output -json` prints configuration values/)
    expect(reason('gci env: | sls NODE')).toMatch(/`gci env:` prints configuration values/)
  })

  it("reads the home directory's own path, whichever separators it is written with, and no other", () => {
    const at = (home: string, command: string) => powerShellFinding(command, home)?.kind
    expect(at('C:\\Users\\dev', 'gci C:\\Users\\dev\\.dethernety')).toBe('state')
    expect(at('C:\\Users\\dev\\', 'gci c:/users/DEV/.dethernety')).toBe('state')
    expect(at('C:\\Users\\dev', 'gci C:\\Users\\other\\.dethernety')).toBeUndefined()
    expect(at('/home/a.b', 'gci /home/a.b/.dethernety')).toBe('state')
    expect(at('/home/a.b', 'gci /home/axb/.dethernety')).toBeUndefined()
    expect(at('', 'gci /.dethernety')).toBeUndefined()
  })

  it('gives the parts of a command split with and without its brackets', () => {
    const parts = powerShellParts('$x = kubectl get secret $(Get-Name) -o yaml')
    expect(parts).toContain('kubectl get secret $(Get-Name) -o yaml')
    expect(parts).toContain('Get-Name')
  })
})

describe('a PowerShell call the guard cannot judge is refused', () => {
  it('with no command, or one that is no text', () => {
    for (const input of [{}, { command: '' }, { command: 7 }, { command: ['gc', 'a.txt'] }, null]) {
      const d = decide(event(input))
      expect([input, d.deny && d.reason]).toEqual([input, expect.stringContaining('the call carries no command')])
    }
  })

  it('with an event that cannot be read: by the command recovered from it, or refused when there is none', () => {
    const lost = (fields: Record<string, string>): RawEvent => ({ text: null, fields: new Map(Object.entries(fields).map(([k, v]) => [k, [v]])) })
    expect(decide(lost({ tool_name: 'PowerShell' })).deny).toBe(true)
    expect(decide(lost({ tool_name: 'PowerShell', command: 'gc .env' })).deny).toBe(true)
    expect(decide(lost({ tool_name: 'PowerShell', command: 'git status' })).deny).toBe(false)
    expect(decide(lost({})).deny).toBe(true)
  })

  it('longer than the guard checks, and asks for shorter ones', () => {
    const at = (length: number) => powershell(crafted(length, 'a', 'Write-Output '))
    expect(at(POWERSHELL_MAX_LENGTH).deny).toBe(false)
    const over = at(POWERSHELL_MAX_LENGTH + 1)
    expect(over.deny && over.reason).toMatch(/longer than 256 KiB.*Split it into shorter commands/)
  })

  it('past the deadline', () => {
    let clock = 0
    const d = decide(event({ command: 'git status' }), { ...env, now: () => (clock += 60_000) })
    expect(d.deny && d.reason).toMatch(/ran out of time/)
  })

  it('through the hook as Claude Code runs it', async () => {
    const answer = async (command: string) => {
      const out: string[] = []
      const io = { stdout: (s: string) => out.push(s), stderr: () => undefined, guardEvent: async () => event({ command }) }
      expect(await runCli(['hook', 'secret-guard', '--harness', 'claude'], io as never)).toBe(0)
      return out.length ? (JSON.parse(out.join('')) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision : 'run'
    }
    expect(await answer('Get-Content .env')).toBe('deny')
    expect(await answer('git status')).toBe('run')
  })
})

describe('a PowerShell command is judged in time linear in its length', () => {
  // The processor time this process uses, in milliseconds, after one call to warm up: other work on the machine does not
  // count, as it would on the clock.
  const used = (run: () => unknown) => {
    run()
    const before = process.cpuUsage()
    run()
    const { user, system } = process.cpuUsage(before)
    return (user + system) / 1000
  }
  // Growth over a fourfold length, not a bound on the time: linear gives 4, quadratic 16. Small times are floored, so
  // noise does not read as growth.
  const grows = (unit: string, head = '') => {
    const best = (length: number) => Math.min(...[0, 1, 2].map(() => used(() => powershell(crafted(length, unit, head)))))
    return best(64 * 1024) / Math.max(best(16 * 1024), 5)
  }

  it.each([
    ['open braces', '${'],
    ['closing and opening brackets', ')['],
    ['variables with members', '$a.b'],
    ['open templates', '{.a'],
    ['wildcards', '.e*'],
    ['slashes', '/'],
    ['slashes and dots', '/.'],
    ['home spellings', '~ '],
    ['the home path', '/home/dev'],
    ['commas and quotes after a home', '," ', '~'],
    ['assignments', '$a ='],
    ['blanks', ' ', '$a'],
    ['pairs', 'a=b '],
    ['sign-in folders', '.aws '],
    ['open quoted members', "$a.'b "],
    ['stars', '* '],
    ['options of an environment listing', ' -nam', 'dir env:'],
    ['blanks after an environment listing', ' ', 'dir env:'],
  ])('%s', (_name, unit, head = '') => {
    expect(grows(unit, head)).toBeLessThan(10)
  })
})
