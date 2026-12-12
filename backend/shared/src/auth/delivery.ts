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
  EmailSendTimeoutError,
  isPermanentEmailRefusal,
  sendFailureFields,
} from 'shared/email/send'
import { withTimeout } from 'shared/jobs/budget'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { OTP_TTL_SECONDS } from './options'

// Sign-in codes and Invitations, sent at once rather than queued, so a
// failure reaches whoever asked. Without EMAIL_FROM (or with
// EMAIL_DELIVERY=log) they are written to Workers Logs, in the lines below:
// that's how the Operator of an instance without a sender signs in, and
// what local development and the end-to-end tests read. A logged sign-in
// link is as good as its code.

const send = async (what: string, to: string, run: () => Promise<void>) => {
  try {
    await run()
  } catch (error) {
    log.error(`${what} not sent`, { to, ...sendFailureFields(error) })
    throw new APIError(
      503,
      `The ${what} email couldn't be sent. Try again soon.`
    )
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
    return
  }
  const displayCode = `${code.slice(0, 3)}-${code.slice(3)}`
  await send('sign-in code', email, () =>
    deliverEmail(env, {
      to: email,
      subject: `Your sign-in code: ${displayCode}`,
      template: 'sign-in-code',
      data: { code: displayCode, url, minutes: String(OTP_TTL_SECONDS / 60) },
      origin,
    })
  )
}

/**
 * Emails an Invitation. The inviter's display name goes in the body, where
 * it is escaped, never in the subject: it is free text, and a subject from
 * the instance's own domain would lend it weight.
 */
export async function deliverInvitation(
  env: Env,
  { id, email }: Pick<Invitation, 'id' | 'email'>,
  signInUrl: string,
  inviterName?: string
): Promise<InvitationDeliveryStatus | 'refused' | 'uncertain'> {
  const instance = env.INSTANCE_NAME?.trim() || 'Maniflare'
  if (emailLogMode(env)) {
    console.log(
      JSON.stringify({
        message: 'invitation',
        email,
        instance,
        inviterName,
        signInUrl,
        warning: emailLogWarning(env),
      })
    )
    return 'logged'
  }
  try {
    await withTimeout(
      deliverEmail(env, {
        to: email,
        subject: `You're invited to ${instance}`,
        template: 'invitation',
        data: { signInUrl, inviterName: inviterName ?? '' },
        origin: instanceOrigin(),
      }),
      2 * MINUTE_MS,
      () => new EmailSendTimeoutError()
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
    log.error(
      refused ? 'Invitation refused' : 'Invitation send outcome unknown',
      {
        invitationId: id,
        ...fields,
      }
    )
    return refused ? 'refused' : 'uncertain'
  }
}
