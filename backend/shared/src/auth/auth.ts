import type { IncomingRequestCfProperties } from '@cloudflare/workers-types'
import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { withCloudflare } from 'better-auth-cloudflare'
import { drizzle } from 'drizzle-orm/d1'

import * as authSchema from 'common/db/schema/auth'
import { createDb } from 'shared/db/decode'
import { deliverSignInCode } from './delivery'
import type { Env } from 'shared/runtime/env'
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
        plugins: authPlugins(async ({ email, otp, type }, ctx) => {
          if (type !== 'sign-in') return
          // Nothing tells the requester whether a code went out, so the
          // endpoint can't be used to find out who is a member.
          const eligibility = await signInEligibility(db, env, email)
          if (eligibility === 'member' || eligibility === 'invited')
            // The sign-in page sends its `next` in the query, so the email's
            // link can go back there.
            await deliverSignInCode(env, email, otp, ctx?.query?.next)
        }),
        databaseHooks: {
          user: {
            create: {
              before: async (user) => {
                if (!(await invitationFor(db, env, user.email)))
                  throw new APIError('FORBIDDEN', {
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
                  throw new APIError('FORBIDDEN', {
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
