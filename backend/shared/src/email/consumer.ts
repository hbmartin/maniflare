import type { MessageBatch } from '@cloudflare/workers-types'

import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { deliverEmail, EmailConfigurationError, type QueuedEmail } from './send'
import { deliverMovementDigest } from './movement-digests'

// Email Service error codes worth trying again, and after how long. Any
// other code (a bad address, a refused recipient, too large) won't succeed
// on a retry, so the email is dropped and logged.
const RETRY_DELAY_SECONDS: Record<string, number> = {
  E_RATE_LIMIT_EXCEEDED: 60,
  E_DAILY_LIMIT_EXCEEDED: 60 * 60,
  E_INTERNAL_SERVER_ERROR: 60,
}

/** The email queue's consumer: sends each email, retrying what may yet go. */
export async function handleEmailBatch(
  batch: MessageBatch<QueuedEmail>,
  env: Env
) {
  for (const message of batch.messages) {
    const job = message.body
    if ('digestId' in job) {
      try {
        const delay = await deliverMovementDigest(env, job.digestId)
        if (delay === undefined) message.ack()
        else message.retry({ delaySeconds: delay })
      } catch {
        log.error('Could not process a queued movement digest', {
          digestId: job.digestId,
        })
        message.retry()
      }
      continue
    }
    try {
      await deliverEmail(env, job)
      message.ack()
    } catch (err) {
      const code = (err as { code?: unknown }).code
      const delay =
        typeof code === 'string'
          ? RETRY_DELAY_SECONDS[code]
          : // No code: a network failure, unless the message was malformed.
          err instanceof TypeError
          ? undefined
          : 30 * message.attempts
      if (delay !== undefined) {
        log.warn('email send failed; retrying', {
          to: job.to,
          code,
          attempt: message.attempts,
          missingBinding:
            err instanceof EmailConfigurationError
              ? err.missingBinding
              : undefined,
        })
        message.retry({ delaySeconds: delay })
      } else {
        log.error('email not sent', {
          to: job.to,
          template: job.template,
          code,
        })
        message.ack()
      }
    }
  }
}
