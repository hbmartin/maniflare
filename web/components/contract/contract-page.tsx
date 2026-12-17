import { StarIcon, XMarkIcon } from '@heroicons/react/20/solid'
import { useEvent } from 'client-common/hooks/use-event'
import { useContractBets } from 'client-common/hooks/use-bets'
import { getMultiBetPointsFromBets } from 'client-common/lib/choice'
import clsx from 'clsx'
import { Answer } from 'common/answer'
import { hasAllAnswersForCopy } from 'common/answer-probs'
import { Bet } from 'common/bet'
import { HistoryPoint, MultiBase64Points, MultiPoints, unserializeBase64Multi } from 'common/chart'
import { MarketPageDetails } from 'common/api/market-page'
import { isBinaryMulti, type Contract, type ContractParams } from 'common/contract'
import { isSummary } from 'common/contract-metric'
import { movedProbability } from 'common/multi-chart'
import { base64toPoints } from 'common/chart'
import { maxBy, uniqBy } from 'lodash'
import Image from 'next/image'
import { useRouter } from 'next/router'
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ScrollToTopButton } from 'web/components/buttons/scroll-to-top-button'
import { SignInButton, SignInCallout } from 'web/components/buttons/sign-in-button'
import { BackButton } from 'web/components/contract/back-button'
import { ChangeBannerButton } from 'web/components/contract/change-banner-button'
import { ContractDescription } from 'web/components/contract/contract-description'
import { AuthorInfo } from 'web/components/contract/contract-details'
import { ContractLeaderboard } from 'web/components/contract/contract-leaderboard'
import { ContractOverview } from 'web/components/contract/contract-overview'
import { NextMarketPrompt } from 'web/components/bet/next-market-prompt'
import { AnswerBetTrackingLocationContext } from 'web/hooks/use-answer-bet-tracking-location'
import { ContractSummaryStats } from 'web/components/contract/contract-summary-stats'
import { ContractTabs } from 'web/components/contract/contract-tabs'
import { VisibilityIcon } from 'web/components/contract/contract-status-label'
import { DangerZone } from 'web/components/contract/danger-zone'
import { ManageBar } from 'web/components/contract/manage-bar'
import { ClosedMarketBanner } from 'web/components/contract/closed-market-banner'
import { EditableQuestionTitle } from 'web/components/contract/editable-question-title'
import { HeaderActions } from 'web/components/contract/header-actions'
import { MarketTopics } from 'web/components/contract/market-topics'
import { RelatedContracts } from 'web/components/contract/related-contracts-widget'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Spacer } from 'web/components/layout/spacer'
import { NumericResolutionPanel } from 'web/components/numeric-resolution-panel'
import { ResolutionPanel } from 'web/components/resolution-panel'
import type { Rating } from 'web/components/reviews/stars'
import { ReviewPanel } from './market-editors'
import { GradientContainer } from 'web/components/widgets/gradient-container'
import { precacheAnswers } from 'web/hooks/use-answers'
import { useLiveContractWithStatus } from 'web/hooks/use-contract'
import { useGraphUserFromUrl } from 'web/hooks/use-graph-user'
import { useHeaderIsStuck } from 'web/hooks/use-header-is-stuck'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { useRelatedMarkets } from 'web/hooks/use-related-contracts'
import { useNowAtDeadlines } from 'web/hooks/use-now-at-deadlines'
import { useReview } from 'web/hooks/use-review'
import { useSaveCampaign } from 'web/hooks/use-save-campaign'
import { useSaveContractVisitsLocally } from 'web/hooks/use-save-visits'
import { useAllSavedContractMetrics } from 'web/hooks/use-saved-contract-metrics'
import { useTracking } from 'web/hooks/use-tracking'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { useDisplayUserById } from 'web/hooks/use-users'
import { api } from 'web/lib/api/api'
import { track } from 'web/lib/service/analytics'
import { scrollIntoViewCentered } from 'web/lib/util/scroll'
import { ManifoldLogo } from '../nav/manifold-logo'
import { CreatorSharePanel, NonCreatorSharePanel } from './creator-share-panel'
import { showsResultsCard } from './market-results'
import { ResultsCard } from './results-card'
import { YourPositionCard } from './your-position-card'

const NO_BLOCKED_USERS: string[] = []

export function ContractPageContent(
  props: ContractParams & {
    // Read with the page; undefined if that read failed.
    details?: MarketPageDetails
  }
) {
  const {
    comments,
    relatedContracts,
    pointsString,
    multiPointsString,
    chartAnnotations,
    topics,
    pinnedComments,
    totalComments,
    totalAnswers,
  } = props

  // Just use the contract that was navigated to directly
  const { contract: liveContract, hasLoaded } = useLiveContractWithStatus(props.contract)
  // The server renders a big market with only its top answers; the rest arrive
  // with the live contract. Until then a duplicate would copy only those
  const hasAllAnswers = hasAllAnswersForCopy(props.contract, liveContract, totalAnswers, hasLoaded)

  const user = useUser()

  const allMetrics = useAllSavedContractMetrics(liveContract)
  const myContractMetrics = allMetrics?.find(isSummary)
  const topContractMetrics = props.topContractMetrics

  const privateUser = usePrivateUser()
  const blockedUserIds = privateUser?.blockedUserIds ?? NO_BLOCKED_USERS

  useSaveCampaign()
  useTracking(
    'view market',
    {
      slug: props.contract.slug,
      contractId: props.contract.id,
      creatorId: props.contract.creatorId,
    },
    true,
    [user?.id] // track user view market event if they sign up/sign in on this page
  )
  useSaveContractVisitsLocally(user === null, props.contract.id)

  useEffect(() => {
    if ('answers' in props.contract) {
      precacheAnswers(props.contract.answers)
    }
  }, [])

  // The answers whose chart line came with the page. A market with many
  // answers is rendered without chart points: every answer is listed, each
  // with an empty line.
  const serverPointAnswerIds = useMemo(
    () => Object.keys(multiPointsString ?? {}).filter((answerId) => multiPointsString?.[answerId]),
    [multiPointsString]
  )

  const { bets, totalBets, yourNewBets, betPoints, latestNewBetTime } = useBetData({
    contractId: liveContract.id,
    outcomeType: liveContract.outcomeType,
    // The multiple choice chart draws the bets made since the page was
    // rendered by itself, from a feed that also has the rows that move the
    // other answers. A market of two answers is drawn as a binary one, by
    // a chart that does not.
    chartAddsNewBets:
      liveContract.outcomeType === 'MULTIPLE_CHOICE' && !isBinaryMulti(liveContract),
    userId: user?.id,
    lastBetTime: props.lastBetTime,
    totalBets: props.totalBets,
    pointsString: pointsString,
    multiPointsString: multiPointsString,
  })

  const { isResolved, outcomeType, resolution, closeTime, creatorId } = liveContract

  // What the page shows beyond the market. Read again if the page came
  // without it, or if the market resolved while open: its results are new.
  const [details, setDetails] = useState(props.details)
  const resolvedSinceLoad = !!isResolved && !props.contract.isResolved
  const needsDetails = !props.details || resolvedSinceLoad
  useEffect(() => {
    if (!needsDetails) return
    let cancelled = false
    api('market/:id/page-details', { id: props.contract.id })
      .then((read) => {
        if (!cancelled) setDetails(read)
      })
      .catch((error) => console.error(error))
    return () => {
      cancelled = true
    }
  }, [needsDetails, resolvedSinceLoad, props.contract.id])
  const hasApiBets = !!details?.hasApiBets || bets.some((bet) => bet.isApi)

  const resultsShown = showsResultsCard(liveContract)
  const positionCard = useMemo(
    () =>
      user && !resultsShown ? (
        <YourPositionCard
          contract={liveContract}
          metrics={allMetrics}
          user={user}
          yourNewBets={yourNewBets}
        />
      ) : undefined,
    [user, resultsShown, liveContract, allMetrics, yourNewBets]
  )
  const renderResults = useCallback(
    (chart: ReactNode) => (
      <ResultsCard
        contract={liveContract}
        details={details}
        metric={myContractMetrics}
        user={user}
        yourNewBets={yourNewBets}
        chart={chart}
      />
    ),
    [liveContract, details, myContractMetrics, user, yourNewBets]
  )
  const { coverImageUrl } = liveContract

  const isCreator = creatorId === user?.id
  const deadlines = useMemo(() => (closeTime ? [closeTime] : []), [closeTime])
  const now = useNowAtDeadlines(deadlines)
  const isClosed = closeTime != null && closeTime <= now
  const [showResolver, setShowResolver] = useState(false)
  const [editingQuestion, setEditingQuestion] = useState(false)
  const [editingRules, setEditingRules] = useState(false)
  const [editingTopics, setEditingTopics] = useState(false)
  const resolverRef = useRef<HTMLDivElement>(null)
  const overviewRef = useRef<HTMLDivElement>(null)
  const openResolver = useEvent(() => {
    setShowUnresolver(false)
    setShowResolver(true)
  })
  // Home's Needs you sends a creator here with #resolve to resolve their
  // closed market: open the resolver for them.
  useEffect(() => {
    if (isCreator && !isResolved && window.location.hash === '#resolve') openResolver()
  }, [isCreator, isResolved, openResolver])
  // Bring the resolve panel into view when it opens. A yes/no or numeric
  // market's opens below the chart; any other market's takes the place of
  // its answers, at the top of the overview.
  const resolverBelowChart = outcomeType === 'BINARY' || outcomeType === 'PSEUDO_NUMERIC'
  useEffect(() => {
    if (!showResolver) return
    if (resolverBelowChart)
      resolverRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    else overviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [showResolver, resolverBelowChart])
  const [showUnresolver, setShowUnresolver] = useState(false)
  const [imageError, setImageError] = useState(false)
  const [showReview, setShowReview] = useState(false)

  const [replyTo, setReplyTo] = useState<Answer | Bet>()

  const tabsContainerRef = useRef<null | HTMLDivElement>(null)
  const [activeTabIndex, setActiveTabIndex] = useState<number>(0)

  const { graphUser, setGraphUser: updateGraphUser } = useGraphUserFromUrl()
  // Every market shows its history. Deep links and holder selections also
  // open the zoom, annotation and position controls.
  const [exploreChart, setExploreChart] = useState<boolean>()
  const showChartTools = exploreChart ?? (!!graphUser || chartAnnotations.length > 0)
  // Clearing the trader who opened the controls (by link or from the holders)
  // leaves them open.
  const setGraphUser = useEvent((user: Parameters<typeof updateGraphUser>[0]) => {
    if (!user && graphUser && exploreChart === undefined) setExploreChart(true)
    updateGraphUser(user)
  })
  const setHideGraph = useEvent((hide: boolean) => setExploreChart(!hide))
  const router = useRouter()
  useEffect(() => {
    if (router.isReady && router.query.graph != null) setHideGraph(false)
  }, [router.isReady, router.query.graph])

  useEffect(() => {
    if (replyTo) {
      setActiveTabIndex(0)
      if (tabsContainerRef.current) {
        scrollIntoViewCentered(tabsContainerRef.current)
      } else {
        console.error('no ref to scroll to')
      }
    }
  }, [replyTo])

  const { contracts: relatedMarkets, loadMore } = useRelatedMarkets(
    props.contract,
    relatedContracts
  )

  // detect whether header is stuck by observing if title is visible
  const { ref: titleRef, headerStuck } = useHeaderIsStuck()

  const [justNowReview, setJustNowReview] = useState<null | Rating>(null)
  const userReview = useReview(props.contract.id, isResolved ? user?.id : undefined)
  const userHasReviewed = userReview || justNowReview

  const creatorUser = useDisplayUserById(showReview ? props.contract.creatorId : undefined)
  return (
    <>
      {/* Mobile header for signed-out users */}
      {user === null && (
        <Row className="bg-canvas-0 sticky top-0 z-50 flex items-center justify-between px-4 py-2 md:hidden">
          <ManifoldLogo />
          <SignInButton location="market page header" />
        </Row>
      )}
      <article className="w-full min-w-0 pb-6">
        {coverImageUrl && !imageError && (
          <div className="relative h-32 sm:h-48">
            <Image
              fill
              alt=""
              sizes="(max-width: 840px) 100vw, 840px"
              className="object-cover sm:rounded-xl"
              src={coverImageUrl}
              onError={() => {
                track('image error on contract', {
                  contractId: props.contract.id,
                  imageUrl: coverImageUrl,
                })
                setImageError(true)
              }}
              priority
            />
            <ChangeBannerButton contract={liveContract} className="absolute right-4 top-4" />
          </div>
        )}
        <Row
          className={clsx(
            'sticky top-0 z-20 h-14 w-full items-center justify-between px-2 sm:px-0',
            headerStuck ? 'border-ink-200 bg-canvas-0/95 border-b backdrop-blur-xs' : 'bg-canvas-0',
            user === null && 'hidden md:flex'
          )}
        >
          <Row className="min-w-0 items-center gap-2">
            <BackButton className="h-11 min-w-11 px-2!" />
            {headerStuck && (
              <button
                type="button"
                className="text-ink-900 line-clamp-2 min-w-0 text-left text-sm font-semibold leading-tight"
                onClick={() => titleRef.current?.scrollIntoView({ block: 'center' })}
              >
                {props.contract.question}
              </button>
            )}
          </Row>
          <HeaderActions contract={liveContract} hasAllAnswers={hasAllAnswers} />
        </Row>
        <Col className="min-w-0 px-4 pt-2 sm:px-0">
          <Col className="w-full gap-3 lg:gap-4">
            <Col>
              <div ref={titleRef}>
                <VisibilityIcon contract={props.contract} isLarge className="mr-1" />
                <EditableQuestionTitle
                  contract={liveContract}
                  isEditing={editingQuestion}
                  setEditing={setEditingQuestion}
                />
              </div>
            </Col>
            <Row className="text-ink-600 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <AuthorInfo
                creatorId={props.contract.creatorId}
                creatorName={props.contract.creatorName}
                creatorUsername={props.contract.creatorUsername}
                creatorAvatarUrl={props.contract.creatorAvatarUrl}
                creatorCreatedTime={props.contract.creatorCreatedTime}
                resolverId={liveContract.resolverId}
              />
              <ContractSummaryStats contract={liveContract} isClosed={isClosed} />
            </Row>
            <ManageBar
              contract={liveContract}
              isClosed={isClosed}
              hasAllAnswers={hasAllAnswers}
              showResolver={showResolver}
              onResolve={openResolver}
              onEditQuestion={() => setEditingQuestion(true)}
              onEditRules={() => setEditingRules(true)}
              onEditTopics={() => setEditingTopics(true)}
            />
            <ClosedMarketBanner
              contract={liveContract}
              isClosed={isClosed}
              showResolver={showResolver}
              onResolve={openResolver}
            />
            <ContractDescription
              contract={liveContract}
              editing={editingRules}
              setEditing={setEditingRules}
            />

            <Col ref={overviewRef} className="min-w-0 scroll-mt-16 gap-3">
              <AnswerBetTrackingLocationContext.Provider value="contract page answer">
                <ContractOverview
                  contract={liveContract}
                  key={isClosed ? 'closed' : 'live'}
                  totalBets={totalBets}
                  betPoints={betPoints}
                  serverLastBetTime={props.pointsLatestBetTime}
                  serverPointAnswerIds={serverPointAnswerIds}
                  latestPageBetTime={latestNewBetTime}
                  hasLiveContract={hasLoaded}
                  showResolver={showResolver}
                  showUnresolver={showUnresolver}
                  resolutionRating={
                    userHasReviewed ? (
                      <Row className="text-ink-500 items-center gap-0.5 text-sm italic">
                        You rated this resolution {justNowReview ?? userReview?.rating}{' '}
                        <StarIcon className="h-4 w-4" />
                      </Row>
                    ) : null
                  }
                  setShowResolver={setShowResolver}
                  setShowUnresolver={setShowUnresolver}
                  onAnswerCommentClick={setReplyTo}
                  chartAnnotations={chartAnnotations}
                  showChartTools={showChartTools}
                  setShowChartTools={setExploreChart}
                  userHasBet={!!myContractMetrics}
                  graphUser={graphUser}
                  setGraphUser={setGraphUser}
                  positionCard={positionCard}
                  renderResults={resultsShown ? renderResults : undefined}
                />
                <NextMarketPrompt contract={liveContract} placement="page" className="mb-2" />
              </AnswerBetTrackingLocationContext.Provider>
            </Col>
          </Col>
          {showReview && user && (
            <div className="relative my-2">
              <ReviewPanel
                marketId={props.contract.id}
                title={props.contract.question}
                author={props.contract.creatorName}
                onSubmit={(rating: Rating) => {
                  setJustNowReview(rating)
                  setShowReview(false)
                }}
                creatorUser={creatorUser}
                currentUser={user}
                existingReview={
                  userReview
                    ? {
                        rating: userReview.rating as Rating,
                        content: userReview.content,
                      }
                    : undefined
                }
              />
              <button
                type="button"
                aria-label="Close review"
                className="text-ink-500 hover:text-ink-700 absolute right-0 top-0 p-3"
                onClick={() => setShowReview(false)}
              >
                <XMarkIcon className="h-5 w-5" aria-hidden />
              </button>
            </div>
          )}
          <div ref={resolverRef} className="scroll-mt-16" />
          {showResolver &&
            user &&
            (outcomeType === 'PSEUDO_NUMERIC' ? (
              <GradientContainer className="my-2">
                <NumericResolutionPanel
                  contract={liveContract}
                  onClose={() => setShowResolver(false)}
                />
              </GradientContainer>
            ) : outcomeType === 'BINARY' ? (
              <GradientContainer className="my-2">
                <ResolutionPanel contract={liveContract} onClose={() => setShowResolver(false)} />
              </GradientContainer>
            ) : null)}

          <DangerZone
            contract={liveContract}
            setShowResolver={setShowResolver}
            showUnresolver={showUnresolver}
            setShowUnresolver={setShowUnresolver}
            showReview={showReview}
            setShowReview={setShowReview}
            userHasBet={!!myContractMetrics}
            hasReviewed={!!userHasReviewed}
          />
          {!isResolved && !isClosed && isCreator && outcomeType === 'BOUNTIED_QUESTION' && (
            <>
              {showResolver && <Spacer h={4} />}
              <CreatorSharePanel contract={liveContract} />
            </>
          )}
          <Row className="mb-4 mt-2 items-center gap-2">
            <MarketTopics
              contract={props.contract}
              topics={topics}
              editOpen={editingTopics}
              setEditOpen={setEditingTopics}
            />
          </Row>

          {!isResolved &&
            !isClosed &&
            !isCreator &&
            !!user &&
            outcomeType === 'BOUNTIED_QUESTION' && <NonCreatorSharePanel contract={liveContract} />}
          {user === null && (
            <SignInCallout className="mb-4 flex md:hidden" location="market page" />
          )}

          {isResolved && resolution !== 'CANCEL' && (
            <>
              <ContractLeaderboard
                topContractMetrics={topContractMetrics}
                contractId={liveContract.id}
                currentUser={user}
                currentUserMetrics={myContractMetrics}
              />
              <Spacer h={12} />
            </>
          )}
          <div id="discussion" ref={tabsContainerRef} className="mb-4 scroll-mt-16">
            <ContractTabs
              staticContract={props.contract}
              liveContract={liveContract}
              bets={bets}
              totalBets={totalBets}
              comments={comments}
              totalPositions={props.totalPositions}
              replyTo={replyTo}
              setReplyTo={setReplyTo}
              blockedUserIds={blockedUserIds}
              activeIndex={activeTabIndex}
              setActiveIndex={setActiveTabIndex}
              pinnedComments={pinnedComments}
              totalComments={totalComments}
              setGraphUser={setGraphUser}
              setHideGraph={setHideGraph}
              hasApiBets={hasApiBets}
            />
          </div>
          <RelatedContracts contracts={relatedMarkets} loadMore={loadMore} />
        </Col>
      </article>

      <ScrollToTopButton
        className={clsx(
          'fixed right-2 z-20 lg:bottom-2 xl:hidden',
          showResolver || showUnresolver
            ? 'bottom-40'
            : 'bottom-[calc(var(--bottom-nav-height)+0.5rem)]'
        )}
      />
    </>
  )
}

const useBetData = (props: {
  contractId: string
  outcomeType: Contract['outcomeType'] | undefined
  // Whether the chart adds the bets made since the page was rendered itself.
  // If not, they are added to the points here.
  chartAddsNewBets: boolean
  userId: string | undefined
  lastBetTime: number | undefined
  totalBets: number
  pointsString: string | undefined
  multiPointsString: MultiBase64Points | undefined
}) => {
  const {
    contractId,
    userId,
    outcomeType,
    chartAddsNewBets,
    lastBetTime,
    pointsString,
    multiPointsString,
  } = props

  const isNumber = outcomeType === 'NUMBER'
  const isMultiNumeric = outcomeType === 'MULTI_NUMERIC' || outcomeType === 'DATE'

  const newBets = useContractBets(
    contractId,
    {
      afterTime: lastBetTime ?? 0,
      includeZeroShareRedemptions: true,
      // TODO: this shows the redemptions in the trades tab??
      filterRedemptions: !isNumber && !isMultiNumeric,
    },
    useIsPageVisible,
    (params) => api('bets', params)
  )

  const newBetsWithoutRedemptions = newBets.filter((bet) => !bet.isRedemption)
  const totalBets =
    props.totalBets +
    (isNumber
      ? uniqBy(newBetsWithoutRedemptions, 'betGroupId').length
      : newBetsWithoutRedemptions.length)
  const bets = useMemo(
    () => uniqBy(isNumber ? newBets : newBetsWithoutRedemptions, 'id'),
    [newBets.length]
  )
  const yourNewBets = useMemo(
    () => newBets.filter((bet) => userId && bet.userId === userId),
    [newBets, userId]
  )

  // Decoded once: the server's points never change while the page is open.
  const serverMultiPoints = useMemo(
    () => (multiPointsString ? unserializeBase64Multi(multiPointsString) : {}) as MultiPoints,
    [multiPointsString]
  )
  const betPoints = useMemo(() => {
    if (chartAddsNewBets) return serverMultiPoints
    if (
      outcomeType === 'MULTIPLE_CHOICE' ||
      outcomeType === 'NUMBER' ||
      outcomeType === 'MULTI_NUMERIC' ||
      outcomeType === 'DATE'
    ) {
      const newData = getMultiBetPointsFromBets(newBets)
      // Only the answers with new bets get a new array, so a chart line with
      // nothing new is not rebuilt.
      const merged: MultiPoints = { ...serverMultiPoints }
      for (const answerId of Object.keys(newData)) {
        merged[answerId] = [...(serverMultiPoints[answerId] ?? []), ...newData[answerId]].sort(
          (a, b) => a.x - b.x
        )
      }
      return merged
    } else {
      const points = pointsString ? base64toPoints(pointsString) : []
      const newPoints = newBetsWithoutRedemptions.map((bet) => ({
        x: bet.createdTime,
        y: bet.probAfter,
      }))
      return [...points, ...newPoints] as HistoryPoint<Partial<Bet>>[]
    }
  }, [pointsString, serverMultiPoints, newBets.length, chartAddsNewBets])

  // The time of the newest bet this feed has brought since the page was
  // rendered that moved a probability, if it has brought any. An order that
  // has not been filled moves nothing, and the chart has no use for it.
  const latestNewBetTime = useMemo(
    () => maxBy(newBets.filter(movedProbability), (bet) => bet.createdTime)?.createdTime,
    [newBets]
  )

  return {
    bets,
    totalBets,
    yourNewBets,
    betPoints,
    latestNewBetTime,
  }
}
