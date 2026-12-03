import { toUserAPIResponse, type FullUser } from 'common/api/user-types'
import type { User } from 'common/user'

/** A `users` row as the D1 facade decodes it. */
export type UserRow = {
  id: string
  name: string
  username: string
  created_time: number
  data: Partial<User>
  balance: number
  total_deposits: number
  is_bot: boolean
  role: 'admin' | 'mod' | null
  deactivated_time: number | null
}

export const userFromRow = (row: UserRow): User =>
  ({
    ...row.data,
    id: row.id,
    name: row.name,
    username: row.username,
    createdTime: row.created_time,
    balance: row.balance,
    totalDeposits: row.total_deposits,
    isBot: row.is_bot,
    // Real-money balances were cut; the fields go when User drops them.
    cashBalance: 0,
    spiceBalance: 0,
    totalCashDeposits: 0,
  } as User)

/** The API shape, with Admin and Mod taken from the role column. */
export const fullUserFromRow = (row: UserRow): FullUser => ({
  ...toUserAPIResponse(userFromRow(row)),
  isAdmin: row.role === 'admin',
  isTrustworthy: row.role === 'admin' || row.role === 'mod',
})
