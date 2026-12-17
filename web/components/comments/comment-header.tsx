import { ApiMark } from 'web/components/widgets/api-mark'
import {
  EllipsisHorizontalIcon,
  EyeSlashIcon,
  LinkIcon,
  PencilIcon,
  PlusCircleIcon,
  TrashIcon,
} from '@heroicons/react/20/solid'
import { HandThumbDownIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'

import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { buildArray } from 'common/util/array'
import { formatPercent } from 'common/util/format'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { PushPinIcon } from 'web/components/icons/push-pin-icon'
import { useAdminOrMod } from 'web/hooks/use-admin'

import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { useDisplayUserById } from 'web/hooks/use-users'
import { api } from 'web/lib/api/api'
import { PaymentsModal } from 'web/components/contract/market-dialogs'
import TipJar from 'web/public/custom-components/tipJar'
import { AnnotateChartModal } from '../annotate-chart'
import { MoneyDisplay } from '../bet/money-display'
import { CommentOnAnswer } from '../feed/comment-on-answer'
import {
  CopyLinkDateTimeComponent,
  copyLinkToComment,
  getCommentLink,
} from '../feed/copy-link-date-time'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { OutcomeLabel } from '../outcome-label'
import { UserHovercard } from '../user/user-hovercard'
import { UserLink } from '../widgets/user-link'
import { commenterAndBettorMatch } from 'web/components/comments/comment-thread-style'
import { CommentEditHistoryButton } from './comment-edit-history-button'
import DropdownMenu from '../widgets/dropdown-menu'
import { EditCommentModal } from '../contract/market-editors'

import { useAnswer, useLiveAnswer } from 'web/hooks/use-answers'
import { ReplyToBetRow, getBoughtMoney } from 'web/components/comments/reply-to-bet-row'

export function FeedCommentHeader(props: {
  comment: ContractComment
  playContract: Contract
  menuProps?: {
    liveContractId: string
    updateComment: (comment: Partial<ContractComment>) => void
  }
  inTimeline?: boolean
  isParent?: boolean
  isPinned?: boolean
  className?: string
}) {
  const { comment, playContract, menuProps, inTimeline, isPinned, className } = props

  const {
    userUsername,
    userName,
    createdTime,
    editedTime,
    betOutcome,
    betAnswerId,
    answerOutcome,
    betAmount,
    userId,
    isApi,
    bountyAwarded,
    betOrderAmount,
    betLimitProb,
  } = comment

  const marketCreator = playContract.creatorId === userId
  const { bought, money } = getBoughtMoney(betAmount)
  const shouldDisplayOutcome = betOutcome && !answerOutcome
  const answer = useLiveAnswer(betAnswerId)

  // Fetch user with entitlements for badge display
  const displayUser = useDisplayUserById(userId)

  const isReplyToBet = betAmount !== undefined
  const commenterIsBettor = commenterAndBettorMatch(comment)
  const isLimitBet = betOrderAmount !== undefined && betLimitProb !== undefined
  return (
    <Col className={clsx('text-ink-600 text-sm', className)}>
      <Row className="items-start justify-between">
        <span className="items-center gap-x-1">
          <UserHovercard userId={userId}>
            <UserLink
              user={
                displayUser ?? {
                  id: userId,
                  name: userName,
                  username: userUsername,
                }
              }
              marketCreator={inTimeline ? false : marketCreator}
              className={'font-semibold'}
            />
          </UserHovercard>
          {comment.isModComment && <ModCommentLabel />}
          {!commenterIsBettor || !isReplyToBet ? null : isLimitBet ? (
            <span className={'ml-1'}>
              {betAmount === betOrderAmount ? 'filled' : 'opened'} a{' '}
              <span className="text-ink-1000">
                <MoneyDisplay amount={betOrderAmount} />
              </span>{' '}
              <OutcomeLabel
                outcome={betOutcome || ''}
                answer={answer}
                contract={playContract}
                truncate="short"
              />{' '}
              limit order at {formatPercent(betLimitProb)}
            </span>
          ) : (
            <span>
              {bought} <span className="text-ink-1000">{money}</span>{' '}
              <OutcomeLabel
                outcome={betOutcome || ''}
                answer={answer}
                contract={playContract}
                truncate="short"
              />
            </span>
          )}
          {/* Hide my status if replying to a bet, it's too much clutter*/}
          {!isReplyToBet && !inTimeline && (
            <span className="text-ink-500">
              <CommentStatus contract={playContract} comment={comment} />
              {bought} {money}
              {shouldDisplayOutcome && (
                <>
                  {' '}
                  of{' '}
                  <OutcomeLabel
                    outcome={betOutcome || ''}
                    answer={answer}
                    contract={playContract}
                    truncate="short"
                  />
                </>
              )}
            </span>
          )}
          {editedTime ? (
            <CommentEditHistoryButton comment={comment} />
          ) : (
            <CopyLinkDateTimeComponent
              prefix={playContract.creatorUsername}
              slug={playContract.slug}
              createdTime={editedTime ? editedTime : createdTime}
              elementId={comment.id}
              size={'sm'}
              linkClassName="text-ink-500"
            />
          )}
          {!inTimeline && isApi && <ApiMark />}
        </span>
        <Row className="gap-1">
          {!inTimeline && menuProps && (
            <DotMenu
              comment={comment}
              playContract={playContract}
              updateComment={menuProps.updateComment}
              liveContractId={menuProps.liveContractId}
            />
          )}
          {bountyAwarded && bountyAwarded > 0 && (
            <span className="select-none text-teal-600">
              +
              <MoneyDisplay amount={bountyAwarded} />
            </span>
          )}
          {isPinned && (
            <PushPinIcon
              className="text-primary-700 inline h-4 w-4"
              aria-label="Pinned"
              role="img"
            />
          )}
        </Row>
      </Row>
    </Col>
  )
}

export function CommentReplyHeader(props: {
  comment: ContractComment
  contract: Pick<Contract, 'outcomeType' | 'mechanism'>
  hideBetHeader?: boolean
}) {
  const { comment, contract, hideBetHeader } = props
  const {
    bettorId,
    bettorUsername,
    betOutcome,
    betAnswerId,
    betAmount,
    answerOutcome,
    betOrderAmount,
    betLimitProb,
  } = comment

  const { answer: betAnswer } = useAnswer(betAnswerId)
  const { answer: answerToReply } = useAnswer(answerOutcome)

  if ((bettorId || bettorUsername) && betOutcome && betAmount !== undefined && !hideBetHeader) {
    return (
      <ReplyToBetRow
        bettorId={bettorId}
        contract={contract}
        commenterIsBettor={commenterAndBettorMatch(comment)}
        betOutcome={betOutcome}
        bettorUsername={bettorUsername}
        betAnswer={betAnswer}
        betAmount={betAmount}
        betOrderAmount={betOrderAmount}
        betLimitProb={betLimitProb}
      />
    )
  }
  if (answerToReply) {
    return <CommentOnAnswer answer={answerToReply} />
  }

  return null
}

function CommentStatus(props: {
  contract: Pick<Contract, 'outcomeType' | 'mechanism'>
  comment: ContractComment
}) {
  const { contract, comment } = props
  const {
    commenterPositionProb,
    commenterPositionOutcome,
    commenterPositionAnswerId,
    commenterPositionShares,
  } = comment

  const { answer } = useAnswer(commenterPositionAnswerId)

  if (
    comment.betId == null &&
    commenterPositionProb != null &&
    commenterPositionOutcome != null &&
    commenterPositionShares != null &&
    commenterPositionShares > 0
  )
    return (
      <>
        predicted
        <OutcomeLabel
          outcome={commenterPositionOutcome}
          answer={answer}
          contract={contract}
          truncate="short"
        />
      </>
    )

  return <span />
}

function DotMenu(props: {
  comment: ContractComment
  updateComment: (update: Partial<ContractComment>) => void
  playContract: Contract
  liveContractId: string
}) {
  const { comment, updateComment, playContract, liveContractId } = props
  const user = useUser()
  const privateUser = usePrivateUser()
  const isMod = useAdminOrMod()
  const isContractCreator = privateUser?.id === playContract.creatorId
  const [editingComment, setEditingComment] = useState(false)
  const [tipping, setTipping] = useState(false)
  const [annotating, setAnnotating] = useState(false)
  return (
    <>
      <DropdownMenu
        menuWidth={isMod ? 'w-44' : 'w-36'}
        buttonContent={
          <EllipsisHorizontalIcon className="mt-[0.12rem] h-4 w-4" aria-hidden="true" />
        }
        items={buildArray(
          {
            name: 'Copy link',
            icon: <LinkIcon className="h-5 w-5" />,
            onClick: () => {
              copyLinkToComment(playContract.creatorUsername, playContract.slug, comment.id)
            },
          },
          user &&
            comment.userId !== user.id && {
              name: 'Tip',
              icon: <TipJar size={20} color="currentcolor" />,
              onClick: () => setTipping(true),
            },
          user &&
            comment.userId !== user.id && {
              name: 'Dislike',
              icon: <HandThumbDownIcon className="h-5 w-5" />,
              onClick: async () => {
                toast.promise(
                  api('react', {
                    contentId: comment.id,
                    contentType: 'comment',
                    reactionType: 'dislike',
                  }),
                  {
                    loading: 'Disliking comment...',
                    success: 'Comment disliked',
                    error: 'Failed to dislike comment',
                  }
                )
              },
            },
          user &&
            (comment.userId === user.id || user.role === 'admin') && {
              name: 'Edit',
              icon: <PencilIcon className="h-5 w-5" />,
              onClick: () => setEditingComment(true),
              adminAction: comment.userId !== user.id,
            },
          isContractCreator && {
            name: 'Add to chart',
            icon: <PlusCircleIcon className="h-5 w-5 text-green-500" />,
            onClick: async () => setAnnotating(true),
          },
          (isMod || isContractCreator) && {
            name: comment.hidden ? 'Unhide' : 'Hide',
            icon: <EyeSlashIcon className={clsx('h-5 w-5', isContractCreator && 'text-red-500')} />,
            modAction: !isContractCreator,
            onClick: async () => {
              const commentPath = `contracts/${playContract.id}/comments/${comment.id}`
              const wasHidden = comment.hidden
              updateComment({ hidden: !wasHidden })

              try {
                await api('hide-comment', { commentPath })
              } catch (e: any) {
                const errorMessage =
                  e?.message || (wasHidden ? 'Error unhiding comment' : 'Error hiding comment')
                toast.error(errorMessage)
                console.error(e)
                // undo optimistic update
                updateComment({ hidden: wasHidden })
              }
            },
          },
          (isMod || isContractCreator) && {
            name: comment.pinned ? 'Unpin' : 'Pin',
            icon: (
              <PushPinIcon
                className={clsx('h-5 w-5', isContractCreator && 'text-primary-700')}
                aria-hidden
              />
            ),
            modAction: !isContractCreator,
            onClick: async () => {
              const commentPath = `contracts/${playContract.id}/comments/${comment.id}`
              const wasPinned = comment.pinned
              updateComment({ pinned: !wasPinned })

              try {
                await api('pin-comment', { commentPath })
              } catch (e) {
                console.error(e)
                toast.error(wasPinned ? 'Error pinning comment' : 'Error pinning comment')
                // undo optimistic update
                updateComment({ pinned: wasPinned })
              }
            },
          },
          isMod &&
            !comment.deleted && {
              name: 'Delete spam',
              icon: <TrashIcon className="h-5 w-5" />,
              modAction: true,
              onClick: async () => {
                const commentPath = `contracts/${playContract.id}/comments/${comment.id}`
                const wasDeleted = comment.deleted
                updateComment({ deleted: true })

                try {
                  await api('hide-comment', { commentPath, action: 'delete' })
                  toast.success('Comment deleted')
                } catch (e) {
                  toast.error('Error deleting comment')
                  console.error(e)
                  // undo optimistic update
                  updateComment({ deleted: wasDeleted })
                }
              },
            }
        )}
      />
      {annotating && (
        <AnnotateChartModal
          open={annotating}
          setOpen={setAnnotating}
          contractId={liveContractId}
          atTime={comment.createdTime}
          comment={comment}
        />
      )}
      {user && editingComment && (
        <EditCommentModal
          user={user}
          comment={comment}
          setContent={(content) => updateComment({ content })}
          contract={playContract}
          open={editingComment}
          setOpen={setEditingComment}
        />
      )}
      {user && tipping && (
        <PaymentsModal
          fromUser={user}
          toUser={{
            id: comment.userId,
            name: comment.userName,
            username: comment.userUsername,
            avatarUrl: comment.userAvatarUrl ?? '',
          }}
          setShow={setTipping}
          show={tipping}
          groupId={comment.id}
          defaultMessage={`Tip for comment on ${playContract.question} ${getCommentLink(
            playContract.creatorUsername,
            playContract.slug,
            comment.id
          )}`}
        />
      )}
    </>
  )
}

function ModCommentLabel() {
  return (
    <span className="ml-1.5 mr-1 whitespace-nowrap rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800 dark:bg-purple-900 dark:text-purple-200">
      Mod comment
    </span>
  )
}
