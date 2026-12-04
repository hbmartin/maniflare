import { convertBet } from 'common/db/convert'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { uniq } from 'lodash'
import { createLimitBetExpiredNotification } from 'shared/create-notification'
import { getContractsDirect } from 'shared/supabase/contracts'
import { LimitBet } from 'common/bet'
import { NOW_MS } from 'shared/db/sql'
import { afterCommand, command } from 'shared/coordinator/commands'
import { log } from 'shared/monitoring/log'
import { cancelLimitOrdersQuery } from 'shared/supabase/bets'
import { broadcastOrders } from 'shared/websockets/helpers'

// Cancels the limit orders past their expiry. A command, so no trade in the
// coordinator fills an order between reading it and this cancelling it.
export const expireLimitOrders = () => expireLimitOrdersCommand({})

export const expireLimitOrdersCommand = command(
  'expire-limit-orders',
  async () => {
    const pg = createSupabaseDirectClient()
    const unfilteredBets = await pg.map(
      `
    update contract_bets
    set data = json_set(data, '$.isCancelled', json('true'))
    where is_filled = false
    and is_cancelled = false
    and expires_at < ${NOW_MS}
    returning *
  `,
      [],
      convertBet
    )
    // No notification for API orders: bots re-quote with short expirations, and
    // one market maker drew ~270k of these a day, one per expired order, all to
    // its own unread inbox.
    const bets = unfilteredBets.filter((bet) => !bet.silent && !bet.isApi)
    afterCommand(async () => {
      const uniqueContractIds = uniq(bets.map((bet) => bet.contractId))
      const contracts = await getContractsDirect(uniqueContractIds, pg)
      await Promise.all(
        bets.map(async (bet) => {
          const contract = contracts.find((c) => c.id === bet.contractId)
          if (!contract) {
            log.error(`Contract not found for bet ${bet.id}`)
            return
          }
          if (contract.closeTime && contract.closeTime < Date.now()) {
            return
          }
          await createLimitBetExpiredNotification(bet as LimitBet, contract)
        })
      )
    })

    log(`Expired ${unfilteredBets.length} limit orders`)
  }
)

/**
 * Cancels a User's open limit orders on a market, as when its creator is
 * blocked from betting on it. A command, like the expiry above, so no trade
 * fills an order between reading it and cancelling it. Gives the orders
 * cancelled.
 */
export const cancelOpenLimitOrdersCommand = command(
  'cancel-open-limit-orders',
  async ({ contractId, userId }: { contractId: string; userId: string }) => {
    const pg = createSupabaseDirectClient()
    const orders = (await pg.map(
      `select * from contract_bets
       where contract_id = $1
         and user_id = $2
         and is_filled = false
         and is_cancelled = false
         and (expires_at is null or expires_at > ${NOW_MS})`,
      [contractId, userId],
      convertBet
    )) as LimitBet[]
    if (!orders.length) return []
    const { query, bets } = cancelLimitOrdersQuery(orders)
    await pg.multi(query)
    afterCommand(async () => broadcastOrders(bets))
    return bets
  }
)
