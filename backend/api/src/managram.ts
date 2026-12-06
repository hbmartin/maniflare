import { canSendMana } from 'common/can-send-mana'
import { buildArray } from 'common/util/array'
import { createManaPaymentNotification } from 'shared/create-notification'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  broadcastUserUpdates,
  bulkIncrementBalancesQuery,
  projectBalances,
} from 'shared/supabase/users'
import { insertTxns } from 'shared/txn/run-txn'
import { getUser, getUsers } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'
import { UserBan } from 'common/user'

import { BURN_MANA_USER_ID } from 'common/economy'
import { isAdmin } from 'shared/helpers/auth'
import { NOW_MS } from 'shared/db/sql'
const IS_PAUSED = false

export const managram: APIHandler<'managram'> = onlyUsersWhoCanPerformAction(
  'managram',
  async (props, auth) => {
    const { amount, toIds, message, token, groupId: passedGroupId } = props
    const fromId = auth.uid

    if (IS_PAUSED && !isAdmin(auth)) {
      throw new APIError(403, 'Managrams are paused')
    }

    if (!isAdmin(auth) && amount < 10) {
      throw new APIError(403, 'Only admins can send less than 10 mana')
    }
    if (!isAdmin(auth) && token === 'CASH') {
      throw new APIError(403, 'You cannot send cash.')
    }
    if (!(amount > 0)) throw new APIError(400, 'Amount must be positive.')
    if (toIds.includes(fromId)) {
      throw new APIError(400, 'Cannot send mana to yourself.')
    }

    if (toIds.length <= 0) {
      throw new APIError(400, 'Destination users not found.')
    }

    if (token !== 'M$') throw new APIError(403, 'Only mana can be sent.')

    // In the write coordinator: reads, then the transfer in one batch.
    const pg = createSupabaseDirectClient()
    const fromUser = await pg.tx(async (tx) => {
      const fromUser = await getUser(fromId, tx)
      if (!fromUser) {
        throw new APIError(401, `User ${fromId} not found`)
      }

      // Fetch bans for canSendMana check (handles other validations beyond bans)
      const fromUserBans = await tx.manyOrNone<UserBan>(
        `SELECT * FROM user_bans WHERE user_id = $1 AND ended_at IS NULL AND (end_time IS NULL OR end_time > ${NOW_MS})`,
        [fromId]
      )

      const { canSend, message: errorMessage } = canSendMana(
        fromUser,
        fromUserBans
      )
      if (!canSend) {
        throw new APIError(403, errorMessage)
      }

      const total = amount * toIds.length
      const { balance } = fromUser
      if (balance < total) {
        throw new APIError(
          403,
          `Insufficient balance: ${fromUser.name} needed ${total} but only had ${balance} `
        )
      }

      const toUsers = await getUsers(toIds, tx)
      if (toUsers.length !== toIds.length) {
        throw new APIError(404, 'Some destination users not found.')
      }

      // Mana sent to the burn account leaves circulation.
      const deltas = buildArray(
        { id: fromId, balance: -total, totalDeposits: -total },
        toIds
          .filter((id) => id !== BURN_MANA_USER_ID)
          .map((toId) => ({ id: toId, balance: amount, totalDeposits: amount }))
      )
      const balanceUpdates = await projectBalances(tx, deltas)

      const groupId = passedGroupId ? passedGroupId : crypto.randomUUID()
      const txns = toIds.map(
        (toId) =>
          ({
            fromId: auth.uid,
            fromType: 'USER',
            toId,
            toType: 'USER',
            amount,
            token,
            category: 'MANA_PAYMENT',
            data: {
              message,
              groupId,
              visibility: 'public',
            },
            description: message || 'Mana payment',
          } as const)
      )
      await tx.runStatements([bulkIncrementBalancesQuery(deltas)])
      await insertTxns(tx, txns)
      tx.afterCommit(() => broadcastUserUpdates(balanceUpdates))
      return fromUser
    })

    return {
      result: undefined,
      continue: async () => {
        await Promise.all(
          toIds.map((toId) =>
            createManaPaymentNotification(
              fromUser,
              toId,
              amount,
              message,
              token
            )
          )
        )
      },
    }
  }
)
