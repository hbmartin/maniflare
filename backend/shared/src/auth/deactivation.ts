import { uniq } from 'lodash'

import { APIError } from 'common/api/utils'
import { DbError, type Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'
import { log } from 'shared/monitoring/log'
import { realtimeStub } from 'shared/realtime/client'
import type { Env } from 'shared/runtime/env'

// Deactivation: a User can no longer sign in or act, and every session and
// API key they had is revoked. Their Markets, Bets and comments stay. An
// Admin can reverse it, after which the User signs in again.
//
// Each request already checks users.deactivated_time (hono/auth.ts), so the
// User is refused at once. Sessions are also removed from KV, where
// better-auth keeps a copy keyed by token plus an `active-sessions-<userId>`
// list (better-auth-cloudflare adds no prefix), so none of them works again
// after a reactivation. Their open websockets are closed. If that cleanup
// fails, the finish-deactivations job retries it, and a reactivation
// finishes it first.

type CleanupBindings = Pick<Env, 'KV' | 'REALTIME'>

export async function deactivateUser(
  db: Queryable,
  env: CleanupBindings,
  userId: string,
  opts: {
    assert?: string
    adminId?: string
  } = {}
) {
  try {
    await db.tx(async (tx) => {
      const user = await tx.oneOrNone('select id from users where id = $1', [
        userId,
      ])
      if (!user) throw new APIError(404, 'User not found')
      if (opts.adminId) {
        tx.assert(
          `select 1 where exists (select 1 from users where id = $1 and role = 'admin')
           or not exists (select 1 from users where id = $2 and role = 'admin' and deactivated_time is null)`,
          [userId, opts.adminId]
        )
      }
      await tx.none(
        `update users set deactivated_time = coalesce(deactivated_time, ${NOW_MS}),
         auth_revoked_before = case when deactivated_time is null
           then max(${NOW_MS}, coalesce(auth_revoked_before, 0) + 1)
           else coalesce(auth_revoked_before, deactivated_time) end
         where id = $1`,
        [userId]
      )
      if (opts.assert) tx.assert(opts.assert)
      await tx.none(
        `insert into deactivation_cleanup (user_id, cutoff, session_tokens)
         select u.id, u.auth_revoked_before, (
           select json_group_array(token) from auth_session where user_id = u.id
         ) from users u where u.id = $1
         on conflict (user_id) do nothing`,
        [userId]
      )
      await tx.multi(
        `delete from auth_session where user_id = $1;
         delete from auth_api_key where reference_id = $1`,
        [userId]
      )
      // What they asked for lapses with them: their pending Invitations
      // are revoked and their pending Nominations withdrawn (ADR 0006).
      await tx.multi(
        `update invitations set revoked_time = ${NOW_MS}
         where invited_by_id = $1 and accepted_time is null and revoked_time is null;
         update invitation_nominations set decided_time = ${NOW_MS}, decision = 'withdrawn'
         where nominated_by_id = $1 and decided_time is null`,
        [userId]
      )
    })
  } catch (e) {
    if (opts.adminId && e instanceof DbError && e.code === '23514')
      throw new APIError(403, 'Only an active Admin may deactivate a non-Admin')
    throw e
  }

  try {
    await finishDeactivationCleanup(db, env, userId)
  } catch (error) {
    // The Deactivation stands: each request checks it. The
    // finish-deactivations job retries the rest.
    log.error('Deactivation cleanup pending', { userId, error })
  }
}

/**
 * Revokes what a Deactivation left to revoke outside D1: the old sessions'
 * KV copies, and the User's open websockets. Throws if it couldn't, keeping
 * the deactivation_cleanup row for the next try.
 */
async function finishDeactivationCleanup(
  db: Queryable,
  env: CleanupBindings,
  userId: string
) {
  const cleanup = await db.oneOrNone<{
    cutoff: number
    session_tokens: string[]
  }>(
    'select cutoff, session_tokens from deactivation_cleanup where user_id = $1',
    [userId]
  )
  if (!cleanup) return

  // Token keys are unique to the old sessions. The shared session list can
  // expire on its own, without a retry risking a new session's list.
  const [realtime, ...sessions] = await Promise.allSettled([
    (async () => realtimeStub(env).disconnectUser(userId, cleanup.cutoff))(),
    ...cleanup.session_tokens.map(async (token) => env.KV.delete(token)),
  ])
  const failedSessions = sessions.flatMap((result) =>
    result.status === 'rejected' ? [messageOf(result.reason)] : []
  )
  const failures = [
    ...(realtime.status === 'rejected'
      ? [`Realtime: ${messageOf(realtime.reason)}`]
      : []),
    ...(failedSessions.length
      ? [
          `KV deletion failed for ${failedSessions.length} of ${
            sessions.length
          } session(s): ${uniq(failedSessions).join(', ')}`,
        ]
      : []),
  ]
  if (failures.length) throw new Error(`Cleanup failed: ${failures.join('; ')}`)
  await db.none(
    'delete from deactivation_cleanup where user_id = $1 and cutoff = $2',
    [userId, cleanup.cutoff]
  )
}

/** Finishes every Deactivation whose cleanup failed. */
export async function finishPendingDeactivations(
  db: Queryable,
  env: CleanupBindings
) {
  const userIds = await db.map(
    'select user_id from deactivation_cleanup',
    [],
    (r) => r.user_id as string
  )
  const failures: string[] = []
  for (const userId of userIds) {
    try {
      await finishDeactivationCleanup(db, env, userId)
    } catch (error) {
      failures.push(messageOf(error))
      log.error('Deactivation cleanup still pending', { userId, error })
    }
  }
  // The job's last_error is this message: say why, not only how many.
  if (failures.length)
    throw new Error(
      `Deactivation cleanup still pending for ${failures.length} user(s); first: ${failures[0]}`
    )
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export async function reactivateUser(
  db: Queryable,
  env: CleanupBindings,
  userId: string
) {
  // Their old sessions must be gone before they can sign in again.
  try {
    await finishDeactivationCleanup(db, env, userId)
  } catch (error) {
    log.error('Deactivation cleanup pending', { userId, error })
    throw new APIError(
      503,
      "Couldn't finish revoking their old sessions. Try again."
    )
  }
  const updated = await db.oneOrNone(
    `update users set deactivated_time = null where id = $1
     and not exists (select 1 from deactivation_cleanup where user_id = $1)
     returning id`,
    [userId]
  )
  if (updated) return
  if (await db.oneOrNone('select id from users where id = $1', [userId]))
    // Deactivated again meanwhile, with a new cleanup to finish.
    throw new APIError(
      409,
      'Their sessions are still being revoked. Try again.'
    )
  throw new APIError(404, 'User not found')
}
