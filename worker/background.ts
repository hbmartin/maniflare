import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers'

import type { EmailJob } from 'shared/email/send'
import type { JobParams } from 'shared/jobs/run-job'
import { createOutbox } from 'shared/realtime/outbox'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'

// Work that isn't a request: the cron trigger's minute, the email queue, and
// the long scheduled jobs' Workflow. Each runs in a runtime context like a
// request's, with its own outbox for realtime broadcasts. Absolute links use
// INSTANCE_URL, as there is no request to take an origin from.

type WaitUntil = { waitUntil(promise: Promise<unknown>): void }

const inBackground = <T>(env: Env, ctx: WaitUntil, fn: () => Promise<T>) => {
  const waitUntil = (promise: Promise<unknown>) => ctx.waitUntil(promise)
  return runWithContext(
    { env, waitUntil, outbox: createOutbox(env, waitUntil) },
    fn
  )
}

/** Every minute: starts the scheduled jobs that are due. */
export const scheduled = (
  controller: { scheduledTime: number },
  env: Env,
  ctx: WaitUntil
) =>
  inBackground(env, ctx, async () => {
    const { dispatchScheduled } = await import('scheduler/dispatch')
    await dispatchScheduled(controller.scheduledTime)
  })

/** The email queue's consumer. */
export const queue = (batch: MessageBatch<EmailJob>, env: Env, ctx: WaitUntil) =>
  inBackground(env, ctx, async () => {
    const { handleEmailBatch } = await import('shared/email/consumer')
    await handleEmailBatch(batch, env)
  })

/**
 * A long scheduled job, run as one step: retried twice if it fails, and
 * stopped after 30 minutes.
 */
export class JobWorkflow extends WorkflowEntrypoint<Env, JobParams> {
  async run(event: WorkflowEvent<JobParams>, step: WorkflowStep) {
    const { job } = event.payload
    return await step.do(
      job,
      {
        retries: { limit: 2, delay: '5 minutes', backoff: 'exponential' },
        timeout: '30 minutes',
      },
      () =>
        inBackground(this.env, this.ctx, async () => {
          const { runScheduledJob } = await import('scheduler/dispatch')
          return await runScheduledJob(job)
        })
    )
  }
}
