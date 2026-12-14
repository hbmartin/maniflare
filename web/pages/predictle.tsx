import { useEffect, useState, useRef } from 'react'
import {
  DragDropContext,
  type DraggableProvidedDragHandleProps,
  type DropResult,
  Droppable,
  Draggable,
  useKeyboardSensor,
  useMouseSensor,
} from '@hello-pangea/dnd'
import clsx from 'clsx'
import Link from 'next/link'
import { ChevronUpIcon, ChevronDownIcon } from '@heroicons/react/solid'

import { instanceDateString, instanceTimezone } from 'common/instance-timezone'
import { movePuzzleCard } from 'web/lib/predictle'
import { InfoTip } from 'web/components/widgets/info-tip'
import { Page } from 'web/components/layout/page'
import { SEO } from 'web/components/SEO'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { contractPath } from 'common/contract'
import { instanceUrl } from 'common/instance-origin'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { track } from 'web/lib/service/analytics'
import { useImmediateTouchSensor } from 'web/hooks/use-immediate-touch-sensor'

// Only the dedicated handle captures a swipe. The rest of each card scrolls.
const DRAG_SENSORS = [useMouseSensor, useKeyboardSensor, useImmediateTouchSensor]

const GUESS_LIMIT = 4
const PUZZLE_PARAMS = {}

type Market = {
  id: string
  question: string
  slug: string
  creatorUsername: string
  prob: number
}

type GameState = {
  dateString: string
  markets: Market[]
  correctOrder: Record<string, number>
  attempts: { marketId: string; feedback: ('correct' | 'incorrect')[] }[]
  completed: boolean
  won: boolean
}

type Feedback = 'correct' | 'incorrect'

const emptyGame: GameState = {
  dateString: '',
  markets: [],
  correctOrder: {},
  attempts: [],
  completed: false,
  won: false,
}

function getFeedbackEmoji(feedback: Feedback): string {
  return feedback === 'correct' ? '✅' : '❌'
}

function PredictleGame(props: {
  markets: Market[]
  correctOrder: Record<string, number>
  dateString: string
  puzzleNumber: number
}) {
  const { markets: apiMarkets, correctOrder: apiCorrectOrder, dateString, puzzleNumber } = props

  const user = useUser()
  const savedResultRef = useRef(false)
  const [announcement, setAnnouncement] = useState('')
  const movedButton = useRef<HTMLButtonElement | null>(null)

  const [percentileData, setPercentileData] = useState<{
    percentile: number
    totalUsers: number
  } | null>(null)

  const [gameState, setGameState, localReady] = usePersistentLocalState<GameState>(
    emptyGame,
    'predictle-game-state'
  )

  // Track whether we've finished checking server (starts false, set true when done)
  const [serverResultLoaded, setServerResultLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [retry, setRetry] = useState(0)

  // Fetch server result for logged-in users to check if already completed
  useEffect(() => {
    // If no user (logged out), mark server check as done
    if (user === null) {
      setServerResultLoaded(true)
      return
    }
    // If user is undefined (still loading), wait
    if (user === undefined) return

    // User is logged in - fetch server result
    if (!localReady) return

    let cancelled = false
    api('get-predictle-result', { puzzleNumber })
      .then((response) => {
        if (cancelled) return
        if (response.hasResult && response.result) {
          // User already completed this puzzle on server - restore full game state
          const serverGameState = response.result.gameState

          // Reconstruct markets from orderedMarketIds
          const orderedMarketsFromServer = serverGameState.orderedMarketIds
            .map((id) => apiMarkets.find((m) => m.id === id))
            .filter((m): m is Market => m !== undefined)

          if (orderedMarketsFromServer.length === apiMarkets.length) {
            setGameState({
              dateString,
              markets: orderedMarketsFromServer,
              correctOrder: apiCorrectOrder,
              attempts: serverGameState.attempts,
              completed: true,
              won: response.result.won,
            })
            setOrderedMarkets(orderedMarketsFromServer)
            savedResultRef.current = true // Don't re-save
          }
        }
        setServerResultLoaded(true)
      })
      .catch(() => {
        // A new game could overwrite a completed one on another device.
        if (!cancelled) setLoadFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [user?.id, user === null, localReady, puzzleNumber, dateString, retry])

  const ready = localReady && serverResultLoaded

  // Use stored markets if they exist for today, otherwise use API markets
  const markets =
    gameState.dateString === dateString && gameState.markets?.length > 0
      ? gameState.markets
      : apiMarkets
  const correctOrder =
    gameState.dateString === dateString &&
    gameState.correctOrder &&
    Object.keys(gameState.correctOrder).length > 0
      ? gameState.correctOrder
      : apiCorrectOrder

  // Current order of markets (user-arranged)
  const [orderedMarkets, setOrderedMarkets] = useState<Market[]>(markets)

  // Initialize or reset game for new day, or migrate old data
  useEffect(() => {
    if (!ready) return

    const isNewDay = gameState.dateString !== dateString
    const hasFeedbackButNoMarkets = gameState.attempts?.length > 0 && !gameState.markets?.length

    if (isNewDay || hasFeedbackButNoMarkets) {
      // New day or old data format - reset with fresh markets from API
      setGameState({
        dateString,
        markets: apiMarkets,
        correctOrder: apiCorrectOrder,
        attempts: [],
        completed: false,
        won: false,
      })
      setOrderedMarkets(apiMarkets)
    }
  }, [
    ready,
    gameState.dateString,
    gameState.attempts,
    gameState.markets,
    dateString,
    apiMarkets,
    apiCorrectOrder,
  ])

  // Sync markets on load - use stored markets (keep user's order)
  useEffect(() => {
    if (ready && gameState.dateString === dateString && gameState.markets?.length > 0) {
      setOrderedMarkets(gameState.markets)
    }
  }, [ready, gameState.dateString, dateString, gameState.markets])

  // Track analytics when game is completed
  const trackedCompletionRef = useRef(false)
  useEffect(() => {
    // Reset trackedCompletionRef when it's a new day
    if (gameState.dateString !== dateString) {
      trackedCompletionRef.current = false
    }

    if (
      ready &&
      gameState.completed &&
      !trackedCompletionRef.current &&
      gameState.dateString === dateString
    ) {
      trackedCompletionRef.current = true
      const attemptCount = gameState.attempts[0]?.feedback.length || 0
      track('predictle completed', {
        puzzleNumber,
        attempts: attemptCount,
        won: gameState.won,
      })
    }
  }, [
    ready,
    gameState.completed,
    gameState.won,
    gameState.attempts,
    gameState.dateString,
    puzzleNumber,
    dateString,
  ])

  // Save result to server when game is completed (for logged-in users)
  useEffect(() => {
    // Reset savedResultRef for new day
    if (gameState.dateString !== dateString) {
      savedResultRef.current = false
    }

    if (
      ready &&
      user &&
      gameState.completed &&
      !savedResultRef.current &&
      gameState.dateString === dateString
    ) {
      savedResultRef.current = true

      api('save-predictle-result', {
        puzzleNumber,
        won: gameState.won,
        gameState: {
          orderedMarketIds: gameState.markets.map((m) => m.id),
          attempts: gameState.attempts,
        },
      }).catch((e) => {
        console.error('Failed to save predictle result:', e)
        savedResultRef.current = false // Allow retry on error
      })
    }
  }, [
    ready,
    user,
    gameState.completed,
    gameState.won,
    gameState.attempts,
    gameState.markets,
    gameState.dateString,
    puzzleNumber,
    dateString,
  ])

  // Fetch percentile when user wins
  useEffect(() => {
    if (!gameState.completed || !gameState.won) {
      setPercentileData(null)
      return
    }

    const attemptCount = gameState.attempts[0]?.feedback.length || 0
    if (attemptCount === 0) return

    let cancelled = false
    api('get-predictle-percentile', {
      puzzleNumber,
      attempts: attemptCount,
    })
      .then((data) => {
        if (!cancelled) setPercentileData(data)
      })
      .catch((e) => {
        console.error('Failed to fetch percentile:', e)
      })
    return () => {
      cancelled = true
    }
  }, [gameState.completed, gameState.won, gameState.attempts, puzzleNumber])

  // Check if a market is locked (correctly guessed)
  const isMarketLocked = (marketId: string): boolean => {
    const feedback = gameState.attempts.find((a) => a.marketId === marketId)?.feedback
    return feedback?.[feedback.length - 1] === 'correct'
  }

  const unlocked = orderedMarkets.flatMap((market, index) =>
    isMarketLocked(market.id) ? [] : [index]
  )

  const move = (from: number, to: number, button?: HTMLButtonElement) => {
    if (gameState.completed) return
    const next = movePuzzleCard(orderedMarkets, unlocked, from, to)
    if (next === orderedMarkets) return
    setOrderedMarkets(next)
    if (button) {
      movedButton.current = button
      setAnnouncement(
        'Moved ' + next[to].question + ' to position ' + (to + 1) + ' of ' + next.length + '.'
      )
    }
  }

  // A keyed card can move out from under the focused button. Restore the
  // same control, or the opposite one when it reached the top or bottom.
  useEffect(() => {
    const button = movedButton.current
    if (!button) return
    movedButton.current = null
    const target = button.disabled
      ? button.parentElement?.querySelector<HTMLButtonElement>('button:enabled')
      : button
    target?.focus({ preventScroll: true })
    target?.closest('[data-card]')?.scrollIntoView({ block: 'nearest' })
  }, [orderedMarkets])

  const handleDragEnd = (result: DropResult) => {
    if (!result.destination || !unlocked.length) return
    const to = result.destination.index
    const nearest = unlocked.reduce((best, index) =>
      Math.abs(index - to) < Math.abs(best - to) ? index : best
    )
    move(result.source.index, nearest)
  }

  const handleSubmit = () => {
    if (gameState.completed) return

    // Calculate feedback for each market
    const feedback: { marketId: string; feedback: Feedback[] }[] = orderedMarkets.map(
      (market, index) => {
        const currentPosition = index + 1
        const correctPosition = correctOrder[market.id]

        // Get previous attempts for this market
        const previousFeedback =
          gameState.attempts.find((a) => a.marketId === market.id)?.feedback || []

        const newFeedback: Feedback = currentPosition === correctPosition ? 'correct' : 'incorrect'

        return {
          marketId: market.id,
          feedback: [...previousFeedback, newFeedback],
        }
      }
    )

    // Check if all correct
    const allCorrect = feedback.every((f) => f.feedback[f.feedback.length - 1] === 'correct')

    // Check attempt count from the new feedback (not the old attempts array length)
    const newAttemptCount = feedback[0].feedback.length

    setAnnouncement(
      allCorrect
        ? 'All correct! Puzzle solved.'
        : newAttemptCount >= GUESS_LIMIT
          ? 'No guesses left. The final chances are now visible.'
          : 'Guess ' +
            newAttemptCount +
            ' submitted. ' +
            feedback.filter((item) => item.feedback.at(-1) === 'correct').length +
            ' correct.'
    )
    setGameState({
      dateString,
      markets: orderedMarkets, // Save user's current order
      correctOrder,
      attempts: feedback,
      completed: allCorrect || newAttemptCount >= GUESS_LIMIT,
      won: allCorrect,
    })
  }

  const getMarketFeedback = (marketId: string): Feedback[] => {
    return gameState.attempts.find((a) => a.marketId === marketId)?.feedback || []
  }

  const attemptNumber = gameState.attempts.length ? gameState.attempts[0].feedback.length : 0

  if (loadFailed) {
    return (
      <PuzzleNotice title="Couldn’t load your progress">
        <p>Try again to check for a saved game.</p>
        <button
          type="button"
          className="bg-primary-500 hover:bg-primary-solid-hover min-h-12 rounded-xl px-6 font-semibold text-white"
          onClick={() => {
            setLoadFailed(false)
            setRetry((attempt) => attempt + 1)
          }}
        >
          Retry
        </button>
      </PuzzleNotice>
    )
  }
  if (!ready) {
    return (
      <p role="status" className="text-ink-600 py-12 text-center">
        Checking your puzzle progress…
      </p>
    )
  }

  const correctCount = orderedMarkets.filter((m) => isMarketLocked(m.id)).length

  return (
    <Col className="w-full max-w-xl gap-6">
      {/* Header */}
      <Col className="items-center gap-2 text-center">
        <img src="/predictle-logo.png" alt="" className="h-14 w-14" />
        <h1 className="inline-block bg-gradient-to-r from-violet-600 via-fuchsia-500 to-pink-500 bg-clip-text text-4xl font-black tracking-tight text-transparent [-webkit-background-clip:text]">
          Predictle
        </h1>
        <div className="text-ink-700 max-w-sm text-sm">
          Sort these markets from <span className="font-semibold">highest</span> to{' '}
          <span className="font-semibold">lowest</span> chance of Yes.
          <InfoTip title="How to play Predictle">
            Drag the handles or use the arrows to move a question. Submit a guess to lock correct
            positions. The chances are fixed when the puzzle is created.
          </InfoTip>
        </div>

        {/* Progress dots */}
        {!gameState.completed && (
          <Row className="items-center gap-2">
            <span className="text-ink-700 text-sm font-semibold">
              Guess {attemptNumber + 1} of {GUESS_LIMIT}
            </span>
            {Array.from({ length: GUESS_LIMIT }, (_, index) => index + 1).map((i) => (
              <div
                key={i}
                className={clsx(
                  'h-3 w-3 rounded-full motion-safe:transition-all',
                  i <= attemptNumber
                    ? 'bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-md shadow-violet-200 dark:shadow-violet-500/50'
                    : 'bg-slate-300 dark:bg-slate-600'
                )}
              />
            ))}
          </Row>
        )}

        {/* Score indicator */}
        {attemptNumber > 0 && !gameState.completed && (
          <div className="rounded-full bg-emerald-100 px-4 py-1.5 text-sm font-medium text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400 dark:ring-1 dark:ring-emerald-500/30">
            ✓ {correctCount}/{orderedMarkets.length} correct
          </div>
        )}
      </Col>

      <span role="status" className="sr-only">
        {announcement}
      </span>
      {/* Game area */}
      <DragDropContext
        onDragEnd={handleDragEnd}
        enableDefaultSensors={false}
        sensors={DRAG_SENSORS}
      >
        <Droppable droppableId="markets">
          {(provided, snapshot) => (
            <div
              {...provided.droppableProps}
              ref={provided.innerRef}
              className={clsx(
                'rounded-2xl border-2 p-3 motion-safe:transition-all duration-200',
                snapshot.isDraggingOver
                  ? 'border-fuchsia-300 bg-fuchsia-50 shadow-lg shadow-fuchsia-100 dark:border-fuchsia-500/50 dark:bg-fuchsia-500/10 dark:shadow-fuchsia-500/20'
                  : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/50'
              )}
            >
              <Col className="gap-2">
                <Row className="items-center justify-center gap-1.5 py-1 text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  <svg
                    className="h-3.5 w-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2.5}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
                  </svg>
                  <span>Higher probability</span>
                </Row>
                {orderedMarkets.map((market, index) => (
                  <Draggable
                    key={market.id}
                    draggableId={market.id}
                    index={index}
                    isDragDisabled={gameState.completed || isMarketLocked(market.id)}
                  >
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.draggableProps}
                        data-card={market.id}
                      >
                        <MarketCard
                          market={market}
                          dragHandle={provided.dragHandleProps}
                          position={index + 1}
                          onMoveUp={
                            index > unlocked[0]
                              ? (button) =>
                                  move(index, unlocked[unlocked.indexOf(index) - 1], button)
                              : undefined
                          }
                          onMoveDown={
                            index < unlocked[unlocked.length - 1]
                              ? (button) =>
                                  move(index, unlocked[unlocked.indexOf(index) + 1], button)
                              : undefined
                          }
                          feedback={getMarketFeedback(market.id)}
                          isDragging={snapshot.isDragging}
                          showProb={gameState.completed}
                          gameOver={gameState.completed}
                          isLocked={isMarketLocked(market.id)}
                        />
                      </div>
                    )}
                  </Draggable>
                ))}
                {provided.placeholder}
                <Row className="items-center justify-center gap-1.5 py-1 text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  <svg
                    className="h-3.5 w-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2.5}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                  <span>Lower probability</span>
                </Row>
              </Col>
            </div>
          )}
        </Droppable>
      </DragDropContext>

      {/* Submit / Results */}
      {!gameState.completed ? (
        <button
          type="button"
          onClick={handleSubmit}
          disabled={attemptNumber >= GUESS_LIMIT}
          className={clsx(
            'relative w-full overflow-hidden rounded-xl py-4 text-lg font-bold text-white shadow-lg motion-safe:transition-all',
            attemptNumber >= GUESS_LIMIT
              ? 'cursor-not-allowed bg-gray-400 dark:bg-slate-600'
              : 'bg-gradient-to-r from-violet-600 via-fuchsia-500 to-pink-500 shadow-fuchsia-200 motion-safe:hover:scale-[1.02] hover:shadow-xl hover:shadow-fuchsia-200 motion-safe:active:scale-[0.98] dark:shadow-fuchsia-500/30 dark:hover:shadow-fuchsia-500/40'
          )}
        >
          <span className="relative z-10">Submit Guess</span>
        </button>
      ) : (
        <Col className="gap-3">
          <div
            className={clsx(
              'rounded-2xl p-6 text-center shadow-lg',
              gameState.won
                ? 'bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-emerald-200 dark:from-emerald-600 dark:to-teal-600 dark:shadow-emerald-500/30'
                : 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-amber-200 dark:from-amber-600 dark:to-orange-600 dark:shadow-amber-500/30'
            )}
          >
            <div className="mb-2 text-4xl">{gameState.won ? '🎉' : '😅'}</div>
            <div className="text-xl font-bold">
              {gameState.won
                ? attemptNumber === 1
                  ? 'Perfect!'
                  : `You got it in ${attemptNumber} tries!`
                : 'Better luck tomorrow!'}
            </div>
            {gameState.won && (
              <div className="mt-1 text-sm opacity-90">
                {percentileData && percentileData.totalUsers > 1
                  ? `You did better than ${percentileData.percentile}% of players today!`
                  : attemptNumber === 1
                    ? 'Aced it on the first try!'
                    : attemptNumber === 2 || attemptNumber === 3
                      ? 'Great job!'
                      : 'You made it!'}
              </div>
            )}
          </div>
          <ShareButton
            attempts={gameState.attempts}
            puzzleNumber={puzzleNumber}
            markets={orderedMarkets}
          />
        </Col>
      )}

      {/* Footer */}
      <p
        className="text-ink-600 text-center text-sm"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      >
        Predictle #{puzzleNumber} · Resets at midnight ({instanceTimezone().replaceAll('_', ' ')})
      </p>
    </Col>
  )
}

function MarketCard(props: {
  market: Market
  dragHandle: DraggableProvidedDragHandleProps | null
  position: number
  onMoveUp?: (button: HTMLButtonElement) => void
  onMoveDown?: (button: HTMLButtonElement) => void
  feedback: Feedback[]
  isDragging: boolean
  showProb: boolean
  gameOver: boolean
  isLocked: boolean
}) {
  const { market, feedback, isDragging, showProb, gameOver, isLocked } = props
  const lastFeedback = feedback[feedback.length - 1]
  const isCorrect = lastFeedback === 'correct'

  return (
    <div
      className={clsx(
        'group relative rounded-xl border-2 px-2 py-2 focus-within:ring-2 focus-within:ring-primary-500 motion-safe:transition-all duration-200',
        isDragging
          ? 'motion-safe:scale-105 border-fuchsia-400 bg-fuchsia-50 shadow-xl shadow-fuchsia-200 dark:border-fuchsia-500 dark:bg-fuchsia-500/20 dark:shadow-fuchsia-500/30'
          : isCorrect
            ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-500/50 dark:bg-emerald-500/10'
            : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-md dark:border-slate-600 dark:bg-slate-800 dark:hover:border-slate-500 dark:hover:bg-slate-700/80 dark:hover:shadow-none',
        isLocked && 'ring-2 ring-emerald-200 dark:ring-1 dark:ring-emerald-500/50'
      )}
    >
      <Row className="items-center gap-2">
        {/* Drag handle indicator */}
        {!gameOver && !isLocked && (
          <div
            {...props.dragHandle}
            aria-label={'Reorder ' + market.question + ', position ' + props.position}
            className="text-ink-600 hover:bg-ink-100 flex h-12 w-11 shrink-0 cursor-grab touch-none select-none flex-col items-center justify-center gap-0.5 rounded-lg active:cursor-grabbing"
          >
            <div className="flex gap-0.5">
              <div className="h-1 w-1 rounded-full bg-current" />
              <div className="h-1 w-1 rounded-full bg-current" />
            </div>
            <div className="flex gap-0.5">
              <div className="h-1 w-1 rounded-full bg-current" />
              <div className="h-1 w-1 rounded-full bg-current" />
            </div>
            <div className="flex gap-0.5">
              <div className="h-1 w-1 rounded-full bg-current" />
              <div className="h-1 w-1 rounded-full bg-current" />
            </div>
          </div>
        )}

        <Col className="min-w-0 flex-1 gap-1 [overflow-wrap:anywhere]">
          {gameOver ? (
            <Link
              href={contractPath({
                creatorUsername: market.creatorUsername,
                slug: market.slug,
              })}
              className={clsx(
                'text-sm font-semibold transition-colors',
                isCorrect
                  ? 'text-emerald-800 hover:text-emerald-600 dark:text-emerald-300 dark:hover:text-emerald-200'
                  : 'text-slate-800 hover:text-fuchsia-600 dark:text-slate-200 dark:hover:text-fuchsia-400'
              )}
              onClick={(e) => e.stopPropagation()}
            >
              {market.question}
            </Link>
          ) : (
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {market.question}
            </span>
          )}
          {feedback.length > 0 && (
            <span
              role="img"
              className="text-xs"
              aria-label={feedback.map((result, i) => 'Guess ' + (i + 1) + ' ' + result).join(', ')}
            >
              {feedback.map(getFeedbackEmoji).join(' ')}
            </span>
          )}
          {!gameOver && feedback.length > 0 && (
            <span className="text-ink-700 text-xs font-semibold">
              {isLocked ? 'Correct · Locked' : 'Try another position'}
            </span>
          )}
          {showProb && (
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={clsx(
                    'h-full rounded-full motion-safe:transition-all',
                    isCorrect
                      ? 'bg-gradient-to-r from-emerald-400 to-teal-400 dark:from-emerald-500 dark:to-teal-500'
                      : 'bg-gradient-to-r from-violet-400 to-fuchsia-400 dark:from-violet-500 dark:to-fuchsia-500'
                  )}
                  style={{ width: `${Math.round(market.prob * 100)}%` }}
                />
              </div>
              <span
                className={clsx(
                  'whitespace-nowrap text-xs font-bold',
                  isCorrect
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-fuchsia-600 dark:text-fuchsia-400'
                )}
              >
                {Math.round(market.prob * 100)}% chance
              </span>
            </div>
          )}
        </Col>

        <Col className="shrink-0 items-center">
          {!gameOver && !isLocked ? (
            <>
              <button
                type="button"
                className="text-primary-700 hover:bg-primary-50 flex h-11 w-11 items-center justify-center rounded-lg disabled:opacity-30"
                aria-label={'Move up ' + market.question}
                disabled={!props.onMoveUp}
                onClick={(event) => props.onMoveUp?.(event.currentTarget)}
              >
                <ChevronUpIcon className="h-6 w-6" aria-hidden />
              </button>
              <button
                type="button"
                className="text-primary-700 hover:bg-primary-50 flex h-11 w-11 items-center justify-center rounded-lg disabled:opacity-30"
                aria-label={'Move down ' + market.question}
                disabled={!props.onMoveDown}
                onClick={(event) => props.onMoveDown?.(event.currentTarget)}
              >
                <ChevronDownIcon className="h-6 w-6" aria-hidden />
              </button>
            </>
          ) : (
            <span
              className="px-2 text-xl"
              role="img"
              aria-label={isCorrect ? 'Correct' : 'Incorrect'}
            >
              {getFeedbackEmoji(isCorrect ? 'correct' : 'incorrect')}
            </span>
          )}
        </Col>
      </Row>
    </div>
  )
}

function ShareButton(props: {
  attempts: { marketId: string; feedback: Feedback[] }[]
  puzzleNumber: number
  markets: Market[]
}) {
  const { attempts, puzzleNumber, markets } = props
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)

  const generateShareText = () => {
    // Build feedback lines in the order of markets displayed
    const feedbackLines = markets.map((market) => {
      const marketAttempt = attempts.find((a) => a.marketId === market.id)
      if (!marketAttempt) return ''
      return marketAttempt.feedback.map(getFeedbackEmoji).join('')
    })

    const url = instanceUrl('/predictle')

    return `Predictle #${puzzleNumber}
${feedbackLines.join('\n')}

Play at ${url}`
  }

  const handleShare = async () => {
    const text = generateShareText()
    try {
      await navigator.clipboard.writeText(text)
      setCopyFailed(false)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopyFailed(true)
    }
  }

  return (
    <button
      type="button"
      onClick={handleShare}
      className={clsx(
        'w-full rounded-xl border-2 py-3 font-bold motion-safe:transition-all',
        copied
          ? 'border-emerald-300 bg-emerald-50 text-emerald-600 dark:border-emerald-500/50 dark:bg-emerald-500/20 dark:text-emerald-400'
          : 'border-violet-200 bg-violet-50 text-violet-600 hover:border-violet-300 hover:bg-violet-100 dark:border-violet-500/50 dark:bg-violet-500/20 dark:text-violet-400 dark:hover:border-violet-400 dark:hover:bg-violet-500/30'
      )}
    >
      {copyFailed
        ? 'Couldn’t copy. Try again'
        : copied
          ? '✓ Copied to clipboard!'
          : '📋 Copy results'}
    </button>
  )
}

export default function PredictlePage() {
  const { data, error, loading, refresh } = useAPIGetter('get-predictle-markets', PUZZLE_PARAMS)
  // The in-memory request cache can span multiple days. Refresh an old
  // entry once, then trust the server even if the browser clock is wrong.
  const today = instanceDateString()
  const [checkedDate, setCheckedDate] = useState('')
  const stale = !!data?.dateString && data.dateString !== today && checkedDate !== today
  useEffect(() => {
    if (!stale) return
    setCheckedDate(today)
    void refresh()
  }, [stale, today, refresh])

  return (
    <Page trackPageView="predictle" hideFooter>
      <SEO
        title="Predictle"
        description="A daily game where you arrange prediction markets by probability."
        url="/predictle"
        image="/predictle-logo.png"
      />
      <Col className="mx-auto w-full max-w-xl px-3 py-6 sm:px-0">
        {error && !loading ? (
          <PuzzleNotice title="Couldn’t load today’s puzzle">
            <p>Check your connection and try again.</p>
            <button
              type="button"
              className="bg-primary-500 hover:bg-primary-solid-hover min-h-12 rounded-xl px-6 font-semibold text-white"
              onClick={refresh}
            >
              Retry
            </button>
          </PuzzleNotice>
        ) : !data || loading || stale ? (
          <div role="status" className="text-ink-600 flex items-center justify-center gap-3 py-12">
            <LoadingIndicator /> Loading today’s puzzle…
          </div>
        ) : data.markets.length === 0 ? (
          <PuzzleNotice title="No puzzle today">
            <p>
              Predictle needs five eligible markets with different chances. Check back tomorrow or
              explore the club’s markets.
            </p>
            <Link
              href="/home"
              className="text-primary-700 inline-flex min-h-12 items-center font-semibold underline"
            >
              Browse markets
            </Link>
          </PuzzleNotice>
        ) : (
          <PredictleGame
            key={data.dateString}
            markets={data.markets}
            correctOrder={data.correctOrder}
            dateString={data.dateString}
            puzzleNumber={data.puzzleNumber}
          />
        )}
      </Col>
    </Page>
  )
}

function PuzzleNotice(props: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-ink-200 bg-canvas-0 text-ink-700 flex flex-col items-center gap-4 rounded-2xl border px-5 py-10 text-center">
      <img src="/predictle-logo.png" alt="Predictle" width={72} height={72} />
      <h1 className="text-ink-1000 text-2xl font-bold">{props.title}</h1>
      {props.children}
    </div>
  )
}
