import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'

import type { QueuedEmail } from 'shared/email/send'
import { CRON_WALL_TIME_MS, WORKFLOW_STEP_TIMEOUT_MS } from 'shared/jobs/budget'
import type { JobParams } from 'shared/jobs/run-job'
import { createOutbox } from 'shared/realtime/outbox'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { backgroundOrigin } from './origin'

// Work that isn't a request: the cron trigger's minute, the email queue, and
// the long scheduled jobs' Workflow. Each runs in a runtime context like a
// request's, with its own outbox for realtime broadcasts. Absolute links use
// INSTANCE_URL, or the origin requests last came to (./origin.ts), as there
// is no request to take one from.

type WaitUntil = { waitUntil(promise: Promise<unknown>): void }

const inBackground = async <T>(
  env: Env,
  ctx: WaitUntil,
  fn: () => Promise<T>
) => {
  const waitUntil = (promise: Promise<unknown>) => ctx.waitUntil(promise)
  const origin = await backgroundOrigin(env)
  return runWithContext(
    { env, waitUntil, outbox: createOutbox(env, waitUntil), origin },
    fn
  )
}

/** Every minute: starts the scheduled jobs that are due. */
export const scheduled = (
  controller: { scheduledTime: number },
  env: Env,
  ctx: WaitUntil
) => {
  const invocationDeadlineAt = Date.now() + CRON_WALL_TIME_MS
  return inBackground(env, ctx, async () => {
    const { dispatchScheduled } = await import('scheduler/dispatch')
    await dispatchScheduled(controller.scheduledTime, invocationDeadlineAt)
  })
}

/** The email queue's consumer. */
export const queue = (
  batch: MessageBatch<QueuedEmail>,
  env: Env,
  ctx: WaitUntil
) =>
  inBackground(env, ctx, async () => {
    const { handleEmailBatch } = await import('shared/email/consumer')
    await handleEmailBatch(batch, env)
  })

/**
 * A long scheduled job, run as one step: retried twice if it fails, and
 * stopped after 30 minutes. The step holds the job's lease as this instance,
 * so a retry takes it back, and the instance lets go of it once it fails for
 * good.
 *
 * An inline job comes here only as an Admin's manual run. It isn't retried:
 * its own firings run it again soon, and a retry would hold the job, and
 * skip those firings, for as long as it waited.
 */
export class JobWorkflow extends WorkflowEntrypoint<Env, JobParams> {
  async run(event: WorkflowEvent<JobParams>, step: WorkflowStep) {
    const { job } = event.payload
    try {
      const { JOBS } = await import('shared/jobs/catalog')
      return await step.do(
        job,
        {
          retries: {
            limit: JOBS[job].mode === 'inline' ? 0 : 2,
            delay: '5 minutes',
            backoff: 'exponential',
          },
          timeout: WORKFLOW_STEP_TIMEOUT_MS,
        },
        () => {
          // Each attempt has its own timeout.
          const invocationDeadlineAt = Date.now() + WORKFLOW_STEP_TIMEOUT_MS
          return inBackground(this.env, this.ctx, async () => {
            const { runScheduledJob } = await import('scheduler/dispatch')
            const result = await runScheduledJob(job, {
              owner: event.instanceId,
              startedAt: event.payload.startedAt ?? event.timestamp.getTime(),
              reserved: event.payload.reserved,
              invocationDeadlineAt,
            })
            if (result === 'busy' && event.payload.reserved)
              throw new NonRetryableError('Manual job reservation was lost')
            return result
          })
        }
      )
    } catch (err) {
      await step.do(`${job}: release`, () =>
        // Lease cleanup only needs D1, even if the job couldn't read its origin.
        runWithContext(
          {
            env: this.env,
            waitUntil: (promise) => this.ctx.waitUntil(promise),
          },
          async () => {
            const { releaseJobLease } = await import('shared/jobs/run-job')
            await releaseJobLease(job, event.instanceId)
          }
        )
      )
      throw err
    }
  }
}
