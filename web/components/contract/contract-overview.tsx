import clsx from 'clsx'
import dynamic from 'next/dynamic'
import { ReactNode, memo, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'

import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { Answer, MultiSort, getDefaultSort } from 'common/answer'
import { DisplayUser } from 'common/api/user-types'
import { Bet } from 'common/bet'
import { getAutoBountyPayoutPerHour } from 'common/bounty'
import { getDisplayProbability } from 'common/calculate'
import { HistoryPoint, MultiPoints } from 'common/chart'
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
  isBinaryMulti,
  isMultiCpmm,
  tradingAllowed,
} from 'common/contract'
import { getDefaultGraphedAnswerIds } from 'common/multi-chart'
import { Period, periodDurations } from 'common/period'
import { NEW_GRAPH_COLOR } from 'common/src/number'
import { type ChartAnnotation } from 'common/chart-annotation'
import { formatMoney, formatPercent } from 'common/util/format'
import { searchInAny } from 'common/util/search-text'
import { isEqual } from 'lodash'
import { ChartBarIcon } from '@heroicons/react/24/outline'
import {
  BinaryMultiAnswersPanel,
  versusOutcome,
} from 'web/components/answers/binary-multi-answers-panel'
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

import { useUser } from 'web/hooks/use-user'
import { getAnswerColor } from 'web/components/charts/contract/answer-colors'
import { createValueStore } from 'web/hooks/use-value-store'
import { AnswersPanel } from '../answers/answers-panel'
import { NextMarketPrompt } from '../bet/next-market-prompt'

import { ChartAnnotations, EditChartAnnotationsButton } from '../charts/chart-annotations'
import { getEndDate, useZoom } from '../charts/chart-zoom'
import { BinaryMarketChart, ChoiceMarketChart } from '../charts/contract/market-chart'
import { InfoTip } from '../widgets/info-tip'
import { TimeRangePicker } from '../charts/time-range-picker'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { CancelLabel } from '../outcome-label'
import { PollPanel } from '../poll/poll-panel'
import { AlertBox } from '../widgets/alert-box'
import { GradientContainer } from '../widgets/gradient-container'
import { ChanceRoll } from '../motion/chance-roll'
import {
  LazyBetDialog,
  LazyMultiBetDialog,
  preloadBetDialog,
  preloadBetDialogProps,
} from '../bet/lazy-bet-dialog'
import { StickyBetBar } from './sticky-bet-bar'
import { isAdminOrMod } from 'common/user'

// The other kinds of market draw their charts with d3, which comes in its own
// chunk once one of them is shown rather than with every market page.
// Only some markets show these, or only once asked: a number market's bet
// panel, the inline bet panel of a stonk or pseudo-numeric market, and the
// resolve panels. Each loads with the market that shows it.
const NumericBetPanel = dynamic(() =>
  import('web/components/answers/numeric-bet-panel').then((m) => m.NumericBetPanel)
)
const NumberDistributionChart = dynamic(() =>
  import('web/components/answers/numeric-bet-panel').then((m) => m.NumberDistributionChart)
)
const BuyPanel = dynamic(() => import('../bet/bet-panel').then((m) => m.BuyPanel))
const AnswersResolvePanel = dynamic(() =>
  import('../answers/answer-resolve-panel').then((m) => m.AnswersResolvePanel)
)
const IndependentAnswersResolvePanel = dynamic(() =>
  import('../answers/answer-resolve-panel').then((m) => m.IndependentAnswersResolvePanel)
)
const IndependentAnswersUnresolvePanel = dynamic(() =>
  import('../answers/answer-resolve-panel').then((m) => m.IndependentAnswersUnresolvePanel)
)
const NumberContractChart = dynamic(
  () => import('../charts/contract/number').then((m) => m.NumberContractChart),
  { ssr: false }
)
const MultiDateContractChart = dynamic(
  () => import('../charts/contract/multi-date').then((m) => m.MultiDateContractChart),
  { ssr: false }
)
const MultiNumericContractChart = dynamic(
  () => import('../charts/contract/multi-numeric').then((m) => m.MultiNumericContractChart),
  { ssr: false }
)
const PseudoNumericContractChart = dynamic(
  () => import('../charts/contract/pseudo-numeric').then((m) => m.PseudoNumericContractChart),
  { ssr: false }
)
const StonkContractChart = dynamic(
  () => import('../charts/contract/stonk').then((m) => m.StonkContractChart),
  { ssr: false }
)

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
    userHasBet: boolean
    graphUser?: DisplayUser
    setGraphUser?: (user: DisplayUser | undefined) => void
    // The Member's Position card. A yes/no or multiple-choice market places
    // it after its bet buttons on phones and under its chart on wider screens.
    positionCard?: ReactNode
    // A resolved yes/no or multiple-choice market's results card, around the
    // chart it is given, in place of its bet buttons.
    renderResults?: (chart: ReactNode) => ReactNode
    // How the market resolves: straight after the bet buttons, answers or
    // panel (or the resolve panel, when it is open), before the position.
    rules?: ReactNode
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
      graphUser,
      setGraphUser,
      positionCard,
      renderResults,
    } = props

    const history = {
      totalBets: props.totalBets,
      userHasBet: props.userHasBet,
      positionCard,
      renderResults,
      rules: props.rules,
      hideBetBar: showResolver || showUnresolver,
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
            {props.rules}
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
              points={betPoints as MultiPoints}
              serverLastBetTime={props.serverLastBetTime}
              serverPointAnswerIds={props.serverPointAnswerIds ?? NO_ANSWER_IDS}
              latestPageBetTime={props.latestPageBetTime}
              hasLiveContract={props.hasLiveContract ?? true}
              showResolver={showResolver}
              setShowResolver={setShowResolver}
              resolutionRating={resolutionRating}
              chartAnnotations={chartAnnotations}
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
            {props.rules}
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
            {props.rules}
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
            {props.rules}
            {positionCard}
          </>
        )
      case 'STONK':
        return (
          <>
            <StonkOverview contract={contract} betPoints={betPoints as any} />
            {props.rules}
            {positionCard}
          </>
        )
      case 'BOUNTIED_QUESTION':
        return (
          <>
            <BountyPanel contract={contract} />
            {props.rules}
          </>
        )
      case 'POLL':
        return (
          <>
            <PollPanel contract={contract} />
            {props.rules}
          </>
        )
      default:
        return <AlertBox title="Invalid market" />
    }
  }
)

type HistoryControls = {
  totalBets: number
  userHasBet: boolean
  positionCard?: ReactNode
  renderResults?: (chart: ReactNode) => ReactNode
  rules?: ReactNode
  // A resolve panel is open: the sticky bet bar stays away.
  hideBetBar?: boolean
}

// The Position card's place: straight after the bet buttons on phones, and
// after the chart (the last of the overview) on wider screens.
function PositionSlot(props: { children: ReactNode }) {
  if (!props.children) return null
  return <div className="min-w-0 sm:order-last">{props.children}</div>
}

type BinaryOverviewProps = HistoryControls & {
  contract: BinaryContract
  betPoints: HistoryPoint<Partial<Bet>>[]
  resolutionRating?: ReactNode
  chartAnnotations: ChartAnnotation[]
  graphUser?: DisplayUser
  setGraphUser?: (user: DisplayUser | undefined) => void
}

function BinaryOverview(props: BinaryOverviewProps) {
  const { contract, resolutionRating, totalBets } = props
  const user = useUser()
  // The bet dialog's side, and where it was opened from.
  const [betting, setBetting] = useState<{ outcome: 'YES' | 'NO'; from: string }>()
  // The chance and bet buttons, which the sticky bar stands in for once they
  // scroll out of view.
  const [inline, setInline] = useState<HTMLElement | null>(null)
  const canBet =
    tradingAllowed(contract) &&
    !(contract.creatorBannedFromBetting && contract.creatorId === user?.id)
  const change = dayProbChange(contract)
  const chart = (
    <BinaryMarketChart
      contract={contract}
      points={props.betPoints}
      chartAnnotations={props.chartAnnotations}
      graphUser={props.graphUser}
      setGraphUser={props.setGraphUser}
      userHasBet={props.userHasBet}
      hasBets={props.totalBets > 0}
    />
  )
  if (contract.isResolved && props.renderResults)
    return (
      <>
        {props.renderResults(chart)}
        {resolutionRating}
        {props.rules}
      </>
    )
  const chance = formatPercent(getDisplayProbability(contract))
  return (
    <>
      <div ref={setInline} className="grid min-w-0 items-center gap-3 pt-1 sm:grid-cols-2 sm:gap-6">
        <div>
          {contract.isResolved ? (
            <BinaryResolutionOrChance contract={contract} />
          ) : (
            <Row className="flex-wrap items-center gap-x-3 gap-y-1">
              {/* The Chance on the Club's scoreboard. */}
              <span className="scoreboard h-[64px] px-4 sm:h-[72px]">
                <ChanceRoll
                  prob={getDisplayProbability(contract)}
                  className="relative z-10 text-[2.6rem] leading-none sm:text-5xl"
                />
              </span>
              <span className="text-ink-700 inline-flex items-center gap-1 text-lg font-semibold">
                {totalBets ? 'chance of Yes' : 'starting chance of Yes'}
                <InfoTip title="Chance">
                  The starting chance is the market’s opening estimate. Bets can move it up or down.
                  At 70%, the market estimates Yes would happen about 7 times out of 10.
                  <Link
                    href="/how-it-works#chance"
                    prefetch={false}
                    className="text-primary-700 mt-1 flex min-h-11 items-center font-semibold hover:underline"
                  >
                    Learn more<span className="sr-only"> about chances</span>
                  </Link>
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
              className="motion-press flex-1 rounded-xl bg-teal-700 px-3 py-3 text-lg font-semibold text-white hover:bg-teal-800 dark:text-teal-50"
              onClick={() => setBetting({ outcome: 'YES', from: 'bet panel' })}
              {...preloadBetDialogProps}
            >
              Bet YES
            </button>
            <button
              type="button"
              aria-haspopup="dialog"
              className="motion-press flex-1 rounded-xl bg-scarlet-700 px-3 py-3 text-lg font-semibold text-white hover:bg-scarlet-800 dark:text-scarlet-50"
              onClick={() => setBetting({ outcome: 'NO', from: 'bet panel' })}
              {...preloadBetDialogProps}
            >
              Bet NO
            </button>
            {betting && (
              <LazyBetDialog
                contract={contract}
                initialOutcome={betting.outcome}
                trackingLocation={betting.from}
                open
                setOpen={(open) => {
                  if (!open) setBetting(undefined)
                }}
              />
            )}
          </Row>
        )}
      </div>
      <StickyBetBar
        watched={inline}
        enabled={canBet && !contract.isResolved && !props.hideBetBar}
        chance={
          <>
            <span className="text-primary-700 text-2xl font-bold tabular-nums">{chance}</span>{' '}
            <span className="text-ink-700">chance</span>
          </>
        }
        options={[
          {
            id: 'YES',
            name: 'Bet YES',
            label: 'Bet YES',
            className: 'bg-teal-700 text-white dark:text-teal-50',
            onClick: () => setBetting({ outcome: 'YES', from: 'sticky bet bar' }),
          },
          {
            id: 'NO',
            name: 'Bet NO',
            label: 'Bet NO',
            className: 'bg-scarlet-700 text-white dark:text-scarlet-50',
            onClick: () => setBetting({ outcome: 'NO', from: 'sticky bet bar' }),
          },
        ]}
      />
      <NextMarketPrompt contract={contract} placement="panel" />
      {props.rules}
      <PositionSlot>{props.positionCard}</PositionSlot>
      {chart}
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
    graphUser,
    setGraphUser,
  } = props

  const currentUser = useUser()
  const currentUserId = currentUser?.id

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

  // The same function from render to render, so the answer list can skip
  // renders that change nothing it shows.
  const onAnswerClick = useEvent((answer: Answer) => {
    setSelectedAnswerIds((answers) =>
      answers.includes(answer.id) ? answers.filter((a) => a !== answer.id) : [...answers, answer.id]
    )
  })
  const chart = (
    <ChoiceMarketChart
      contract={contract}
      points={props.points}
      serverLastBetTime={props.serverLastBetTime}
      serverPointAnswerIds={props.serverPointAnswerIds}
      latestPageBetTime={props.latestPageBetTime}
      hasLiveContract={props.hasLiveContract}
      graphedAnswerIds={graphedAnswerIds}
      selectedAnswerIds={selectedAnswerIds}
      hoverStore={hoverStore}
      onPositionAnswerIds={setSelectedAnswerIds}
      chartAnnotations={props.chartAnnotations}
      graphUser={graphUser}
      setGraphUser={setGraphUser}
      userHasBet={props.userHasBet}
      hasBets={props.totalBets > 0}
    />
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
      ) : showResolver && !shouldAnswersSumToOne && isMultiCpmm(contract) ? (
        <IndependentAnswersResolvePanel
          contract={contract}
          onClose={() => setShowResolver(false)}
        />
      ) : showResolver ? (
        <GradientContainer resolvePanel>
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
      {props.rules}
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
        <GradientContainer resolvePanel>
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
      ) : showResolver && !contract.shouldAnswersSumToOne ? (
        <IndependentAnswersResolvePanel
          contract={contract}
          onClose={() => setShowResolver(false)}
        />
      ) : showResolver ? (
        <GradientContainer resolvePanel>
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
      ) : showResolver && !contract.shouldAnswersSumToOne ? (
        <IndependentAnswersResolvePanel
          contract={contract}
          onClose={() => setShowResolver(false)}
        />
      ) : showResolver ? (
        <GradientContainer resolvePanel>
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
    // What the page knows of the points: see ChoiceOverview.
    serverLastBetTime: number | undefined
    serverPointAnswerIds: string[]
    latestPageBetTime: number | undefined
    hasLiveContract: boolean
    contract: CPMMMultiContract
    showResolver: boolean
    resolutionRating?: ReactNode
    setShowResolver: (show: boolean) => void
    chartAnnotations: ChartAnnotation[]
  }
) => {
  const { contract, showResolver, resolutionRating, setShowResolver } = props
  const user = useUser()
  // The bet dialog's side, and where it was opened from.
  const [betting, setBetting] = useState<{ outcome: 'YES' | 'NO'; from: string }>()
  // The answers, which the sticky bar stands in for once they scroll away.
  const [inline, setInline] = useState<HTMLElement | null>(null)
  const canBet =
    tradingAllowed(contract) &&
    !(contract.creatorBannedFromBetting && contract.creatorId === user?.id)
  // Both answers, each with its line.
  const graphedAnswerIds = useMemo(() => contract.answers.map((a) => a.id), [contract.answers])
  const chart = (
    <ChoiceMarketChart
      contract={contract}
      points={props.points}
      serverLastBetTime={props.serverLastBetTime}
      serverPointAnswerIds={props.serverPointAnswerIds}
      latestPageBetTime={props.latestPageBetTime}
      hasLiveContract={props.hasLiveContract}
      graphedAnswerIds={graphedAnswerIds}
      chartAnnotations={props.chartAnnotations}
      userHasBet={props.userHasBet}
      hasBets={props.totalBets > 0}
    />
  )
  const results = contract.isResolved ? props.renderResults?.(chart) : undefined
  return (
    <>
      {results}
      {showResolver ? (
        <GradientContainer resolvePanel>
          <AnswersResolvePanel contract={contract} onClose={() => setShowResolver(false)} />
        </GradientContainer>
      ) : (
        <div ref={setInline} className="flex flex-col gap-3">
          {resolutionRating}
          <BinaryMultiAnswersPanel
            contract={contract}
            onBet={(outcome) => setBetting({ outcome, from: 'answer rows' })}
            preloadBet={preloadBetDialog}
          />
        </div>
      )}
      {betting && (
        <LazyMultiBetDialog
          contract={contract}
          initialOutcome={betting.outcome}
          trackingLocation={betting.from}
          open
          setOpen={(open) => {
            if (!open) setBetting(undefined)
          }}
        />
      )}
      <StickyBetBar
        watched={inline}
        enabled={canBet && !contract.isResolved && !props.hideBetBar}
        chance={null}
        options={contract.answers.map((answer) => {
          const outcome = versusOutcome(contract, answer)
          const chance = formatPercent(answer.prob)
          return {
            id: answer.id,
            name: `Bet on ${answer.text}, ${chance}`,
            label: (
              <>
                <span
                  aria-hidden
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: getAnswerColor(answer) }}
                />
                <span className="min-w-0 truncate">{answer.text}</span>
                <span className="shrink-0 tabular-nums">{chance}</span>
              </>
            ),
            className: 'border-ink-300 text-ink-1000 border',
            onClick: () => setBetting({ outcome, from: 'sticky bet bar' }),
          }
        })}
      />
      {props.rules}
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
