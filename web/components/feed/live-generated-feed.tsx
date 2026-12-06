import { Col } from 'web/components/layout/col'
import clsx from 'clsx'
import Link from 'next/link'
import {
  FeedContractCard,
  LoadingCards,
} from 'web/components/contract/feed-contract-card'
import { VisibilityObserver } from 'web/components/widgets/visibility-observer'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useEffect, useState } from 'react'
import { APIResponse } from 'common/api/schema'
import { uniqBy } from 'lodash'
import { Contract } from 'common/contract'
import { Row } from 'web/components/layout/row'
import { api } from 'web/lib/api/api'
import { useEvent } from 'client-common/hooks/use-event'

const defaultValue: APIResponse<'get-feed'> & { offset: number } = {
  contracts: [],
  idsToReason: {},
  offset: 0,
}

export function LiveGeneratedFeed(props: { userId: string; hidden?: boolean }) {
  const { userId, hidden } = props

  const limit = 7
  const [feedData, setFeedData] = usePersistentInMemoryState(
    defaultValue,
    `feed-data-${userId}`
  )
  const ignoreContractIds = feedData.contracts.map((c) => c.id)
  const [data, setData] = usePersistentInMemoryState<
    APIResponse<'get-feed'> | undefined
  >(undefined, `feed-data`)

  const refresh = useEvent(async () => {
    try {
      const data = await api('get-feed', {
        userId,
        offset: feedData.offset,
        limit,
        ignoreContractIds,
      })
      setData(data)
    } catch (e) {
      console.error(e)
    }
  })
  useEffect(() => {
    if (!data) {
      refresh()
    }
  }, [])

  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!data) return
    setFeedData({
      contracts: uniqBy(feedData.contracts.concat(data.contracts), 'id'),
      idsToReason: { ...feedData.idsToReason, ...data.idsToReason },
      offset: feedData.offset + limit,
    })
    setTimeout(() => {
      setLoading(false)
    }, 50)
  }, [data])
  const { contracts, idsToReason } = feedData

  if (hidden) return null

  if (
    (data === undefined && contracts.length === 0) ||
    (contracts.length === 0 && loading)
  )
    return <LoadingCards />

  return (
    <Col className={clsx('relative w-full gap-4')}>
      {contracts.map((contract) => (
        <FeedCard
          key={contract.id}
          contract={contract}
          reason={idsToReason[contract.id]}
        />
      ))}
      <div className="relative">
        {loading && <LoadingCards rows={1} />}
        <VisibilityObserver
          className="pointer-events-none absolute bottom-0 h-screen w-full select-none"
          onVisibilityUpdated={(visible) => {
            if (visible) {
              setLoading(true)
              refresh()
            }
          }}
        />
      </div>
      {contracts.length === 0 && !loading && (
        <div className="text-ink-1000 m-4 flex w-full flex-col items-center justify-center">
          <div>Congratulations!</div>
          <div>You've reached the end of the feed.</div>
          <div>You are free.</div>
          <br />
          <Link href="/home" className="text-primary-700 hover:underline">
            Browse new questions
          </Link>
          <Link href="/create" className="text-primary-700 hover:underline">
            Create a market
          </Link>
        </div>
      )}
    </Col>
  )
}

const FeedCard = (props: { contract: Contract; reason: string }) => {
  const { contract, reason } = props
  const [hidden, setHidden] = useState(false)
  return hidden ? (
    <Col
      className={clsx(
        'bg-canvas-0 border-canvas-0 rounded-xl border drop-shadow-md'
      )}
    >
      <Row className={'text-ink-400 mb-4 px-4 pt-3 text-sm'}>
        <i>Market hidden</i>
      </Row>
    </Col>
  ) : (
    <FeedContractCard
      trackingPostfix={'feed'}
      contract={contract}
      key={contract.id}
      hide={() => setHidden(true)}
      feedReason={reason}
    />
  )
}
