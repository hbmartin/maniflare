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
import { type Contract, type ContractParams } from 'common/contract'
import { isSummary } from 'common/contract-metric'
import { movedProbability } from 'common/multi-chart'
import { base64toPoints } from 'common/chart'
import { maxBy, uniqBy } from 'lodash'
import dynamic from 'next/dynamic'
import Image from 'next/image'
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
import { TakeOtherSideProvider } from 'web/components/bet/take-other-side-provider'
import { AnswerBetTrackingLocationContext } from 'web/hooks/use-answer-bet-tracking-location'
import { ContractSummaryStats } from 'web/components/contract/contract-summary-stats'
import { VisibilityIcon } from 'web/components/contract/contract-status-label'
import { DangerZone } from 'web/components/contract/danger-zone'
import { ClosedMarketBanner } from 'web/components/contract/closed-market-banner'
import { EditableQuestionTitle } from 'web/components/contract/editable-question-title'
import { HeaderActions } from 'web/components/contract/header-actions'
import { MarketTopics } from 'web/components/contract/market-topics'
import { RelatedContracts } from 'web/components/contract/related-contracts-widget'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Spacer } from 'web/components/layout/spacer'
import type { Rating } from 'web/components/reviews/stars'
import { ReviewPanel } from './market-editors'
import { GradientContainer } from 'web/components/widgets/gradient-container'
import { precacheAnswers } from 'web/hooks/use-answers'
import { useLiveContractWithStatus } from 'web/hooks/use-contract'
import { useGraphUserFromUrl } from 'web/hooks/use-graph-user'
import { useHeaderIsStuck } from 'web/hooks/use-header-is-stuck'
import { useHeldWhile } from 'web/hooks/use-held-while'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { useRelatedMarkets } from 'web/hooks/use-related-contracts'
import { useNowAtDeadlines } from 'web/hooks/use-now-at-deadlines'
import { useReview } from 'web/hooks/use-review'
import { useSaveCampaign } from 'web/hooks/use-save-campaign'
import { useSaveContractVisitsLocally } from 'web/hooks/use-save-visits'
import {
  SeededContractMetrics,
  useSavedContractMetricsStatus,
} from 'web/hooks/use-saved-contract-metrics'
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

// Out of the first load: the resolve panels show only once asked for, and
// the tabs (comments, holders, bets) sit below the fold, loading as the
// reader nears them (DeferredTabs).
const ResolutionPanel = dynamic(() =>
  import('web/components/resolution-panel').then((m) => m.ResolutionPanel)
)
const NumericResolutionPanel = dynamic(() =>
  import('web/components/numeric-resolution-panel').then((m) => m.NumericResolutionPanel)
)
const ContractTabs = dynamic(
  () => import('web/components/contract/contract-tabs').then((m) => m.ContractTabs),
  { ssr: false, loading: () => <TabsPlaceholder /> }
)

export function ContractPageContent(
  props: ContractParams & {
    // Read with the page; undefined if that read failed.
    details?: MarketPageDetails
    // The viewer's positions, read with the page.
    myMetrics?: SeededContractMetrics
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

  const {
    metrics: allMetrics,
    fresh: metricsFresh,
    failed: metricsFailed,
    retry: retryMetrics,
  } = useSavedContractMetricsStatus(liveContract, undefined, props.myMetrics)
  const myContractMetrics = allMetrics?.find(isSummary)
  const metricState = metricsFresh ? 'ready' : metricsFailed ? 'failed' : 'loading'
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
    // other answers.
    chartAddsNewBets: liveContract.outcomeType === 'MULTIPLE_CHOICE',
    userId: user?.id,
    lastBetTime: props.lastBetTime,
    totalBets: props.totalBets,
    pointsString: pointsString,
    multiPointsString: multiPointsString,
  })

  const { isResolved, outcomeType, resolution, closeTime, creatorId } = liveContract

  // What the page shows beyond the market, for the resolution it was read
  // at. Read again if the page came without it, or when the market resolves,
  // unresolves or resolves again: its results are new. Until then the old
  // results aren't shown under the new outcome.
  const resolutionTime = liveContract.resolutionTime ?? null
  const [readDetails, setReadDetails] = useState({
    forResolutionTime: props.contract.resolutionTime ?? null,
    details: props.details,
  })
  const detailsCurrent = readDetails.forResolutionTime === resolutionTime
  const details = detailsCurrent ? readDetails.details : undefined
  const needsDetails = !detailsCurrent || !readDetails.details
  // This read and the holders' read below can be in flight together. The one
  // started last wins: an earlier one landing later is older news.
  const detailsReads = useRef({ started: 0, shown: 0 })
  const startDetailsRead = useEvent((forResolutionTime: number | null) => {
    const read = ++detailsReads.current.started
    return (details: MarketPageDetails) => {
      if (read < detailsReads.current.shown) return
      detailsReads.current.shown = read
      setReadDetails({ forResolutionTime, details })
    }
  })
  useEffect(() => {
    if (!needsDetails) return
    let cancelled = false
    const show = startDetailsRead(resolutionTime)
    api('market/:id/page-details', { id: props.contract.id })
      .then((read) => {
        if (!cancelled) show(read)
      })
      .catch((error) => console.error(error))
    return () => {
      cancelled = true
    }
  }, [needsDetails, resolutionTime, props.contract.id, startDetailsRead])
  const hasApiBets = !!readDetails.details?.hasApiBets || bets.some((bet) => bet.isApi)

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
        metricState={metricState}
        onRetryMetric={retryMetrics}
        user={user}
        yourNewBets={yourNewBets}
        chart={chart}
      />
    ),
    [liveContract, details, myContractMetrics, metricState, retryMetrics, user, yourNewBets]
  )
  const { coverImageUrl } = liveContract

  const isCreator = creatorId === user?.id
  const deadlines = useMemo(() => (closeTime ? [closeTime] : []), [closeTime])
  const now = useNowAtDeadlines(deadlines)
  const isClosed = closeTime != null && closeTime <= now
  // Who is still waiting for an answer changes without a new resolution: when
  // the market closes, and as independent answers settle. Read the details
  // again then, keeping the ones on screen until the new ones arrive.
  const answerResolutionTimes =
    'answers' in liveContract
      ? liveContract.answers.map((answer) => answer.resolutionTime ?? 0).join(',')
      : ''
  const holdersKey = `${isClosed}|${answerResolutionTimes}`
  const [holdersReadFor, setHoldersReadFor] = useState(holdersKey)
  useEffect(() => {
    if (holdersKey === holdersReadFor) return
    let cancelled = false
    const show = startDetailsRead(resolutionTime)
    api('market/:id/page-details', { id: props.contract.id })
      .then((read) => {
        if (cancelled) return
        setHoldersReadFor(holdersKey)
        show(read)
      })
      .catch((error) => console.error(error))
    return () => {
      cancelled = true
    }
  }, [holdersKey, holdersReadFor, resolutionTime, props.contract.id, startDetailsRead])
  const [showResolver, setShowResolver] = useState(false)
  const [editingQuestion, setEditingQuestion] = useState(false)
  const [editingRules, setEditingRules] = useState(false)
  // The rules being edited. The overview below remounts when the market
  // closes (its key), taking the editor with it; the text is kept here.
  const rulesDraft = useRef<string | undefined>(undefined)
  const [editingTopics, setEditingTopics] = useState(false)
  // How it resolves, straight after the bet buttons or answers: what a
  // Member checks before betting, without pushing the bet below the fold.
  const rules = useMemo(
    () => (
      <ContractDescription
        contract={liveContract}
        editing={editingRules}
        setEditing={setEditingRules}
        draft={rulesDraft}
      />
    ),
    [liveContract, editingRules]
  )
  const openResolver = useEvent(() => {
    setShowUnresolver(false)
    setShowResolver(true)
  })
  // Home's greeting sends a creator here with #resolve to resolve their
  // closed market: open the resolver for them.
  useEffect(() => {
    if (isCreator && !isResolved && window.location.hash === '#resolve') openResolver()
  }, [isCreator, isResolved, openResolver])
  const [showUnresolver, setShowUnresolver] = useState(false)
  // The overview below remounts when the market closes (its key), but not
  // while a resolver or unresolver in it is open: that would drop the
  // Member's picks and strand a batch being sent. It catches up once the
  // panel closes.
  const overviewClosed = useHeldWhile(isClosed, showResolver || showUnresolver)
  const [imageError, setImageError] = useState(false)
  const [showReview, setShowReview] = useState(false)

  const [replyTo, setReplyTo] = useState<Answer | Bet>()

  const tabsContainerRef = useRef<null | HTMLDivElement>(null)
  const tabsWanted = useTabsWanted(tabsContainerRef, !!replyTo)
  const [activeTabIndex, setActiveTabIndex] = useState<number>(0)

  const { graphUser, setGraphUser } = useGraphUserFromUrl()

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
        <Row className="club-paper sticky top-0 z-50 flex items-center justify-between px-4 py-2 md:hidden">
          <ManifoldLogo />
          <SignInButton location="market page header" />
        </Row>
      )}
      <TakeOtherSideProvider contract={liveContract}>
        <article className="w-full min-w-0 pb-6">
          {coverImageUrl && !imageError && (
            <div className="relative h-32 sm:mx-4 sm:h-48 lg:mx-8">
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
            // The sticky bet bar measures where the stuck headers end from it.
            data-market-toolbar
            className={clsx(
              // The back arrow and the last action sit on the content's edges: an
              // icon button's glyph is 12px in from its own edge.
              'club-paper sticky top-[var(--sticky-top,0px)] z-20 h-14 w-full items-center justify-between pl-1 pr-4 lg:pl-5 lg:pr-8',
              headerStuck && 'border-ink-200 border-b',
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
            <HeaderActions
              contract={liveContract}
              hasAllAnswers={hasAllAnswers}
              pinned={headerStuck}
              manage={{
                isClosed,
                showResolver,
                onResolve: openResolver,
                onEditQuestion: () => setEditingQuestion(true),
                onEditRules: () => setEditingRules(true),
                onEditTopics: () => setEditingTopics(true),
              }}
            />
          </Row>
          <Col className="min-w-0 px-4 pt-2 lg:px-8">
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
              <ClosedMarketBanner
                contract={liveContract}
                isClosed={isClosed}
                waitingHolders={readDetails.details?.waitingHolders}
                showResolver={showResolver}
                onResolve={openResolver}
              />
              <Col className="min-w-0 gap-3">
                <AnswerBetTrackingLocationContext.Provider value="contract page answer">
                  <ContractOverview
                    contract={liveContract}
                    key={overviewClosed ? 'closed' : 'live'}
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
                    userHasBet={!!myContractMetrics}
                    graphUser={graphUser}
                    setGraphUser={setGraphUser}
                    positionCard={positionCard}
                    renderResults={resultsShown ? renderResults : undefined}
                    rules={rules}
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
            {showResolver &&
              user &&
              (outcomeType === 'PSEUDO_NUMERIC' ? (
                <GradientContainer className="my-2" resolvePanel>
                  <NumericResolutionPanel
                    contract={liveContract}
                    onClose={() => setShowResolver(false)}
                  />
                </GradientContainer>
              ) : outcomeType === 'BINARY' ? (
                <GradientContainer className="my-2" resolvePanel>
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
              outcomeType === 'BOUNTIED_QUESTION' && (
                <NonCreatorSharePanel contract={liveContract} />
              )}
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
            <div
              id="discussion"
              ref={tabsContainerRef}
              // Clears the header and the market's toolbar, both sticky; it
              // must beat the page's rule for every [id].
              className="mb-4 scroll-mt-[calc(var(--sticky-top,0px)+4rem)]!"
            >
              {tabsWanted ? (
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
                  hasApiBets={hasApiBets}
                />
              ) : (
                <TabsPlaceholder />
              )}
            </div>
            <RelatedContracts contracts={relatedMarkets} loadMore={loadMore} />
            {/* Room for the sticky bet bar, so it covers none of the page. */}
            <div aria-hidden className="h-(--bet-bar-height,0px) lg:hidden" />
          </Col>
        </article>
      </TakeOtherSideProvider>

      <ScrollToTopButton
        className={clsx(
          'fixed right-2 z-20 lg:bottom-2 xl:hidden',
          showResolver || showUnresolver
            ? 'bottom-40'
            : // Above the sticky bet bar, when it shows.
              'bottom-[calc(var(--bottom-nav-height)+var(--bet-bar-height,0px)+0.5rem)]'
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

/**
 * Whether to load the tabs: once the reader is within about a screen of
 * them, at once when the address points into them (the discussion, a
 * comment, a tab), and when a reply to an answer or bet is started there.
 */
function useTabsWanted(container: React.RefObject<HTMLDivElement | null>, replying: boolean) {
  const [wanted, setWanted] = useState(false)
  useEffect(() => {
    if (wanted) return
    if (replying || window.location.hash.length > 1) {
      setWanted(true)
      return
    }
    const element = container.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setWanted(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setWanted(true)
      },
      { rootMargin: '100% 0px' }
    )
    observer.observe(element)
    const onHash = () => setWanted(true)
    window.addEventListener('hashchange', onHash)
    return () => {
      observer.disconnect()
      window.removeEventListener('hashchange', onHash)
    }
  }, [wanted, replying, container])
  return wanted
}

// Where the tabs go until they load: their row of names and a first block,
// so the page below them doesn't jump much when they arrive.
function TabsPlaceholder() {
  return (
    <div aria-hidden className="mb-4">
      <div className="border-ink-200 flex h-11 items-end gap-6 border-b pb-2">
        <span className="bg-ink-100 motion-shimmer h-4 w-24 rounded-sm" />
        <span className="bg-ink-100 motion-shimmer h-4 w-16 rounded-sm" />
      </div>
      <div className="bg-ink-100 motion-shimmer mt-4 h-24 rounded-lg" />
    </div>
  )
}
