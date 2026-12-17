import { ContractMetric, isSummary } from 'common/contract-metric'
import { Contract } from 'common/contract'
import { useEffect, useState } from 'react'
import { usePersistentLocalState } from './use-persistent-local-state'
import { useEvent } from 'client-common/hooks/use-event'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { calculateUpdatedMetricsForContracts } from 'common/calculate-metrics'
import { uniqBy } from 'lodash'
import { useUser } from './use-user'
import { api } from 'web/lib/api/api'

/**
 * The viewer's positions on a market as the server read them with the page,
 * so the page renders them rather than waiting for the browser's read.
 * `resolution` and `resolutionTime` are the market's when it was read: a
 * later resolution, even to the same outcome, needs a new read.
 */
export type SeededContractMetrics = {
  userId: string
  resolution: string | null
  resolutionTime: number | null
  metrics: ContractMetric[]
}

export type SavedContractMetrics = {
  metrics: ContractMetric[] | undefined
  // Whether `metrics` are the server's for this Member, market and
  // resolution: a stored copy from an earlier visit, or from before the
  // market resolved, is not.
  fresh: boolean
  // Whether the latest read failed. The stored copy, if any, stays.
  failed: boolean
  retry: () => void
}

export const useSavedContractMetrics = (contract: Contract, answerId?: string) => {
  const allMetrics = useAllSavedContractMetrics(contract, answerId)
  return allMetrics?.find((m) => (answerId ? m.answerId === answerId : isSummary(m)))
}

export const useAllSavedContractMetrics = (contract: Contract, answerId?: string) =>
  useSavedContractMetricsStatus(contract, answerId).metrics

export const useSavedContractMetricsStatus = (
  contract: Contract,
  answerId?: string,
  seed?: SeededContractMetrics
): SavedContractMetrics => {
  const user = useUser()
  const userId = user?.id
  // One browser can be signed in to several accounts in turn, so each keeps
  // its own copy.
  const key = `contract-metrics-${userId}-${contract.id}-${answerId}-saved`
  const [savedMetrics, setSavedMetrics] = usePersistentLocalState<ContractMetric[] | undefined>(
    undefined,
    key
  )
  // The resolution's time as well as its outcome: a tab that missed a reopen
  // would otherwise call its old figures fresh when the market resolves the
  // same way again.
  const requestKey = JSON.stringify([
    userId,
    contract.id,
    answerId,
    contract.resolution,
    contract.resolutionTime,
  ])
  const generation = useRequestGeneration(requestKey)
  // The request key the last read landed or failed for.
  const [fetchedKey, setFetchedKey] = useState<string>()
  const [failedKey, setFailedKey] = useState<string>()
  const seedFits =
    !!seed &&
    !answerId &&
    seed.userId === userId &&
    seed.resolution === (contract.resolution ?? null) &&
    seed.resolutionTime === (contract.resolutionTime ?? null) &&
    fetchedKey !== requestKey

  const updateMetricsWithNewProbs = (metrics: ContractMetric[]) => {
    if (!user) return metrics
    const { metricsByContract } = calculateUpdatedMetricsForContracts([{ contract, metrics }])
    return metricsByContract[contract.id] as ContractMetric[]
  }
  useEffect(() => {
    if (!userId) return
    setSavedMetrics(updateMetricsWithNewProbs(savedMetrics ?? []))
    // A yes/no market's chance moves without a bet when it resolves.
  }, [
    'answers' in contract ? JSON.stringify(contract.answers) : contract.lastBetTime,
    'prob' in contract ? contract.prob : undefined,
  ])

  const refreshMyMetrics = useEvent(async () => {
    if (!userId) return

    const requestGeneration = ++generation.current
    const forKey = requestKey
    try {
      const metrics = await api('market/:id/positions', {
        id: contract.id,
        userId,
        answerId,
      })
      if (requestGeneration !== generation.current) return
      setSavedMetrics(metrics.length ? updateMetricsWithNewProbs(metrics) : [])
      setFetchedKey(forKey)
      setFailedKey(undefined)
    } catch (error) {
      if (requestGeneration !== generation.current) return
      console.error(error)
      setFailedKey(forKey)
    }
  })

  useEffect(() => {
    refreshMyMetrics()
  }, [requestKey])

  const applyUpdate = useEvent(async (newMetrics: Omit<ContractMetric, 'id'>[]) => {
    const metrics = newMetrics.filter(
      (m) =>
        m.userId === userId &&
        m.contractId === contract.id &&
        (answerId ? m.answerId === answerId : true)
    ) as ContractMetric[]
    if (metrics.length > 0)
      setSavedMetrics(
        uniqBy([...metrics, ...(savedMetrics ?? [])], (m) => m.answerId + m.userId + m.contractId)
      )
  })

  useApiSubscription({
    topics: [`contract/${contract.id}/user-metrics/${userId}`],
    onBroadcast: (msg) => applyUpdate(msg.data.metrics as Omit<ContractMetric, 'id'>[]),
    enabled: !!userId,
  })

  return {
    metrics: seedFits ? seed.metrics : savedMetrics,
    fresh: seedFits || fetchedKey === requestKey,
    failed: !seedFits && failedKey === requestKey,
    retry: refreshMyMetrics,
  }
}
