import { APIError, APIHandler } from './helpers/endpoint'
import { updateUserMetricPeriods } from 'shared/update-user-metric-periods'
import { DAY_MS, MINUTE_MS } from 'common/util/time'
import { getUnresolvedStatsForToken } from 'shared/update-user-portfolio-histories-core'
import { createTtlCache } from 'shared/helpers/ttl-cache'
import { sortBy, uniqBy } from 'lodash'
import { MarketContract } from 'common/contract'
import { ValidatedAPIParams } from 'common/api/schema'

// Recomputing a user's period metrics costs seconds of CPU for accounts with
// thousands of positions, and the home page used to call this on every balance
// change. A bot placing ~1k bets/min with the page open saturated every read
// worker (2026-11-03). Serve one computation per user per minute per process.
// The cached result carries the balance it was computed with, so net worth
// (investment value + balance) stays one consistent snapshot.
const loadDailyChanges = createDailyChangesLoader(computeDailyChanges)

export function createDailyChangesLoader<
  T,
  P extends { userId: string; limit: number }
>(compute: (props: P) => Promise<T>) {
  const cache = createTtlCache<T>({ ttlMs: MINUTE_MS, maxEntries: 1000 })
  const activeUsers = new Set<string>()
  const maxConcurrentComputes = 2
  return (props: P) => {
    const { userId, limit } = props
    return cache.get(`${userId}:${limit}`, async () => {
      if (activeUsers.size >= maxConcurrentComputes || activeUsers.has(userId))
        throw new APIError(503, 'Daily Profit is busy. Try again in a moment.')
      activeUsers.add(userId)
      try {
        return await compute(props)
      } finally {
        activeUsers.delete(userId)
      }
    })
  }
}

export const getDailyChangedMetricsAndContracts: APIHandler<
  'get-daily-changed-metrics-and-contracts'
> = async (props, auth) => {
  if (props.userId != auth.uid) {
    throw new APIError(403, 'You can only query your own changes')
  }
  return await loadDailyChanges(props)
}

async function computeDailyChanges(
  props: ValidatedAPIParams<'get-daily-changed-metrics-and-contracts'>
) {
  const { userId, limit, balance } = props

  const since = Date.now() - DAY_MS
  // First update the user's metrics
  const { metricsByUser, contractsById } = await updateUserMetricPeriods(
    [userId],
    since,
    true
  )
  const userMetrics = metricsByUser[userId] ?? []
  const manaStats = getUnresolvedStatsForToken(
    'MANA',
    userMetrics,
    contractsById
  )
  const manaMetrics = userMetrics.filter(
    (m) => contractsById[m.contractId]?.token === 'MANA'
  )
  const topManaMetrics = sortBy(
    manaMetrics,
    (m) => -(m.from?.day.profit ?? 0)
  ).slice(0, limit / 2)
  const bottomManaMetrics = sortBy(
    manaMetrics,
    (m) => m.from?.day.profit ?? 0
  ).slice(0, limit / 2)
  const uniqueContractIds = uniqBy(
    [...topManaMetrics, ...bottomManaMetrics],
    'contractId'
  ).map((m) => m.contractId)
  const contracts = Object.values(contractsById).filter((c) =>
    uniqueContractIds.includes(c.id)
  ) as MarketContract[]
  return {
    manaMetrics: uniqBy(
      topManaMetrics.concat(bottomManaMetrics),
      (m) => m.contractId
    ),
    cashMetrics: [],
    contracts,
    manaProfit: manaStats.dailyProfit,
    cashProfit: 0,
    manaInvestmentValue: manaStats.value,
    cashInvestmentValue: 0,
    balance,
  }
}
