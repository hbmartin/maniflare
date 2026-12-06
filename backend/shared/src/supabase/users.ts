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
import { groupBy, keyBy, mapValues, sumBy } from 'lodash'
import { NO_OP_SQL } from 'shared/db/statements'
import { chunkedSql } from 'shared/db/write'
import { onceCommitted } from 'shared/db/client'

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

  // In a transaction, once it commits: a rolled-back change isn't sent.
  onceCommitted(db, () => broadcastUpdatedUser({ id, ...update }))
}

// private_users has 2 columns that aren't in the data column
export type UpdateType = DataUpdate<'private_users'>

export const updatePrivateUser = async (
  db: SupabaseDirectClient,
  id: string,
  update: UpdateType
) => {
  await updateData(db, 'private_users', 'id', { id, ...update })
  onceCommitted(db, () => broadcastUpdatedPrivateUser(id))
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

/**
 * Adds `deltas` to one User's mana and returns their new balance. Reads the
 * balance first, so in a transaction call it before staging writes.
 */
export const incrementBalance = async (
  db: SupabaseDirectClient,
  id: string,
  deltas: BalanceDelta
): Promise<(Partial<User> & { id: string }) | undefined> => {
  if (!deltas.balance && !deltas.totalDeposits) return undefined
  const [update] = await bulkIncrementBalances(db, [{ id, ...deltas }])
  if (!update) throw new APIError(404, `User ${id} not found`)
  return {
    id,
    balance: update.balance,
    totalDeposits: update.total_deposits,
  }
}

/**
 * Records a bet at newBetTime, extending the User's betting streak if it's
 * their first bet since the last streak reset. Decides from `user`, which
 * the caller reads in the same command.
 */
export const incrementStreakQuery = (user: User, newBetTime: number) => {
  const incremented =
    (user.lastBetTime ?? 0) < getBettingStreakResetTimeBeforeNow()
  const streak = (user.currentBettingStreak ?? 0) + (incremented ? 1 : 0)
  return {
    query: pgp.as.format(
      `update users
       set data = json_set(data, '$.currentBettingStreak', $2, '$.lastBetTime', $3)
       where id = $1`,
      [user.id, streak, newBetTime]
    ),
    incremented,
  }
}

/**
 * Adds each delta to its User's mana, and announces the new balances once
 * they are committed. Reads the balances first, so in a transaction call it
 * before staging writes.
 */
export const bulkIncrementBalances = async (
  db: SupabaseDirectClient,
  userUpdates: (BalanceDelta & { id: string })[]
) => {
  const updates = await projectBalances(db, userUpdates)
  if (!updates.length) return []
  await db.runStatements([bulkIncrementBalancesQuery(userUpdates)])
  onceCommitted(db, () => broadcastUserUpdates(updates))
  return updates
}

/**
 * The balances of the Users `deltas` touch, as they will be once the deltas
 * apply: for checking or announcing them. Reads, so call it before staging
 * the writes. In the write coordinator no other command changes them between.
 */
export const projectBalances = async (
  db: SupabaseDirectClient,
  deltas: (BalanceDelta & { id: string })[]
): Promise<UserUpdate[]> => {
  const summed = sumDeltas(deltas)
  if (!summed.length) return []
  const byId = keyBy(summed, 'id')
  const rows = await db.manyOrNone<UserUpdate>(
    `select id, balance, total_deposits from users where id in ($1:list)`,
    [summed.map((u) => u.id)]
  )
  return rows.map((row) => ({
    id: row.id,
    balance: row.balance + byId[row.id].balance,
    total_deposits: row.total_deposits + byId[row.id].totalDeposits,
  }))
}

const sumDeltas = (deltas: (BalanceDelta & { id: string })[]) => {
  deltas.forEach(assertManaOnly)
  return Object.values(
    mapValues(groupBy(deltas, 'id'), (updates) => ({
      id: updates[0].id,
      balance: sumBy(updates, (u) => u.balance ?? 0),
      totalDeposits: sumBy(updates, (u) => u.totalDeposits ?? 0),
    }))
  ).filter((u) => u.balance || u.totalDeposits)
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
 * Statements that add each delta to its User's balance and deposits, as many
 * as keep each under D1's statement limit (for multi or runStatements).
 * projectBalances gives the new balances, read before writing.
 */
export const bulkIncrementBalancesQuery = (
  userUpdates: (BalanceDelta & { id: string })[]
) => {
  const summed = sumDeltas(userUpdates)
  if (summed.length === 0) return NO_OP_SQL
  return chunkedSql(
    'with v(id, balance, total_deposits) as (values ',
    summed.map((u) =>
      pgp.as.format('($1, $2, $3)', [u.id, u.balance, u.totalDeposits])
    ),
    ',\n',
    `)
    update users
    set
        balance = users.balance + v.balance,
        total_deposits = users.total_deposits + v.total_deposits
    from v
    where users.id = v.id`
  )
}
