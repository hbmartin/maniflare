import type { IncomingRequestCfProperties } from '@cloudflare/workers-types'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, getSession } from 'better-auth/api'
import { withCloudflare } from 'better-auth-cloudflare'
import { drizzle } from 'drizzle-orm/d1'

import {
  AUTOMATIC_SIGN_IN_HEADER,
  INVITATION_SIGN_IN_PATH,
  SIGN_IN_ACCOUNT_DEACTIVATED,
  SIGN_IN_CONFIRMATION_REQUIRED,
  SIGN_IN_INVITATION_REQUIRED,
  SIGN_IN_REQUEST_HEADER,
} from 'common/auth/sign-in-link'
import * as authSchema from 'common/db/schema/auth'
import { createDb } from 'shared/db/decode'
import type { Env } from 'shared/runtime/env'
import { deliverSignInCode } from './delivery'
import { invitationSignIn } from './invitation-sign-in'
import {
  invitationFor,
  isDeactivated,
  normalizeEmail,
  signInEligibility,
} from './membership'
import { authPlugins, baseAuthOptions } from './options'

export type Auth = ReturnType<typeof createAuth>

export function createAuth(
  env: Env,
  request: Request,
  waitUntil: (promise: Promise<unknown>) => void
) {
  const db = createDb(env.DB)
  const cf = (request as { cf?: IncomingRequestCfProperties }).cf
  return betterAuth({
    baseURL: new URL(request.url).origin,
    secret: env.BETTER_AUTH_SECRET,
    appName: env.INSTANCE_NAME ?? 'Maniflare',
    ...withCloudflare(
      {
        autoDetectIpAddress: true,
        geolocationTracking: false,
        cf: cf ?? {},
        d1: {
          db: drizzle(env.DB, { schema: authSchema }),
          options: { schema: authSchema },
        },
        kv: env.KV,
      },
      {
        ...baseAuthOptions,
        advanced: {
          ...baseAuthOptions.advanced,
          // Codes go out after the response, so how long a request takes
          // doesn't tell the requester whether the email is a member's.
          backgroundTasks: { handler: waitUntil },
        },
        plugins: [
          ...authPlugins(async ({ email, otp, type }, ctx) => {
            if (type !== 'sign-in') return
            // Nothing tells the requester whether a code went out, so the
            // endpoint can't be used to find out who is a member.
            const eligibility = await signInEligibility(db, env, email)
            if (eligibility === 'member' || eligibility === 'invited')
              await deliverSignInCode(env, email, otp, {
                next: ctx?.query?.next,
                requestId: ctx?.headers?.get(SIGN_IN_REQUEST_HEADER),
              })
          }),
          invitationSignIn(db),
        ],
        hooks: {
          before: createAuthMiddleware(async (ctx) => {
            const { headers } = ctx
            if (
              (ctx.path !== '/sign-in/email-otp' &&
                ctx.path !== INVITATION_SIGN_IN_PATH) ||
              headers?.get(AUTOMATIC_SIGN_IN_HEADER) !== '1'
            )
              return

            // Check the session on the redemption request before Better Auth
            // consumes the credential. Confirmation can still use that link.
            const email = ctx.body?.email
            if (typeof email !== 'string') return
            const session = await getSession()({
              ...ctx,
              headers,
              method: 'GET',
              query: { disableCookieCache: true, disableRefresh: true },
              asResponse: false,
              returnHeaders: false,
              returnStatus: false,
            })
            if (
              session &&
              normalizeEmail(session.user.email) !== normalizeEmail(email)
            )
              throw APIError.from('CONFLICT', {
                code: SIGN_IN_CONFIRMATION_REQUIRED,
                message: 'Confirm before switching accounts.',
              })
          }),
        },
        databaseHooks: {
          user: {
            create: {
              before: async (user) => {
                if (!(await invitationFor(db, env, user.email)))
                  throw APIError.from('FORBIDDEN', {
                    code: SIGN_IN_INVITATION_REQUIRED,
                    message: 'This email has no invitation',
                  })
                return { data: { ...user, email: normalizeEmail(user.email) } }
              },
            },
          },
          session: {
            create: {
              before: async (session) => {
                if (await isDeactivated(db, session.userId))
                  throw APIError.from('FORBIDDEN', {
                    code: SIGN_IN_ACCOUNT_DEACTIVATED,
                    message: 'This account is deactivated',
                  })
              },
            },
          },
        },
      }
    ),
  })
}
