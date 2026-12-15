import { useEffect, useRef, useState } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useContractUpdates } from 'client-common/hooks/use-contract-updates'
import { useEvent } from 'client-common/hooks/use-event'
import type { Contract, CPMMContract } from 'common/contract'
import { isSummary, type ContractMetric } from 'common/contract-metric'
import type { User } from 'common/user'
import { useSavedContractMetrics } from 'web/hooks/use-saved-contract-metrics'
import { api } from 'web/lib/api/api'
import { getContract } from 'web/lib/api/contracts'
import type { SellQuoteStatus } from './sell-row'
import { BetsSummary } from './user-bet-summary'

export function ProfileBetsSummary(props: {
  className: string
  contract: Contract
  metric: ContractMetric
  user: User
}) {
  if (props.contract.mechanism === 'cpmm-1') {
    return <ProfileSellSummary {...props} contract={props.contract} />
  }
  return <ProfileMultiBetsSummary {...props} />
}

function ProfileMultiBetsSummary(props: {
  className: string
  contract: Contract
  metric: ContractMetric
}) {
  const live = useSavedContractMetrics(props.contract)
  return <BetsSummary {...props} metric={live ?? props.metric} areYourBets />
}

function ProfileSellSummary(props: {
  className: string
  contract: CPMMContract
  metric: ContractMetric
  user: User
}) {
  const { user, className } = props
  const { id } = props.contract
  const [market, setMarket] = useState(props.contract)
  const [position, setPosition] = useState<ContractMetric | null>(props.metric)
  const [status, setStatus] = useState<SellQuoteStatus>('loading')
  const request = useRef(0)
  const marketUpdates = useRef(0)
  const positionUpdates = useRef(0)

  useContractUpdates(props.contract, (update) => {
    marketUpdates.current++
    setMarket((current) => {
      const updated = typeof update === 'function' ? update(current) : update
      return updated.lastUpdatedTime < current.lastUpdatedTime ? current : updated
    })
  })
  useApiSubscription({
    topics: [`contract/${id}/user-metrics/${user.id}`],
    onBroadcast: ({ data }) => {
      const update = (data.metrics as ContractMetric[]).find(
        (metric) => metric.userId === user.id && metric.contractId === id && isSummary(metric)
      )
      if (!update) return
      positionUpdates.current++
      setPosition((current) =>
        current && current.lastBetTime > update.lastBetTime ? current : update
      )
    },
  })

  const refresh = useEvent(async () => {
    const generation = ++request.current
    const marketVersion = marketUpdates.current
    const positionVersion = positionUpdates.current
    setStatus('loading')
    try {
      const [freshMarket, positions] = await Promise.all([
        getContract(id),
        api('market/:id/positions', { id, userId: user.id, summaryOnly: true }),
      ])
      if (request.current !== generation) return
      if (freshMarket?.mechanism !== 'cpmm-1') {
        setPosition(null)
        return
      }

      const freshPosition = positions.find(isSummary) ?? null
      // A committed socket update can arrive while a read is on its way back.
      const marketChanged = marketUpdates.current !== marketVersion
      const positionChanged = positionUpdates.current !== positionVersion
      setMarket((current) =>
        current.lastUpdatedTime > freshMarket.lastUpdatedTime ||
        (marketChanged && current.lastUpdatedTime === freshMarket.lastUpdatedTime)
          ? current
          : freshMarket
      )
      setPosition((current) =>
        positionChanged &&
        current &&
        (!freshPosition || current.lastBetTime >= freshPosition.lastBetTime)
          ? current
          : freshPosition
      )
      setStatus('ready')
    } catch {
      if (request.current === generation) setStatus('failed')
    }
  })
  useEffect(() => {
    void refresh()
    return () => {
      request.current++
    }
  }, [id, user.id, refresh])

  const open =
    !market.isResolved && (market.closeTime === undefined || market.closeTime > Date.now())
  return (
    <BetsSummary
      className={className}
      contract={market}
      metric={position ?? props.metric}
      areYourBets
      includeSellButton={open && position ? user : undefined}
      sellQuote={{ status, refresh }}
    />
  )
}
