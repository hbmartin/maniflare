import { ChevronDownIcon } from '@heroicons/react/20/solid'
import { useContractBets } from 'client-common/hooks/use-bets'
import { useSubscribeNewComments } from 'client-common/hooks/use-comments'
import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import clsx from 'clsx'
import { Answer } from 'common/answer'
import { Bet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { TRADE_TERM } from 'common/envs/constants'
import { buildArray } from 'common/util/array'
import { MINUTE_MS } from 'common/util/time'
import { groupBy, keyBy, mapValues, sortBy, sumBy, uniq, uniqBy } from 'lodash'
import { memo, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { ParentFeedComment } from 'web/components/comments/comment'
import { ContractCommentInput } from './market-editors'
import { FeedCommentThread } from 'web/components/comments/comment-thread'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Button } from 'web/components/buttons/button'
import generateFilterDropdownItems from 'web/components/search/search-dropdown-helpers'
import DropdownMenu from 'web/components/widgets/dropdown-menu'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { Tooltip } from 'web/components/widgets/tooltip'
import { VisibilityObserver } from 'web/components/widgets/visibility-observer'
import { useCommentThreads } from 'web/hooks/use-comments'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { isBlocked, usePrivateUser, useUser } from 'web/hooks/use-user'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { MemberAvatar } from '../markets/member-avatar'
import { api } from 'web/lib/api/api'
import { track } from 'web/lib/service/analytics'

export const CommentsTabContent = memo(function CommentsTabContent(props: {
  staticContract: Contract // contains the comments
  liveContract: Contract // you trade on this
  comments: ContractComment[]
  blockedUserIds: string[]
  setTotalComments?: (length: number) => void
  totalComments: number
  replyTo?: Answer | Bet
  clearReply?: () => void
  className?: string
  highlightCommentId?: string
  pinnedComments: ContractComment[]
  scrollToEnd?: boolean
}) {
  const {
    staticContract,
    liveContract,
    comments: staticComments,
    blockedUserIds,
    setTotalComments,
    totalComments,
    replyTo,
    clearReply,
    className,
    highlightCommentId,
    pinnedComments: staticPinnedComments,
    scrollToEnd,
  } = props
  const user = useUser()

  const { threads, loadMore, loading, page } = useCommentThreads(
    staticContract.id,
    10,
    !!highlightCommentId
  )
  const [highlightedThreads, setHighlightedThreads] = useState<
    { parent: ContractComment; replies: ContractComment[] }[]
  >([])
  const [isLoadingHighlighted, setIsLoadingHighlighted] = useState(false)

  const bets = useContractBets(
    staticContract.id,
    {
      commentRepliesOnly: true,
    },
    useIsPageVisible,
    (params) => api('bets', params)
  )

  const newComments = useSubscribeNewComments(staticContract.id)

  const allComments = useMemo(() => {
    const dynamicComments = threads.flatMap((t) => [t.parent, ...t.replies])
    const highlightedComments = highlightedThreads.flatMap((t) => [t.parent, ...t.replies])
    const dynamicIds = new Set(dynamicComments.map((c) => c.id))
    const dynamicParentIds = new Set(threads.map((t) => t.parent.id))

    // The API returns parents ordered by created_time DESC with pagination.
    // Any non-deleted parent newer than the oldest loaded parent would have
    // been returned. If it wasn't, it was deleted (stale SSR data).
    // Similarly, the API loads ALL non-deleted replies for each loaded parent.
    // Exclude pinned comments so they don't skew the time window.
    const unpinnedThreads = threads.filter((t) => !t.parent.pinned)
    const oldestDynamicParentTime =
      unpinnedThreads.length > 0
        ? Math.min(...unpinnedThreads.map((t) => t.parent.createdTime))
        : page > 0
          ? -Infinity // API loaded but returned nothing — all comments deleted
          : Infinity // API hasn't loaded yet — preserve static comments

    const freshStaticComments = staticComments.filter((c) => {
      if (dynamicIds.has(c.id)) return false
      if (!c.replyToCommentId && c.createdTime >= oldestDynamicParentTime) return false
      if (c.replyToCommentId && dynamicParentIds.has(c.replyToCommentId)) return false
      return true
    })

    return uniqBy(
      [...(newComments ?? []), ...dynamicComments, ...highlightedComments, ...freshStaticComments],
      'id'
    )
  }, [newComments, staticComments, threads, highlightedThreads, page])

  const commentExistsLocally = useMemo(
    () => allComments.some((c) => c.id === highlightCommentId),
    [allComments, highlightCommentId]
  )

  const isLoadingHighlightedComment =
    !!highlightCommentId && !commentExistsLocally && (loading || isLoadingHighlighted)

  useEffect(() => {
    if (highlightCommentId && !commentExistsLocally && !loading) {
      setIsLoadingHighlighted(true)
      api('comment-thread', {
        contractId: staticContract.id,
        commentId: highlightCommentId,
      }).then((res) => {
        const {
          parentComment,
          replyComments,
          parentComments,
          nextParentComments,
          nextReplyComments,
        } = res
        if (parentComment) {
          const newThreads = [
            { parent: parentComment, replies: replyComments },
            ...parentComments.map((p) => ({ parent: p, replies: [] })),
          ]
          if (nextParentComments) {
            const repliesByParent = groupBy(nextReplyComments, 'replyToCommentId')
            nextParentComments.forEach((p) => {
              newThreads.push({
                parent: p,
                replies: repliesByParent[p.id] ?? [],
              })
            })
          }
          setHighlightedThreads(newThreads)
        }
        setIsLoadingHighlighted(false)
      })
    }
  }, [highlightCommentId, commentExistsLocally, loading])

  const isBinary = staticContract.outcomeType === 'BINARY'
  const isBountiedQuestion = staticContract.outcomeType == 'BOUNTIED_QUESTION'
  const bestFirst =
    isBountiedQuestion &&
    (!user || user.id !== staticContract.creatorId) &&
    !staticContract.isAutoBounty

  const sorts = buildArray(
    bestFirst ? 'Best' : 'Newest',
    bestFirst ? 'Newest' : 'Best',
    isBinary && `Yes bets`,
    isBinary && 'No bets'
  )

  const [sortIndex, setSortIndex] = usePersistentInMemoryState(
    0,
    `comments-sort-${staticContract.id}`
  )
  const sort = sorts[sortIndex]

  const sortTooltip =
    sort === 'Best'
      ? isBountiedQuestion
        ? 'Highest bounty, then most likes'
        : 'Most likes first'
      : null

  // replied to answers/comments are NOT newest, otherwise newest first
  const isReply = (c: ContractComment) => c.replyToCommentId !== undefined

  const strictlySortedComments = sortBy(allComments, [
    sort === 'Best'
      ? (c) =>
          isReply(c)
            ? c.createdTime
            : // For your own recent comments, show first.
              c.createdTime > Date.now() - 10 * MINUTE_MS && c.userId === user?.id
              ? -Infinity
              : c.hidden
                ? Infinity
                : -((c.bountyAwarded ?? 0) * 1000 + (c.likes ?? 0) - (c.dislikes ?? 0))
      : sort === 'Yes bets'
        ? (c: ContractComment) => -(c.betReplyAmountsByOutcome?.['YES'] ?? 0)
        : sort === 'No bets'
          ? (c: ContractComment) => -(c.betReplyAmountsByOutcome?.['NO'] ?? 0)
          : // Newest
            (c) => c,
    (c) => (isReply(c) ? c.createdTime : c.hidden ? Infinity : -c.createdTime),
  ])

  const commentsByParent = groupBy(strictlySortedComments, (c) => c.replyToCommentId ?? '_')

  const commentById = keyBy(allComments, 'id')

  // lump comments on load/sort to prevent jumping
  const [frozenCommentIds, refreezeIds] = useReducer(
    () => strictlySortedComments.map((c) => c.id),
    strictlySortedComments.map((c) => c.id)
  )
  useEffect(() => {
    if (user) refreezeIds()
  }, [user?.id])

  const firstOldCommentIndex = strictlySortedComments.findIndex((c) =>
    frozenCommentIds.includes(c.id)
  )

  const sortedComments = [
    ...strictlySortedComments.slice(0, firstOldCommentIndex),
    // Lump the original comments in a contiguous chunk so they don't jump around.
    ...frozenCommentIds.map((id) => commentById[id]).filter(Boolean),
    ...strictlySortedComments
      .slice(firstOldCommentIndex)
      .filter((c) => !frozenCommentIds.includes(c.id)),
  ]

  const parentComments = sortedComments.filter((c) => c.replyToCommentId === undefined)

  const childrensBounties = isBountiedQuestion
    ? mapValues(commentsByParent, (comments) => sumBy(comments, (c) => c?.bountyAwarded ?? 0))
    : {}

  useEffect(() => {
    if (allComments.length > totalComments) {
      setTotalComments?.(allComments.length)
    }
  }, [allComments.length, totalComments])

  const pinnedComments = uniqBy(
    staticPinnedComments.concat(allComments.filter((comment) => comment.pinned)),
    'id'
  )

  // Get unique commenter user IDs for mention prioritization (excluding creator, who's always first)
  const commenterUserIds = useMemo(
    () => uniq(allComments.map((c) => c.userId)).filter((id) => id !== staticContract.creatorId),
    [allComments, staticContract.creatorId]
  )

  const onVisibilityUpdated = useEvent((visible: boolean) => {
    if (visible && !loading) loadMore()
  })

  const endOfMessagesRef = useRef<any>(null)

  useEffect(() => {
    if (endOfMessagesRef && scrollToEnd)
      endOfMessagesRef.current?.scrollIntoView({
        behavior: 'auto',
        block: 'start',
      })
  }, [endOfMessagesRef])

  function getSortLabel(sort: string) {
    if (sort == 'Yes bets') return `Yes ${TRADE_TERM}s`
    if (sort == 'No bets') return `No ${TRADE_TERM}s`
    return sort
  }

  return (
    <Col className={clsx(className, scrollToEnd && 'flex-col-reverse')}>
      <div ref={endOfMessagesRef} />
      <DiscussionComposer
        contract={staticContract}
        resolved={liveContract.isResolved}
        replyTo={replyTo}
        clearReply={clearReply}
        commenterUserIds={commenterUserIds}
        empty={totalComments === 0 && allComments.length === 0}
      />

      {allComments.length > 0 && (
        <Row className="justify-end">
          <Tooltip text={sortTooltip}>
            <Row className="items-center gap-1">
              <span className="text-ink-600 text-sm">Sort by</span>
              <DropdownMenu
                items={generateFilterDropdownItems(
                  sorts.map((s, i) => ({
                    label: getSortLabel(s),
                    value: i + '',
                  })),
                  (value: string) => {
                    const i = parseInt(value)
                    setSortIndex(i)
                    refreezeIds()
                    track('change-comments-sort', {
                      contractSlug: staticContract.slug,
                      contractName: staticContract.question,
                      totalComments: allComments.length,
                      totalUniqueTraders: staticContract.uniqueBettorCount,
                    })
                  }
                )}
                buttonContent={
                  <Row className="text-ink-600 w-20 items-center text-sm">
                    <span className="whitespace-nowrap">{getSortLabel(sort)}</span>
                    <ChevronDownIcon className="h-4 w-4" />
                  </Row>
                }
                menuWidth={'w-28'}
                selectedItemName={sort}
                closeOnClick
              />
            </Row>
          </Tooltip>
        </Row>
      )}

      {pinnedComments.map((comment) => (
        <div key={comment.id} className={'pt-3'}>
          <ParentFeedComment
            comment={comment}
            playContract={staticContract}
            liveContract={liveContract}
            trackingLocation={'contract page'}
            seeReplies={false}
            numReplies={0}
            isPinned
            blockedUserIds={blockedUserIds}
          />
        </div>
      ))}

      {isLoadingHighlightedComment ? (
        <Col className="h-32 items-center justify-center">
          <LoadingIndicator />
        </Col>
      ) : (
        parentComments.map((parent) => (
          <FeedCommentThread
            key={parent.id}
            playContract={staticContract}
            liveContract={liveContract}
            parentComment={parent}
            threadComments={commentsByParent[parent.id] ?? []}
            trackingLocation={'contract page'}
            idInUrl={highlightCommentId}
            showReplies={!isBountiedQuestion || (!!user && user.id === staticContract.creatorId)}
            childrenBountyTotal={
              staticContract.outcomeType == 'BOUNTIED_QUESTION'
                ? childrensBounties[parent.id]
                : undefined
            }
            bets={bets?.filter(
              (b: Bet) =>
                b.replyToCommentId &&
                [parent]
                  .concat(commentsByParent[parent.id] ?? [])
                  .map((c) => c.id)
                  .includes(b.replyToCommentId)
            )}
            blockedUserIds={blockedUserIds}
          />
        ))
      )}
      <div className="relative w-full">
        <VisibilityObserver
          onVisibilityUpdated={onVisibilityUpdated}
          className="pointer-events-none absolute bottom-0 h-[75vh]"
        />
      </div>
      {loading && (
        <Col className="h-32 items-center justify-center">
          <LoadingIndicator />
        </Col>
      )}
    </Col>
  )
})

// Mount the rich editor on first interaction. Existing drafts and replies open
// directly, so coming back to a market never hides an unfinished comment.
function DiscussionComposer(props: {
  contract: Contract
  resolved: boolean
  replyTo?: Answer | Bet
  clearReply?: () => void
  commenterUserIds: string[]
  // No comments yet: the composer prompts for the first.
  empty: boolean
}) {
  const { contract, resolved, replyTo, clearReply, commenterUserIds, empty } = props
  const user = useUser()
  const privateUser = usePrivateUser()
  const [active, setActive] = useState(false)
  // Clearing the answer or trade you're replying to keeps what you've typed
  // open. Posting clears the reply too, and closes the box.
  const [keptOpen, setKeptOpen] = useState(false)
  const [draft] = usePersistentLocalState<unknown>(undefined, `text comment ${contract.id}comment `)
  if (user?.isBannedFromPosting) return null
  if (isBlocked(privateUser, contract.creatorId))
    return (
      <p className="text-ink-600 mb-3 text-sm">Commenting is unavailable because of a block.</p>
    )
  if (active || keptOpen || replyTo || draft)
    return (
      <ContractCommentInput
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the member selected the composer
        autoFocus={active}
        replyTo={replyTo}
        className="mb-4 mr-px mt-px"
        playContract={contract}
        clearReply={() => {
          setKeptOpen(true)
          clearReply?.()
        }}
        onSubmit={() => setKeptOpen(false)}
        trackingLocation="contract page"
        commentTypes={['comment']}
        commenterUserIds={commenterUserIds}
      />
    )
  if (empty)
    return (
      <div className="border-ink-300 my-2 flex flex-col items-center gap-1 rounded-xl border border-dashed px-4 py-6 text-center">
        <p className="text-ink-900 font-semibold">No comments yet</p>
        <p className="text-ink-600 text-sm">
          {resolved
            ? 'Say what you made of the result.'
            : 'Say why you bet the way you did, or ask the creator about the rules.'}
        </p>
        <Button color="indigo" size="sm" className="mt-2 min-h-11" onClick={() => setActive(true)}>
          Write the first comment
        </Button>
      </div>
    )
  return (
    <button
      type="button"
      onClick={() => setActive(true)}
      className="text-ink-600 border-ink-200 hover:border-primary-500 bg-canvas-50 my-2 flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left"
    >
      {user && (
        <MemberAvatar
          name={user.name || user.username}
          id={user.id}
          url={user.avatarUrl}
          className="h-7 w-7 text-sm"
        />
      )}
      {resolved
        ? 'Discuss the result'
        : contract.outcomeType === 'BOUNTIED_QUESTION'
          ? 'Write an answer or comment'
          : 'Add a comment'}
    </button>
  )
}
