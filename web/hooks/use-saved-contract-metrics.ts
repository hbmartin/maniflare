import { ContractMetric, isSummary } from 'common/contract-metric'
import { Contract } from 'common/contract'
import { useEffect } from 'react'
import { usePersistentLocalState } from './use-persistent-local-state'
import { useEvent } from 'client-common/hooks/use-event'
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
  const [savedMetrics, setSavedMetrics] = usePersistentLocalState<
    ContractMetric[] | undefined
  >(undefined, `contract-metrics-${contract.id}-${answerId}-saved`)
  const updateMetricsWithNewProbs = (metrics: ContractMetric[]) => {
    if (!user) return metrics
    const { metricsByContract } = calculateUpdatedMetricsForContracts([
      { contract, metrics },
    ])
    return metricsByContract[contract.id] as ContractMetric[]
  }
  useEffect(() => {
    setSavedMetrics(updateMetricsWithNewProbs(savedMetrics ?? []))
  }, [
    'answers' in contract
      ? JSON.stringify(contract.answers)
      : contract.lastBetTime,
  ])

  const refreshMyMetrics = useEvent(async () => {
    if (!user?.id) return

    const metrics = await api('market/:id/positions', {
      id: contract.id,
      userId: user.id,
      answerId,
    })

    if (!metrics.length) {
      setSavedMetrics([])
      return
    }
    setSavedMetrics(updateMetricsWithNewProbs(metrics))
  })

  // For some reason all of the deps trigger this effect the very first time the bet summary is rendered
  useEffect(() => {
    refreshMyMetrics()
  }, [user?.id, contract.id, answerId, contract.resolution])

  const applyUpdate = useEvent(
    async (newMetrics: Omit<ContractMetric, 'id'>[]) => {
      const metrics = newMetrics.filter((m) =>
        answerId ? m.answerId === answerId : true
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
    topics: [`contract/${contract.id}/user-metrics/${user?.id}`],
    onBroadcast: (msg) =>
      applyUpdate(msg.data.metrics as Omit<ContractMetric, 'id'>[]),
    enabled: !!user?.id,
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
