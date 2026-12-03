import type { Row } from 'common/db/types'
import { pgp, SupabaseDirectClient } from 'shared/supabase/init'
import { APIError } from 'common/api/utils'
import { User } from 'common/user'
import { DataUpdate, updateData } from './utils'
import {
  broadcastUpdatedPrivateUser,
  broadcastUpdatedUser,
} from 'shared/websockets/helpers'
import { getBettingStreakResetTimeBeforeNow } from 'shared/utils'
import { groupBy, mapValues, sumBy } from 'lodash'

// used for API to allow username as parm
export const getUserIdFromUsername = async (
  pg: SupabaseDirectClient,
  username?: string
) => {
  if (!username) return undefined
  const id = await pg.oneOrNone(
    `select id from users where username = $1`,
    [username],
    (r) => r?.id as string
  )
  if (!id) throw new APIError(400, 'No user found with that username')
  return id
}

export const getUserFollowerIds = async (
  userId: string,
  pg: SupabaseDirectClient
) => {
  const userFollowerIds = await pg.manyOrNone<{ user_id: string }>(
    `select user_id from user_follows where follow_id = $1`,
    [userId]
  )
  return userFollowerIds.map((r) => r.user_id)
}
export const getAllUserIds = async (pg: SupabaseDirectClient) => {
  const userIds = await pg.map(`select id from users`, [], (r) => r.id)
  return userIds
}

/** Updates user data. Handles name/username as top-level columns automatically.
 *  Do not use for balances — use incrementBalance instead. */
export const updateUser = async (
  db: SupabaseDirectClient,
  id: string,
  update: Partial<User>
) => {
  const { name, username, isBot, ...rest } = update

  // name, username, and is_bot are top-level columns, not in the data JSONB.
  // Set them directly so they don't silently land in the wrong place.
  if (name !== undefined || username !== undefined || isBot !== undefined) {
    const setClauses: string[] = []
    const values: any[] = []
    let idx = 1
    if (name !== undefined) {
      setClauses.push(`name = $${idx++}`)
      values.push(name)
    }
    if (username !== undefined) {
      setClauses.push(`username = $${idx++}`)
      values.push(username)
    }
    if (isBot !== undefined) {
      setClauses.push(`is_bot = $${idx++}`)
      values.push(isBot)
    }
    values.push(id)
    await db.none(
      `update users set ${setClauses.join(', ')} where id = $${idx}`,
      values
    )
  }

  // Update the data JSONB column with everything else
  if (Object.keys(rest).length > 0) {
    await updateData(db, 'users', 'id', { id, ...rest })
  }

  broadcastUpdatedUser({ id, ...update })
}

// private_users has 2 columns that aren't in the data column
export type UpdateType = DataUpdate<'private_users'>

export const updatePrivateUser = async (
  db: SupabaseDirectClient,
  id: string,
  update: UpdateType
) => {
  await updateData(db, 'private_users', 'id', { id, ...update })
  broadcastUpdatedPrivateUser(id)
}

/** A change to Users' mana. Only mana exists on this instance. */
export type BalanceDelta = {
  balance?: number
  totalDeposits?: number
  /** @deprecated There is no cash or spice: any nonzero value throws. */
  cashBalance?: number
  /** @deprecated */
  spiceBalance?: number
  /** @deprecated */
  totalCashDeposits?: number
}

// Cash and spice were real-money balances, which this instance doesn't have.
// A nonzero change to one is a bug in the caller, so stop before writing.
const assertManaOnly = (delta: BalanceDelta) => {
  if (delta.cashBalance || delta.spiceBalance || delta.totalCashDeposits)
    throw new Error('Only mana balances exist on this instance')
}

export const incrementBalance = async (
  db: SupabaseDirectClient,
  id: string,
  deltas: BalanceDelta,
  options?: {
    // Pass false inside a transaction that may be retried, and broadcast the
    // returned user update once it has committed (see AnswerWriteOptions in
    // ./answers.ts): an attempt that rolls back after the write would
    // otherwise announce a balance that never existed.
    broadcast?: boolean
  }
): Promise<(Partial<User> & { id: string }) | undefined> => {
  assertManaOnly(deltas)
  const updates = [
    ['balance', deltas.balance],
    ['total_deposits', deltas.totalDeposits],
  ].filter(([_, v]) => v) as [string, number][] // defined and not 0

  if (updates.length === 0) {
    return undefined
  }

  const result = await db.one<Pick<Row<'users'>, 'balance' | 'total_deposits'>>(
    `update users set ${updates
      .map(([k, v]) => `${k} = ${k} + ${pgp.as.value(v)}`)
      .join(',')} where id = $1
    returning id, balance, total_deposits`,
    [id]
  )

  const userUpdate = {
    id,
    balance: result.balance,
    totalDeposits: result.total_deposits,
  }
  if (options?.broadcast !== false) broadcastUpdatedUser(userUpdate)
  return userUpdate
}

/**
 * Records a bet at newBetTime, extending the User's betting streak if it's
 * their first bet since the last streak reset. Decides from `user`, which
 * the caller reads in the same transaction. Returns one row,
 * `streak_incremented` (0 or 1).
 */
export const incrementStreakQuery = (user: User, newBetTime: number) => {
  const incremented =
    (user.lastBetTime ?? 0) < getBettingStreakResetTimeBeforeNow()
  const streak = (user.currentBettingStreak ?? 0) + (incremented ? 1 : 0)
  return pgp.as.format(
    `update users
     set data = json_set(data, '$.currentBettingStreak', $2, '$.lastBetTime', $3)
     where id = $1
     returning $4 as streak_incremented`,
    [user.id, streak, newBetTime, incremented ? 1 : 0]
  )
}

export const bulkIncrementBalances = async (
  db: SupabaseDirectClient,
  userUpdates: (BalanceDelta & { id: string })[]
) => {
  if (userUpdates.length === 0) return
  const query = bulkIncrementBalancesQuery(userUpdates)
  const results = await db.many(query)
  broadcastUserUpdates(results)
}

export type UserUpdate = Pick<Row<'users'>, 'id' | 'balance' | 'total_deposits'>
export const broadcastUserUpdates = (userUpdates: UserUpdate[]) => {
  for (const row of userUpdates) {
    broadcastUpdatedUser({
      id: row.id,
      balance: row.balance,
      totalDeposits: row.total_deposits,
    })
  }
}

/**
 * One statement that adds each delta to its User's balance and deposits,
 * returning the new `id, balance, total_deposits` of each User changed.
 */
export const bulkIncrementBalancesQuery = (
  userUpdates: (BalanceDelta & { id: string })[]
) => {
  if (userUpdates.length === 0) return 'select 1 where false'
  userUpdates.forEach(assertManaOnly)

  // Sum the changes for each User
  const summed = Object.values(
    mapValues(groupBy(userUpdates, 'id'), (updates) => ({
      id: updates[0].id,
      balance: sumBy(updates, (u) => u.balance ?? 0),
      totalDeposits: sumBy(updates, (u) => u.totalDeposits ?? 0),
    }))
  )
  const values = summed
    .map((u) =>
      pgp.as.format('($1, $2, $3)', [u.id, u.balance, u.totalDeposits])
    )
    .join(',\n')

  return `with v(id, balance, total_deposits) as (values ${values})
    update users
    set
        balance = users.balance + v.balance,
        total_deposits = users.total_deposits + v.total_deposits
    from v
    where users.id = v.id
    returning id, balance, total_deposits`
}
