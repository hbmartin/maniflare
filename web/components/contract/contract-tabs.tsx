import { useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { Answer } from 'common/answer'
import { DisplayUser } from 'common/api/user-types'
import { Bet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { BinaryContract, Contract, isMultiCpmm } from 'common/contract'
import { buildArray } from 'common/util/array'
import { shortFormatNumber } from 'common/util/format'
import { BetsTabContent } from 'web/components/contract/bets-tab-content'
import { CommentsTabContent } from 'web/components/contract/comments-tab-content'
import { UserPositionsTable } from 'web/components/contract/user-positions-table'
import { useHashInUrlPageRouter } from 'web/hooks/use-hash-in-url-page-router'
import { track } from 'web/lib/service/analytics'
import { Col } from '../layout/col'
import { ControlledTabs } from '../layout/tabs'

export function ContractTabs(props: {
  staticContract: Contract
  liveContract: Contract
  bets: Bet[]
  comments: ContractComment[]
  replyTo?: Answer | Bet
  setReplyTo?: (replyTo?: Answer | Bet) => void
  cancelReplyToAnswer?: () => void
  blockedUserIds: string[]
  activeIndex: number
  setActiveIndex: (i: number) => void
  totalBets: number
  totalPositions: number
  pinnedComments: ContractComment[]
  totalComments: number
  setGraphUser?: (user: DisplayUser | undefined) => void
  // Whether any Bet came through the API: only then can they be hidden.
  hasApiBets: boolean
}) {
  const {
    staticContract,
    liveContract,
    comments,
    bets,
    replyTo,
    setReplyTo,
    blockedUserIds,
    activeIndex,
    setActiveIndex,
    totalBets,
    pinnedComments,
    setGraphUser,
    hasApiBets,
  } = props

  const clearReply = useEvent(() => setReplyTo?.(undefined))
  const highlightedCommentId = useHashInUrlPageRouter('')

  const [totalPositions, setTotalPositions] = useState(props.totalPositions)
  const [totalComments, setTotalComments] = useState(props.totalComments)

  const showHolders =
    totalBets > 0 && (liveContract.mechanism === 'cpmm-1' || isMultiCpmm(liveContract))
  const tabNames = buildArray('comments', showHolders && 'positions', totalBets > 0 && 'trades')

  return (
    <ControlledTabs
      // Until the first bet there is only Comments to show: a heading, not a
      // row of one tab. The comments stay mounted when Holders and Bets come.
      headingWhenAlone
      labelClassName="text-base! min-h-11"
      className="mb-4"
      activeIndex={activeIndex}
      onClick={(_title, i) => {
        setActiveIndex(i)
        track(`click ${tabNames[i] ?? 'contract'} tab`)
      }}
      tabs={buildArray(
        {
          title: 'Comments',
          titleElement: (
            <TabTitle name="Comments" count={totalComments} showZero={tabNames.length > 1} />
          ),
          content: (
            <CommentsTabContent
              staticContract={staticContract}
              liveContract={liveContract}
              comments={comments}
              pinnedComments={pinnedComments}
              setTotalComments={setTotalComments}
              totalComments={totalComments}
              blockedUserIds={blockedUserIds}
              replyTo={replyTo}
              clearReply={clearReply}
              highlightCommentId={highlightedCommentId}
            />
          ),
        },
        showHolders && {
          title: 'Holders',
          titleElement: <TabTitle name="Holders" count={totalPositions} />,
          content: (
            <UserPositionsTable
              key={liveContract.id}
              contract={liveContract as BinaryContract}
              setTotalPositions={setTotalPositions}
              setGraphUser={setGraphUser}
            />
          ),
        },
        totalBets > 0 && {
          title: 'Bets',
          titleElement: <TabTitle name="Bets" count={totalBets} />,
          content: (
            <Col className={'gap-4'}>
              <BetsTabContent
                key={liveContract.id}
                contract={liveContract}
                bets={bets}
                totalBets={totalBets}
                setReplyToBet={setReplyTo}
                setGraphUser={setGraphUser}
                hasApiBets={hasApiBets}
              />
            </Col>
          ),
        }
      )}
    />
  )
}

// A tab's name and its count beside it: "Comments 12". The Comments tab shows
// 0 too, so a market with bets and no comments says so; the others, and the
// Comments heading, show a count once they have one.
function TabTitle(props: { name: string; count: number; showZero?: boolean }) {
  const { name, count, showZero } = props
  return (
    <span className="inline-flex items-center gap-1.5">
      {name}{' '}
      {(count > 0 || showZero) && (
        <span className="bg-ink-100 text-ink-700 rounded-full px-2 text-sm tabular-nums">
          {shortFormatNumber(count)}
        </span>
      )}
    </span>
  )
}
