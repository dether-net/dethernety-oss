/**
 * One graph call in flight per server process. The platform's graph module allows one call per caller at a time and
 * answers a second with `busy`, so the analysis tools queue their calls here, first come first served. A call that
 * fails releases the slot for the next one, and its failure reaches its own caller only.
 */

export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve()
  private running = 0

  /** Whether a call is running now. */
  get inFlight(): boolean {
    return this.running > 0
  }

  /** Runs `call` once every call queued before it has settled; resolves or rejects as `call` does. */
  run<T>(call: () => Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      this.running++
      try {
        return await call()
      } finally {
        this.running--
      }
    })
    // The next call waits for this one to settle, whether it succeeded or not.
    this.tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}

/** The process's queue for graph calls. */
export const graphQueue = new SerialQueue()
