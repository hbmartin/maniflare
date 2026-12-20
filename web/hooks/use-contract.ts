import { type Contract, type CPMMMultiContract } from 'common/contract'
import { useEffect, useRef, useState } from 'react'
import { getContract, getContracts, getPublicContractIdsInTopics } from 'web/lib/api/contracts'
import { useEffectCheckEquality } from './use-effect-check-equality'
import { difference, uniqBy } from 'lodash'
import { useIsPageVisible } from './use-page-visible'
import { useBatchedGetter, type ReadWindow } from 'client-common/hooks/use-batched-getter'
import { useEvent } from 'client-common/hooks/use-event'
import type { ServerMessage } from 'common/api/websockets'
import { isOlderMarketRead } from 'common/util/contract-update'
import { queryHandlers } from 'web/lib/api/batch-query-handlers'
import {
  applyContractBroadcast,
  useContractUpdates,
} from 'client-common/hooks/use-contract-updates'

export const usePublicContracts = (
  contractIds: string[] | undefined,
  topicSlugs?: string[],
  ignoreSlugs?: string[]
) => {
  const [contracts, setContracts] = useState<Contract[] | undefined>()

  useEffectCheckEquality(() => {
    // Only query new ids
    const newIds = difference(contractIds ?? [], contracts?.map((c) => c.id) ?? [])
    if (newIds.length == 0) return
    if (topicSlugs) {
      getPublicContractIdsInTopics(newIds, topicSlugs, ignoreSlugs).then((result) => {
        setContracts((old) => uniqBy([...result, ...(old ?? [])], 'id'))
      })
    } else
      getContracts(newIds, true).then((result) => {
        setContracts((old) => uniqBy([...result, ...(old ?? [])], 'id'))
      })
  }, [contractIds, topicSlugs, ignoreSlugs])

  return contracts
}

export const useContract = (contractId: string | undefined) => {
  const [contract, setContract] = useState<Contract | undefined | null>(undefined)

  useEffect(() => {
    if (contractId) {
      getContract(contractId).then((result) => {
        setContract(result)
      })
    }
  }, [contractId])

  return contract
}

export function useLiveContract<C extends Contract = Contract>(initial: C): C {
  return useLiveContractWithStatus(initial).contract
}

export function useLiveContractWithStatus<C extends Contract = Contract>(initial: C) {
  const isPageVisible = useIsPageVisible()
  // The updates heard while each read of the market is out, replayed over it
  // in order when it lands: those of writes the read already includes drop
  // out by the market's revision (applyContractBroadcast). A read older than
  // the one held, as one sent before a refresh can be, doesn't apply.
  const listening = useRef(new Set<ServerMessage<'broadcast'>[]>())
  const startRead = useEvent((): ReadWindow<C> => {
    const heard: ServerMessage<'broadcast'>[] = []
    listening.current.add(heard)
    return {
      settle: (read) =>
        heard.reduce((market, message) => applyContractBroadcast(market, message), read),
      end: () => {
        listening.current.delete(heard)
      },
    }
  })
  // The answers an update named that the market didn't hold, read for once
  // each: an added answer whose own broadcast was lost would otherwise wait
  // for the next read, as an update merges only into the answers held. A
  // read that failed for good, retries and all, brought none of them, so the
  // next update naming one asks again.
  const askedFor = useRef(new Set<string>())
  // A read failed for good, retries and all: until one lands, a caller
  // waiting for the market as it is now can offer to try again.
  const [failed, setFailed] = useState(false)
  const onFailed = useEvent(() => {
    askedFor.current.clear()
    setFailed(true)
  })
  // ian: Batching is helpful on pages like /browse
  const [contract, setContract, hasLoaded, refresh] = useBatchedGetter<C>(
    queryHandlers,
    'markets',
    initial.id,
    initial,
    isPageVisible,
    undefined,
    { startRead, retries: 3, isOlder: isOlderMarketRead, onFailed }
  )

  const onHeard = useEvent((message: ServerMessage<'broadcast'>) => {
    for (const heard of listening.current) heard.push(message)
    if (!message.topic.endsWith('/updated-answers')) return
    const held = new Set(
      ((contract ?? initial) as Partial<CPMMMultiContract>).answers?.map((a) => a.id)
    )
    const unknown = (message.data.answers as { id: string }[])
      .map((a) => a.id)
      .filter((id) => !held.has(id) && !askedFor.current.has(id))
    if (!unknown.length) return
    for (const id of unknown) askedFor.current.add(id)
    refresh()
  })

  // Read again once the market's topics are followed, and after a lost
  // connection is back: a reopened answer, or one added, would otherwise
  // wait for the next update of it.
  useContractUpdates(initial, setContract, { onFollowing: refresh, onHeard })
  const retry = useEvent(() => {
    setFailed(false)
    refresh()
  })
  return { contract: contract ?? initial, hasLoaded, failed: failed && !hasLoaded, retry }
}
