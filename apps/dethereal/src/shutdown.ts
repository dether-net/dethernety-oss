/**
 * How the server ends: when the harness closes stdin, or sends SIGTERM or SIGINT, whichever comes first, once. A pending
 * sign-in would keep its listener (and the callback port) alive and could still write the session store, so it is
 * cancelled. A running save is given a few seconds, going on with its steps meanwhile; a harness that kills the server
 * sooner leaves it to the journal, and the next process's first save of that model replays it from there.
 */
import type { EventEmitter } from 'node:events'

export interface ShutdownHooks {
  /** What runs before the exit: each settles (or fails) on its own. */
  stop: Array<() => Promise<unknown>>
  exit: (code: number) => void
  stdin?: Pick<EventEmitter, 'once'>
  signals?: Pick<EventEmitter, 'once'>
  log?: (line: string) => void
}

/** The exit code of a shutdown a signal started, as a shell reports one: 128 and the signal's number. */
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143 } as const

/**
 * Install the triggers; the returned function is the shutdown itself (it runs once, whatever calls it). The exit code
 * is 0 for stdin closed, and the signal's for a signal. A second signal during the wait kills the process (the handlers
 * are `once`).
 */
export function installShutdown(hooks: ShutdownHooks): (why: string, code?: number) => void {
  let shuttingDown = false
  const shutdown = (why: string, code = 0) => {
    if (shuttingDown) return
    shuttingDown = true
    hooks.log?.(`${why}; shutting down`)
    void Promise.allSettled(hooks.stop.map((run) => Promise.resolve().then(run))).finally(() => hooks.exit(code))
  }
  hooks.stdin?.once('end', () => shutdown('stdin closed'))
  hooks.stdin?.once('close', () => shutdown('stdin closed'))
  for (const signal of ['SIGTERM', 'SIGINT'] as const) hooks.signals?.once(signal, () => shutdown(signal, SIGNAL_EXIT[signal]))
  return shutdown
}
