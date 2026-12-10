/**
 * Developer builds only: a fault injected into a save, to rehearse a timeout, a crash and a slow platform. Read once
 * from `DETHEREAL_DEV_FAULT=<kind>:<step>[:<ms>]`, it fires once per process: at the first call (or commit) that
 * reaches its step, so a retry after it runs clean. A shipped build never loads this module (it is imported behind a
 * build-time switch that is off there, so the bundler drops it).
 */
import { SAVE_STEPS, type SaveStep } from './entry.js'
import type { FaultHook } from './steps.js'

const KINDS = ['timeout_after', 'crash_at', 'throw_at', 'delay'] as const
type Kind = (typeof KINDS)[number]
const MAX_DELAY_MS = 120_000
/** How far past the call's deadline a held answer is released. */
const PAST_DEADLINE_MS = 2_000
/** The exit code of an injected crash. */
export const CRASH_EXIT = 70

export interface Fault {
  kind: Kind
  step: SaveStep
  ms?: number
}

/** The fault the variable names, or null (an unknown or malformed one is ignored, with a line on stderr). */
export function parseFault(value: string | undefined): Fault | null {
  if (!value) return null
  const [kind, step, ms, ...rest] = value.split(':')
  const ok = (KINDS as readonly string[]).includes(kind ?? '') && (SAVE_STEPS as readonly string[]).includes(step ?? '') && rest.length === 0
  const delay = kind === 'delay' ? Number(ms) : undefined
  if (!ok || (kind === 'delay' ? !Number.isSafeInteger(delay) || delay! < 0 || delay! > MAX_DELAY_MS : ms !== undefined)) {
    process.stderr.write('[dethereal] DETHEREAL_DEV_FAULT is not <kind>:<step>[:<ms>]; no fault injected\n')
    return null
  }
  return { kind: kind as Kind, step: step as SaveStep, ...(delay !== undefined ? { ms: delay } : {}) }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The hook for one fault. `exit` is the process's, unless a test passes its own. */
export function faultHook(fault: Fault, exit: (code: number) => void = (code) => process.exit(code)): FaultHook {
  let fired = false
  return {
    async call<T>(step: SaveStep, run: () => Promise<T>, deadline: number): Promise<T> {
      if (fired || step !== fault.step || fault.kind === 'crash_at') return run()
      fired = true
      if (fault.kind === 'throw_at') throw new Error('injected fault')
      if (fault.kind === 'delay') await sleep(fault.ms ?? 0)
      const result = await run()
      if (fault.kind === 'timeout_after') await sleep(Math.max(0, deadline - Date.now()) + PAST_DEADLINE_MS)
      return result
    },
    committed(step: SaveStep): void {
      if (fired || fault.kind !== 'crash_at' || step !== fault.step) return
      fired = true
      try {
        exit(CRASH_EXIT)
      } catch (err) {
        // A test's exit throws instead of ending the process: marked, so the save passes it on as the process's end.
        if (err && typeof err === 'object') Object.defineProperty(err, PROCESS_EXIT, { value: true })
        throw err
      }
    },
  }
}

/** The mark a crash's thrown exit carries (tests): the save treats it as the process ending there. */
export const PROCESS_EXIT = Symbol.for('dethereal.save.processExit')

let loaded: FaultHook | null | undefined
/** The process's fault, read once. */
export function faultFromEnv(): FaultHook | null {
  if (loaded === undefined) {
    const fault = parseFault(process.env.DETHEREAL_DEV_FAULT)
    loaded = fault ? faultHook(fault) : null
  }
  return loaded
}
