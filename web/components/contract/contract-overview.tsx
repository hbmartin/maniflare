import clsx from 'clsx'
import { ReactNode, memo, useEffect, useMemo, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { Answer, MultiSort, getDefaultSort } from 'common/answer'
import { DisplayUser } from 'common/api/user-types'
import { Bet } from 'common/bet'
import { getAutoBountyPayoutPerHour } from 'common/bounty'
import { getDisplayProbability } from 'common/calculate'
import { HistoryPoint, MultiPoints } from 'common/chart'
import { ChartPosition } from 'common/chart-position'
import {
  BinaryContract,
  BinaryOrPseudoNumericContract,
  BountiedQuestionContract,
  CPMMMultiContract,
  CPMMNumericContract,
  Contract,
  MultiDateContract,
  MultiNumericContract,
  PseudoNumericContract,
  StonkContract,
  dayProbChange,
  getMainBinaryMCAnswer,
  isBinaryMulti,
  isMultiCpmm,
  tradingAllowed,
} from 'common/contract'
import { getDefaultGraphedAnswerIds } from 'common/multi-chart'
import { Period, periodDurations } from 'common/period'
import { NEW_GRAPH_COLOR } from 'common/src/number'
import { type ChartAnnotation } from 'common/chart-annotation'
import { filterDefined } from 'common/util/array'
import { formatMoney, formatPercent } from 'common/util/format'
import { searchInAny } from 'common/util/search-text'
import { isEqual } from 'lodash'
import { ChartBarIcon } from '@heroicons/react/24/outline'
import { BinaryMultiAnswersPanel } from 'web/components/answers/binary-multi-answers-panel'
import { NumberDistributionChart, NumericBetPanel } from 'web/components/answers/numeric-bet-panel'
import { NumberContractChart } from 'web/components/charts/contract/number'
import { UserPositionSearchButton } from 'web/components/charts/user-position-search-button'
import {
  BinaryResolutionOrChance,
  MultiDateResolutionOrExpectation,
  MultiNumericResolutionOrExpectation,
  NumberResolutionOrExpectation,
  PseudoNumericResolutionOrExpectation,
  StonkPrice,
} from 'web/components/contract/contract-price'
import { SizedContainer } from 'web/components/sized-container'
import { useAnnotateChartTools } from 'web/hooks/use-chart-annotations'
import { useChartPositions } from 'web/hooks/use-chart-positions'

import { useUser } from 'web/hooks/use-user'
import { ValueStore, createValueStore, useValueStore } from 'web/hooks/use-value-store'
import {
  AnswersResolvePanel,
  IndependentAnswersResolvePanel,
  IndependentAnswersUnresolvePanel,
} from '../answers/answer-resolve-panel'
import { AnswersPanel } from '../answers/answers-panel'
import { BuyPanel } from '../bet/bet-panel'
import { NextMarketPrompt } from '../bet/next-market-prompt'

import { ChartAnnotations, EditChartAnnotationsButton } from '../charts/chart-annotations'
import { ChartPositionsCarousel } from '../charts/chart-positions'
import { MultiBinaryChart, SizedBinaryChart } from '../charts/contract/binary'
import { InfoTip } from '../widgets/info-tip'
import { ProbabilityHistory } from '../charts/contract/probability-history'
import { getAnswerColor } from '../charts/contract/answer-colors'
import { ChoiceContractChart } from '../charts/contract/choice'
import { MultiDateContractChart } from '../charts/contract/multi-date'
import { MultiNumericContractChart } from '../charts/contract/multi-numeric'
import { PseudoNumericContractChart } from '../charts/contract/pseudo-numeric'
import { StonkContractChart } from '../charts/contract/stonk'
import { useDataZoomFetcher, useMultiChoiceDataZoomFetcher } from '../charts/contract/zoom-utils'
import { getEndDate, useZoom } from '../charts/helpers'
import { TimeRangePicker } from '../charts/time-range-picker'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { CancelLabel } from '../outcome-label'
import { PollPanel } from '../poll/poll-panel'
import { AlertBox } from '../widgets/alert-box'
import { GradientContainer } from '../widgets/gradient-container'
import { LoadingIndicator } from '../widgets/loading-indicator'
import { BetDialog } from '../bet/bet-dialog'
import { isAdminOrMod } from 'common/user'

export const ContractOverview = memo(
  (props: {
    contract: Contract
    totalBets: number
    betPoints: HistoryPoint<Partial<Bet>>[] | MultiPoints
    // The time of the latest bet among the rows the server-rendered part of
    // betPoints was made from.
    serverLastBetTime?: number
    // The answers the page was rendered with chart points for.
    serverPointAnswerIds?: string[]
    // The time of the newest bet in the page's own feed that moved a
    // probability, if there is one.
    latestPageBetTime?: number
    // Whether the contract is the live one, loaded since the page opened, or
    // still the one the page was rendered with. Taken as live if not given.
    hasLiveContract?: boolean
    showResolver: boolean
    showUnresolver: boolean
    resolutionRating?: ReactNode
    setShowResolver: (show: boolean) => void
    setShowUnresolver: (show: boolean) => void
    onAnswerCommentClick: (answer: Answer) => void
    chartAnnotations: ChartAnnotation[]
    showChartTools: boolean
    setShowChartTools: (show: boolean) => void
    userHasBet: boolean
    graphUser?: DisplayUser
    setGraphUser?: (user: DisplayUser | undefined) => void
    // The Member's Position card. A yes/no or multiple-choice market places
    // it after its bet buttons on phones and under its chart on wider screens.
    positionCard?: ReactNode
    // A resolved yes/no or multiple-choice market's results card, around the
    // chart it is given, in place of its bet buttons.
    renderResults?: (chart: ReactNode) => ReactNode
  }) => {
    const {
      betPoints,
      contract,
      showResolver,
      showUnresolver,
      resolutionRating,
      setShowResolver,
      setShowUnresolver,
      onAnswerCommentClick,
      chartAnnotations,
      showChartTools,
      setShowChartTools,
      graphUser,
      setGraphUser,
      positionCard,
      renderResults,
    } = props

    const history = {
      totalBets: props.totalBets,
      showChartTools,
      setShowChartTools,
      userHasBet: props.userHasBet,
      positionCard,
      renderResults,
    }
    switch (contract.outcomeType) {
      case 'BINARY':
        return (
          <BinaryOverview
            {...history}
            betPoints={betPoints as HistoryPoint<Partial<Bet>>[]}
            contract={contract}
            resolutionRating={resolutionRating}
            chartAnnotations={chartAnnotations}
            graphUser={graphUser}
            setGraphUser={setGraphUser}
            zoomY
          />
        )
      case 'PSEUDO_NUMERIC':
        return (
          <>
            <PseudoNumericOverview
              contract={contract}
              betPoints={betPoints as any}
              resolutionRating={resolutionRating}
            />
            {positionCard}
          </>
        )

      case 'QUADRATIC_FUNDING':
        return <AlertBox title="Quadratic funding markets are deprecated" />
      case 'MULTIPLE_CHOICE':
        if (isBinaryMulti(contract)) {
          return (
            <BinaryChoiceOverview
              {...history}
              contract={contract as CPMMMultiContract}
              points={betPoints as any}
              showResolver={showResolver}
              setShowResolver={setShowResolver}
              resolutionRating={resolutionRating}
              chartAnnotations={chartAnnotations}
              zoomY
            />
          )
        }
        return (
          <ChoiceOverview
            {...history}
            contract={contract}
            points={betPoints as MultiPoints}
            serverLastBetTime={props.serverLastBetTime}
            serverPointAnswerIds={props.serverPointAnswerIds ?? NO_ANSWER_IDS}
            latestPageBetTime={props.latestPageBetTime}
            hasLiveContract={props.hasLiveContract ?? true}
            showResolver={showResolver}
            showUnresolver={showUnresolver}
            setShowResolver={setShowResolver}
            setShowUnresolver={setShowUnresolver}
            resolutionRating={resolutionRating}
            onAnswerCommentClick={onAnswerCommentClick}
            chartAnnotations={chartAnnotations}
            graphUser={graphUser}
            setGraphUser={setGraphUser}
            zoomY
          />
        )
      case 'MULTI_NUMERIC':
        return (
          <>
            <MultiNumericOverview
              contract={contract}
              points={betPoints as MultiPoints}
              showResolver={showResolver}
              showUnresolver={showUnresolver}
              setShowResolver={setShowResolver}
              setShowUnresolver={setShowUnresolver}
              resolutionRating={resolutionRating}
              onAnswerCommentClick={onAnswerCommentClick}
            />
            {positionCard}
          </>
        )
      case 'DATE':
        return (
          <>
            <MultiDateOverview
              contract={contract}
              points={betPoints as MultiPoints}
              showResolver={showResolver}
              showUnresolver={showUnresolver}
              setShowResolver={setShowResolver}
              setShowUnresolver={setShowUnresolver}
              resolutionRating={resolutionRating}
              onAnswerCommentClick={onAnswerCommentClick}
            />
            {positionCard}
          </>
        )
      case 'NUMBER':
        return (
          <>
            <NumberOverview
              contract={contract}
              points={betPoints as MultiPoints}
              showResolver={showResolver}
              setShowResolver={setShowResolver}
              resolutionRating={resolutionRating}
              onAnswerCommentClick={onAnswerCommentClick}
              chartAnnotations={chartAnnotations}
            />
            {positionCard}
          </>
        )
      case 'STONK':
        return (
          <>
            <StonkOverview contract={contract} betPoints={betPoints as any} />
            {positionCard}
          </>
        )
      case 'BOUNTIED_QUESTION':
        return <BountyPanel contract={contract} />
      case 'POLL':
        return <PollPanel contract={contract} />
      default:
        return <AlertBox title="Invalid market" />
    }
  }
)

type HistoryControls = {
  totalBets: number
  showChartTools: boolean
  setShowChartTools: (show: boolean) => void
  userHasBet: boolean
  positionCard?: ReactNode
  renderResults?: (chart: ReactNode) => ReactNode
}

// The Position card's place: straight after the bet buttons on phones, and
// after the chart (the last of the overview) on wider screens.
function PositionSlot(props: { children: ReactNode }) {
  if (!props.children) return null
  return <div className="min-w-0 sm:order-last">{props.children}</div>
}

function HistoryHeading(props: HistoryControls & { multi?: boolean }) {
  const { showChartTools, setShowChartTools, multi } = props
  return (
    <Row className="border-ink-200 mt-1 flex-wrap items-center justify-between gap-x-2 border-t pt-2">
      <Row className="items-center gap-1">
        <h2 className="text-ink-900 text-base font-semibold">Chance over time</h2>
        <InfoTip title="Reading the chart">
          {multi
            ? 'Each line tracks an answer’s chance over time. Select an answer above to isolate it, or pick several to compare them.'
            : 'Read from left to right. Higher means more likely. A single dot marks the only recorded chance. Busy periods may be averaged together.'}
        </InfoTip>
      </Row>
      {!multi && (
        <button
          type="button"
          aria-expanded={showChartTools}
          onClick={() => setShowChartTools(!showChartTools)}
          className="text-primary-700 hover:bg-primary-50 min-h-11 rounded-lg px-2 text-sm font-semibold motion-safe:transition-colors"
        >
          {showChartTools ? 'Back to overview' : 'Explore chart'}
        </button>
      )}
    </Row>
  )
}

type BinaryOverviewProps = HistoryControls & {
  contract: BinaryContract
  betPoints: HistoryPoint<Partial<Bet>>[]
  resolutionRating?: ReactNode
  chartAnnotations: ChartAnnotation[]
  zoomY?: boolean
  graphUser?: DisplayUser
  setGraphUser?: (user: DisplayUser | undefined) => void
}

function BinaryOverview(props: BinaryOverviewProps) {
  const { contract, resolutionRating, totalBets } = props
  const user = useUser()
  const [outcome, setOutcome] = useState<'YES' | 'NO'>()
  const canBet =
    tradingAllowed(contract) &&
    !(contract.creatorBannedFromBetting && contract.creatorId === user?.id)
  const change = dayProbChange(contract)
  // TODO(Stage 4 merge): Part G's market chart replaces these.
  const chart = (
    <>
      <HistoryHeading {...props} />
      {props.showChartTools ? (
        <BinaryHistory {...props} />
      ) : (
        <ProbabilityHistory
          name="Yes"
          points={props.betPoints}
          totalBets={totalBets}
          isResolved={contract.isResolved}
        />
      )}
    </>
  )
  if (contract.isResolved && props.renderResults)
    return (
      <>
        {props.renderResults(chart)}
        {resolutionRating}
      </>
    )
  return (
    <>
      <div className="grid min-w-0 items-center gap-3 pt-1 sm:grid-cols-2 sm:gap-6">
        <div>
          {contract.isResolved ? (
            <BinaryResolutionOrChance contract={contract} />
          ) : (
            <Row className="flex-wrap items-baseline gap-x-2">
              <span className="text-primary-700 text-[2.75rem] font-bold leading-none tracking-tight tabular-nums sm:text-5xl">
                {formatPercent(getDisplayProbability(contract))}
              </span>
              <span className="text-ink-700 inline-flex items-center gap-1 text-lg font-semibold">
                {totalBets ? 'chance of Yes' : 'starting chance of Yes'}
                <InfoTip title="Chance">
                  The starting chance is the market’s opening estimate. Bets can move it up or down.
                  At 70%, the market estimates Yes would happen about 7 times out of 10.
                </InfoTip>
              </span>
              {change > 0 && (
                <span className="text-ink-600 text-sm">
                  {contract.probChanges.day > 0 ? '+' : '−'}
                  {change} pts in 24h
                </span>
              )}
            </Row>
          )}
          {resolutionRating}
        </div>
        {canBet && (
          <Row className="gap-3">
            <button
              type="button"
              aria-haspopup="dialog"
              className="flex-1 rounded-xl bg-teal-700 px-3 py-3 text-lg font-semibold text-white hover:bg-teal-800 dark:text-teal-50 motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[.98]"
              onClick={() => setOutcome('YES')}
            >
              Bet YES
            </button>
            <button
              type="button"
              aria-haspopup="dialog"
              className="flex-1 rounded-xl bg-scarlet-700 px-3 py-3 text-lg font-semibold text-white hover:bg-scarlet-800 dark:text-scarlet-50 motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[.98]"
              onClick={() => setOutcome('NO')}
            >
              Bet NO
            </button>
            {outcome && (
              <BetDialog
                contract={contract}
                initialOutcome={outcome}
                trackingLocation="bet panel"
                open
                setOpen={(open) => {
                  if (!open) setOutcome(undefined)
                }}
              />
            )}
          </Row>
        )}
      </div>
      <NextMarketPrompt contract={contract} placement="panel" />
      <PositionSlot>{props.positionCard}</PositionSlot>
      {chart}
    </>
  )
}

function BinaryHistory(props: BinaryOverviewProps) {
  const { contract, zoomY, graphUser, setGraphUser } = props

  const [showZoomer, setShowZoomer] = useState(false)
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract, () =>
    setShowZoomer(true)
  )

  const { points, loading } = useDataZoomFetcher({
    contract,
    viewXScale: zoomParams?.viewXScale,
    points: props.betPoints,
  })

  const {
    pointerMode,
    setPointerMode,
    hoveredAnnotation,
    setHoveredAnnotation,
    chartAnnotations,
    enableAdd,
    addIsModAction,
  } = useAnnotateChartTools(contract, props.chartAnnotations)

  const currentUser = useUser()
  const {
    chartPositions,
    setHoveredChartPosition,
    hoveredChartPosition,
    displayUser,
    setDisplayUser,
  } = useChartPositions(contract, graphUser, setGraphUser)

  return (
    <>
      <Row className="mb-2 flex-wrap items-center justify-end gap-1">
        {loading && <LoadingIndicator spinnerColor="border-ink-400" size="sm" />}
        <UserPositionSearchButton
          userHasBet={props.userHasBet}
          currentUser={currentUser}
          displayUser={displayUser}
          contract={contract}
          setDisplayUser={setDisplayUser}
        />
        {enableAdd && (
          <EditChartAnnotationsButton
            pointerMode={pointerMode}
            setPointerMode={setPointerMode}
            modAction={addIsModAction}
          />
        )}
        <TimeRangePicker
          currentTimePeriod={currentTimePeriod}
          setCurrentTimePeriod={setTimePeriod}
          maxRange={maxRange}
          color="indigo"
          availableOnly
        />
      </Row>

      <SizedBinaryChart
        showZoomer={showZoomer}
        className="h-[200px]! sm:h-[260px]!"
        noWatermark
        showAnnotations={true}
        zoomParams={zoomParams}
        betPoints={points}
        contract={contract}
        hoveredAnnotation={hoveredAnnotation}
        setHoveredAnnotation={setHoveredAnnotation}
        pointerMode={pointerMode}
        chartAnnotations={chartAnnotations}
        chartPositions={chartPositions}
        hoveredChartPosition={hoveredChartPosition}
        setHoveredChartPosition={setHoveredChartPosition}
        zoomY={zoomY}
      />
    </>
  )
}

const NO_ANSWER_IDS: string[] = []

// How long the pointer must rest on an answer that is not on the chart before
// the chart previews it. Previewing adds a line and can rescale the chart, so
// it should not happen for every row the pointer crosses.
const HOVER_PREVIEW_DELAY_MS = 150

const ChoiceOverview = (
  props: HistoryControls & {
    points: MultiPoints
    // The time of the latest bet among the rows `points` was made from.
    serverLastBetTime: number | undefined
    // The answers the page was rendered with chart points for.
    serverPointAnswerIds: string[]
    // The time of the newest bet in the page's own feed that moved a
    // probability, if there is one.
    latestPageBetTime: number | undefined
    // Whether the contract is the live one, loaded since the page opened.
    hasLiveContract: boolean
    contract: CPMMMultiContract
    showResolver: boolean
    showUnresolver: boolean
    resolutionRating?: ReactNode
    setShowResolver: (show: boolean) => void
    setShowUnresolver: (show: boolean) => void
    onAnswerCommentClick: (answer: Answer) => void
    chartAnnotations: ChartAnnotation[]
    zoomY?: boolean
    graphUser?: DisplayUser
    setGraphUser?: (user: DisplayUser | undefined) => void
  }
) => {
  const {
    contract,
    showResolver,
    showUnresolver,
    resolutionRating,
    setShowResolver,
    setShowUnresolver,
    onAnswerCommentClick,
    zoomY,
    graphUser,
    setGraphUser,
  } = props

  const currentUser = useUser()
  const currentUserId = currentUser?.id
  const [showZoomer, setShowZoomer] = useState(false)
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract, () =>
    setShowZoomer(true)
  )

  // The answer the pointer is on. It is kept outside React state so that
  // moving the pointer over the answer list re-renders the chart and nothing
  // else.
  const hoverStore = useMemo(() => createValueStore<string | undefined>(undefined), [])
  const [selectedAnswerIds, setSelectedAnswerIds] = useState<string[]>([])
  const shouldAnswersSumToOne =
    'shouldAnswersSumToOne' in contract ? contract.shouldAnswersSumToOne : true

  const [query, setQuery] = usePersistentInMemoryState('', 'create-answer-text' + contract.id)

  // Until the user picks answers, the chart draws the likeliest ones (the
  // likeliest matches while searching), whatever order the list is sorted in.
  // It follows the live market, but an answer already drawn keeps its place
  // until another clearly outranks it, so lines don't swap with every bet.
  // A search with no match leaves the chart as it was: the same box is where a
  // new answer is typed, and the chart should not empty while one is.
  //
  // What the last render to reach the screen drew by default.
  const previousDefaults = useRef<{ query: string; ids: string[] } | undefined>(undefined)
  const defaultAnswerIdsToGraph = useMemo(() => {
    const matches = query ? contract.answers.filter((a) => searchInAny(query, a.text)) : []
    const previous = previousDefaults.current
    const sameSearch = previous?.query === query
    const ids = getDefaultGraphedAnswerIds(
      contract,
      matches.length ? matches : contract.answers,
      sameSearch ? previous.ids : undefined
    )
    // The same array while the choice is the same, so the chart can skip work.
    return sameSearch && isEqual(previous.ids, ids) ? previous.ids : ids
  }, [contract, query])
  // Recorded in an effect, not while rendering, so a render that React runs
  // twice or throws away leaves nothing behind.
  useEffect(() => {
    previousDefaults.current = { query, ids: defaultAnswerIdsToGraph }
  }, [query, defaultAnswerIdsToGraph])
  const graphedAnswerIds = selectedAnswerIds.length ? selectedAnswerIds : defaultAnswerIdsToGraph

  // An answer already on the chart is highlighted at once. One that isn't is
  // previewed only once the pointer rests on its row.
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onAnswerHover = useEvent((answer: Answer | undefined) => {
    clearTimeout(hoverTimer.current)
    if (!answer || graphedAnswerIds.includes(answer.id)) {
      hoverStore.set(answer?.id)
    } else {
      hoverTimer.current = setTimeout(() => hoverStore.set(answer.id), HOVER_PREVIEW_DELAY_MS)
    }
  })
  useEffect(() => () => clearTimeout(hoverTimer.current), [])

  const defaultSort = getDefaultSort(contract)
  const [sort, setSort] = usePersistentInMemoryState<MultiSort>(
    defaultSort,
    'answer-sort' + contract.id
  )
  const [showSetDefaultSort, setShowSetDefaultSort] = useState(false)
  useEffect(() => {
    if (
      ((contract.sort && sort !== contract.sort) || (!contract.sort && sort !== defaultSort)) &&
      currentUserId &&
      (isAdminOrMod(currentUser) || contract.creatorId === currentUserId)
    )
      setShowSetDefaultSort(true)
  }, [sort, contract.sort])

  const {
    pointerMode,
    setPointerMode,
    hoveredAnnotation,
    setHoveredAnnotation,
    chartAnnotations,
    enableAdd,
    addIsModAction,
  } = useAnnotateChartTools(contract, props.chartAnnotations)
  const {
    chartPositions,
    setHoveredChartPosition,
    hoveredChartPosition,
    displayUser,
    setDisplayUser,
  } = useChartPositions(contract, graphUser, setGraphUser)
  const contractPositionAnswerIds = chartPositions.map((cp) => cp.answerId)
  useEffect(() => {
    setSelectedAnswerIds(filterDefined(contractPositionAnswerIds))
  }, [JSON.stringify(contractPositionAnswerIds)])

  // The same function from render to render, so the answer list can skip
  // renders that change nothing it shows.
  const onAnswerClick = useEvent((answer: Answer) => {
    setSelectedAnswerIds((answers) =>
      answers.includes(answer.id) ? answers.filter((a) => a !== answer.id) : [...answers, answer.id]
    )
  })
  const { points, loading } = useMultiChoiceDataZoomFetcher({
    contract,
    viewXScale: zoomParams?.viewXScale,
    points: props.points,
    createdTime: contract.createdTime,
    serverLastBetTime: props.serverLastBetTime,
    serverPointAnswerIds: props.serverPointAnswerIds,
    latestPageBetTime: props.latestPageBetTime,
    hasLiveContract: props.hasLiveContract,
    isShown: true,
    isZoomed: currentTimePeriod !== 'allTime',
    graphedAnswerIds,
    previewStore: hoverStore,
  })
  // TODO(Stage 4 merge): Part G's market chart replaces this.
  const chart = (
    <>
      <HistoryHeading {...props} multi />
      <Row className="relative mb-2 flex-wrap items-center justify-end gap-1">
        {loading && <LoadingIndicator spinnerColor="border-ink-400" size="sm" />}
        <UserPositionSearchButton
          userHasBet={props.userHasBet}
          currentUser={currentUser}
          displayUser={displayUser}
          contract={contract}
          setDisplayUser={setDisplayUser}
        />
        {enableAdd && (
          <EditChartAnnotationsButton
            pointerMode={pointerMode}
            setPointerMode={setPointerMode}
            modAction={addIsModAction}
          />
        )}
        <TimeRangePicker
          currentTimePeriod={currentTimePeriod}
          setCurrentTimePeriod={setTimePeriod}
          maxRange={maxRange}
          color="indigo"
          availableOnly
        />
      </Row>
      {isMultiCpmm(contract) && (
        <ChoiceChart
          hoverStore={hoverStore}
          contract={contract}
          points={points}
          graphedAnswerIds={graphedAnswerIds}
          selectedAnswerIds={selectedAnswerIds}
          showZoomer={showZoomer}
          zoomParams={zoomParams}
          pointerMode={pointerMode}
          setHoveredAnnotation={setHoveredAnnotation}
          hoveredAnnotation={hoveredAnnotation}
          chartAnnotations={chartAnnotations}
          chartPositions={chartPositions}
          hoveredChartPosition={hoveredChartPosition}
          setHoveredChartPosition={setHoveredChartPosition}
          zoomY={zoomY}
        />
      )}
      {chartAnnotations?.length ? (
        <ChartAnnotations
          annotations={chartAnnotations}
          hoveredAnnotation={hoveredAnnotation}
          setHoveredAnnotation={setHoveredAnnotation}
        />
      ) : null}
      {chartPositions?.length > 0 && selectedAnswerIds.length > 0 ? (
        <ChartPositionsCarousel
          positions={chartPositions.filter(
            (cp) => cp.answerId && selectedAnswerIds.includes(cp.answerId)
          )}
          hoveredPosition={hoveredChartPosition}
          setHoveredPosition={setHoveredChartPosition}
          answers={contract.answers}
        />
      ) : null}
    </>
  )
  const results = contract.isResolved ? props.renderResults?.(chart) : undefined
  return (
    <>
      {!shouldAnswersSumToOne && isMultiCpmm(contract) && showUnresolver ? (
        <IndependentAnswersUnresolvePanel
          contract={contract}
          onClose={() => setShowUnresolver(false)}
          show={showUnresolver}
        />
      ) : !shouldAnswersSumToOne && isMultiCpmm(contract) ? (
        <IndependentAnswersResolvePanel
          contract={contract}
          onClose={() => setShowResolver(false)}
          show={showResolver}
        />
      ) : showResolver ? (
        <GradientContainer>
          <AnswersResolvePanel
            contract={contract as CPMMMultiContract}
            onClose={() => setShowResolver(false)}
          />
        </GradientContainer>
      ) : null}
      {results}
      {!showResolver && !showUnresolver && (
        <>
          {resolutionRating}
          <AnswersPanel
            selectedAnswerIds={selectedAnswerIds}
            contract={contract}
            onAnswerCommentClick={onAnswerCommentClick}
            onAnswerHover={onAnswerHover}
            onAnswerClick={onAnswerClick}
            sort={sort}
            setSort={setSort}
            query={query}
            setQuery={setQuery}
            showSetDefaultSort={showSetDefaultSort}
          />
        </>
      )}
      <PositionSlot>{props.positionCard}</PositionSlot>
      {!results && (
        <>
          {contract.resolution === 'CANCEL' ? (
            <div className="flex items-end gap-2 text-2xl sm:text-3xl">
              <span className="text-base">Resolved</span>
              <CancelLabel />
            </div>
          ) : null}
          {chart}
        </>
      )}
    </>
  )
}
// The chart of a multiple choice market, in a component of its own so that it
// alone re-renders as the pointer moves over the answer list.
const ChoiceChart = (
  props: Omit<
    Parameters<typeof ChoiceContractChart>[0],
    | 'width'
    | 'height'
    | 'multiPoints'
    | 'highlightAnswerId'
    | 'selectedAnswerIds'
    | 'chartPositions'
  > & {
    hoverStore: ValueStore<string | undefined>
    points: MultiPoints
    // The answers to draw, and the ones the user picked (none: the defaults).
    graphedAnswerIds: string[]
    selectedAnswerIds: string[]
    chartPositions: ChartPosition[]
  }
) => {
  const {
    hoverStore,
    points,
    graphedAnswerIds,
    selectedAnswerIds,
    chartPositions,
    showZoomer,
    ...chartProps
  } = props
  const hoverAnswerId = useValueStore(hoverStore)
  const shownPositions = useMemo(
    () =>
      chartPositions?.filter((cp) =>
        hoverAnswerId
          ? cp.answerId === hoverAnswerId
          : selectedAnswerIds.length === 0 ||
            (cp.answerId && selectedAnswerIds.includes(cp.answerId))
      ),
    [chartPositions, hoverAnswerId, selectedAnswerIds]
  )

  const shownIds =
    hoverAnswerId && !graphedAnswerIds.includes(hoverAnswerId)
      ? [...graphedAnswerIds, hoverAnswerId]
      : graphedAnswerIds

  return (
    <figure className="min-w-0">
      <figcaption className="text-ink-700 mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span className="sr-only">Recorded probabilities by answer</span>
        {shownIds.map((id) => {
          const answer = chartProps.contract.answers.find((a) => a.id === id)
          if (!answer) return null
          const line = points[id]
          const first = line?.[0]
          const last = line?.at(-1)
          return (
            <span key={id} className="inline-flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: getAnswerColor(answer) }}
              />
              <span className="max-w-40 truncate font-semibold" title={answer.text}>
                {answer.text}
              </span>
              {first && last && (
                <span className="whitespace-nowrap tabular-nums">
                  {first !== last && (
                    <>
                      {formatPercent(first.y)} <span aria-hidden>→</span>
                      <span className="sr-only">to</span>{' '}
                    </>
                  )}
                  {formatPercent(last.y)}
                </span>
              )}
            </span>
          )
        })}
      </figcaption>
      <SizedContainer
        className={clsx(
          // mt-2 keeps the top axis label clear of the controls above.
          'mt-2 h-[200px] w-full pb-4 pr-10 sm:h-[260px]',
          showZoomer && 'mb-12'
        )}
      >
        {(w, h) => (
          <ChoiceContractChart
            {...chartProps}
            showZoomer={showZoomer}
            width={w}
            height={h}
            multiPoints={points}
            highlightAnswerId={hoverAnswerId}
            selectedAnswerIds={graphedAnswerIds}
            chartPositions={shownPositions}
          />
        )}
      </SizedContainer>
    </figure>
  )
}

const NumberOverview = (props: {
  points: MultiPoints
  contract: CPMMNumericContract
  showResolver: boolean
  resolutionRating?: ReactNode
  setShowResolver: (show: boolean) => void
  onAnswerCommentClick: (answer: Answer) => void
  chartAnnotations: ChartAnnotation[]
}) => {
  const { points, contract, showResolver, resolutionRating, setShowResolver } = props
  const { min, max } = contract
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract)
  const [distributionChoice, setShowDistribution] = useState<boolean>()
  const showDistribution =
    distributionChoice ?? !Object.values(points).some((line) => line.length > 1)
  const {
    pointerMode,
    setPointerMode,
    hoveredAnnotation,
    setHoveredAnnotation,
    chartAnnotations,
    enableAdd,
    addIsModAction,
  } = useAnnotateChartTools(contract, props.chartAnnotations)

  return (
    <>
      <Row className="flex-wrap justify-between gap-2">
        <NumberResolutionOrExpectation contract={contract} />
        {resolutionRating}
        <Row className="min-w-0 flex-wrap items-center gap-1">
          {enableAdd && !showDistribution && (
            <EditChartAnnotationsButton
              pointerMode={pointerMode}
              setPointerMode={setPointerMode}
              modAction={addIsModAction}
            />
          )}
          <button
            type="button"
            aria-label="Show distribution"
            aria-pressed={showDistribution}
            className="text-ink-600 hover:text-ink-800 border-ink-300 flex min-h-11 min-w-11 items-center justify-center rounded-lg border"
            onClick={() => setShowDistribution(true)}
          >
            <div className={clsx('rounded-md px-1 py-1.5', showDistribution && 'bg-primary-100')}>
              <ChartBarIcon className={clsx('h-4 w-4', showDistribution && 'text-ink-800')} />
            </div>
          </button>
          <TimeRangePicker
            availableOnly
            currentTimePeriod={showDistribution ? 'custom' : currentTimePeriod}
            setCurrentTimePeriod={(period) => {
              setShowDistribution(false)
              setTimePeriod(period)
            }}
            maxRange={maxRange}
            color="indigo"
          />
        </Row>
      </Row>
      {!!Object.keys(points).length && isMultiCpmm(contract) && (
        <SizedContainer
          className={clsx('h-[200px] w-full pb-4 pr-10 sm:h-[260px]', !showDistribution && 'mb-12')}
        >
          {(w, h) => (
            <>
              <div className={clsx(!showDistribution ? 'hidden' : 'block')}>
                <NumberDistributionChart
                  newColor={NEW_GRAPH_COLOR}
                  contract={contract}
                  width={w}
                  height={h}
                  range={[min, max]}
                />
              </div>
              {/*// The chart component must be instantiated for useZoom to work*/}
              <div className={clsx(showDistribution ? 'hidden' : 'block')}>
                <NumberContractChart
                  width={w}
                  height={h}
                  multiPoints={points}
                  zoomParams={zoomParams}
                  contract={contract}
                  showZoomer={true}
                  zoomY
                />
              </div>
            </>
          )}
        </SizedContainer>
      )}
      {chartAnnotations?.length ? (
        <ChartAnnotations
          annotations={chartAnnotations}
          hoveredAnnotation={hoveredAnnotation}
          setHoveredAnnotation={setHoveredAnnotation}
        />
      ) : null}
      {showResolver ? (
        <GradientContainer>
          <AnswersResolvePanel contract={contract} onClose={() => setShowResolver(false)} />
        </GradientContainer>
      ) : (
        <>
          {resolutionRating}
          {tradingAllowed(contract) && <NumericBetPanel contract={contract} />}
        </>
      )}
    </>
  )
}

const MultiNumericOverview = (props: {
  points: MultiPoints
  contract: MultiNumericContract
  showResolver: boolean
  showUnresolver: boolean
  resolutionRating?: ReactNode
  setShowResolver: (show: boolean) => void
  setShowUnresolver: (show: boolean) => void
  onAnswerCommentClick: (answer: Answer) => void
}) => {
  const {
    points,
    contract,
    showResolver,
    showUnresolver,
    resolutionRating,
    setShowResolver,
    setShowUnresolver,
    onAnswerCommentClick,
  } = props

  const [showZoomer, setShowZoomer] = useState(false)
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract, () =>
    setShowZoomer(true)
  )

  return (
    <>
      <Row className="relative flex-wrap justify-between gap-2">
        <MultiNumericResolutionOrExpectation contract={contract} />
        <Row className="relative min-w-0 gap-1">
          <TimeRangePicker
            availableOnly
            currentTimePeriod={currentTimePeriod}
            setCurrentTimePeriod={setTimePeriod}
            maxRange={maxRange}
            color="indigo"
          />
        </Row>
      </Row>
      <SizedContainer
        className={clsx('h-[200px] w-full pb-4 pr-10 sm:h-[260px]', showZoomer && 'mb-12')}
      >
        {(w, h) => (
          <MultiNumericContractChart
            width={w}
            height={h}
            multiPoints={points}
            zoomParams={zoomParams}
            contract={contract}
            showZoomer={showZoomer}
            zoomY
          />
        )}
      </SizedContainer>
      {!contract.shouldAnswersSumToOne && showUnresolver ? (
        <IndependentAnswersUnresolvePanel
          contract={contract}
          onClose={() => setShowUnresolver(false)}
          show={showUnresolver}
        />
      ) : !contract.shouldAnswersSumToOne ? (
        <IndependentAnswersResolvePanel
          show={showResolver}
          contract={contract}
          onClose={() => setShowResolver(false)}
        />
      ) : showResolver ? (
        <GradientContainer>
          <AnswersResolvePanel contract={contract} onClose={() => setShowResolver(false)} />
        </GradientContainer>
      ) : null}
      {!showResolver && !showUnresolver && (
        <>
          {resolutionRating}
          <AnswersPanel
            hideSearch
            selectedAnswerIds={[]}
            contract={contract}
            onAnswerCommentClick={onAnswerCommentClick}
            sort={getDefaultSort(contract)}
            setSort={() => {}}
            query={''}
            setQuery={() => {}}
          />
        </>
      )}
    </>
  )
}
const MultiDateOverview = (props: {
  points: MultiPoints
  contract: MultiDateContract
  showResolver: boolean
  showUnresolver: boolean
  resolutionRating?: ReactNode
  setShowResolver: (show: boolean) => void
  setShowUnresolver: (show: boolean) => void
  onAnswerCommentClick: (answer: Answer) => void
}) => {
  const {
    points,
    contract,
    showResolver,
    showUnresolver,
    resolutionRating,
    setShowResolver,
    setShowUnresolver,
    onAnswerCommentClick,
  } = props

  const [showZoomer, setShowZoomer] = useState(false)
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract, () =>
    setShowZoomer(true)
  )

  return (
    <>
      <Row className="relative flex-wrap justify-between gap-2">
        <MultiDateResolutionOrExpectation contract={contract} />
        <Row className="relative min-w-0 gap-1">
          <TimeRangePicker
            availableOnly
            currentTimePeriod={currentTimePeriod}
            setCurrentTimePeriod={setTimePeriod}
            maxRange={maxRange}
            color="indigo"
          />
        </Row>
      </Row>
      <SizedContainer
        className={clsx('h-[200px] w-full pb-4 pr-10 sm:h-[260px]', showZoomer && 'mb-12')}
      >
        {(w, h) => (
          <MultiDateContractChart
            width={w}
            height={h}
            multiPoints={points}
            zoomParams={zoomParams}
            contract={contract}
            showZoomer={showZoomer}
            zoomY
          />
        )}
      </SizedContainer>
      {!contract.shouldAnswersSumToOne && showUnresolver ? (
        <IndependentAnswersUnresolvePanel
          contract={contract}
          onClose={() => setShowUnresolver(false)}
          show={showUnresolver}
        />
      ) : !contract.shouldAnswersSumToOne ? (
        <IndependentAnswersResolvePanel
          show={showResolver}
          contract={contract}
          onClose={() => setShowResolver(false)}
        />
      ) : showResolver ? (
        <GradientContainer>
          <AnswersResolvePanel contract={contract} onClose={() => setShowResolver(false)} />
        </GradientContainer>
      ) : null}
      {!showResolver && !showUnresolver && (
        <>
          {resolutionRating}
          <AnswersPanel
            hideSearch
            selectedAnswerIds={[]}
            contract={contract}
            onAnswerCommentClick={onAnswerCommentClick}
            sort={getDefaultSort(contract)}
            setSort={() => {}}
            query={''}
            setQuery={() => {}}
          />
        </>
      )}
    </>
  )
}

const BinaryChoiceOverview = (
  props: HistoryControls & {
    points: MultiPoints
    contract: CPMMMultiContract
    showResolver: boolean
    resolutionRating?: ReactNode
    setShowResolver: (show: boolean) => void
    chartAnnotations: ChartAnnotation[]
    zoomY?: boolean
  }
) => {
  const { points, contract, showResolver, resolutionRating, setShowResolver, zoomY } = props

  const [showZoomer, setShowZoomer] = useState(false)
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract, () =>
    setShowZoomer(true)
  )

  const {
    pointerMode,
    setPointerMode,
    hoveredAnnotation,
    setHoveredAnnotation,
    chartAnnotations,
    enableAdd,
    addIsModAction,
  } = useAnnotateChartTools(contract, props.chartAnnotations)

  const mainAnswer = getMainBinaryMCAnswer(contract)!
  const betPoints = mainAnswer ? props.points[mainAnswer.id] : []
  // TODO(Stage 4 merge): Part G's market chart replaces this.
  const chart = (
    <>
      <HistoryHeading {...props} />
      {!props.showChartTools ? (
        <ProbabilityHistory
          name={mainAnswer.text}
          points={betPoints ?? []}
          totalBets={props.totalBets}
          isResolved={contract.isResolved}
        />
      ) : (
        <>
          <Row className="mb-2 flex-wrap items-center justify-end gap-1">
            {enableAdd && (
              <EditChartAnnotationsButton
                pointerMode={pointerMode}
                setPointerMode={setPointerMode}
                modAction={addIsModAction}
              />
            )}
            <TimeRangePicker
              currentTimePeriod={currentTimePeriod}
              setCurrentTimePeriod={setTimePeriod}
              maxRange={maxRange}
              color="indigo"
              availableOnly
            />
          </Row>
          {!!Object.keys(points).length && isMultiCpmm(contract) && (
            <SizedContainer
              className={clsx('h-[200px] w-full pb-4 pr-10 sm:h-[260px]', showZoomer && 'mb-12')}
            >
              {(w, h) => (
                <MultiBinaryChart
                  showZoomer={showZoomer}
                  zoomParams={zoomParams}
                  width={w}
                  height={h}
                  betPoints={betPoints}
                  contract={contract}
                  zoomY={zoomY}
                />
              )}
            </SizedContainer>
          )}
          {chartAnnotations?.length ? (
            <ChartAnnotations
              annotations={chartAnnotations}
              hoveredAnnotation={hoveredAnnotation}
              setHoveredAnnotation={setHoveredAnnotation}
            />
          ) : null}
        </>
      )}
    </>
  )
  const results = contract.isResolved ? props.renderResults?.(chart) : undefined
  return (
    <>
      {results}
      {showResolver ? (
        <GradientContainer>
          <AnswersResolvePanel contract={contract} onClose={() => setShowResolver(false)} />
        </GradientContainer>
      ) : (
        <>
          {resolutionRating}
          <BinaryMultiAnswersPanel contract={contract} />
        </>
      )}
      <PositionSlot>{props.positionCard}</PositionSlot>
      {!results && (
        <>
          {contract.resolution === 'CANCEL' ? (
            <div className="flex items-end gap-2 text-2xl sm:text-3xl">
              <span className="text-base">Resolved</span>
              <CancelLabel />
            </div>
          ) : null}
          {chart}
        </>
      )}
    </>
  )
}

const PseudoNumericOverview = (props: {
  contract: PseudoNumericContract
  betPoints: HistoryPoint<Partial<Bet>>[]
  resolutionRating?: ReactNode
}) => {
  const { contract, betPoints, resolutionRating } = props
  const [showZoomer, setShowZoomer] = useState(false)
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract, () =>
    setShowZoomer(true)
  )
  const user = useUser()

  return (
    <>
      <Row className="flex-wrap items-end justify-between gap-4">
        <Col>
          <PseudoNumericResolutionOrExpectation contract={contract} />
          {resolutionRating}
        </Col>
        <TimeRangePicker
          availableOnly
          currentTimePeriod={currentTimePeriod}
          setCurrentTimePeriod={setTimePeriod}
          maxRange={maxRange}
          color="indigo"
        />
      </Row>
      <SizedContainer className="mb-8 h-[200px] w-full pb-4 pr-10 sm:h-[260px]">
        {(w, h) => (
          <PseudoNumericContractChart
            width={w}
            height={h}
            betPoints={betPoints}
            zoomParams={zoomParams}
            contract={contract}
            showZoomer={showZoomer}
            zoomY
          />
        )}
      </SizedContainer>

      {user && tradingAllowed(contract) && <BinaryBetPanel contract={contract} />}
    </>
  )
}

const StonkOverview = (props: {
  contract: StonkContract
  betPoints: HistoryPoint<Partial<Bet>>[]
}) => {
  const { contract, betPoints } = props
  const [showZoomer, setShowZoomer] = useState(false)
  const { currentTimePeriod, setTimePeriod, maxRange, zoomParams } = useTimePicker(contract, () =>
    setShowZoomer(true)
  )
  const user = useUser()

  return (
    <>
      <Row className="flex-wrap items-end justify-between gap-4">
        <StonkPrice contract={contract} />
        <TimeRangePicker
          availableOnly
          currentTimePeriod={currentTimePeriod}
          setCurrentTimePeriod={setTimePeriod}
          maxRange={maxRange}
          color="green"
        />
      </Row>
      <SizedContainer className="h-[200px] w-full pb-4 pr-10 sm:h-[260px]">
        {(w, h) => (
          <StonkContractChart
            width={w}
            height={h}
            betPoints={betPoints}
            zoomParams={zoomParams}
            showZoomer={showZoomer}
            contract={contract}
          />
        )}
      </SizedContainer>

      {user && tradingAllowed(contract) && <BinaryBetPanel contract={contract} />}
    </>
  )
}

function BinaryBetPanel(props: { contract: BinaryOrPseudoNumericContract }) {
  const { contract } = props

  return (
    <Col className="mt-2 w-full">
      <BuyPanel inModal={false} contract={contract} className="bg-canvas-50" />
      {/* Sits right under "Trade placed", where the user just clicked. */}
      <NextMarketPrompt contract={contract} placement="panel" className="mt-2" />
    </Col>
  )
}

const BountyPanel = (props: { contract: BountiedQuestionContract }) => {
  const { contract } = props
  const { isAutoBounty } = contract
  if (!isAutoBounty) return null

  const payoutPerHour = getAutoBountyPayoutPerHour(contract)

  return (
    <Col className="border-ink-200 self-start rounded-sm border px-3 py-2">
      <div className="text-ink-700 text-sm">Auto-award enabled</div>
      <Row className="items-baseline gap-1">
        <div className="font-semibold text-teal-700">{formatMoney(payoutPerHour)} per hour</div>
        <div className="text-ink-700 text-sm">paid in proportion to comment likes</div>
      </Row>
    </Col>
  )
}

const useTimePicker = (contract: Contract, onRescale?: () => void) => {
  const [currentTimePeriod, setCurrentTimePeriod] = useState<Period | 'custom'>('allTime')

  const start = contract.createdTime
  const endRange = getEndDate(contract)
  const end = endRange ?? Date.now()
  const maxRange = end - start

  const zoomParams = useZoom((scale) => {
    onRescale?.()
    if (scale) {
      setCurrentTimePeriod('custom')
    } else {
      setCurrentTimePeriod('allTime')
    }
  })

  const setTimePeriod = (period: Period) => {
    if (period === 'allTime') {
      zoomParams.rescale(null)
    } else {
      const time = periodDurations[period]
      const start = end - time
      zoomParams.rescaleBetween(start, end)
    }

    setCurrentTimePeriod(period)
  }

  return {
    currentTimePeriod,
    setTimePeriod,
    maxRange,
    zoomParams,
  }
}
