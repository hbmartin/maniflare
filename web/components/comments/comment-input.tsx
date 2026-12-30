import { PaperAirplaneIcon, ShieldCheckIcon } from '@heroicons/react/20/solid'
import { ShieldCheckIcon as ShieldCheckOutlineIcon } from '@heroicons/react/24/outline'
import { useEvent } from 'client-common/hooks/use-event'
import clsx from 'clsx'
import { Answer } from 'common/answer'
import { Bet } from 'common/bet'
import { ContractComment, MAX_COMMENT_LENGTH } from 'common/comment'
import { Contract } from 'common/contract'
import { User } from 'common/user'
import { useId, useState } from 'react'
import toast from 'react-hot-toast'
import { useAdminOrMod } from 'web/hooks/use-admin'
import { Tooltip } from 'web/components/widgets/tooltip'
import { useAnswer } from 'web/hooks/use-answers'
import { isBlocked, usePrivateUser, useUser } from 'web/hooks/use-user'
import { api, APIError } from 'web/lib/api/api'
import { goToSignIn } from 'web/lib/auth/client'
import { track } from 'web/lib/service/analytics'
import { CommentOnAnswer } from '../feed/comment-on-answer'
import { Row } from '../layout/row'
import { commentKey } from 'web/components/composer/draft-keys'
import { MentionsTextarea } from 'web/components/composer/mentions-textarea'
import {
  PlainTextInput,
  usePlainTextComposer,
  type PlainTextComposer,
} from '../composer/plain-text-composer'
import { Avatar } from '../widgets/avatar'
import { LoadingIndicator } from '../widgets/loading-indicator'
import type { ReplyToUserInfo } from './comment'
import { ReplyToBetRow } from 'web/components/comments/reply-to-bet-row'

function CommentInput(props: {
  replyToUserInfo?: ReplyToUserInfo
  // Reply to another comment
  parentCommentId?: string
  onSubmitComment: (
    text: string,
    type: CommentType,
    clearInput: () => void,
    isModComment: boolean
  ) => Promise<void>
  // Its draft is kept per Market and parent comment.
  contractId: string
  className?: string
  blocked?: boolean
  placeholder?: string
  commentTypes: CommentType[]
  autoFocus: boolean
  onClearInput?: () => void
  // Mods and admins can mark a comment as a mod comment before sending it
  canPostAsMod?: boolean
  /** The id of the text saying what this replies to. */
  describedBy?: string
  mentions: CommentMentionOptions
}) {
  const {
    parentCommentId,
    replyToUserInfo,
    onSubmitComment,
    contractId,
    className,
    blocked,
    autoFocus,
    placeholder = 'What is your prediction?',
    commentTypes,
    onClearInput,
    canPostAsMod,
    describedBy,
    mentions,
  } = props
  const user = useUser()

  const key = commentKey(contractId, parentCommentId)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isModComment, setIsModComment] = useState(false)

  const composer = usePlainTextComposer({ key })

  const submitComment = useEvent(async (type: CommentType) => {
    if (composer.isEmpty || isSubmitting || composer.value.length > MAX_COMMENT_LENGTH) return
    setIsSubmitting(true)
    if (!user) {
      track('sign in to comment')
      await goToSignIn()
      setIsSubmitting(false)
      return
    }

    try {
      const clearInput = () => {
        composer.clear()
        onClearInput?.()
        // Mod comments are opt-in for each market comment.
        setIsModComment(false)
      }
      await onSubmitComment?.(
        composer.value.trim(),
        type,
        clearInput,
        !!canPostAsMod && isModComment
      )
      clearInput()
    } catch (e) {
      console.error(e)
      if (e instanceof APIError) {
        toast.error(e.message)
      } else toast.error('Error submitting. Try again?')
    } finally {
      setIsSubmitting(false)
    }
  })

  if (user?.isBannedFromPosting) return <></>

  return blocked ? (
    <div className={'text-ink-500 mb-3 text-sm'}>
      You blocked the creator or they blocked you, so you can't comment.
    </div>
  ) : (
    <Row className={clsx(className, 'mb-2 w-full gap-1 sm:gap-2')}>
      <div className="isolate shrink-0">
        <Avatar
          avatarUrl={user?.avatarUrl}
          username={user?.username}
          name={user?.name}
          userId={user?.id}
          size="sm"
        />
      </div>
      <CommentInputTextArea
        composer={composer}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus={autoFocus}
        placeholder={placeholder}
        replyTo={replyToUserInfo}
        user={user}
        submit={submitComment}
        isSubmitting={isSubmitting}
        commentTypes={commentTypes}
        modComment={canPostAsMod ? { on: isModComment, setOn: setIsModComment } : undefined}
        describedBy={describedBy}
        mentions={mentions}
      />
    </Row>
  )
}
type CommentType = 'comment'
type CommentMentionOptions = {
  /** Members to suggest first after an "@", in this order. */
  priorityUserIds: string[]
  /** Whether "@traders" would reach everyone who bet or voted: from the creator, a Mod or an Admin. */
  offerTraders: boolean
}
export function CommentInputTextArea(props: {
  user: User | undefined | null
  replyTo?: { id: string; username: string }
  composer: PlainTextComposer
  placeholder?: string
  submit?: (type: CommentType) => void
  isSubmitting: boolean
  submitOnEnter?: boolean
  autoFocus: boolean
  hideToolbar?: boolean
  commentTypes?: CommentType[]
  modComment?: { on: boolean; setOn: (on: boolean) => void }
  describedBy?: string
  mentions: CommentMentionOptions
}) {
  const {
    hideToolbar,
    submitOnEnter,
    composer,
    placeholder,
    submit,
    isSubmitting,
    autoFocus,
    replyTo,
    commentTypes = ['comment'],
    modComment,
    describedBy,
    mentions,
  } = props
  const modCommentOn = !!modComment?.on

  return (
    <PlainTextInput
      composer={composer}
      label={replyTo ? `Reply to ${replyTo.username}` : 'Comment'}
      placeholder={placeholder}
      size="sm"
      max={MAX_COMMENT_LENGTH}
      disabled={isSubmitting}
      // eslint-disable-next-line jsx-a11y/no-autofocus
      autoFocus={autoFocus}
      onSubmit={submit && (() => submit(commentTypes[0]))}
      submitOnEnter={submitOnEnter}
      hideToolbar={hideToolbar}
      describedBy={describedBy}
      className={clsx(modCommentOn && 'border-ink-500!')}
      renderTextarea={(props) => <MentionsTextarea {...props} {...mentions} />}
    >
      <Row className={''}>
        {modComment && !isSubmitting && submit && (
          <Tooltip
            text={modCommentOn ? 'Posting as a mod comment' : 'Post as a mod comment'}
            className="flex"
          >
            <button
              aria-label="Post as a mod comment"
              aria-pressed={modCommentOn}
              className={clsx(
                'px-2 transition-colors',
                modCommentOn
                  ? 'text-ink-1000 hover:text-ink-700'
                  : 'text-ink-500 hover:text-ink-700'
              )}
              onClick={() => modComment.setOn(!modCommentOn)}
            >
              {modCommentOn ? (
                <ShieldCheckIcon className="h-6 w-6" />
              ) : (
                <ShieldCheckOutlineIcon className="h-6 w-6" />
              )}
            </button>
          </Tooltip>
        )}
        {!isSubmitting &&
          submit &&
          (commentTypes[0] === 'comment' || commentTypes[0] === 'top-level-post') && (
            <button
              aria-label={modCommentOn ? 'Post mod comment' : 'Post comment'}
              className={clsx(
                'active:bg-ink-300 disabled:text-ink-300 min-h-11 px-4 transition-colors',
                modCommentOn
                  ? 'text-ink-1000 hover:text-ink-700'
                  : 'text-ink-500 hover:text-ink-700'
              )}
              disabled={composer.isEmpty || composer.value.length > MAX_COMMENT_LENGTH}
              onClick={() => submit(commentTypes[0])}
            >
              <PaperAirplaneIcon className="m-0 h-[25px] w-[22px] rotate-90 p-0" />
            </button>
          )}

        {submit && isSubmitting && (
          <LoadingIndicator size={'md'} className={'px-4'} spinnerColor="border-ink-500" />
        )}
      </Row>
    </PlainTextInput>
  )
}

export function ContractCommentInput(props: {
  playContract: Contract
  autoFocus: boolean
  className?: string
  replyTo?: Answer | Bet
  replyToUserInfo?: ReplyToUserInfo
  parentCommentId?: string
  clearReply?: () => void
  trackingLocation: string
  onSubmit?: (comment: ContractComment) => void
  commentTypes: CommentType[]
  onClearInput?: () => void
  /** Who commented here, to suggest after the creator when mentioning someone. */
  commenterUserIds?: string[]
}) {
  const {
    playContract,
    autoFocus,
    replyTo,
    replyToUserInfo,
    parentCommentId,
    className,
    clearReply,
    trackingLocation,
    onSubmit,
    commentTypes,
    onClearInput,
    commenterUserIds = [],
  } = props
  const user = useUser()
  const privateUser = usePrivateUser()
  const isAdminOrMod = useAdminOrMod()
  const isReplyToBet = replyTo && 'amount' in replyTo
  const isReplyToAnswer = replyTo && !isReplyToBet
  const onSubmitComment = useEvent(
    async (text: string, type: CommentType, clearInput: () => void, isModComment: boolean) => {
      if (!user) return

      const comment = await api('comment', {
        contractId: playContract.id,
        content: text,
        replyToAnswerId: isReplyToAnswer ? replyTo.id : undefined,
        replyToCommentId: parentCommentId,
        replyToBetId: isReplyToBet ? replyTo.id : undefined,
        isModComment: isModComment || undefined,
      })
      clearReply?.()
      onSubmit?.(comment)
      await track(type, {
        location: trackingLocation,
        replyTo: isReplyToBet
          ? 'bet'
          : isReplyToAnswer
            ? 'answer'
            : replyToUserInfo
              ? 'user'
              : undefined,
        commentId: comment.id,
        contractId: playContract.id,
      })
    }
  )

  const { answer: betAnswer } = useAnswer(isReplyToBet ? replyTo.answerId : undefined)
  // The answer or bet replied to describes the composer, which keeps its name.
  const replyTextId = useId()

  return (
    <>
      {isReplyToBet ? (
        <ReplyToBetRow
          commenterIsBettor={replyTo?.userId === user?.id}
          betAmount={replyTo.amount}
          betOutcome={replyTo.outcome}
          bettorId={replyTo.userId}
          betOrderAmount={replyTo.orderAmount}
          betLimitProb={replyTo.limitProb}
          betAnswer={betAnswer}
          contract={playContract}
          clearReply={clearReply}
          textId={replyTextId}
        />
      ) : replyTo ? (
        <CommentOnAnswer answer={replyTo} clear={clearReply} textId={replyTextId} />
      ) : null}

      <CommentInput
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus={autoFocus}
        // Named for the Member only when replying to their comment: the
        // answer or bet replied to shows above.
        replyToUserInfo={replyTo ? undefined : replyToUserInfo}
        parentCommentId={parentCommentId}
        onSubmitComment={onSubmitComment}
        contractId={playContract.id}
        className={className}
        blocked={isBlocked(privateUser, playContract.creatorId)}
        placeholder={
          replyTo || parentCommentId
            ? 'Write a reply ...'
            : playContract.outcomeType === 'BOUNTIED_QUESTION'
              ? 'Write an answer or comment'
              : undefined
        }
        commentTypes={commentTypes}
        onClearInput={onClearInput}
        canPostAsMod={isAdminOrMod}
        describedBy={replyTo ? replyTextId : undefined}
        mentions={{
          priorityUserIds: [playContract.creatorId, ...commenterUserIds],
          offerTraders: isAdminOrMod || user?.id === playContract.creatorId,
        }}
      />
    </>
  )
}
