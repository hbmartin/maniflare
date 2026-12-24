import type { EMAIL_DELIVERY_OUTCOMES } from 'common/api/admin-types'
import { getInstanceAccentColor, getInstanceAccentShades } from 'common/instance-accent'
import { withTimeout } from 'shared/jobs/budget'
import { recordMetric } from 'shared/metrics'
import type { Env } from 'shared/runtime/env'
import { log } from 'shared/monitoring/log'
import { tryGetContext } from 'shared/runtime/context'
import { htmlToText } from './html'
import { layout, TEMPLATES, type EmailData, type EmailTemplate } from './templates'

// Sending email through Cloudflare Email Service, from EMAIL_FROM. Without
// EMAIL_FROM (or with EMAIL_DELIVERY=log) emails are written to Workers Logs
// instead: that's how an instance deployed before it had a sender signs in,
// and what local development and the tests read.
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

/** A refused digest's claim that couldn't be reset when it was refused. */
export type DigestClaimRepair = { sendingAt: number; retryNotBeforeAt: number }

export type DigestMessage = { digestId: string; repair?: DigestClaimRepair }

/** The original queue identity, copied onto any replacement message. */
export type QueuedEmailJob = EmailJob & {
  deliveryId?: string
  firstQueuedAt?: number
  /** Attempts consumed before the current queue message was published. */
  previousAttempts?: number
  /** A claim this copy may reopen: its sender knows the email was not sent. */
  claimToken?: string
  /** Resolve contention after the final attempt without starting a send. */
  settleOnly?: true
  /** Earlier queue messages whose native attempts may have started a claim. */
  claimSourceMessageIds?: string[]
  /** Ownership metadata carried by older settlement messages. */
  settlementSource?: { messageId: string; mayOwnLegacyClaim: boolean }
}

export type QueuedEmail = QueuedEmailJob | DigestMessage

const DEFAULT_INSTANCE_NAME = 'Maniflare'
// The stock palette's link and button colours, primary-700 and primary-solid
// (web/styles/globals.css).
const DEFAULT_EMAIL_LINK = '#744806'
const DEFAULT_EMAIL_BUTTON = '#231f19'

export const emailLogMode = (env: Env) => env.EMAIL_DELIVERY === 'log' || !env.EMAIL_FROM?.trim()

/** Emails are logged only because EMAIL_FROM is blank, not by choice. */
export const missingSender = (env: Env) => env.EMAIL_DELIVERY !== 'log' && !env.EMAIL_FROM?.trim()

/** Why a deployed instance logs emails, unless EMAIL_DELIVERY=log asked to. */
export const emailLogWarning = (env: Env) =>
  missingSender(env) ? 'EMAIL_FROM is not set' : undefined

/** EMAIL_FROM is set but the EMAIL binding is missing: nothing can be sent. */
export class EmailConfigurationError extends Error {
  constructor(readonly missingBinding: 'EMAIL') {
    super(`Email Sending requires ${missingBinding}`)
    this.name = 'EmailConfigurationError'
  }
}

/** A send gave no answer in time. It may still have gone out. */
export class EmailSendTimeoutError extends Error {
  constructor() {
    super('Email send timed out')
    this.name = 'EmailSendTimeoutError'
  }
}

// These refusals confirm the provider did not accept the email, and never will.
const PERMANENT_REFUSALS = new Set([
  'E_SENDER_DOMAIN_NOT_AVAILABLE',
  'E_SENDER_NOT_VERIFIED',
  'E_RECIPIENT_NOT_ALLOWED',
  'E_RECIPIENT_SUPPRESSED',
  'E_CONTENT_TOO_LARGE',
  'E_VALIDATION_ERROR',
])

/** The email wasn't sent, and sending it again would be refused as well. */
export function isPermanentEmailRefusal(err: unknown) {
  const { code } = sendFailureFields(err)
  return err instanceof TypeError || (typeof code === 'string' && PERMANENT_REFUSALS.has(code))
}

/** What a failed send may log. Never the message: it can quote the email. */
export function sendFailureFields(err: unknown) {
  return {
    error: err instanceof Error ? err.name : typeof err,
    code: typeof err === 'object' && err !== null && 'code' in err ? err.code : undefined,
    missingBinding: err instanceof EmailConfigurationError ? err.missingBinding : undefined,
  }
}

function emailAccentColors(configuredColor?: string) {
  const color = getInstanceAccentColor(configuredColor)
  if (!color) {
    return {
      accentText: DEFAULT_EMAIL_LINK,
      accentButton: DEFAULT_EMAIL_BUTTON,
    }
  }

  // Match the site's light-theme text and button shades. Round channels down
  // so converting to hex preserves contrast against light backgrounds.
  const [accentText, accentButton] = getInstanceAccentShades(color, [700, 500]).map(
    (rgb) => `#${rgb.map((channel) => Math.floor(channel).toString(16).padStart(2, '0')).join('')}`
  )
  return { accentText, accentButton }
}

export function renderEmail(job: EmailJob, instanceName: string, accentColor?: string) {
  const branding = { instanceName, ...emailAccentColors(accentColor) }
  const body = TEMPLATES[job.template](job.data, branding)
  const html = layout({
    instanceName,
    accentText: branding.accentText,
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
  if (!url?.startsWith('https://') || !url.includes('/api/unsubscribe?')) return undefined
  return {
    'List-Unsubscribe': `<${url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}

/**
 * How an email was sent: at once, to whoever asked (a sign-in code, an
 * Invitation); by the email queue; without one, from the request that made
 * it; or as a movement digest, by the queue or a scheduled job.
 */
export type EmailSource = 'direct' | 'queue' | 'inline' | 'digest'
type DeliveryOutcome = (typeof EMAIL_DELIVERY_OUTCOMES)[number]

/** An email's delivery metric (shared/metrics.ts): its template and how it went. */
export function recordEmailDelivery(
  env: Env,
  template: string,
  outcome: DeliveryOutcome,
  source: EmailSource,
  attempt?: number
) {
  recordMetric({ kind: 'email', name: template, outcome, source, count: attempt }, env)
}

/** What a failed send means for whoever reads the metrics. */
function failedDelivery(err: unknown): DeliveryOutcome {
  if (err instanceof EmailConfigurationError) return 'unconfigured'
  if (isPermanentEmailRefusal(err)) return 'refused'
  const { code } = sendFailureFields(err)
  if (code === 'E_EMAIL_SENDING_NOT_READY') return 'unconfigured'
  if (code === 'E_RATE_LIMIT_EXCEEDED' || code === 'E_DAILY_LIMIT_EXCEEDED') return 'rate-limited'
  return 'unknown'
}

/**
 * Sends `job`, or writes it to the logs, and says which. Email Service
 * errors are thrown. With `timeoutMs`, a send that gives no answer in time
 * throws EmailSendTimeoutError; it may still have gone out. Every attempt
 * is measured once, here: sent, logged, or how it failed (`unknown` for a
 * timeout, whatever the send does later).
 */
export async function deliverEmail(
  env: Env,
  job: EmailJob,
  options: { source: EmailSource; timeoutMs?: number; attempt?: number }
): Promise<'sent' | 'logged'> {
  const { source, timeoutMs, attempt } = options
  let measured = false
  const measure = (outcome: DeliveryOutcome) => {
    if (measured) return
    measured = true
    recordEmailDelivery(env, job.template, outcome, source, attempt)
  }
  const sending = sendOrLog(env, job).then(
    (outcome) => {
      measure(outcome)
      return outcome
    },
    (err: unknown) => {
      measure(failedDelivery(err))
      throw err
    }
  )
  if (timeoutMs === undefined) return await sending
  try {
    return await withTimeout(sending, timeoutMs, () => new EmailSendTimeoutError())
  } catch (err) {
    if (err instanceof EmailSendTimeoutError) measure('unknown')
    throw err
  }
}

async function sendOrLog(env: Env, job: EmailJob): Promise<'sent' | 'logged'> {
  const instanceName = env.INSTANCE_NAME?.trim() || DEFAULT_INSTANCE_NAME
  const { html, text } = renderEmail(job, instanceName, env.INSTANCE_ACCENT_COLOR)
  const from = env.EMAIL_FROM?.trim()
  if (emailLogMode(env) || !from) {
    console.log(
      JSON.stringify({
        message: 'email',
        to: job.to,
        subject: job.subject,
        template: job.template,
        text,
        warning: emailLogWarning(env),
      })
    )
    return 'logged'
  }
  if (!env.EMAIL) throw new EmailConfigurationError('EMAIL')

  await env.EMAIL.send({
    from: {
      email: from,
      name: job.fromName ? `${job.fromName} on ${instanceName}` : instanceName,
    },
    to: job.to,
    subject: job.subject,
    html,
    text,
    headers: unsubscribeHeaders(job.unsubscribeUrl),
  })
  return 'sent'
}

// A queue batch holds at most 100 messages and 256 KB, and a message at most
// 128 KB. A job's size is taken as its JSON's, with room to spare: a comment
// email can carry a long comment.
const BATCH_MESSAGES = 100
const BATCH_BYTES = 240 * 1024
const MESSAGE_BYTES = 120 * 1024

const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/**
 * The jobs in batches the queue takes, in order. A job too big for a message
 * is logged and left out.
 */
function queueBatches(jobs: EmailJob[]) {
  const batches: EmailJob[][] = []
  let batch: EmailJob[] = []
  let bytes = 0
  for (const job of jobs) {
    const size = jsonBytes(job)
    if (size > MESSAGE_BYTES) {
      log.error('email not sent: too big to queue', {
        to: job.to,
        template: job.template,
        bytes: size,
      })
      continue
    }
    if (batch.length >= BATCH_MESSAGES || bytes + size > BATCH_BYTES) {
      batches.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(job)
    bytes += size
  }
  if (batch.length) batches.push(batch)
  return batches
}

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
    for (const batch of queueBatches(jobs)) await queue.sendBatch(batch.map((body) => ({ body })))
    return
  }
  for (const job of jobs) {
    await deliverEmail(env, job, { source: 'inline' }).catch((err) =>
      log.error('email not sent', { to: job.to, ...sendFailureFields(err) })
    )
  }
}
