import dynamic from 'next/dynamic'
import { ArrowUturnLeftIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { TRADE_TERM } from 'common/envs/constants'
import { commentExcerpt } from 'web/components/comments/comment-excerpt'
import { useState } from 'react'
import { ArrowTrendingDownIcon, ArrowTrendingUpIcon } from '@heroicons/react/20/solid'
import { isBlocked, usePrivateUser, useUser } from 'web/hooks/use-user'
import { track } from 'web/lib/service/analytics'
import { IconButton } from '../buttons/button'
import { AwardBountyButton } from '../contract/bountied-question'
import { ReactButton } from '../contract/react-button'
import { Col } from '../layout/col'
import { Modal, MODAL_CLASS } from '../layout/modal'
import { Row } from '../layout/row'
import { Tooltip } from '../widgets/tooltip'
import { PrivateUser, User } from 'common/user'

// Betting from a comment opens the bet panel in a modal: loaded when it
// opens, so the comments don't bring the bet code with them.
const BuyPanel = dynamic(() => import('../bet/bet-panel').then((m) => m.BuyPanel))

export function CommentActions(props: {
  onReplyClick?: (comment: ContractComment) => void
  onAward?: (bountyTotal: number) => void
  comment: ContractComment
  playContract: Contract
  liveContract: Contract // NOT the main contract that has the comments. this is for bets/bounty
  trackingLocation: string
}) {
  const { onReplyClick, onAward, comment, liveContract, trackingLocation } = props
  const user = useUser()
  const privateUser = usePrivateUser()

  const isBountiedQuestion = liveContract.outcomeType === 'BOUNTIED_QUESTION'
  const canGiveBounty =
    isBountiedQuestion &&
    user &&
    user.id == liveContract.creatorId &&
    comment.userId != user.id &&
    onAward
  const [showBetModal, setShowBetModal] = useState(false)
  const [outcome, setOutcome] = useState<'YES' | 'NO' | undefined>(undefined)
  const diff =
    (comment.betReplyAmountsByOutcome?.YES ?? 0) - (comment.betReplyAmountsByOutcome?.NO ?? 0)

  const [now] = useState(Date.now())
  const isClosed = !!liveContract.closeTime && liveContract.closeTime < now

  return (
    <Row className="grow items-center justify-end">
      <LikeAndDislikeComment
        comment={comment}
        trackingLocation={trackingLocation}
        privateUser={privateUser}
        user={user}
      />
      {canGiveBounty && (
        <AwardBountyButton
          contract={liveContract}
          comment={comment}
          onAward={onAward}
          user={user}
          disabled={liveContract.bountyLeft <= 0}
          buttonClassName={'mr-1 min-w-[60px]'}
        />
      )}
      {user && liveContract.outcomeType === 'BINARY' && (
        <IconButton
          aria-label={`Reply with a ${TRADE_TERM}`}
          onClick={() => {
            track('bet intent', {
              location: 'comment on contract',
              token: liveContract.token,
            })
            setOutcome('YES')
            setShowBetModal(true)
          }}
          size={'xs'}
          className={'min-w-[60px]'}
          disabled={isClosed}
        >
          <Tooltip text={`Reply with a ${TRADE_TERM}`} placement="bottom">
            <Row className="gap-1">
              {diff > 0 ? (
                <ArrowTrendingUpIcon className={'h-5 w-5 text-teal-700'} />
              ) : diff < 0 ? (
                <ArrowTrendingDownIcon className={'text-ink-600 h-5 w-5'} />
              ) : (
                <ArrowTrendingUpIcon className={'h-5 w-5'} />
              )}
              {diff != 0 && <span className="text-ink-600">{Math.round(Math.abs(diff))}</span>}
            </Row>
          </Tooltip>
        </IconButton>
      )}
      {user && onReplyClick && (
        <IconButton
          size={'xs'}
          aria-label="Reply with a comment"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onReplyClick(comment)
          }}
          className={'text-ink-500 min-w-[60px]'}
        >
          <Tooltip text="Reply with a comment" placement="bottom">
            <ArrowUturnLeftIcon className="h-5 w-5 " />
          </Tooltip>
        </IconButton>
      )}

      {showBetModal && (
        <Modal
          open={showBetModal}
          setOpen={setShowBetModal}
          ariaLabel={`Reply with a ${TRADE_TERM}`}
          className={clsx(MODAL_CLASS, 'pointer-events-auto max-h-128 overflow-auto')}
        >
          <Col>
            <span className={'text-primary-700 mb-4 line-clamp-2 text-lg'}>
              @{comment.userUsername}: {commentExcerpt(comment)}
            </span>
            <BuyPanel
              contract={liveContract as any}
              initialOutcome={outcome}
              onBuySuccess={() => setTimeout(() => setShowBetModal(false), 500)}
              location={'comment on contract'}
              inModal={true}
              replyToCommentId={comment.id}
              alwaysShowOutcomeSwitcher={true}
            />
          </Col>
        </Modal>
      )}
    </Row>
  )
}

function LikeAndDislikeComment(props: {
  comment: ContractComment
  trackingLocation: string
  privateUser: PrivateUser | null | undefined
  user: User | null | undefined
}) {
  const { comment, trackingLocation, privateUser, user } = props
  const [userReactedWith, setUserReactedWith] = useState<'like' | 'none'>('none')
  return (
    <ReactButton
      contentCreatorId={comment.userId}
      contentId={comment.id}
      user={user}
      contentType={'comment'}
      size={'xs'}
      contentText={commentExcerpt(comment)}
      disabled={isBlocked(privateUser, comment.userId)}
      trackingLocation={trackingLocation}
      reactionType={'like'}
      userReactedWith={userReactedWith}
      onReact={() => setUserReactedWith('like')}
      onUnreact={() => setUserReactedWith('none')}
      className={'min-w-[60px]'}
    />
  )
}
