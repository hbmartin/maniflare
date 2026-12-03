import type { MessageBatch } from '@cloudflare/workers-types'

import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { deliverEmail, type EmailJob } from './send'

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
  batch: MessageBatch<EmailJob>,
  env: Env
) {
  for (const message of batch.messages) {
    const job = message.body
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
        })
        message.retry({ delaySeconds: delay })
      } else {
        log.error('email not sent', { to: job.to, template: job.template, err })
        message.ack()
      }
    }
  }
}
