import { getUser, log } from 'shared/utils'
import { APIError } from 'common/api/utils'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { groupBy } from 'lodash'
import { CPMMMultiContract } from 'common/contract'
import { getPortfolioAt } from 'shared/supabase/portfolio-metrics'
import { DAY_MS } from 'common/util/time'
import { LivePortfolioMetrics } from 'common/portfolio-metrics'
import { getStartingMana, memberMoney } from './member-money'
import {
  calculateNewPortfolioMetricsWithContractMetrics,
  getUnresolvedContractMetricsContractsAnswers,
} from './update-user-portfolio-histories-core'

export const getUserPortfolioInternal = async (userId: string) => {
  const user = await getUser(userId)
  if (!user) {
    throw new APIError(404, 'Member not found')
  }

  const pg = createSupabaseDirectClient()
  const startTime = Date.now()
  const { metrics, contracts, answers } = await getUnresolvedContractMetricsContractsAnswers(pg, [
    userId,
  ])
  log(`Loaded ${metrics.length} metrics.`)
  log(`Loaded ${contracts.length} contracts and ${answers.length} answers.`)

  const contractsById = Object.fromEntries(contracts.map((c) => [c.id, c]))
  const answersByContractId = groupBy(answers, (a) => a.contractId)
  for (const [contractId, answers] of Object.entries(answersByContractId)) {
    // Denormalize answers onto the contract.
    // eslint-disable-next-line no-extra-semi
    ;(contractsById[contractId] as CPMMMultiContract).answers = answers
  }

  const newPortfolio = calculateNewPortfolioMetricsWithContractMetrics(user, contractsById, metrics)
  const { investmentValue, loanTotal } = newPortfolio

  const dayAgoPortfolio = await getPortfolioAt(userId, Date.now() - DAY_MS, pg)

  const dayAgoProfit = dayAgoPortfolio
    ? dayAgoPortfolio.balance + dayAgoPortfolio.investmentValue - dayAgoPortfolio.totalDeposits
    : 0

  log(
    'time',
    Date.now() - startTime,
    'metrics',
    metrics.length,
    'contracts',
    contracts.length,
    'answers',
    answers.length
  )

  const { totalDeposits, balance } = user
  const startingMana = await getStartingMana(pg, userId)
  const money = memberMoney(
    userId,
    balance,
    investmentValue,
    loanTotal,
    totalDeposits,
    startingMana
  )
  return {
    userId,
    loanTotal,
    investmentValue,
    balance,
    totalDeposits,
    netWorth: money.netWorth,
    bettingProfit: money.bettingProfit,
    startingMana,
    totalGain: money.totalGain,
    dailyProfit: money.bettingProfit - dayAgoProfit,
    timestamp: Date.now(),
  } satisfies LivePortfolioMetrics
}
