import type { KVNamespace } from '@cloudflare/workers-types'

import { APIError } from 'common/api/utils'
import type { Queryable } from 'shared/db/client'
import { log } from 'shared/monitoring/log'
import { realtimeStub } from 'shared/realtime/client'
import { tryGetContext } from 'shared/runtime/context'

// Deactivation: a User can no longer sign in or act, and every session and
// API key they had is revoked. Their Markets, Bets and comments stay. An
// Admin can reverse it, after which the User signs in again.
//
// Each request already checks users.deactivated_time (hono/auth.ts), so the
// User is refused at once. Sessions are also removed from KV, where
// better-auth keeps a copy keyed by token plus an `active-sessions-<userId>`
// list (better-auth-cloudflare adds no prefix), so none of them works again
// after a reactivation. Their open websockets are closed.

export async function deactivateUser(
  db: Queryable,
  kv: KVNamespace,
  userId: string
) {
  const tokens = await db.map(
    `select token from auth_session where user_id = $1`,
    [userId],
    (r: { token: string }) => r.token
  )
  const [updated] = await db.multi(
    `update users set deactivated_time = coalesce(deactivated_time, $2)
       where id = $1 returning id;
     delete from auth_session where user_id = $1;
     delete from auth_api_key where reference_id = $1`,
    [userId, Date.now()]
  )
  if (!updated.length) throw new APIError(404, 'User not found')
  await Promise.all(
    [...tokens, `active-sessions-${userId}`].map((key) => kv.delete(key))
  )
  const env = tryGetContext()?.env
  if (env?.REALTIME)
    await realtimeStub(env)
      .disconnectUser(userId)
      .catch((error) =>
        log.error('closing websockets failed', { userId, error })
      )
}

export async function reactivateUser(db: Queryable, userId: string) {
  const updated = await db.oneOrNone(
    `update users set deactivated_time = null where id = $1 returning id`,
    [userId]
  )
  if (!updated) throw new APIError(404, 'User not found')
}
