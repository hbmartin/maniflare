import { APIError, APIHandler } from './helpers/endpoint'
import { updateUserMetricPeriods } from 'shared/update-user-metric-periods'
import { DAY_MS, MINUTE_MS } from 'common/util/time'
import { getUnresolvedStatsForToken } from 'shared/update-user-portfolio-histories-core'
import { createComputeSlots } from 'shared/helpers/compute-slots'
import { createTtlCache } from 'shared/helpers/ttl-cache'
import { sortBy, uniqBy } from 'lodash'
import { MarketContract } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { ValidatedAPIParams } from 'common/api/schema'
import { DAILY_CHANGES_MAX_LIMIT } from 'common/portfolio-metrics'

// Recomputing a user's period metrics costs seconds of CPU for accounts with
// thousands of positions, and the home page used to call this on every balance
// change. A bot placing ~1k bets/min with the page open saturated every read
// worker (2026-11-03). Serve one computation per user per minute per process,
// whatever the limit: each is computed with the most rows and trimmed.
// The cached result carries the balance it was computed with, so net worth
// (investment value + balance) stays one consistent snapshot.
const loadDailyChanges = createDailyChangesLoader(computeDailyChanges)

export function createDailyChangesLoader<T, P extends { userId: string }>(
  compute: (props: P) => Promise<T>,
  slots = createComputeSlots({ max: 2 })
) {
  const cache = createTtlCache<T>({ ttlMs: MINUTE_MS, maxEntries: 1000 })
  return (props: P, signal: AbortSignal) =>
    cache.get(
      props.userId,
      async () => {
        const release = slots.tryAcquire(signal, props.userId)
        if (!release)
          throw new APIError(
            503,
            'Daily Profit is busy. Try again in a moment.',
            { busy: true }
          )
        try {
          return await compute(props)
        } finally {
          release()
        }
      },
      signal
    )
}

export const getDailyChangedMetricsAndContracts: APIHandler<
  'get-daily-changed-metrics-and-contracts'
> = async (props, auth, request) => {
  if (props.userId != auth.uid) {
    throw new APIError(403, 'You can only query your own changes')
  }
  const result = await loadDailyChanges(props, request.signal)
  return trimDailyChanges(result, props.limit)
}

type RankedManaMetrics = {
  topManaMetrics: ContractMetric[]
  bottomManaMetrics: ContractMetric[]
}

function rankManaMetrics(metrics: ContractMetric[]): RankedManaMetrics {
  const dayProfit = (m: ContractMetric) => m.from?.day.profit ?? 0
  const halfLimit = DAILY_CHANGES_MAX_LIMIT / 2
  return {
    topManaMetrics: sortBy(metrics, (m) => -dayProfit(m)).slice(0, halfLimit),
    bottomManaMetrics: sortBy(metrics, dayProfit).slice(0, halfLimit),
  }
}

/** Take both slices before deduplicating, so losing answers stay eligible. */
export function trimDailyChanges<
  T extends RankedManaMetrics & { contracts: MarketContract[] }
>(result: T, limit: number) {
  const { topManaMetrics, bottomManaMetrics, ...response } = result
  const halfLimit = Math.floor(limit / 2)
  const manaMetrics = uniqBy(
    [
      ...topManaMetrics.slice(0, halfLimit),
      ...bottomManaMetrics.slice(0, halfLimit),
    ],
    (m) => m.contractId
  )
  const contractIds = new Set(manaMetrics.map((m) => m.contractId))
  return {
    ...response,
    manaMetrics,
    contracts: response.contracts.filter((c) => contractIds.has(c.id)),
  }
}

async function computeDailyChanges(
  props: ValidatedAPIParams<'get-daily-changed-metrics-and-contracts'>
) {
  const { userId, balance } = props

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
  const ranked = rankManaMetrics(
    userMetrics.filter((m) => contractsById[m.contractId]?.token === 'MANA')
  )
  const contractIds = new Set(
    [...ranked.topManaMetrics, ...ranked.bottomManaMetrics].map(
      (m) => m.contractId
    )
  )
  const contracts = Object.values(contractsById).filter((c) =>
    contractIds.has(c.id)
  ) as MarketContract[]
  return {
    ...ranked,
    cashMetrics: [],
    contracts,
    manaProfit: manaStats.dailyProfit,
    cashProfit: 0,
    manaInvestmentValue: manaStats.value,
    cashInvestmentValue: 0,
    balance,
  }
}
