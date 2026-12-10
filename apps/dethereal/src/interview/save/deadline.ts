/**
 * The save's one way of racing a promise against a deadline: the promise runs on either way, and the timer is always
 * cleared.
 */

/** The deadline came first. */
export class Late extends Error {
  constructor() {
    super('deadline')
  }
}

/** The promise's value by the deadline, or null when the deadline comes first. */
export async function within<T>(p: Promise<T>, deadline: number, now: () => number = Date.now): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([p, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(0, deadline - now())) })])
    .finally(() => clearTimeout(timer))
}

/**
 * The call's value by the deadline, or `Late` thrown when the deadline comes first. A deadline already passed makes no
 * call at all.
 */
export async function beforeDeadline<T>(call: () => Promise<T>, deadline: number, now: () => number = Date.now): Promise<T> {
  if (deadline - now() <= 0) throw new Late()
  const got = await within(call().then((value) => ({ value })), deadline, now)
  if (got === null) throw new Late()
  return got.value
}
