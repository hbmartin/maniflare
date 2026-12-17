import { APIError } from 'common/api/utils'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getPortfolioAt } from 'shared/supabase/portfolio-metrics'
import { DAY_MS } from 'common/util/time'
import { LivePortfolioMetrics } from 'common/portfolio-metrics'
import { getMembersMoney } from './member-money'

/**
 * A Member's live portfolio. Balance, positions and starting Mana come from
 * one batch (getMembersMoney), so a resolution committing between reads
 * can't drop a position without adding its payout.
 */
export const getUserPortfolioInternal = async (userId: string) => {
  const pg = createSupabaseDirectClient()
  const [money, dayAgoPortfolio] = await Promise.all([
    getMembersMoney(pg, [userId]).then((byId) => byId[userId]),
    getPortfolioAt(userId, Date.now() - DAY_MS, pg),
  ])
  if (!money) throw new APIError(404, 'Member not found')

  const dayAgoProfit = dayAgoPortfolio
    ? dayAgoPortfolio.balance + dayAgoPortfolio.investmentValue - dayAgoPortfolio.totalDeposits
    : 0

  return {
    userId,
    loanTotal: money.loanTotal,
    investmentValue: money.investmentValue,
    balance: money.balance,
    totalDeposits: money.totalDeposits,
    netWorth: money.netWorth,
    bettingProfit: money.bettingProfit,
    startingMana: money.startingMana,
    totalGain: money.totalGain,
    dailyProfit: money.bettingProfit - dayAgoProfit,
    timestamp: Date.now(),
  } satisfies LivePortfolioMetrics
}
