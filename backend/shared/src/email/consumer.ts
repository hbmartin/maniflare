import type { Message, MessageBatch, Queue, QueueContentType } from '@cloudflare/workers-types'
import { compact, isPlainObject, partition, uniq } from 'lodash'

import { DAY_MS } from 'common/util/time'
import { D1_OPERATION_BUDGET_MS, withTimeout } from 'shared/jobs/budget'
import { recordMetric } from 'shared/metrics'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { createSupabaseDirectClient, type SupabaseDirectClient } from 'shared/supabase/init'
import {
  deliverEmail,
  EmailConfigurationError,
  EmailSendTimeoutError,
  isPermanentEmailRefusal,
  sendFailureFields,
  type DigestMessage,
  type QueuedEmail,
  type QueuedEmailJob,
} from './send'
import {
  deliverMovementDigest,
  DigestRefusalHandoffError,
  markDigestsRequeued,
  QUEUED_DIGEST_RESERVE_MS,
  QUEUED_EMAIL_TIMEOUT_MS,
  QUEUE_PUBLISH_TIMEOUT_MS,
  repairMovementDigestRefusal,
  retryDigestRefusalHandoff,
} from './movement-digests'
import { TEMPLATES } from './templates'

// These refusals confirm the provider did not accept the email.
const RETRY_DELAY_SECONDS = new Map([
  ['E_RATE_LIMIT_EXCEEDED', 60],
  ['E_DAILY_LIMIT_EXCEEDED', 60 * 60],
])
const EMAIL_MAX_AGE_MS = 14 * DAY_MS

type EmailOutcome =
  | 'sent'
  | 'logged'
  | 'retried'
  | 'dead-lettered'
  | 'refused'
  | 'unknown'
  | 'expired'
  | 'duplicate'
  | 'waiting'
  | 'failed'
  // A movement digest went through without a retry: sent, or no longer due.
  | 'settled'

/** An email delivery's metric (shared/metrics.ts): its template and outcome. */
const measureEmail = (name: string, outcome: EmailOutcome, attempts?: number) =>
  recordMetric({ kind: 'email', name, outcome, count: attempts })

const DIGEST = 'movement-digest'
const EMAIL_CLAIM_RETENTION_MS = 15 * DAY_MS
// One initial delivery and the ten retries configured in wrangler.jsonc
// (send.test.ts checks that they match).
export const MAX_ORDINARY_EMAIL_ATTEMPTS = 11
// Room for a claim's reply and the write that starts its send. A claim that
// hasn't started by then may be taken by another delivery.
export const QUEUED_EMAIL_CLAIM_LEASE_MS = 2 * D1_OPERATION_BUDGET_MS + 5000
// Room to claim, start, send, record a refusal, publish, and repair the claim.
export const QUEUED_EMAIL_RESERVE_MS =
  4 * D1_OPERATION_BUDGET_MS + QUEUED_EMAIL_TIMEOUT_MS + QUEUE_PUBLISH_TIMEOUT_MS + 5000
// Room to read a claim and publish the outcome. Settlement never holds a
// claim, so it has none to repair.
const QUEUED_SETTLEMENT_RESERVE_MS = D1_OPERATION_BUDGET_MS + QUEUE_PUBLISH_TIMEOUT_MS + 5000
// Give D1 a minute before replaying a refused digest's reset.
const REPAIR_DELAY_SECONDS = 60
const CUTOFF_RETRY_DELAY_SECONDS = 30

/** The email queue's consumer: sends each email, retrying what may yet go. */
export async function handleEmailBatch(
  batch: MessageBatch<unknown>,
  env: Env,
  invocationDeadlineAt: number
) {
  // Handbacks run alongside the messages still being processed, each
  // publishing its messages and recording its digests with the time left.
  const handbacks: ReturnType<typeof caught>[] = []
  const handBack = (work: Promise<void>) => void handbacks.push(caught(work))
  const [readable, unreadable] = partition(
    batch.messages,
    (message): message is Message<QueuedEmail> => isQueuedEmail(message.body)
  )
  if (unreadable.length > 0) handBack(deadLetterUnreadable(unreadable, env))
  const failed = await caught(processMessages(readable, env, invocationDeadlineAt, handBack))
  // Wait for every handback, so none acks after the invocation ends.
  const handbackFailures = compact(await Promise.all(handbacks))
  handbackFailures.forEach(({ error }) =>
    log.error('Could not hand back unstarted emails', sendFailureFields(error))
  )
  // Failing the batch retries what a failed handback left unsettled.
  const failure = failed ?? handbackFailures[0]
  if (failure) throw failure.error
}

/** Settles to what a promise rejected with, so no rejection goes unhandled. */
const caught = (promise: Promise<void>) =>
  promise.then(
    () => undefined,
    (error: unknown) => ({ error })
  )

const isRecord = (value: unknown): value is Record<string, unknown> => isPlainObject(value)

const isString = (value: unknown) => typeof value === 'string'
const isNonemptyString = (value: unknown) => isString(value) && value.length > 0
const isNonnegativeInteger = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const optional = (value: unknown, check: (value: unknown) => boolean) =>
  value === undefined || check(value)

function isQueuedEmail(body: unknown): body is QueuedEmail {
  if (!isRecord(body)) return false

  if ('digestId' in body) {
    return (
      isNonemptyString(body.digestId) &&
      optional(
        body.repair,
        (repair) =>
          isRecord(repair) &&
          isNonnegativeInteger(repair.sendingAt) &&
          isNonnegativeInteger(repair.retryNotBeforeAt)
      )
    )
  }

  return (
    isString(body.to) &&
    isString(body.subject) &&
    isString(body.origin) &&
    isString(body.template) &&
    Object.prototype.hasOwnProperty.call(TEMPLATES, body.template) &&
    isRecord(body.data) &&
    Object.values(body.data).every(isString) &&
    [body.fromName, body.unsubscribeUrl, body.settingsUrl].every((value) =>
      optional(value, isString)
    ) &&
    [body.deliveryId, body.claimToken].every((value) => optional(value, isNonemptyString)) &&
    [body.firstQueuedAt, body.previousAttempts].every((value) =>
      optional(value, isNonnegativeInteger)
    ) &&
    optional(body.settleOnly, (value) => value === true) &&
    optional(
      body.settlementSource,
      (source) =>
        isRecord(source) &&
        isNonemptyString(source.messageId) &&
        typeof source.mayOwnLegacyClaim === 'boolean'
    ) &&
    optional(
      body.claimSourceMessageIds,
      (ids) =>
        Array.isArray(ids) &&
        ids.length <= MAX_ORDINARY_EMAIL_ATTEMPTS &&
        Array.from(ids).every(isNonemptyString)
    )
  )
}

/**
 * Processes messages in order. Hands back each as soon as it can't fit, even
 * if it's behind a settlement that can still run.
 */
async function processMessages(
  messages: readonly Message<QueuedEmail>[],
  env: Env,
  invocationDeadlineAt: number,
  handBack: (work: Promise<void>) => void
) {
  let pending = [...messages]
  while (pending.length > 0) {
    const now = Date.now()
    const [deferred, ready] = partition(
      pending,
      (message) => now >= invocationDeadlineAt - messageReserve(message)
    )
    if (deferred.length > 0) {
      handBack(deferUnstartedMessages(deferred, env, invocationDeadlineAt))
    }
    pending = ready
    const [message, ...rest] = pending
    if (!message) break
    if (Date.now() >= invocationDeadlineAt - messageReserve(message)) continue
    pending = rest

    const job = message.body
    if ('digestId' in job) {
      await handleDigest(message, job, env, invocationDeadlineAt)
    } else {
      await handleOrdinaryEmail(message, job, env)
    }
  }
}

function queueIdentity(message: Message<QueuedEmail>, job: QueuedEmailJob) {
  return {
    deliveryId: job.deliveryId ?? message.id,
    firstQueuedAt: job.firstQueuedAt ?? message.timestamp.getTime(),
  }
}

const ordinaryEmailAttempts = (message: Message<QueuedEmail>, job: QueuedEmailJob) =>
  (job.previousAttempts ?? 0) + message.attempts

const needsEmailSettlement = (message: Message<QueuedEmail>, job: QueuedEmailJob) =>
  job.settleOnly || ordinaryEmailAttempts(message, job) > MAX_ORDINARY_EMAIL_ATTEMPTS

function messageReserve(message: Message<QueuedEmail>) {
  const job = message.body
  if ('digestId' in job) return QUEUED_DIGEST_RESERVE_MS
  return needsEmailSettlement(message, job) ? QUEUED_SETTLEMENT_RESERVE_MS : QUEUED_EMAIL_RESERVE_MS
}

// A fresh delivery cannot have started a claim. A native retry may have
// started one if its queue message was eligible to send when first delivered.
const hadEligibleAttempt = (message: Message<QueuedEmail>, job: QueuedEmailJob) =>
  message.attempts > 1 &&
  !job.settleOnly &&
  (job.previousAttempts ?? 0) < MAX_ORDINARY_EMAIL_ATTEMPTS

// Copies published before claimSourceMessageIds existed don't name their
// sources. One carrying earlier attempts with sends left may hold an old
// bare-UUID claim from one of them. A replay clears previousAttempts.
const mayHoldUntrackedLegacyClaim = (job: QueuedEmailJob) =>
  !job.settleOnly &&
  (job.previousAttempts ?? 0) > 0 &&
  (job.previousAttempts ?? 0) < MAX_ORDINARY_EMAIL_ATTEMPTS

function claimSourceIds(job: QueuedEmailJob) {
  const ids = job.claimSourceMessageIds ?? []
  return ids.length <= (job.previousAttempts ?? 0) ? ids : []
}

function carryClaimSources(
  copy: QueuedEmailJob,
  message: Message<QueuedEmail>,
  job: QueuedEmailJob
) {
  const inherited = claimSourceIds(job)
  const ids = hadEligibleAttempt(message, job)
    ? uniq([...inherited, message.id]).slice(-MAX_ORDINARY_EMAIL_ATTEMPTS)
    : inherited
  if (ids.length) copy.claimSourceMessageIds = ids
  else delete copy.claimSourceMessageIds
}

// A claim names the queue message that took it. A native retry keeps its
// message's id, so it can tell its own earlier claim from another delivery's.
const newClaimToken = (message: Message<QueuedEmail>) => `${message.id}:${crypto.randomUUID()}`

function claimMessageId(token: string) {
  const separator = token.lastIndexOf(':')
  return separator < 0 ? undefined : token.slice(0, separator)
}

/**
 * Who started a sealed claim: this delivery, whose outcome is then unknown to
 * it; possibly this delivery, under an old bare UUID; or another delivery.
 */
function sealedClaimOwner(token: string, message: Message<QueuedEmail>, job: QueuedEmailJob) {
  const owner = claimMessageId(token)
  const legacySource = job.settleOnly ? job.settlementSource : undefined
  const sources = claimSourceIds(job)
  if (owner === undefined) {
    return legacySource?.mayOwnLegacyClaim ||
      sources.length > 0 ||
      hadEligibleAttempt(message, job) ||
      mayHoldUntrackedLegacyClaim(job)
      ? 'legacy'
      : 'another'
  }
  return owner === message.id || owner === legacySource?.messageId || sources.includes(owner)
    ? 'own'
    : 'another'
}

function warnOutcomeUnknown(owner: 'own' | 'legacy', deliveryId: string, attempt: number) {
  log.warn(
    owner === 'legacy'
      ? 'Queued email outcome unknown for a legacy claim'
      : 'Queued email outcome unknown to its own retry',
    { deliveryId, attempt }
  )
}

function queuedEmailExpired(firstQueuedAt: number, deliveryId: string) {
  if (Date.now() < firstQueuedAt + EMAIL_MAX_AGE_MS) return false
  log.warn('queued email expired', { deliveryId })
  return true
}

async function handleOrdinaryEmail(message: Message<QueuedEmail>, job: QueuedEmailJob, env: Env) {
  const { deliveryId, firstQueuedAt } = queueIdentity(message, job)
  const attempts = ordinaryEmailAttempts(message, job)
  const backoff = d1BackoffSeconds(attempts)
  if (needsEmailSettlement(message, job)) {
    await settleHeldEmail(message, job, env, deliveryId)
    return
  }
  if (queuedEmailExpired(firstQueuedAt, deliveryId)) {
    measureEmail(job.template, 'expired', attempts)
    message.ack()
    return
  }
  // A claim holds the email for a lease, until the write that starts its
  // send. Before that, a lost reply or an evicted Worker only delays it. Once
  // started, the claim stays sealed across redelivery, even if the outcome is
  // unknown. A delivery that knows the email didn't go can reset the row or
  // hand off its token to a copy that can reopen it.
  const claimToken = newClaimToken(message)
  let db: SupabaseDirectClient
  try {
    db = createSupabaseDirectClient()
    const now = Date.now()
    const [claimed, [existing]] = await withTimeout(
      db.multi<{ retry_at: number | null; claim_token: string }>(
        `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
         values ($1, $2, $3, $4)
         on conflict (id) do update set claim_token = $2, retry_at = $3,
           expires_at = max(queued_email_deliveries.expires_at, excluded.expires_at)
         where queued_email_deliveries.retry_at <= $5
           or queued_email_deliveries.claim_token = $6
         returning retry_at;
         select retry_at, claim_token from queued_email_deliveries where id = $1`,
        [
          deliveryId,
          claimToken,
          now + QUEUED_EMAIL_CLAIM_LEASE_MS,
          firstQueuedAt + EMAIL_CLAIM_RETENTION_MS,
          now,
          job.claimToken ?? null,
        ]
      ),
      D1_OPERATION_BUDGET_MS,
      () => new Error('Timed out claiming queued email')
    )
    if (claimed.length === 0) {
      if (existing?.retry_at != null) {
        await retryOrdinaryEmail(message, job, env, {
          delaySeconds: secondsUntil(existing.retry_at),
          heldByAnother: true,
        })
        return
      }
      const owner = existing ? sealedClaimOwner(existing.claim_token, message, job) : 'another'
      if (owner === 'another') {
        log.warn('Queued email already claimed; dropping this copy', {
          deliveryId,
          attempt: attempts,
        })
        measureEmail(job.template, 'duplicate', attempts)
        message.ack()
        return
      }
      // This delivery started the send earlier, so no retry can tell whether
      // it went. Keep it for manual review.
      warnOutcomeUnknown(owner, deliveryId, attempts)
      await retryOrdinaryEmail(message, job, env, {
        delaySeconds: backoff,
        deadLetter: true,
      })
      return
    }
  } catch (err) {
    log.warn('Could not claim queued email', {
      deliveryId,
      ...sendFailureFields(err),
    })
    await retryOrdinaryEmail(message, job, env, { delaySeconds: backoff })
    return
  }

  try {
    const started = await withTimeout(
      db.oneOrNone(
        `update queued_email_deliveries set retry_at = null
         where id = $1 and claim_token = $2
         returning id`,
        [deliveryId, claimToken]
      ),
      D1_OPERATION_BUDGET_MS,
      () => new Error('Timed out starting queued email')
    )
    if (!started) {
      // Another delivery took the claim after this one's lease ran out.
      await retryOrdinaryEmail(message, job, env, {
        delaySeconds: Math.ceil(QUEUED_EMAIL_CLAIM_LEASE_MS / 1000),
        heldByAnother: true,
      })
      return
    }
  } catch (err) {
    log.warn('Could not start queued email', {
      deliveryId,
      ...sendFailureFields(err),
    })
    await retryOrdinaryEmail(message, job, env, {
      delaySeconds: backoff,
      claim: { db, token: claimToken },
    })
    return
  }

  try {
    const delivered = await withTimeout(
      deliverEmail(env, job),
      QUEUED_EMAIL_TIMEOUT_MS,
      () => new EmailSendTimeoutError()
    )
    measureEmail(job.template, delivered, attempts)
    message.ack()
  } catch (err) {
    const fields = sendFailureFields(err)
    const { code } = fields
    const delay =
      err instanceof EmailConfigurationError
        ? 30 * attempts
        : typeof code === 'string'
          ? RETRY_DELAY_SECONDS.get(code)
          : undefined
    if (delay !== undefined) {
      const retryAt = Date.now() + delay * 1000
      log.warn('email send failed; retrying', {
        to: job.to,
        deliveryId,
        attempt: attempts,
        ...fields,
      })
      try {
        await withTimeout(
          db.none(
            'update queued_email_deliveries set retry_at = $3 where id = $1 and claim_token = $2',
            [deliveryId, claimToken, retryAt]
          ),
          D1_OPERATION_BUDGET_MS,
          () => new Error('Timed out recording queued email refusal')
        )
      } catch (writeError) {
        log.warn('Could not record queued email refusal', {
          deliveryId,
          ...sendFailureFields(writeError),
        })
        await retryOrdinaryEmail(message, job, env, {
          delaySeconds: backoff,
          cooldownUntil: retryAt,
          claim: { db, token: claimToken },
        })
        return
      }
      await retryOrdinaryEmail(message, job, env, {
        delaySeconds: 0,
        cooldownUntil: retryAt,
      })
      return
    }

    const refused = isPermanentEmailRefusal(err)
    log.error(refused ? 'email not sent' : 'email send outcome unknown', {
      to: job.to,
      deliveryId,
      template: job.template,
      ...fields,
    })
    measureEmail(job.template, refused ? 'refused' : 'unknown', attempts)
    message.ack()
  }
}

/**
 * An email past its final attempt is never sent. It is dropped if another
 * delivery started it, and otherwise goes to the dead-letter queue once no
 * other delivery holds it.
 */
async function settleHeldEmail(
  message: Message<QueuedEmail>,
  job: QueuedEmailJob,
  env: Env,
  deliveryId: string
) {
  const attempts = ordinaryEmailAttempts(message, job)
  // Native retries left to wait out a hold or a D1 outage.
  const canWait = message.attempts < MAX_ORDINARY_EMAIL_ATTEMPTS
  let claim: { retry_at: number | null; claim_token: string } | null = null
  try {
    claim = await withTimeout(
      createSupabaseDirectClient().oneOrNone<{
        retry_at: number | null
        claim_token: string
      }>('select retry_at, claim_token from queued_email_deliveries where id = $1', [deliveryId]),
      D1_OPERATION_BUDGET_MS,
      () => new Error('Timed out reading queued email claim')
    )
  } catch (err) {
    log.warn('Could not read queued email claim', {
      deliveryId,
      ...sendFailureFields(err),
    })
    if (canWait) {
      message.retry({ delaySeconds: d1BackoffSeconds(message.attempts) })
      return
    }
  }
  // A started claim stays sealed unless this copy carries its token, which
  // means the email did not go out.
  if (claim?.retry_at === null && claim.claim_token !== job.claimToken) {
    const owner = sealedClaimOwner(claim.claim_token, message, job)
    if (owner === 'another') {
      log.warn('Queued email already claimed; dropping this copy', {
        deliveryId,
        attempt: attempts,
      })
      message.ack()
      return
    }
    // Preserve the outcome for manual review without attaching a replay token.
    warnOutcomeUnknown(owner, deliveryId, attempts)
  }
  const heldUntil = claim?.retry_at
  if (heldUntil != null && heldUntil > Date.now()) {
    // Another delivery may have taken a new claim since we queued this check.
    // Native retry keeps this wait bounded even if the claim changes again.
    if (canWait) {
      message.retry({ delaySeconds: secondsUntil(heldUntil) })
      return
    }
    log.warn('Queued email claim still held at settlement retry limit', {
      deliveryId,
      attempt: attempts,
      settlementAttempt: message.attempts,
    })
  }
  await retryOrdinaryEmail(message, job, env, {
    delaySeconds: d1BackoffSeconds(attempts),
  })
}

/**
 * A claim token is carried only when this delivery knows the email did not
 * go out and D1 could not confirm a write that lets the original retry.
 * When another delivery holds the email, a final attempt waits for it as a
 * fresh copy, which settles once the hold ends. An email no attempt can send
 * goes to the dead-letter queue at once.
 */
async function retryOrdinaryEmail(
  message: Message<QueuedEmail>,
  job: QueuedEmailJob,
  env: Env,
  options: {
    delaySeconds: number
    cooldownUntil?: number
    claim?: { db: SupabaseDirectClient; token: string }
    heldByAnother?: boolean
    deadLetter?: boolean
  }
) {
  const { claim, cooldownUntil } = options
  const cooldown = cooldownUntil == null ? 0 : secondsUntil(cooldownUntil)
  const delaySeconds = Math.max(options.delaySeconds, cooldown)
  const attempts = ordinaryEmailAttempts(message, job)
  const lastAttempt = job.settleOnly || attempts >= MAX_ORDINARY_EMAIL_ATTEMPTS
  const exhausted = options.deadLetter || (lastAttempt && !options.heldByAnother)
  if (!claim && !lastAttempt && !exhausted) {
    measureEmail(job.template, 'retried', attempts)
    message.retry({ delaySeconds })
    return
  }

  const identity = queueIdentity(message, job)
  const body: QueuedEmailJob = {
    ...job,
    ...identity,
    previousAttempts: attempts,
    claimToken: claim?.token ?? job.claimToken,
  }
  delete body.settlementSource
  delete body.claimSourceMessageIds
  if (exhausted) {
    delete body.settleOnly
  } else if (lastAttempt) {
    body.settleOnly = true
    // The live claim could still be sealed by an earlier eligible attempt.
    carryClaimSources(body, message, job)
  }
  const queue = exhausted ? env.EMAIL_DEAD_LETTERS : env.EMAIL_QUEUE
  if (exhausted && !queue) {
    log.error('Queued email retries exhausted, but EMAIL_DEAD_LETTERS is not bound', {
      deliveryId: identity.deliveryId,
      attempt: attempts,
    })
  }
  try {
    if (await publishFresh(queue, body, exhausted ? cooldown : delaySeconds)) {
      measureEmail(job.template, exhausted ? 'dead-lettered' : 'retried', attempts)
      if (exhausted) {
        log.warn(
          options.deadLetter
            ? 'Queued email outcome unknown; sent to dead-letter queue'
            : 'Queued email retries exhausted; sent to dead-letter queue',
          { deliveryId: identity.deliveryId, attempt: attempts }
        )
      }
      message.ack()
      return
    }
  } catch (err) {
    log.warn('Could not publish queued email retry', {
      deliveryId: identity.deliveryId,
      exhausted,
      ...queueFailureFields(err),
    })
  }

  const retryAt = Date.now() + delaySeconds * 1000
  if (claim) {
    try {
      // Rotating the token fences a late start or cooldown write.
      await withTimeout(
        claim.db.none(
          `update queued_email_deliveries set claim_token = $3, retry_at = $4
           where id = $1 and claim_token = $2`,
          [identity.deliveryId, claim.token, crypto.randomUUID(), retryAt]
        ),
        D1_OPERATION_BUDGET_MS,
        () => new Error('Timed out repairing queued email claim')
      )
    } catch (err) {
      // The email did not go out. Its row may stay sealed under this token,
      // which a native retry doesn't carry: log it for a replay to reopen.
      log.error('Could not repair queued email claim; it may not be sent', {
        deliveryId: identity.deliveryId,
        attempt: attempts,
        claimToken: claim.token,
        ...sendFailureFields(err),
      })
    }
  }
  measureEmail(job.template, 'retried', attempts)
  message.retry({ delaySeconds: secondsUntil(retryAt) })
}

// Give D1 about five hours to recover before the last attempt.
const d1BackoffSeconds = (attempts: number) =>
  Math.min(60 * 2 ** (Math.max(attempts, 1) - 1), 60 * 60)

async function handleDigest(
  message: Message<QueuedEmail>,
  job: DigestMessage,
  env: Env,
  deadlineAt: number
) {
  const { digestId, repair } = job
  try {
    if (repair) {
      await repairMovementDigestRefusal(
        { kind: 'repair-movement-digest-refusal', digestId, ...repair },
        { clearPublication: false }
      )
    }
    const result = await deliverMovementDigest(env, digestId)
    if (result?.kind === 'wait-for-older') {
      const delaySeconds = secondsUntil(result.retryAt)
      let requeued = false
      try {
        // A fresh message preserves the retry budget for the actual send.
        requeued = await publishFresh(env.EMAIL_QUEUE, job, delaySeconds)
      } catch (err) {
        log.warn('Could not requeue a waiting movement digest', {
          digestId,
          ...queueFailureFields(err),
        })
      }
      measureEmail(DIGEST, 'waiting')
      if (requeued) {
        message.ack()
        await markDigestsRequeued([digestId], deadlineAt)
      } else {
        // Still wait for the deadline: retrying at once would use up the
        // budget while the older claim is live.
        message.retry({ delaySeconds })
      }
    } else if (result?.kind === 'provider-retry') {
      measureEmail(DIGEST, 'retried')
      message.retry({ delaySeconds: secondsUntil(result.retryAt) })
    } else {
      measureEmail(DIGEST, 'settled')
      message.ack()
    }
  } catch (err) {
    if (err instanceof DigestRefusalHandoffError) {
      const { sendingAt, retryNotBeforeAt } = err.repair
      const handoff = (timeoutMs: number) =>
        publishFresh(
          env.EMAIL_QUEUE,
          { digestId, repair: { sendingAt, retryNotBeforeAt } },
          REPAIR_DELAY_SECONDS,
          timeoutMs
        )
      try {
        if (await handoff(QUEUE_PUBLISH_TIMEOUT_MS)) {
          log.warn('Queued movement digest refusal for repair', { digestId })
          message.ack()
          return
        }
      } catch (publishError) {
        log.error('Could not queue movement digest refusal for repair', {
          digestId,
          ...queueFailureFields(publishError),
        })
      }
      const repaired = await retryDigestRefusalHandoff(
        err.repair,
        deadlineAt - 5000,
        false,
        handoff
      )
      if (repaired === 'reset') {
        message.retry({ delaySeconds: secondsUntil(retryNotBeforeAt) })
        return
      }
      if (repaired === 'handed-off') {
        message.ack()
        return
      }
    }
    log.error('Could not process a queued movement digest', {
      digestId,
      ...sendFailureFields(err),
    })
    // Back off, so a short D1 outage doesn't use up every retry.
    measureEmail(DIGEST, 'failed', message.attempts)
    message.retry({ delaySeconds: 30 * message.attempts })
  }
}

const secondsUntil = (at: number) => Math.max(1, Math.ceil((at - Date.now()) / 1000))

/** A publish gave no answer in time. It may still have published. */
class QueuePublishTimeoutError extends Error {
  constructor() {
    super('Timed out publishing to the email queue')
    this.name = 'QueuePublishTimeoutError'
  }
}

// Workerd ends a Queues error with the code Cloudflare sent, as in
// "Message size out of bounds (10204)". Local queues send no code, so workerd
// reports "Unknown Internal Error (15000)" instead.
function queueErrorCode(error: unknown) {
  if (!(error instanceof Error)) return undefined
  const code = /\((\d+)\)$/.exec(error.message.trimEnd())?.[1]
  return code === undefined ? undefined : Number(code)
}

// The code says why a publish failed without logging the error's message.
const queueFailureFields = (error: unknown) => ({
  ...sendFailureFields(error),
  queueError: queueErrorCode(error),
})

/** Publishes a fresh message for one being handled. False without a queue. */
async function publishFresh<Body>(
  queue: Queue<Body> | undefined,
  body: Body,
  delaySeconds: number,
  timeoutMs = QUEUE_PUBLISH_TIMEOUT_MS,
  contentType?: QueueContentType
) {
  if (!queue) return false
  await withTimeout(
    queue.send(body, contentType ? { delaySeconds, contentType } : { delaySeconds }),
    timeoutMs,
    () => new QueuePublishTimeoutError()
  )
  return true
}

/**
 * Hands back the messages the invocation won't start, each as a fresh
 * message, so being left out doesn't use up its send retries. Exhausted
 * emails use their native retries for settlement, until the last one. Then
 * records the republished digests while there's time.
 */
async function deferUnstartedMessages(
  messages: readonly Message<QueuedEmail>[],
  env: Env,
  deadlineAt: number
) {
  const remainingMs = deadlineAt - Date.now() - 5000
  // Publish separately: a batch takes at most 256 KB, and an email up to
  // 128 KB.
  const outcomes =
    remainingMs > 0
      ? await Promise.allSettled(
          messages.map(async (message) => {
            const job = message.body
            let copy = job
            if (!('digestId' in job)) {
              const identity = queueIdentity(message, job)
              const settling = needsEmailSettlement(message, job)
              if (settling && message.attempts < MAX_ORDINARY_EMAIL_ATTEMPTS) return false
              if (!settling && queuedEmailExpired(identity.firstQueuedAt, identity.deliveryId))
                return true

              copy = {
                ...job,
                ...identity,
                // This delivery did no work, so leave its attempt to the copy.
                previousAttempts: ordinaryEmailAttempts(message, job) - 1,
              }
              if (settling) copy.settleOnly = true
              if (!job.settleOnly) delete copy.settlementSource
              carryClaimSources(copy, message, job)
            }
            return publishFresh(
              env.EMAIL_QUEUE,
              copy,
              CUTOFF_RETRY_DELAY_SECONDS,
              Math.min(QUEUE_PUBLISH_TIMEOUT_MS, remainingMs)
            )
          })
        )
      : []
  const requeuedDigests: string[] = []
  messages.forEach((message, index) => {
    const outcome = outcomes[index]
    if (outcome?.status === 'fulfilled' && outcome.value) {
      message.ack()
      if ('digestId' in message.body) requeuedDigests.push(message.body.digestId)
    } else {
      if (outcome?.status === 'rejected') {
        log.warn('Could not republish unstarted emails', {
          messageId: message.id,
          ...queueFailureFields(outcome.reason),
        })
      }
      message.retry({ delaySeconds: CUTOFF_RETRY_DELAY_SECONDS })
    }
  })
  await markDigestsRequeued(requeuedDigests, deadlineAt)
}

// Direct text encoding replaces lone surrogates. Keep bodies with them in V8.
const LONE_SURROGATE = /[\uD800-\uDFFF]/u
// Without the u flag this matches UTF-16 units, so surrogate pairs count too.
const TWO_BYTE_CHAR = /[\u0100-\uFFFF]/
// Queues allow 128,000 bytes per message, including up to about 100 bytes
// of metadata. Reserve those bytes when choosing the first encoding.
const MAX_QUEUE_MESSAGE_BYTES = 128_000
const MAX_DLQ_BODY_BYTES = MAX_QUEUE_MESSAGE_BYTES - 100
// A send cut off by its timeout may still publish, so try the alternate only
// with time for a normal send. Another delivery gets a fresh publish budget.
// At the retry limit, Queues forwards the original message to the native DLQ.
const MIN_DLQ_ALTERNATE_MS = 10_000

// Only a size rejection confirms that a send did not publish.
const isSizeRejection = (error: unknown) => queueErrorCode(error) === 10204

function isJsonTree(value: unknown, seen: WeakSet<object>): boolean {
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'string') return !LONE_SURROGATE.test(value)
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0)
  if (typeof value !== 'object' || seen.has(value)) return false

  // JSON loses shared references. Check before stringify expands them.
  seen.add(value)
  if (Array.isArray(value)) {
    const keys = Object.keys(value)
    return (
      keys.length === value.length &&
      keys.every((key, index) => key === String(index) && isJsonTree(value[index], seen))
    )
  }
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([key, item]) => !LONE_SURROGATE.test(key) && isJsonTree(item, seen)
    )
  )
}

function losslessJson(value: unknown) {
  try {
    return isJsonTree(value, new WeakSet()) ? JSON.stringify(value) : undefined
  } catch {
    // Deeply nested values can exceed the traversal or serializer stack.
    return undefined
  }
}

function isArrayIndex(key: string) {
  const index = Number(key)
  return Number.isInteger(index) && index >= 0 && index < 2 ** 32 - 1 && String(index) === key
}

// V8 writes lengths and counts as base-128 varints.
function varintBytes(value: number) {
  let bytes = 1
  for (let rest = value; rest >= 128; rest = Math.floor(rest / 128)) bytes++
  return bytes
}

// A lower bound on V8's serialized size for a string or a JSON value: a
// two-byte header, a tag for each value, varint lengths and counts, and a
// string's characters at one byte each for Latin-1 and two otherwise. It
// leaves out two-byte padding and assumes each integer is small, so it stays
// below what Node or workerd writes.
function minimumV8Bytes(body: unknown) {
  let bytes = 2
  // A loop, not recursion, so deep nesting can't overflow the stack.
  const pending = [body]
  while (pending.length > 0) {
    const value = pending.pop()
    if (typeof value === 'string') {
      const length = TWO_BYTE_CHAR.test(value) ? 2 * value.length : value.length
      bytes += 1 + varintBytes(length) + length
    } else if (typeof value === 'number') {
      // A small integer takes a tag and a varint, any other number a double.
      bytes += Number.isInteger(value) ? 2 : 9
    } else if (Array.isArray(value)) {
      // Begin and end tags, the length twice, and a count of other properties.
      bytes += 3 + 2 * varintBytes(value.length)
      value.forEach((item) => pending.push(item))
    } else if (isRecord(value)) {
      const entries = Object.entries(value)
      // Begin and end tags and the property count.
      bytes += 2 + varintBytes(entries.length)
      for (const [key, item] of entries) {
        // V8 writes an array-index key as a number.
        if (isArrayIndex(key)) bytes += 2
        else pending.push(key)
        pending.push(item)
      }
    } else bytes += 1 // null, true or false
  }
  return bytes
}

type DeadLetterEncoding = {
  contentType: QueueContentType
  alternate?: 'text' | 'json' | 'v8'
}

function readableDeadLetterEncoding(
  readable: 'text' | 'json',
  encoded: string,
  body: unknown
): DeadLetterEncoding {
  const bytes = new TextEncoder().encode(encoded).length
  const v8Bytes = minimumV8Bytes(body)
  if (v8Bytes >= bytes) return { contentType: readable }
  // Keep the body readable when it fits the budget with metadata reserved.
  if (bytes <= MAX_DLQ_BODY_BYTES) return { contentType: readable, alternate: 'v8' }
  // The V8 lower bound may underestimate the actual size. The readable body
  // can still fit if the queue uses less metadata than we reserved.
  return bytes <= MAX_QUEUE_MESSAGE_BYTES
    ? { contentType: 'v8', alternate: readable }
    : { contentType: 'v8' }
}

function rawDeadLetterPayload(body: unknown) {
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (!(body instanceof Uint8Array) || Object.getPrototypeOf(body) !== Uint8Array.prototype)
    return undefined

  // Workerd decodes bytes into a full Uint8Array. Other views can carry
  // backing-buffer data or properties that the bytes encoding would lose.
  const { buffer, byteOffset, byteLength } = body
  if (
    buffer instanceof ArrayBuffer &&
    !('resizable' in buffer && buffer.resizable === true) &&
    byteOffset === 0 &&
    byteLength === buffer.byteLength
  )
    return body
  return undefined
}

// The dashboard shows bytes and V8 as Base64.
function deadLetterEncoding(body: unknown): DeadLetterEncoding {
  if (typeof body === 'string')
    return LONE_SURROGATE.test(body)
      ? { contentType: 'v8' }
      : readableDeadLetterEncoding('text', body, body)
  const json = losslessJson(body)
  return json === undefined ? { contentType: 'v8' } : readableDeadLetterEncoding('json', json, body)
}

async function publishUnreadable(
  queue: Queue<unknown> | undefined,
  body: unknown,
  messageId: string
) {
  if (!queue) return false

  const bytes = rawDeadLetterPayload(body)
  const payload = bytes ?? body
  const { contentType, alternate }: DeadLetterEncoding = bytes
    ? { contentType: 'bytes' }
    : deadLetterEncoding(body)
  const deadline = Date.now() + QUEUE_PUBLISH_TIMEOUT_MS
  try {
    return await publishFresh(queue, payload, 0, QUEUE_PUBLISH_TIMEOUT_MS, contentType)
  } catch (error) {
    const remainingMs = deadline - Date.now()
    if (alternate && remainingMs >= MIN_DLQ_ALTERNATE_MS && isSizeRejection(error)) {
      log.warn('The dead-letter queue rejected the body as too large; trying another encoding', {
        messageId,
        contentType,
        alternate,
        ...queueFailureFields(error),
      })
      return publishFresh(queue, payload, 0, remainingMs, alternate)
    }
    throw error
  }
}

/**
 * Preserves the decoded body for review. If it can't be published, native
 * retries take it to the dead-letter queue.
 */
async function deadLetterUnreadable(messages: readonly Message<unknown>[], env: Env) {
  await Promise.all(
    messages.map(async (message) => {
      const { body } = message
      log.error('Unreadable queued email; sending it to the dead-letter queue', {
        messageId: message.id,
        bodyType: body === null ? 'null' : typeof body,
      })
      try {
        if (await publishUnreadable(env.EMAIL_DEAD_LETTERS, body, message.id)) {
          measureEmail('(unreadable)', 'dead-lettered')
          message.ack()
          return
        }
      } catch (err) {
        log.warn('Could not dead-letter an unreadable queued email', {
          messageId: message.id,
          ...queueFailureFields(err),
        })
      }
      message.retry({ delaySeconds: CUTOFF_RETRY_DELAY_SECONDS })
    })
  )
}
