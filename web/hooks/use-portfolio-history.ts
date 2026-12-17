import { Period, getCutoff } from 'common/period'
import { PortfolioMetrics } from 'common/portfolio-metrics'
import { useEffect } from 'react'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { api } from 'web/lib/api/api'

type PeriodToSnapshots = {
  [time: number]: PortfolioMetrics[]
}
export const usePortfolioHistory = (userId: string, period: Period) => {
  const cutoff = getCutoff(period)
  const [portfolioHistories, setPortfolioHistories] = usePersistentInMemoryState<PeriodToSnapshots>(
    {},
    `user-portfolio-history-${userId}`
  )

  // A copy from an earlier visit shows at once, and is read again: a chart
  // that stopped at the first visit would sit beside fresher figures.
  useEffect(() => {
    api('get-user-portfolio-history', { userId, period })
      .then((portfolioHistory) => {
        setPortfolioHistories((prev) => ({
          ...prev,
          [cutoff]: portfolioHistory,
        }))
      })
      .catch((e) => {
        console.error('Failed to get portfolio history', e)
      })
  }, [userId, setPortfolioHistories, cutoff])

  return portfolioHistories[cutoff] as PortfolioMetrics[] | undefined
}

export const useCurrentPortfolio = (userId: string | null | undefined) => {
  const [portfolio, setPortfolio] = usePersistentInMemoryState<PortfolioMetrics | null | undefined>(
    undefined,
    `current-portfolio-${userId}`
  )

  useEffect(() => {
    if (userId) {
      api('get-user-portfolio', { userId })
        .then(setPortfolio)
        .catch((e) => {
          console.error('Failed to get current portfolio', e)
          setPortfolio(null)
        })
    }
  }, [userId])

  return portfolio
}
