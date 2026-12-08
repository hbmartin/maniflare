import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'

import type { QueuedEmail } from 'shared/email/send'
import {
  CRON_WALL_TIME_MS,
  QUEUE_CONSUMER_WALL_TIME_MS,
  WORKFLOW_STEP_TIMEOUT_MS,
} from 'shared/jobs/budget'
import type { JobWorkflowParams } from 'shared/jobs/run-job'
import { log } from 'shared/monitoring/log'
import { createOutbox } from 'shared/realtime/outbox'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { backgroundOrigin } from './origin'

// Work that isn't a request: the cron trigger's minute, the email queue, and
// the long scheduled jobs' Workflow. Each runs in a runtime context like a
// request's. Scheduled jobs use an outbox and resolve the instance origin
// for links they build. The email queue uses the origin stored on each job.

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
) => {
  const invocationDeadlineAt = Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
  return runWithContext(
    { env, waitUntil: (promise) => ctx.waitUntil(promise) },
    async () => {
      const { handleEmailBatch } = await import('shared/email/consumer')
      await handleEmailBatch(batch, env, invocationDeadlineAt)
    }
  )
}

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
export class JobWorkflow extends WorkflowEntrypoint<Env, JobWorkflowParams> {
  async run(event: WorkflowEvent<JobWorkflowParams>, step: WorkflowStep) {
    const { payload } = event
    if ('kind' in payload) {
      try {
        return await step.do(
          'repair movement digest refusal',
          {
            retries: { limit: 60, delay: '1 minute', backoff: 'constant' },
            timeout: '1 minute',
          },
          () =>
            runWithContext(
              {
                env: this.env,
                waitUntil: (promise) => this.ctx.waitUntil(promise),
              },
              async () => {
                const { repairMovementDigestRefusal } = await import(
                  'shared/email/movement-digests'
                )
                await repairMovementDigestRefusal(payload)
              }
            )
        )
      } catch (err) {
        // A D1 error, which doesn't quote the email.
        log.error('Movement digest refusal repair failed', {
          digestId: payload.digestId,
          instanceId: event.instanceId,
          err,
        })
        throw err
      }
    }
    const { job, startedAt, reserved } = payload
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
              startedAt: startedAt ?? event.timestamp.getTime(),
              reserved,
              invocationDeadlineAt,
            })
            if (result === 'busy' && reserved)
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
