import { APIError } from 'common/api/utils'
import type { Env } from 'shared/runtime/env'

// Outgoing auth email. AUTH_EMAIL_DELIVERY=log writes the message to Workers
// Logs instead, for local development and for instances without an email
// domain yet. Phase 6 of the Cloudflare port sends through Email Service.

const logMode = (env: Env) => env.AUTH_EMAIL_DELIVERY === 'log'

const notSetUp = () =>
  new APIError(503, 'Email delivery is not set up; set AUTH_EMAIL_DELIVERY=log')

export async function deliverSignInCode(env: Env, email: string, code: string) {
  if (!logMode(env)) throw notSetUp()
  console.log(JSON.stringify({ message: 'sign-in code', email, code }))
}

export async function deliverInvitation(
  env: Env,
  email: string,
  signInUrl: string
) {
  if (!logMode(env)) throw notSetUp()
  const instance = env.INSTANCE_NAME ?? 'Maniflare'
  console.log(
    JSON.stringify({ message: 'invitation', email, instance, signInUrl })
  )
}
