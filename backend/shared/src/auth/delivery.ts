import { APIError } from 'common/api/utils'
import { instanceOrigin } from 'common/instance-origin'
import { deliverEmail, emailLogMode } from 'shared/email/send'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { OTP_TTL_SECONDS } from './options'

// Sign-in codes and Invitations, sent at once rather than queued, so a
// failure reaches whoever asked. Without EMAIL_FROM (or with
// EMAIL_DELIVERY=log) they are written to Workers Logs, in the lines below:
// that's how a new instance's Operator signs in, and what the end-to-end
// tests read.

const send = async (what: string, to: string, run: () => Promise<void>) => {
  try {
    await run()
  } catch (err) {
    log.error(`${what} not sent`, { to, err })
    throw new APIError(
      503,
      `The ${what} email couldn't be sent. Try again soon.`
    )
  }
}

export async function deliverSignInCode(env: Env, email: string, code: string) {
  if (emailLogMode(env)) {
    console.log(JSON.stringify({ message: 'sign-in code', email, code }))
    return
  }
  await send('sign-in code', email, () =>
    deliverEmail(env, {
      to: email,
      subject: `Your sign-in code: ${code}`,
      template: 'sign-in-code',
      data: { code, minutes: String(OTP_TTL_SECONDS / 60) },
      origin: instanceOrigin(),
    })
  )
}

export async function deliverInvitation(
  env: Env,
  email: string,
  signInUrl: string
) {
  const instance = env.INSTANCE_NAME?.trim() || 'Maniflare'
  if (emailLogMode(env)) {
    console.log(
      JSON.stringify({ message: 'invitation', email, instance, signInUrl })
    )
    return
  }
  await send('invitation', email, () =>
    deliverEmail(env, {
      to: email,
      subject: `You're invited to ${instance}`,
      template: 'invitation',
      data: { signInUrl },
      origin: instanceOrigin(),
    })
  )
}
