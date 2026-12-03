import { apiKey } from '@better-auth/api-key'
import type { BetterAuthOptions } from 'better-auth'
import { emailOTP } from 'better-auth/plugins/email-otp'
import type { EmailOTPOptions } from 'better-auth/plugins/email-otp'

// Shared by the runtime config (./auth.ts) and the schema generator (./cli.ts),
// so the generated tables always match what runs. Imports packages only: the
// generator loads this file without the repo's path aliases.

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30
export const OTP_TTL_SECONDS = 60 * 10

/** Personal API keys keep Manifold's `Authorization: Key <key>` header. */
export const apiKeyFromHeaders = (headers: Headers) => {
  const match = /^Key\s+(\S+)$/i.exec(headers.get('authorization') ?? '')
  return match?.[1] ?? headers.get('x-api-key')
}

export const baseAuthOptions = {
  basePath: '/api/auth',
  emailAndPassword: { enabled: false },
  user: { modelName: 'auth_user' },
  session: {
    modelName: 'auth_session',
    expiresIn: SESSION_TTL_SECONDS,
    updateAge: 60 * 60 * 24,
    storeSessionInDatabase: true,
  },
  account: { modelName: 'auth_account' },
  verification: { modelName: 'auth_verification', storeInDatabase: true },
  rateLimit: {
    enabled: true,
    storage: 'database',
    modelName: 'auth_rate_limit',
  },
  advanced: { cookiePrefix: 'maniflare' },
} satisfies BetterAuthOptions

export function authPlugins(send: EmailOTPOptions['sendVerificationOTP']) {
  return [
    emailOTP({
      sendVerificationOTP: send,
      expiresIn: OTP_TTL_SECONDS,
      allowedAttempts: 5,
      storeOTP: 'hashed',
    }),
    apiKey({
      schema: { apikey: { modelName: 'auth_api_key' } },
      customAPIKeyGetter: (ctx) =>
        ctx.headers ? apiKeyFromHeaders(ctx.headers) : null,
      enableSessionForAPIKeys: true,
      defaultPrefix: 'mf_',
      rateLimit: { enabled: false },
    }),
  ]
}
