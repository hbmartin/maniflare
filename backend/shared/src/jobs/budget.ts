import { MINUTE_MS } from 'common/util/time'

// How long a scheduled job's invocation may run. Kept apart from run-job so
// the Worker's entry can read it without loading the scheduler.

/** A cron invocation's wall-time limit. */
export const CRON_WALL_TIME_MS = 15 * MINUTE_MS
/** The jobs Workflow's step timeout. */
export const WORKFLOW_STEP_TIMEOUT_MS = 30 * MINUTE_MS
/** A queue consumer invocation's wall-time limit. */
export const QUEUE_CONSUMER_WALL_TIME_MS = 15 * MINUTE_MS
/** D1's duration limit for a query or an entire batch. */
export const D1_OPERATION_BUDGET_MS = 30_000

// The binding operation can still settle after the caller has timed out.
export async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  timeoutError: () => Error
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(timeoutError()), timeoutMs)
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A run that stopped at its time limit on purpose, leaving work for a later
 * run. It's recorded like a failure, so a Workflow retries it, but logged as
 * a warning.
 */
export class JobDeferredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JobDeferredError'
  }
}
