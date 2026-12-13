import { ContractMetric, isSummary } from 'common/contract-metric'
import { Contract } from 'common/contract'
import { useEffect, useRef } from 'react'
import { usePersistentLocalState } from './use-persistent-local-state'
import { useEvent } from 'client-common/hooks/use-event'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { calculateUpdatedMetricsForContracts } from 'common/calculate-metrics'
import { useUser } from './use-user'
import { uniqBy } from 'lodash'
import { useBatchedGetter } from 'client-common/hooks/use-batched-getter'
import { api } from 'web/lib/api/api'
import { queryHandlers } from 'web/lib/api/batch-query-handlers'

export const useSavedContractMetrics = (
  contract: Contract,
  answerId?: string
) => {
  const allMetrics = useAllSavedContractMetrics(contract, answerId)
  return allMetrics?.find((m) =>
    answerId ? m.answerId === answerId : isSummary(m)
  )
}

export const useAllSavedContractMetrics = (
  contract: Contract,
  answerId?: string
) => {
  const user = useUser()
  const userId = user?.id
  // One browser can be signed in to several accounts in turn, so each keeps
  // its own copy.
  const key = `contract-metrics-${userId}-${contract.id}-${answerId}-saved`
  const [savedMetrics, setSavedMetrics] = usePersistentLocalState<
    ContractMetric[] | undefined
  >(undefined, key)
  // The persistent setter switches to a new key in a layout effect (useEvent).
  // This one runs in the same commit, right after it, so a response for the
  // previous account or market is dropped rather than written under the new
  // key.
  const currentKeyRef = useRef(key)
  useSafeLayoutEffect(() => {
    currentKeyRef.current = key
  })
  const updateMetricsWithNewProbs = (metrics: ContractMetric[]) => {
    if (!user) return metrics
    const { metricsByContract } = calculateUpdatedMetricsForContracts([
      { contract, metrics },
    ])
    return metricsByContract[contract.id] as ContractMetric[]
  }
  useEffect(() => {
    if (!userId) return
    setSavedMetrics(updateMetricsWithNewProbs(savedMetrics ?? []))
  }, [
    'answers' in contract
      ? JSON.stringify(contract.answers)
      : contract.lastBetTime,
  ])

  const refreshMyMetrics = useEvent(async () => {
    if (!userId) return

    const metrics = await api('market/:id/positions', {
      id: contract.id,
      userId,
      answerId,
    })
    if (currentKeyRef.current !== key) return

    if (!metrics.length) {
      setSavedMetrics([])
      return
    }
    setSavedMetrics(updateMetricsWithNewProbs(metrics))
  })

  // For some reason all of the deps trigger this effect the very first time the bet summary is rendered
  useEffect(() => {
    refreshMyMetrics()
  }, [userId, contract.id, answerId, contract.resolution])

  const applyUpdate = useEvent(
    async (newMetrics: Omit<ContractMetric, 'id'>[]) => {
      const metrics = newMetrics.filter(
        (m) =>
          m.userId === userId &&
          m.contractId === contract.id &&
          (answerId ? m.answerId === answerId : true)
      ) as ContractMetric[]
      if (metrics.length > 0)
        setSavedMetrics(
          uniqBy(
            [...metrics, ...(savedMetrics ?? [])],
            (m) => m.answerId + m.userId + m.contractId
          )
        )
    }
  )

  useApiSubscription({
    topics: [`contract/${contract.id}/user-metrics/${userId}`],
    onBroadcast: (msg) =>
      applyUpdate(msg.data.metrics as Omit<ContractMetric, 'id'>[]),
    enabled: !!userId,
  })

  return savedMetrics
}

export const useHasContractMetrics = (contractId: string) => {
  const user = useUser()
  const [hasMetric] = useBatchedGetter<boolean>(
    queryHandlers,
    'contract-metrics',
    contractId,
    false,
    !!user?.id,
    user?.id
  )

  return hasMetric
}
