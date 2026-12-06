import { APIError } from 'common/api/utils'
import { instanceOrigin } from 'common/instance-origin'
import {
  deliverEmail,
  EmailConfigurationError,
  emailLogMode,
} from 'shared/email/send'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { OTP_TTL_SECONDS } from './options'

// Sign-in codes and Invitations are sent directly. Local development and
// end-to-end tests explicitly enable log delivery.

const send = async (what: string, to: string, run: () => Promise<void>) => {
  try {
    await run()
  } catch (error) {
    log.error(`${what} not sent`, {
      to,
      missingBinding:
        error instanceof EmailConfigurationError
          ? error.missingBinding
          : undefined,
    })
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
