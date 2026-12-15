import { APIError } from 'common/api/utils'
import { signInLink } from 'common/auth/sign-in-link'
import { instanceOrigin } from 'common/instance-origin'
import type { Invitation, InvitationDeliveryStatus } from 'common/invitation'
import { MINUTE_MS } from 'common/util/time'
import {
  deliverEmail,
  EmailConfigurationError,
  emailLogMode,
  emailLogWarning,
  isPermanentEmailRefusal,
  recordEmailDelivery,
  sendFailureFields,
} from 'shared/email/send'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { OTP_TTL_SECONDS } from './options'

// Sign-in codes and Invitations, sent at once rather than queued, so a
// failure reaches whoever asked. Without EMAIL_FROM (or with
// EMAIL_DELIVERY=log) they are written to Workers Logs, in the lines below:
// that's how the Operator of an instance without a sender signs in, and
// what local development and the end-to-end tests read. A logged sign-in
// link is as good as its code.

const send = async (what: string, to: string, run: () => Promise<unknown>) => {
  try {
    await run()
  } catch (error) {
    log.error(`${what} not sent`, { to, ...sendFailureFields(error) })
    throw new APIError(503, `The ${what} email couldn't be sent. Try again soon.`)
  }
}

/**
 * Sends `email` its sign-in code, and a link that signs in with it and goes
 * on to `next` (a path on this site; anything else is left out).
 */
export async function deliverSignInCode(
  env: Env,
  email: string,
  code: string,
  options?: { next?: unknown; requestId?: unknown }
) {
  const origin = instanceOrigin()
  const url = signInLink(origin, { email, code, ...options })
  if (emailLogMode(env)) {
    console.log(
      JSON.stringify({
        message: 'sign-in code',
        email,
        code,
        url,
        warning: emailLogWarning(env),
      })
    )
    recordEmailDelivery(env, 'sign-in-code', 'logged', 'direct')
    return
  }
  await send('sign-in code', email, () =>
    deliverEmail(
      env,
      {
        to: email,
        subject: `Your sign-in code: ${code}`,
        template: 'sign-in-code',
        data: { code, url, minutes: String(OTP_TTL_SECONDS / 60) },
        origin,
      },
      { source: 'direct' }
    )
  )
}

/** Emails an Invitation with the inviter’s username in its body. */
export async function deliverInvitation(
  env: Env,
  { id, email }: Pick<Invitation, 'id' | 'email'>,
  signInUrl: string,
  inviterUsername?: string
): Promise<InvitationDeliveryStatus | 'refused' | 'uncertain'> {
  const instance = env.INSTANCE_NAME?.trim() || 'Maniflare'
  if (emailLogMode(env)) {
    console.log(
      JSON.stringify({
        message: 'invitation',
        email,
        instance,
        inviterUsername,
        signInUrl,
        warning: emailLogWarning(env),
      })
    )
    recordEmailDelivery(env, 'invitation', 'logged', 'direct')
    return 'logged'
  }
  try {
    await deliverEmail(
      env,
      {
        to: email,
        subject: `You're invited to ${instance}`,
        template: 'invitation',
        data: { signInUrl, inviterUsername: inviterUsername ?? '' },
        origin: instanceOrigin(),
      },
      { source: 'direct', timeoutMs: 2 * MINUTE_MS }
    )
    return 'sent'
  } catch (error) {
    const fields = sendFailureFields(error)
    const refused =
      error instanceof EmailConfigurationError ||
      isPermanentEmailRefusal(error) ||
      fields.code === 'E_RATE_LIMIT_EXCEEDED' ||
      fields.code === 'E_DAILY_LIMIT_EXCEEDED' ||
      fields.code === 'E_EMAIL_SENDING_NOT_READY'
    log.error(refused ? 'Invitation refused' : 'Invitation send outcome unknown', {
      invitationId: id,
      ...fields,
    })
    return refused ? 'refused' : 'uncertain'
  }
}
