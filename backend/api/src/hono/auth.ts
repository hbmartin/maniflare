import { APIError as AuthAPIError } from 'better-auth/api'
import type { Context } from 'hono'

import { APIError } from 'common/api/utils'
import { createAuth, type Auth } from 'shared/auth/auth'
import { apiKeyFromHeaders } from 'shared/auth/options'
import { getContext } from 'shared/runtime/context'
import { getDb } from 'shared/runtime/db'
import type { Env } from 'shared/runtime/env'
import type { UserRole } from 'common/user'
import type { AuthedUser } from '../helpers/api-handler'
import { timed, type TimingVariables } from './server-timing'

/** What the request's metric reports (app.ts): the endpoint and who asked. */
export type MetricVariables = {
  endpoint?: string
  uid?: string
  credential?: 'session' | 'key'
}

export type AppEnv = {
  Bindings: Env
  Variables: { betterAuth: Auth } & TimingVariables & MetricVariables
}

/** better-auth for this request; its origin and Cloudflare properties vary. */
export function getAuth(c: Context<AppEnv>) {
  let auth = c.get('betterAuth')
  if (!auth) {
    auth = createAuth(c.env, c.req.raw, getContext().waitUntil)
    c.set('betterAuth', auth)
  }
  return auth
}

/**
 * The signed-in User, from the session cookie or a personal API key. The
 * User row is read on every request, so Deactivation takes effect at once
 * even while a cached session lives on. An invitee who has signed in but not
 * picked a username yet passes only when `allowOnboarding` is set.
 */
export async function requireMember(
  c: Context<AppEnv>,
  allowOnboarding = false
): Promise<AuthedUser & { authGeneration: number }> {
  const headers = c.req.raw.headers
  const session = await timed(c, 'session', () =>
    getAuth(c)
      .api.getSession({ headers })
      .catch((e: unknown) => {
        // better-auth rejects a bad API key rather than returning no session.
        if (e instanceof AuthAPIError && e.statusCode < 500)
          throw new APIError(401, e.body?.message ?? 'Invalid credentials')
        throw e
      })
  )
  if (!session) throw new APIError(401, 'Sign in to continue')

  const uid = session.user.id
  const isApiKey = !!apiKeyFromHeaders(headers)
  c.set('uid', uid)
  c.set('credential', isApiKey ? 'key' : 'session')
  // Better Auth uses the verified key's ID as the synthetic session's ID.
  const credential = isApiKey ? session.session.id : session.session.token
  const user = await timed(c, 'member', () =>
    getDb().oneOrNone<{
      deactivated_time: number | null
      role: UserRole | null
      auth_revoked_before: number | null
      has_credential: number
    }>(
      `select deactivated_time, role, auth_revoked_before,
         case when $3 then exists (
           select 1 from auth_api_key where id = $2 and reference_id = $1
         ) else exists (
           select 1 from auth_session where token = $2 and user_id = $1
         ) end as has_credential
       from users where id = $1`,
      [uid, credential, isApiKey]
    )
  )
  if (user?.deactivated_time)
    throw new APIError(403, 'This account is deactivated', {
      deactivated: true,
    })
  if (user && (isApiKey || user.auth_revoked_before != null) && !user.has_credential)
    throw new APIError(401, 'Sign in to continue')
  if (!user && !allowOnboarding)
    throw new APIError(403, 'Pick a username to finish joining', {
      onboarding: true,
    })

  return {
    uid,
    role: user?.role ?? null,
    creds: { kind: isApiKey ? 'key' : 'session' },
    authGeneration: user?.auth_revoked_before ?? 0,
  }
}
