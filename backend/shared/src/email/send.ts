import { chunk } from 'lodash'

import type { Env } from 'shared/runtime/env'
import { log } from 'shared/monitoring/log'
import { tryGetContext } from 'shared/runtime/context'
import { htmlToText } from './html'
import {
  layout,
  TEMPLATES,
  type EmailData,
  type EmailTemplate,
} from './templates'

// Sending email through Cloudflare Email Service, from EMAIL_FROM. Without
// EMAIL_FROM (or with EMAIL_DELIVERY=log) emails are written to Workers Logs
// instead, which is how a fresh instance's Operator first signs in.
//
// Notification emails go through the email queue, one message per
// recipient, so a burst of them is sent at the pace the service allows and a
// refused send is retried. Sign-in codes and Invitations are sent at once.

export type EmailJob = {
  to: string
  subject: string
  template: EmailTemplate
  data: EmailData
  /** Shown as the sender, as "Ann on Maniflare". Else the instance's name. */
  fromName?: string
  /** The recipient's one-click unsubscribe link for this kind of email. */
  unsubscribeUrl?: string
  /** The notification settings page. */
  settingsUrl?: string
  /** The instance's address when the email was made, for its header link. */
  origin: string
}

export const DEFAULT_INSTANCE_NAME = 'Maniflare'

export const emailLogMode = (env: Env) =>
  env.EMAIL_DELIVERY === 'log' || !env.EMAIL_FROM || !env.EMAIL

export function renderEmail(job: EmailJob, instanceName: string) {
  const body = TEMPLATES[job.template](job.data, instanceName)
  const html = layout({
    instanceName,
    origin: job.origin,
    body,
    unsubscribeUrl: job.unsubscribeUrl,
    settingsUrl: job.settingsUrl,
  }).value
  return { html, text: htmlToText(html) }
}

// RFC 8058 one-click unsubscribe: mail apps POST to the link. Only the
// signed /api/unsubscribe links accept that, and Email Service takes only
// https links.
export function unsubscribeHeaders(url: string | undefined) {
  if (!url?.startsWith('https://') || !url.includes('/api/unsubscribe?'))
    return undefined
  return {
    'List-Unsubscribe': `<${url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}

/** Sends one email now (or logs it). Email Service errors are thrown. */
export async function deliverEmail(env: Env, job: EmailJob) {
  const instanceName = env.INSTANCE_NAME?.trim() || DEFAULT_INSTANCE_NAME
  const { html, text } = renderEmail(job, instanceName)
  if (emailLogMode(env) || !env.EMAIL || !env.EMAIL_FROM) {
    console.log(
      JSON.stringify({
        message: 'email',
        to: job.to,
        subject: job.subject,
        template: job.template,
        text,
      })
    )
    return
  }
  await env.EMAIL.send({
    from: {
      email: env.EMAIL_FROM,
      name: job.fromName ? `${job.fromName} on ${instanceName}` : instanceName,
    },
    to: job.to,
    subject: job.subject,
    html,
    text,
    headers: unsubscribeHeaders(job.unsubscribeUrl),
  })
}

// A queue batch holds at most 100 messages and 256 KB; an email job is a few
// KB.
const QUEUE_BATCH = 50

/** Sends emails through the email queue (or, without one, one by one now). */
export async function queueEmails(jobs: EmailJob[]) {
  if (!jobs.length) return
  const env = tryGetContext()?.env
  if (!env) {
    log('emails not sent: no runtime', { count: jobs.length })
    return
  }
  const queue = env.EMAIL_QUEUE
  if (queue) {
    for (const batch of chunk(jobs, QUEUE_BATCH))
      await queue.sendBatch(batch.map((body) => ({ body })))
    return
  }
  for (const job of jobs) {
    await deliverEmail(env, job).catch((err) =>
      log.error('email not sent', { to: job.to, err })
    )
  }
}
