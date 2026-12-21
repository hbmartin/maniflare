import clsx from 'clsx'
import { keyBy, sortBy } from 'lodash'
import { useEffect, useState } from 'react'

import { Col } from '../layout/col'
import { Bet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { leagueActivity } from 'web/lib/api/api'
import { Contract, MarketContract } from 'common/contract'
import { FeedBet } from '../feed/feed-bets'
import { FreshBetDialog } from '../bet/fresh-bet-dialog'
import { TakeOtherSideFeed, TakeOtherSideFeedMarket } from '../bet/take-other-side-feed'
import { FeedComment } from '../comments/comment'
import { useIsAuthorized } from 'web/hooks/use-user'
import { ContractMention } from '../contract/contract-mention'
import { LoadMoreUntilNotVisible } from 'web/components/widgets/visibility-observer'
import { SkeletonRows } from 'web/components/widgets/skeleton'

export function LeagueFeed(props: { season: number; cohort: string }) {
  const { season, cohort } = props
  const { bets, comments, contracts, loading } = useLeagueFeed(season, cohort)

  const [maxItems, setMaxItems] = useState(100)

  const contractsById = keyBy(contracts, 'id')
  const items = sortBy([...bets, ...comments], 'createdTime')
    .reverse()
    .slice(0, maxItems)

  if (loading) return <SkeletonRows rows={3} />

  return (
    // Take the other side opens one ticket at a time across the feed, on
    // the market read again: the feed's is old.
    <TakeOtherSideFeed dialog={FreshBetDialog}>
      <Col>
        <Col className="bg-canvas-0 px-4">
          {items.map((item, i) => {
            const contract = contractsById[item.contractId]
            const prevItem = i > 0 ? items[i - 1] : null
            const prevContractTheSame = prevItem?.contractId === item.contractId

            return (
              <Col key={item.id} className={clsx('gap-2', prevContractTheSame ? 'pt-2' : 'pt-4')}>
                {!prevContractTheSame && <ContractMention contract={contract} />}
                {'amount' in item ? (
                  <TakeOtherSideFeedMarket contract={contract}>
                    <FeedBet
                      key={item.id}
                      bet={item as Bet}
                      contract={contract as MarketContract}
                      avatarSize="xs"
                    />
                  </TakeOtherSideFeedMarket>
                ) : (
                  <FeedComment
                    key={item.id}
                    // TODO: fix
                    playContract={contract}
                    liveContract={contract}
                    comment={item}
                    trackingLocation={`league-S${season}-${cohort}`}
                  />
                )}
              </Col>
            )
          })}

          <LoadMoreUntilNotVisible
            loadMore={async () => {
              setMaxItems((maxItems) => maxItems + 100)
              return maxItems < items.length
            }}
          />
        </Col>
      </Col>
    </TakeOtherSideFeed>
  )
}

const useLeagueFeed = (season: number, cohort: string) => {
  const [data, setData] = useState<{
    bets: Bet[]
    comments: ContractComment[]
    contracts: Contract[]
  }>({ bets: [], comments: [], contracts: [] })
  const [loading, setLoading] = useState(true)

  const isAuthorized = useIsAuthorized()

  useEffect(() => {
    if (!isAuthorized) return

    setLoading(true)
    leagueActivity({ season, cohort }).then((data) => {
      setData(data)
      setLoading(false)
    })
  }, [isAuthorized, season, cohort])

  return { ...data, loading }
}
