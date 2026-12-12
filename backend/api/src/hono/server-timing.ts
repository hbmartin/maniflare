import type { Context } from 'hono'

import type { AppEnv } from './auth'

// The Server-Timing header on API responses: where a request's time went,
// readable in the browser's network panel next to its own timings.
//
// In a Worker, the clock moves only across I/O (Spectre mitigation), so these
// show time spent waiting on KV, D1 and other services. CPU work between two
// awaits, such as loading the API module, reads as 0 here: Workers
// Observability reports CPU time.

export type Timing = { name: string; dur: number }

/** Timings gathered for this request, when the API's middleware asks. */
export type TimingVariables = { timings?: Timing[] }

const now = () => performance.now()

/** Starts gathering timings for `c`; `serverTiming` reports them. */
export function startTimings(c: Context<AppEnv>) {
  c.set('timings', [])
  return now()
}

/**
 * Runs `fn`, adding how long it took to the response's Server-Timing as
 * `name`. Without the API's middleware (the realtime upgrade), just runs it.
 */
export async function timed<T>(
  c: Context<AppEnv>,
  name: string,
  fn: () => Promise<T>
): Promise<T> {
  const timings = c.get('timings')
  if (!timings) return fn()
  const start = now()
  try {
    return await fn()
  } finally {
    timings.push({ name, dur: now() - start })
  }
}

/** The Server-Timing value for `timings`, ending with `total` since `start`. */
export function serverTiming(timings: Timing[], start: number) {
  return [...timings, { name: 'total', dur: now() - start }]
    .map(({ name, dur }) => `${name};dur=${dur.toFixed(1)}`)
    .join(', ')
}
