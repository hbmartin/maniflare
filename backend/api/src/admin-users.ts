import { APIError } from 'common/api/utils'
import { trackPublicEvent } from 'shared/analytics'
import { deactivateUser, reactivateUser } from 'shared/auth/deactivation'
import { DbError } from 'shared/db/client'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { getEnv } from 'shared/runtime/context'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'
import { runTxnFromBank } from 'shared/txn/run-txn'
import { log } from 'shared/utils'
import type { APIHandler } from './helpers/endpoint'

// An Admin's management of other Users: their role, Deactivation and
// reactivation, and granting them mana.

/** Matches a row when no active Admin is left: the instance needs one. */
const NO_ACTIVE_ADMIN = `select 1 where not exists (
  select 1 from users where role = 'admin' and deactivated_time is null
)`

export const setUserRole: APIHandler<'admin-set-user-role'> = async (
  { userId, role },
  auth
) => {
  throwErrorIfNotAdmin(auth)
  const pg = createSupabaseDirectClient()
  try {
    await pg.tx(async (tx) => {
      const user = await tx.oneOrNone(`select 1 from users where id = $1`, [
        userId,
      ])
      if (!user) throw new APIError(404, 'User not found')
      await tx.none(`update users set role = $2 where id = $1`, [userId, role])
      // Checked in the same batch, so two Admins demoting each other at once
      // can't both succeed.
      tx.assert(NO_ACTIVE_ADMIN)
    })
  } catch (e) {
    if (e instanceof DbError && e.code === '23514')
      throw new APIError(403, 'The instance needs at least one Admin')
    throw e
  }
  log('set user role', { userId, role, by: auth.uid })
  await trackPublicEvent(auth.uid, 'set user role', { userId, role })
  return { role }
}

export const deactivateUserByAdmin: APIHandler<
  'admin-deactivate-user'
> = async ({ userId }, auth) => {
  throwErrorIfNotAdmin(auth)
  if (userId === auth.uid)
    throw new APIError(400, 'Deactivate your own account from its settings')
  const pg = createSupabaseDirectClient()
  const user = await pg.oneOrNone<{ role: string | null }>(
    `select role from users where id = $1`,
    [userId]
  )
  if (!user) throw new APIError(404, 'User not found')
  if (user.role === 'admin')
    throw new APIError(403, 'Remove their Admin role first')
  await deactivateUser(pg, getEnv().KV, userId)
  log('deactivated user', { userId, by: auth.uid })
  await trackPublicEvent(auth.uid, 'deactivate user', { userId })
  return { success: true }
}

export const reactivateUserByAdmin: APIHandler<
  'admin-reactivate-user'
> = async ({ userId }, auth) => {
  throwErrorIfNotAdmin(auth)
  await reactivateUser(createSupabaseDirectClient(), userId)
  log('reactivated user', { userId, by: auth.uid })
  await trackPublicEvent(auth.uid, 'reactivate user', { userId })
  return { success: true }
}

export const grantMana: APIHandler<'admin-grant-mana'> = async (
  { userId, amount, message },
  auth
) => {
  throwErrorIfNotAdmin(auth)
  const pg = createSupabaseDirectClient()
  const user = await pg.oneOrNone<{ deactivated_time: number | null }>(
    `select deactivated_time from users where id = $1`,
    [userId]
  )
  if (!user) throw new APIError(404, 'User not found')
  if (user.deactivated_time) throw new APIError(400, 'This User is deactivated')
  const txn = await pg.tx((tx) =>
    runTxnFromBank(tx, {
      fromType: 'BANK',
      toId: userId,
      toType: 'USER',
      amount,
      token: 'M$',
      category: 'ADMIN_REWARD',
      data: { grantedBy: auth.uid },
      description: message || undefined,
    })
  )
  log('granted mana', { userId, amount, by: auth.uid })
  await trackPublicEvent(auth.uid, 'grant mana', { userId, amount })
  return { txnId: txn.id }
}

/** Whether an active Admin other than `userId` exists. */
export const otherActiveAdminExists = async (
  pg: SupabaseDirectClient,
  userId: string
) =>
  !!(await pg.oneOrNone(
    `select 1 from users
     where role = 'admin' and deactivated_time is null and id != $1
     limit 1`,
    [userId]
  ))
