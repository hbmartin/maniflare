import { omit, sortBy, sum } from 'lodash'
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import toast from 'react-hot-toast'
import {
  CheckIcon,
  ExclamationTriangleIcon,
  MagnifyingGlassIcon,
  XCircleIcon,
} from '@heroicons/react/20/solid'
import { useEvent } from 'client-common/hooks/use-event'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { readAlreadyResolvedAnswer, type RecordedResolution } from 'common/api/answer-resolution'
import { MultiContract } from 'common/contract'
import { Col } from '../layout/col'
import { APIError, api } from 'web/lib/api/api'
import { Row } from '../layout/row'
import { ChooseCancelSelector } from '../bet/yes-no-selector'
import { ResolveConfirmationButton } from '../buttons/confirmation-button'
import { removeUndefinedProps } from 'common/util/object'
import { searchInAny } from 'common/util/search-text'
import { formatResolutionPercent } from 'common/util/format'
import { Button } from '../buttons/button'
import { useUser } from 'web/hooks/use-user'
import { Answer, OTHER_TOOLTIP_TEXT } from 'common/answer'
import { getAnswerProbability } from 'common/calculate'
import { useDisplayUserByIdOrAnswer } from 'web/hooks/use-users'
import { ResolutionExplainer, ResolveHeader } from '../resolution-panel'
import { InfoTooltip } from '../widgets/info-tooltip'
import { Input } from '../widgets/input'
import {
  AnswerBar,
  CreatorAndAnswerLabel,
  AnswerStatus,
  ClosedProb,
  OpenProb,
} from './answer-components'
import { useAdmin } from 'web/hooks/use-admin'
import { AmountInput } from '../widgets/amount-input'
import { PercentInput, parsePercentText } from '../widgets/percent-input'
import { getAnswerColor } from 'web/components/charts/contract/answer-colors'
import { YesNoCancelSelector } from '../bet/yes-no-selector'
import { resolution } from 'common/contract'
import { GradientContainer } from '../widgets/gradient-container'
import { ModActionTag } from '../moderation/mod-action'

function ResolutionSearchInput(props: { query: string; setQuery: (q: string) => void }) {
  const { query, setQuery } = props
  return (
    <div className="relative">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="bg-canvas-50! h-8! w-full rounded-full! pl-7! text-sm"
        placeholder="Search answers"
      />
      <MagnifyingGlassIcon className="text-ink-500 absolute left-2 top-2 h-4 w-4" aria-hidden />
      {query && (
        <button className="absolute right-2 top-1" onClick={() => setQuery('')}>
          <XCircleIcon className="fill-ink-500 h-6 w-6" />
        </button>
      )}
    </div>
  )
}

function getAnswerResolveButtonDisabled(
  resolveOption: string | undefined,
  answers: string[],
  chosenAnswers: { [answerId: string]: number }
) {
  return (
    (resolveOption === 'CHOOSE_ONE' && !answers.length) ||
    (resolveOption === 'CHOOSE_MULTIPLE' &&
      (!(answers.length > 1) || !answers.every((answer) => chosenAnswers[answer] > 0)))
  )
}

function getAnswerResolveButtonLabel(
  resolveOption: string | undefined,
  chosenText: string,
  answers: string[]
) {
  return resolveOption === 'CANCEL'
    ? 'Cancelled'
    : resolveOption === 'CHOOSE_ONE'
      ? chosenText
      : `${answers.length} answers`
}

function AnswersResolveOptions(props: {
  contract: MultiContract
  resolveOption: 'CHOOSE_ONE' | 'CHOOSE_MULTIPLE' | 'CANCEL'
  setResolveOption: (option: 'CHOOSE_ONE' | 'CHOOSE_MULTIPLE' | 'CANCEL') => void
  chosenAnswers: { [answerId: string]: number }
  isInModal?: boolean
}) {
  const { contract, resolveOption, setResolveOption, chosenAnswers, isInModal } = props
  const answerIds = Object.keys(chosenAnswers)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const answer = contract.answers.find((a) => a.id === answerIds[0])
  const chosenText = answer?.text ?? 'an answer'

  const onResolve = async () => {
    if (resolveOption === 'CHOOSE_ONE' && answerIds.length !== 1) return
    if (resolveOption === 'CHOOSE_MULTIPLE' && answerIds.length < 2) return

    setIsSubmitting(true)

    const totalProb = sum(Object.values(chosenAnswers))
    const resolutions = Object.entries(chosenAnswers).map(([answerId, p]) => {
      return { answerId, pct: (100 * p) / totalProb }
    })

    const resolutionProps = removeUndefinedProps({
      contractId: contract.id,
      outcome: resolveOption,
      resolutions: resolveOption === 'CHOOSE_MULTIPLE' ? resolutions : undefined,
      answerId: resolveOption === 'CHOOSE_ONE' ? answerIds[0] : undefined,
    })

    try {
      // NOTE(James): I don't understand why this doesn't work without the cast to any.
      const result = await api('market/:contractId/resolve', resolutionProps as any)
      console.log('resolved', resolutionProps, 'result:', result)
    } catch (e) {
      if (e instanceof APIError) {
        const message = e.message.toString()
        // Check for serialization errors and display friendly message
        if (
          message.toLowerCase().includes('could not serialize access') ||
          message.toLowerCase().includes('serialize access due to read/write dependencies')
        ) {
          setError('The server is busy. Please try resolving again in a moment.')
        } else {
          setError(message)
        }
      } else {
        // Also check non-APIError cases (raw database errors)
        const errorMessage = String(e)
        if (
          errorMessage.toLowerCase().includes('could not serialize access') ||
          errorMessage.toLowerCase().includes('serialize access due to read/write dependencies')
        ) {
          setError('The server is busy. Please try resolving again in a moment.')
        } else {
          console.error(e)
          setError('Error resolving market')
        }
      }
    }

    setIsSubmitting(false)
  }

  return (
    <>
      <div className="flex flex-col items-stretch justify-center gap-4 sm:flex-row sm:flex-wrap sm:justify-between">
        <ChooseCancelSelector selected={resolveOption} onSelect={setResolveOption} />

        <Row className="justify-end gap-1">
          {!isInModal && (
            <ResolveConfirmationButton
              size="xl"
              color="indigo"
              label={getAnswerResolveButtonLabel(resolveOption, chosenText, answerIds)}
              cancel={resolveOption === 'CANCEL'}
              marketTitle={contract.question}
              disabled={getAnswerResolveButtonDisabled(resolveOption, answerIds, chosenAnswers)}
              onResolve={onResolve}
              isSubmitting={isSubmitting}
            />
          )}
          {isInModal && (
            <Button
              color="indigo"
              disabled={
                isSubmitting ||
                getAnswerResolveButtonDisabled(resolveOption, answerIds, chosenAnswers)
              }
              onClick={onResolve}
            >
              {resolveOption === 'CANCEL' ? (
                'Cancel market'
              ) : (
                <>Resolve {getAnswerResolveButtonLabel(resolveOption, chosenText, answerIds)}</>
              )}
            </Button>
          )}
        </Row>
      </div>

      {!!error && <div className="text-error">{error}</div>}
      {resolveOption === 'CANCEL' && (
        <div className="text-warning">
          Cancel every bet: members get back what they paid, less what their sales returned. You
          repay earned fees.
        </div>
      )}
    </>
  )
}

export const AnswersResolvePanel = (props: {
  contract: MultiContract
  onClose: () => void
  inModal?: boolean
}) => {
  const { contract, onClose, inModal } = props
  const answers = contract.answers

  const user = useUser()

  const [resolveOption, setResolveOption] = useState<'CHOOSE_ONE' | 'CHOOSE_MULTIPLE' | 'CANCEL'>(
    'CHOOSE_ONE'
  )
  const [chosenAnswers, setChosenAnswers] = useState<{
    [answerId: string]: number
  }>({})
  const [query, setQuery] = useState('')

  useEffect(() => {
    setChosenAnswers({})
  }, [resolveOption])

  const chosenTotal = sum(Object.values(chosenAnswers))

  const onChoose = (answerId: string, prob?: number) => {
    if (resolveOption === 'CHOOSE_ONE') {
      setChosenAnswers({ [answerId]: 100 })
    } else {
      setChosenAnswers((chosenAnswers) => {
        const copy = { ...chosenAnswers }
        if (prob === undefined) {
          delete copy[answerId]
        } else {
          copy[answerId] = prob
        }
        return copy
      })
    }
  }

  const onDeselect = (answerId: string) => {
    setChosenAnswers((chosenAnswers) => {
      const newChosenAnswers = { ...chosenAnswers }
      delete newChosenAnswers[answerId]
      return newChosenAnswers
    })
  }

  const showChoice = contract.resolution
    ? undefined
    : resolveOption === 'CHOOSE_ONE'
      ? 'radio'
      : resolveOption === 'CHOOSE_MULTIPLE'
        ? 'checkbox'
        : undefined
  const addAnswersMode = 'addAnswersMode' in contract ? contract.addAnswersMode : 'DISABLED'
  const showAvatars =
    addAnswersMode === 'ANYONE' || answers.some((a) => a.userId !== contract.creatorId)

  const filteredAnswers = query ? answers.filter((a) => searchInAny(query, a.text)) : answers
  const hiddenCount = answers.length - filteredAnswers.length

  return (
    <Col className="gap-3">
      <ResolveHeader
        contract={contract}
        isCreator={user?.id === contract.creatorId}
        onClose={onClose}
        fullTitle={!inModal}
      />
      {!contract.shouldAnswersSumToOne ? (
        <div className="text-ink-500">wrong resolution panel</div>
      ) : (
        <>
          <ResolutionSearchInput query={query} setQuery={setQuery} />
          <Col className="gap-2">
            {filteredAnswers.map((answer) => (
              <ResolutionAnswerItem
                key={answer.id}
                answer={answer}
                contract={contract}
                showChoice={showChoice}
                chosenProb={chosenAnswers[answer.id]}
                totalChosenProb={chosenTotal}
                onChoose={onChoose}
                onDeselect={onDeselect}
                showAvatar={showAvatars}
              />
            ))}
            {hiddenCount > 0 && (
              <div className="text-ink-500 py-2 text-center text-sm">
                {hiddenCount} answer{hiddenCount !== 1 ? 's' : ''} hidden by search
              </div>
            )}
          </Col>
          <div className="bg-canvas-0 border-ink-200 sticky -bottom-(--bottom-nav-height) z-10 border-t pt-3 lg:bottom-0">
            <AnswersResolveOptions
              contract={contract}
              resolveOption={resolveOption}
              setResolveOption={setResolveOption}
              chosenAnswers={chosenAnswers}
              isInModal={inModal}
            />
          </div>
        </>
      )}
      <ResolutionExplainer />
    </Col>
  )
}

function ResolutionAnswerItem(props: {
  answer: Answer
  contract: MultiContract
  showChoice: 'radio' | 'checkbox' | undefined
  chosenProb: number | undefined
  totalChosenProb?: number
  onChoose: (answerId: string, prob?: number) => void
  onDeselect: (answerId: string) => void
  isInModal?: boolean
  showAvatar?: boolean
}) {
  const {
    answer,
    contract,
    showChoice,
    chosenProb,
    totalChosenProb,
    onChoose,
    onDeselect,
    showAvatar,
  } = props
  const { text } = answer
  const user = useDisplayUserByIdOrAnswer(answer)
  const isChosen = chosenProb !== undefined

  const prob = getAnswerProbability(contract, answer.id)

  const chosenShare = chosenProb && totalChosenProb ? chosenProb / totalChosenProb : 0

  const color = getAnswerColor(answer)

  return (
    <AnswerBar
      color={color}
      prob={prob}
      resolvedProb={chosenShare}
      label={
        <CreatorAndAnswerLabel
          text={text}
          createdTime={answer.createdTime}
          creator={showAvatar ? (user ?? false) : undefined}
        />
      }
      end={
        <>
          {chosenShare ? (
            <ClosedProb prob={prob} resolvedProb={chosenShare} />
          ) : (
            <OpenProb contract={contract} answer={answer} />
          )}

          {showChoice === 'checkbox' && (
            <AmountInput
              inputClassName="w-12 h-7 px-2!"
              label=""
              amount={chosenProb ? Math.round(chosenProb) : undefined}
              onChangeAmount={(value) => onChoose(answer.id, value ? value : undefined)}
              disableClearButton
            />
          )}
          <>
            {showChoice === 'radio' && (
              <input
                className="checked:bg-primary-600!"
                type="radio"
                name="opt"
                checked={isChosen}
                onChange={() => onChoose(answer.id, 1)}
                value={answer.id}
              />
            )}
            {showChoice === 'checkbox' && (
              <input
                className="checked:bg-primary-600!"
                type="checkbox"
                name="opt"
                checked={isChosen}
                onChange={() => {
                  if (isChosen) onDeselect(answer.id)
                  else {
                    onChoose(answer.id, Math.max(100 * prob, 1))
                  }
                }}
                value={answer.id}
              />
            )}
          </>
        </>
      }
    />
  )
}

export const IndependentAnswersResolvePanel = (props: {
  contract: MultiContract
  onClose: () => void
  inModal?: boolean
}) => {
  const { contract, onClose, inModal } = props

  const isAdmin = useAdmin()
  const user = useUser()

  const { answers } = contract
  const sortedAnswers = getSortedIndependentAnswers(contract)
  const [query, setQuery] = useState('')

  // Track resolutions for batch submission. Each opening starts afresh: the
  // panel closes when the market resolves, which can be before the last
  // answer's request returns, so a batch kept for later could be stale.
  const [selectedResolutions, setSelectedResolutions] = useState<{
    [answerId: string]: resolution
  }>({})
  const [isShowingConfirmation, setIsShowingConfirmation] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  // The Member has submitted the batch since opening the panel, or since Done
  const [hasSubmitted, setHasSubmitted] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [processingId, setProcessingId] = useState<string | undefined>(undefined)
  // Each partial resolution's percentage as typed, kept here by answer, so
  // a row a search hides, or that unmounts, gets it back as it was.
  const [percentTexts, setPercentTexts] = useState<{ [answerId: string]: string }>({})
  const percentOf = (answerId: string) => parsePercentText(percentTexts[answerId] ?? '').percent

  // The newest state the panel has seen each answer in, by its resolution
  // revision: in the market as shown before, or in the server's replies. A
  // refresh of the market can land after a newer update and show an answer
  // as it was, and replies come in any order; the revision says which is
  // newer. Kept in a ref as well, which the close report reads, since a
  // reply can land after the panel has closed.
  const [known, setKnown] = useState<{ [answerId: string]: AnswerState }>({})
  const knownRef = useRef(known)
  // Keeps each state that is newer than what the panel knew of its answer.
  // A copy from before revisions isn't kept: it can't be ordered against
  // another such copy, so it goes only while the market shows it.
  const learn = (states: [answerId: string, state: AnswerState][]) => {
    const newer = states.filter(
      ([answerId, state]) =>
        state.resolutionRevision !== UNREVISED && isNewer(state, knownRef.current[answerId])
    )
    if (!newer.length) return
    knownRef.current = { ...knownRef.current, ...Object.fromEntries(newer) }
    setKnown(knownRef.current)
  }

  // An answer's state now: the newer of the market shown and what the panel
  // knew of it
  const stateOf = (answerId: string) =>
    latestState(
      answers.find((a) => a.id === answerId),
      known[answerId]
    )
  // What stands for an answer: its resolution, if it is resolved now
  const standingOf = (answerId: string) => resolutionIn(stateOf(answerId))
  // The answer and what stands for it as of now, not when Submit was
  // pressed: a batch takes a while, and another tab can resolve or reopen an
  // answer meanwhile.
  const latestAnswer = useEvent((answerId: string) => answers.find((a) => a.id === answerId))
  const latestStanding = (answerId: string) =>
    resolutionIn(latestState(latestAnswer(answerId), knownRef.current[answerId]))

  // Each state the market shows an answer in, so a read that lands later
  // showing it as it was before can't take that back.
  const shownStatesKey = JSON.stringify(answers.map((a) => [a.id, shownState(a)]))
  useSafeLayoutEffect(() => {
    learn(JSON.parse(shownStatesKey))
  }, [shownStatesKey])

  // An answer as its row shows it: with the state the panel goes by, the
  // one its controls and status read, so its badge says the same, also
  // while the market shows an older state.
  const asShown = (answer: Answer): Answer => {
    const state = stateOf(answer.id)
    return !state || state !== known[answer.id]
      ? answer
      : {
          ...answer,
          resolution: state.resolution,
          resolutionProbability: state.resolutionProbability,
          resolutionRevision: state.resolutionRevision,
        }
  }

  // The panel closes when the market resolves, or when the Member closes it.
  // A batch still being sent then sends nothing more. Conflicts not yet
  // dismissed with Done go to a toast, since the panel can't show them now.
  const closed = useRef(false)
  // The picks of the batch last submitted, until Done. The close reports
  // what stands against these, not against an edit made since.
  const submitted = useRef<{ [answerId: string]: Pick } | undefined>(undefined)
  // The batch is waiting on a request
  const inFlight = useRef(false)

  // On closing: each submitted pick against what stands for its answer, in
  // the market as last shown here, which is the final market when its
  // resolving closed the panel. A partial resolution with no percentage
  // wasn't a pick that could be sent, so there is nothing to compare.
  const reportOnClose = useEvent(() => {
    const picks = submitted.current
    if (!picks) return
    const conflicts = Object.entries(picks).flatMap(([answerId, pick]) => {
      if (pick.outcome === 'MKT' && pick.percent == null) return []
      const stands = latestStanding(answerId)
      return stands && !isSameOutcome(pick.outcome, pick.percent, stands)
        ? [conflictMessage(latestAnswer(answerId)?.text, pick, stands)]
        : []
    })
    if (conflicts.length) toast.error(conflicts.join('\n'))
  })
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
      // A batch waiting on a request reports once it settles
      if (!inFlight.current) reportOnClose()
    }
  }, [reportOnClose])

  // An answer with a resolution that stands is settled: its row can't be
  // edited, so its pick is the one it was sent with, and the confirmation
  // reports what became of that pick. Undone, it's open again, for the
  // batch to reach again.
  const isSettled = (answerId: string) => !!standingOf(answerId)

  const handleSelectResolution = (answerId: string, resolution: resolution) => {
    if (isSettled(answerId)) return
    setSelectedResolutions((prev) => ({
      ...prev,
      [answerId]: resolution,
    }))

    // Only a partial resolution has a percentage
    if (resolution !== 'MKT') setPercentTexts((prev) => omit(prev, answerId))
  }

  const handleRemoveResolution = (answerId: string) => {
    if (isSettled(answerId)) return
    setSelectedResolutions((prev) => {
      const updated = { ...prev }
      delete updated[answerId]
      return updated
    })

    setPercentTexts((prev) => omit(prev, answerId))
  }

  const handleSetPercentText = (answerId: string, text: string) => {
    if (isSettled(answerId)) return
    setPercentTexts((prev) => ({ ...prev, [answerId]: text }))
  }

  const selectedCount = Object.keys(selectedResolutions).length
  // A partial resolution still to send with no percentage, or one typed
  // that isn't one. A settled answer isn't sent, and its row can't be
  // edited, so it holds nothing up.
  const missingPercent = Object.entries(selectedResolutions).some(
    ([answerId, outcome]) =>
      outcome === 'MKT' && percentOf(answerId) == null && !isSettled(answerId)
  )

  // For a picked answer that is settled, what stands and how it compares
  // with the pick
  const statusOf = (answerId: string) => {
    const pick = selectedResolutions[answerId]
    const stands = standingOf(answerId)
    return pick && stands ? pickStatus(pick, percentOf(answerId), stands) : undefined
  }

  const submitBatchResolutions = async () => {
    setIsSubmitting(true)
    setHasSubmitted(true)
    setError(undefined)
    const picks = Object.fromEntries(
      Object.entries(selectedResolutions).map(([answerId, outcome]) => [
        answerId,
        { outcome, percent: outcome === 'MKT' ? percentOf(answerId) : undefined },
      ])
    )
    submitted.current = picks
    // Only the answers open as the Member clicked: one settled then and
    // reopened while this batch is out waits for the next press, since what
    // the Member confirmed for it was what had become of it.
    const toSend = Object.entries(picks).filter(([answerId]) => !isSettled(answerId))
    inFlight.current = true

    try {
      // Process resolutions sequentially
      for (const [answerId, { outcome, percent }] of toSend) {
        if (closed.current) break
        // Resolved meanwhile, here or elsewhere
        if (latestStanding(answerId)) continue
        if (outcome === 'MKT' && percent == null) {
          setError(`Please set a chance for ${latestAnswer(answerId)?.text}`)
          break
        }
        setProcessingId(answerId)
        try {
          const { resolutionRevision } = await api('market/:contractId/resolve', {
            contractId: contract.id,
            outcome,
            answerId,
            probabilityInt: outcome === 'MKT' ? percent : undefined,
          })
          // Sent with every answer resolved on its own, as here
          if (resolutionRevision != null)
            learn([
              [
                answerId,
                {
                  resolution: outcome,
                  resolutionProbability:
                    outcome === 'MKT' && percent != null ? percent / 100 : undefined,
                  resolutionRevision,
                  sent: true,
                },
              ],
            ])
        } catch (e) {
          // Resolved elsewhere since the check above: say what was recorded,
          // and go on with the rest.
          const recorded = readAlreadyResolvedAnswer(e, answerId)
          if (recorded) {
            learn([[answerId, recorded]])
            continue
          }
          setError(resolveErrorMessage(e))
          break
        }
      }
    } catch (e) {
      console.error(e)
      setError(resolveErrorMessage(e))
    } finally {
      inFlight.current = false
      setProcessingId(undefined)
      setIsSubmitting(false)
      if (closed.current) reportOnClose()
    }
  }

  const handleDone = () => {
    // The Member has seen the conflicts listed here
    submitted.current = undefined
    // Clear all resolution state
    setSelectedResolutions({})
    setPercentTexts({})
    setHasSubmitted(false)
    setIsShowingConfirmation(false)

    // Close the panel
    onClose()
  }

  if (isShowingConfirmation) {
    const allResolutionIds = Object.keys(selectedResolutions)
    const isProcessing = isSubmitting
    const settledCount = allResolutionIds.filter(isSettled).length
    const conflictCount = allResolutionIds.filter((id) => statusOf(id)?.kind === 'conflict').length
    const hasCompletedAll =
      hasSubmitted &&
      !isSubmitting &&
      settledCount === allResolutionIds.length &&
      allResolutionIds.length > 0

    // Calculate remaining answers to resolve
    const remainingCount = allResolutionIds.length - settledCount
    const hasPartiallyCompleted = hasSubmitted && settledCount > 0 && remainingCount > 0

    return (
      <GradientContainer resolvePanel={!inModal}>
        <Col className="gap-3">
          <div className="text-lg font-semibold">
            {!isProcessing && !hasCompletedAll && !hasPartiallyCompleted
              ? 'Confirm resolution'
              : !isProcessing && hasPartiallyCompleted
                ? 'Continue resolution'
                : isProcessing
                  ? 'Processing resolutions...'
                  : 'Resolutions complete'}
          </div>

          <div>
            {!isProcessing && !hasCompletedAll && !hasPartiallyCompleted
              ? 'You are about to resolve the following answers:'
              : !isProcessing && hasPartiallyCompleted
                ? `${settledCount} answer(s) resolved. Continue with remaining ${remainingCount}`
                : isProcessing
                  ? 'Processing your selected resolutions:'
                  : conflictCount > 0
                    ? `${conflictCount} answer(s) had already been resolved differently elsewhere:`
                    : 'All resolutions have been processed successfully:'}
          </div>

          <div className="border-ink-200 max-h-60 overflow-y-auto rounded-sm border p-2">
            {Object.entries(selectedResolutions).map(([answerId, resolution]) => {
              const answer = answers.find((a) => a.id === answerId)
              if (!answer) return null

              const status = statusOf(answerId)

              return (
                <div
                  key={answerId}
                  className="border-ink-100 flex items-center justify-between border-b py-2 last:border-0"
                >
                  <div className="font-medium">{answer.text}</div>
                  <Row className="items-center gap-2">
                    <PickLabel
                      resolution={resolution}
                      percent={percentOf(answerId)}
                      struck={status?.kind === 'conflict'}
                    />
                    {status && <StatusTag status={status} />}

                    {processingId === answerId && (
                      <div className="text-ink-500 ml-2 animate-pulse text-sm font-medium">
                        Processing...
                      </div>
                    )}
                  </Row>
                </div>
              )
            })}
          </div>
          {error && <div className="text-error p-3">{error}</div>}
          <Row className="justify-end gap-3">
            {!isSubmitting && !hasCompletedAll && (
              <Button color="gray-outline" onClick={() => setIsShowingConfirmation(false)}>
                Back
              </Button>
            )}

            {!isSubmitting && !hasCompletedAll && (
              <Button color="indigo" onClick={submitBatchResolutions}>
                {hasPartiallyCompleted ? 'Continue resolving' : 'Submit all resolutions'}
              </Button>
            )}

            {hasCompletedAll && (
              <Button color="green" onClick={handleDone}>
                Done
              </Button>
            )}

            {isProcessing && (
              <Button color="indigo" disabled loading>
                Processing...
              </Button>
            )}
          </Row>
        </Col>
      </GradientContainer>
    )
  }

  const filteredAnswers = query
    ? sortedAnswers.filter((a) => searchInAny(query, a.text))
    : sortedAnswers
  const hiddenCount = sortedAnswers.length - filteredAnswers.length

  return (
    <GradientContainer resolvePanel={!inModal}>
      <Col className="gap-3">
        <ResolveHeader
          contract={contract}
          isCreator={user?.id === contract.creatorId}
          onClose={onClose}
        />

        <ResolutionSearchInput query={query} setQuery={setQuery} />

        <Col className="gap-2">
          {filteredAnswers.map((answer) => (
            <IndependentResolutionAnswerItem
              key={answer.id}
              contract={contract}
              answer={asShown(answer)}
              color={getAnswerColor(answer)}
              isAdmin={isAdmin}
              selectedResolution={selectedResolutions[answer.id]}
              percentText={percentTexts[answer.id]}
              percent={percentOf(answer.id)}
              settled={isSettled(answer.id)}
              status={statusOf(answer.id)}
              onSelectResolution={handleSelectResolution}
              onRemoveResolution={handleRemoveResolution}
              onSetPercentText={handleSetPercentText}
            />
          ))}
          {hiddenCount > 0 && (
            <div className="text-ink-500 py-2 text-center text-sm">
              {hiddenCount} answer{hiddenCount !== 1 ? 's' : ''} hidden by search
            </div>
          )}
        </Col>
        <ResolutionExplainer independentMulti />

        <div className="bg-canvas-0 border-ink-200 sticky -bottom-(--bottom-nav-height) z-10 border-t pt-3 lg:bottom-0">
          <Row className="bg-primary-50 items-center justify-between rounded-sm p-3">
            <Col>
              <div>
                <span className="font-medium">{selectedCount}</span> answer
                {selectedCount !== 1 ? 's' : ''} selected for resolution
              </div>
              {missingPercent && (
                <div className="text-ink-600 text-sm">
                  Set a percentage for each partial resolution
                </div>
              )}
            </Col>
            <Button
              color="indigo"
              disabled={selectedCount === 0 || missingPercent}
              onClick={() => setIsShowingConfirmation(true)}
            >
              Review & submit
            </Button>
          </Row>
        </div>
      </Col>
    </GradientContainer>
  )
}

// A resolution of an answer, at the revision that recorded it: as the
// market shows it, as the server reported it in reply to this panel's own
// request (sent), or in refusing one because the answer was resolved.
type Reported = RecordedResolution & { sent?: true }

// An answer as of one of its resolution revisions: resolved, or open.
type AnswerState =
  | Reported
  | {
      resolutionRevision: number
      resolution?: undefined
      resolutionProbability?: undefined
      sent?: undefined
    }

// An answer's pick, as a batch sends it
type Pick = { outcome: resolution; percent: number | undefined }

// The revision of a copy of an answer stored before answers had one, as a
// market's own list of its answers can be: older than any read with one.
const UNREVISED = -1

// An answer's state in the market shown
const shownState = (answer: Answer): AnswerState => {
  const resolutionRevision = answer.resolutionRevision ?? UNREVISED
  return answer.resolution
    ? {
        resolution: answer.resolution,
        resolutionProbability: answer.resolutionProbability,
        resolutionRevision,
      }
    : { resolutionRevision }
}

// Whether a state of an answer is newer than another: at a later revision,
// or at the same one and known to be this panel's own, which the market
// can't say.
const isNewer = (state: AnswerState, than: AnswerState | undefined) =>
  !than ||
  state.resolutionRevision > than.resolutionRevision ||
  (state.resolutionRevision === than.resolutionRevision && !!state.sent && !than.sent)

// An answer's state now: the newer of the market shown and what the panel
// knew of it
const latestState = (answer: Answer | undefined, known: AnswerState | undefined) => {
  const shown = answer && shownState(answer)
  return shown && isNewer(shown, known) ? shown : known
}

// The resolution in an answer's state, if it is resolved
const resolutionIn = (state: AnswerState | undefined): Reported | undefined =>
  state?.resolution ? state : undefined

// How what stands for an answer compares with the Member's pick: sent from
// here, the same from elsewhere, different from elsewhere, or recorded for a
// partial resolution that had no percentage to compare.
type PickStatus = { kind: 'sent' | 'same' | 'conflict' | 'recorded'; stands: Reported }

const pickStatus = (
  pick: resolution,
  percent: number | undefined,
  stands: Reported
): PickStatus => ({
  kind:
    pick === 'MKT' && percent == null
      ? 'recorded'
      : !isSameOutcome(pick, percent, stands)
        ? 'conflict'
        : stands.sent
          ? 'sent'
          : 'same',
  stands,
})

// A conflict, as the toast lists it once the panel has closed.
const conflictMessage = (text: string | undefined, pick: Pick, recorded: RecordedResolution) =>
  `${text ?? 'An answer'}: ${recordedText(recorded)}; you picked ${outcomeLabel(pick.outcome, pick.percent)}.`

// Whether what was recorded is what the Member picked: the same outcome, and
// for a partial resolution, the same percentage. Two percentages are the
// same exactly when they read the same, so a conflict never shows one
// percentage twice, and a difference shown is always a conflict.
const isSameOutcome = (
  picked: resolution | undefined,
  pickedPercent: number | undefined,
  recorded: RecordedResolution
) =>
  recorded.resolution === picked &&
  (picked !== 'MKT' ||
    (pickedPercent != null &&
      recorded.resolutionProbability != null &&
      formatResolutionPercent(recorded.resolutionProbability) ===
        formatResolutionPercent(pickedPercent / 100)))

const outcomeLabel = (outcome: resolution | undefined, percent: number | undefined) =>
  outcome === 'MKT'
    ? percent == null
      ? 'a percentage'
      : formatResolutionPercent(percent / 100)
    : outcome === 'CANCEL'
      ? 'Cancellation'
      : (outcome ?? 'nothing')

const recordedText = (recorded: RecordedResolution) =>
  recorded.resolution === 'CANCEL'
    ? 'Cancelled elsewhere'
    : `Resolved ${outcomeLabel(
        recorded.resolution,
        recorded.resolutionProbability == null ? undefined : recorded.resolutionProbability * 100
      )} elsewhere`

const SERIALIZATION_FAILURE =
  /could not serialize access|serialize access due to read\/write dependencies/i

const resolveErrorMessage = (e: unknown) => {
  const message = e instanceof Error ? e.message : String(e)
  if (SERIALIZATION_FAILURE.test(message))
    return 'The server is busy. Please try resolving again in a moment.'
  return e instanceof APIError
    ? `Error resolving answer: ${message}`
    : 'Error resolving answer: Unknown error'
}

// The outcome the Member picked for an answer, struck through when it was
// resolved differently elsewhere.
function PickLabel(props: {
  resolution: resolution
  percent: number | undefined
  struck?: boolean
  className?: string
}) {
  const { resolution, percent, struck, className } = props
  return (
    <div
      className={clsx(
        'font-semibold',
        resolution === 'YES'
          ? 'text-teal-700'
          : resolution === 'NO'
            ? 'text-scarlet-700'
            : 'text-ink-700',
        struck && 'line-through',
        className
      )}
    >
      {resolution}
      {resolution === 'MKT' && percent != null && ` ${percent}%`}
    </div>
  )
}

// What became of a picked answer that is settled.
function StatusTag(props: { status: PickStatus }) {
  const { kind, stands } = props.status
  if (kind === 'conflict')
    return (
      <div className="ml-2 inline-flex items-center gap-1 text-sm font-medium text-yellow-700 dark:text-yellow-400">
        <ExclamationTriangleIcon className="h-4 w-4" aria-hidden />
        {recordedText(stands)}
      </div>
    )
  if (kind === 'recorded')
    return <div className="text-ink-700 ml-2 text-sm font-medium">{recordedText(stands)}</div>
  return (
    <div className="text-ink-700 ml-2 inline-flex items-center gap-1 text-sm font-medium">
      <CheckIcon className="h-4 w-4" aria-hidden />
      {kind === 'sent' ? 'Completed' : 'Already resolved'}
    </div>
  )
}

const getSortedIndependentAnswers = (contract: MultiContract) => {
  const { answers, addAnswersMode } = contract
  return sortBy(
    answers,
    (a) => (a.resolution ? -a.subsidyPool : -Infinity),
    (a) => (addAnswersMode === 'ANYONE' ? -1 * a.prob : a.index)
  )
}

export const IndependentAnswersUnresolvePanel = (props: {
  contract: MultiContract
  onClose: () => void
  show: boolean
}) => {
  const { contract, onClose, show } = props
  const user = useUser()
  const sortedAnswers = getSortedIndependentAnswers(contract)
  const [selectedAnswerIds, setSelectedAnswerIds] = useState<string[]>([])
  const [isShowingConfirmation, setIsShowingConfirmation] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [completedAnswerIds, setCompletedAnswerIds] = useState<string[]>([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!show) return
    setSelectedAnswerIds([])
    setIsShowingConfirmation(false)
    setError(undefined)
    setCompletedAnswerIds([])
    setQuery('')
  }, [show])

  if (!show) return null

  const toggleAnswer = (answerId: string) => {
    setSelectedAnswerIds((ids) =>
      ids.includes(answerId) ? ids.filter((id) => id !== answerId) : [...ids, answerId]
    )
  }

  const unresolveAnswers = async () => {
    if (isSubmitting || selectedAnswerIds.length === 0) return
    setIsSubmitting(true)
    setError(undefined)
    try {
      const nextCompleted: string[] = [...completedAnswerIds]
      for (const answerId of selectedAnswerIds) {
        if (nextCompleted.includes(answerId)) continue
        await api('unresolve', { contractId: contract.id, answerId })
        nextCompleted.push(answerId)
        setCompletedAnswerIds([...nextCompleted])
      }
    } catch (e) {
      if (e instanceof APIError) {
        setError(e.message.toString())
      } else {
        setError('Failed to unresolve answers')
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const hasCompletedAll =
    !isSubmitting &&
    selectedAnswerIds.length > 0 &&
    completedAnswerIds.length === selectedAnswerIds.length
  const remainingAnswerIds = selectedAnswerIds.filter((id) => !completedAnswerIds.includes(id))
  const hasPartiallyCompleted = completedAnswerIds.length > 0 && remainingAnswerIds.length > 0

  if (isShowingConfirmation) {
    return (
      <GradientContainer>
        <Col className="gap-3">
          <div className="text-lg font-semibold">
            {!isSubmitting && !hasCompletedAll && !hasPartiallyCompleted
              ? 'Confirm unresolution'
              : !isSubmitting && hasPartiallyCompleted
                ? 'Continue unresolution'
                : isSubmitting
                  ? 'Processing unresolutions...'
                  : 'Unresolutions complete'}
          </div>

          <div>
            {!isSubmitting && !hasCompletedAll && !hasPartiallyCompleted
              ? 'You are about to unresolve the following answers:'
              : !isSubmitting && hasPartiallyCompleted
                ? `${completedAnswerIds.length} answer(s) unresolved. Continue with remaining ${remainingAnswerIds.length}`
                : isSubmitting
                  ? 'Processing your selected unresolutions:'
                  : 'All unresolutions have been processed successfully:'}
          </div>

          <div className="border-ink-200 max-h-60 overflow-y-auto rounded-sm border p-2">
            {selectedAnswerIds.map((answerId) => {
              const answer = contract.answers.find((a) => a.id === answerId)
              if (!answer) return null
              const isCompleted = completedAnswerIds.includes(answerId)
              const isCurrentlyProcessing =
                isSubmitting &&
                !isCompleted &&
                completedAnswerIds.length === selectedAnswerIds.indexOf(answerId)

              return (
                <div
                  key={answerId}
                  className="border-ink-100 flex items-center justify-between border-b py-2 last:border-0"
                >
                  <div className="font-medium">{answer.text}</div>
                  <Row className="items-center gap-2">
                    <div className="text-ink-500 text-sm font-semibold">UNRESOLVE</div>
                    {isCompleted && (
                      <div className="text-ink-700 ml-2 inline-flex items-center gap-1 text-sm font-medium">
                        <CheckIcon className="h-4 w-4" aria-hidden />
                        Completed
                      </div>
                    )}
                    {isCurrentlyProcessing && (
                      <div className="text-ink-500 ml-2 animate-pulse text-sm font-medium">
                        Processing...
                      </div>
                    )}
                  </Row>
                </div>
              )
            })}
          </div>

          {error && <div className="text-error p-3">{error}</div>}

          <Row className="justify-end gap-3">
            {!isSubmitting && !hasCompletedAll && (
              <Button color="gray-outline" onClick={() => setIsShowingConfirmation(false)}>
                Back
              </Button>
            )}
            {!isSubmitting && !hasCompletedAll && (
              <Button color={hasPartiallyCompleted ? 'indigo' : 'red'} onClick={unresolveAnswers}>
                {hasPartiallyCompleted ? 'Continue unresolving' : 'Submit all unresolutions'}
              </Button>
            )}
            {hasCompletedAll && (
              <Button color="green" onClick={onClose}>
                Done
              </Button>
            )}
            {isSubmitting && (
              <Button color="indigo" disabled loading>
                Processing...
              </Button>
            )}
          </Row>
        </Col>
      </GradientContainer>
    )
  }

  const filteredAnswers = query
    ? sortedAnswers.filter((a) => searchInAny(query, a.text))
    : sortedAnswers
  const hiddenCount = sortedAnswers.length - filteredAnswers.length

  return (
    <GradientContainer>
      <Col className="gap-3">
        <Row className="justify-end">
          <Button onClick={onClose} color="gray-white">
            Close
          </Button>
        </Row>
        <div className="text-lg">
          {user?.id !== contract.creatorId && <ModActionTag className="mr-2" />}
          Unresolve answers for &ldquo;{contract.question}&rdquo;
        </div>
        <div className="text-ink-600 text-sm">
          Select resolved answers to unresolve. This is serious business and undoes payouts for
          selected answers.
        </div>

        <ResolutionSearchInput query={query} setQuery={setQuery} />

        {!!error && <div className="text-error p-2">{error}</div>}

        <Col className="gap-2">
          {filteredAnswers.map((answer) => (
            <IndependentUnresolveAnswerItem
              key={answer.id}
              contract={contract}
              answer={answer}
              color={getAnswerColor(answer)}
              isSelected={selectedAnswerIds.includes(answer.id)}
              onToggle={toggleAnswer}
            />
          ))}
          {hiddenCount > 0 && (
            <div className="text-ink-500 py-2 text-center text-sm">
              {hiddenCount} answer{hiddenCount !== 1 ? 's' : ''} hidden by search
            </div>
          )}
        </Col>

        <div className="bg-canvas-0 border-ink-200 sticky -bottom-(--bottom-nav-height) z-10 border-t pt-3 lg:bottom-0">
          <Row className="bg-primary-50 items-center justify-between rounded-sm p-3">
            <div>
              <span className="font-medium">{selectedAnswerIds.length}</span> answer
              {selectedAnswerIds.length === 1 ? '' : 's'} selected to unresolve
            </div>
            <Button
              color="indigo"
              disabled={selectedAnswerIds.length === 0}
              onClick={() => setIsShowingConfirmation(true)}
            >
              Review & submit
            </Button>
          </Row>
        </div>
      </Col>
    </GradientContainer>
  )
}

function IndependentResolutionAnswerItem(props: {
  contract: MultiContract
  answer: Answer
  color: string
  isAdmin: boolean
  selectedResolution?: resolution
  // The percentage as typed, and the one it reads as
  percentText?: string
  percent?: number
  // A resolution stands for this answer, and how it compares with the pick
  settled: boolean
  status?: PickStatus
  onSelectResolution: (answerId: string, resolution: resolution) => void
  onRemoveResolution: (answerId: string) => void
  onSetPercentText: (answerId: string, text: string) => void
}) {
  const {
    contract,
    answer,
    color,
    isAdmin,
    selectedResolution,
    percentText,
    percent,
    settled,
    status,
    onSelectResolution,
    onRemoveResolution,
    onSetPercentText,
  } = props

  const answerCreator = useDisplayUserByIdOrAnswer(answer)
  const user = useUser()
  const isCreator = user?.id === contract.creatorId

  const prob = getAnswerProbability(contract, answer.id)

  const addAnswersMode = contract.addAnswersMode ?? 'DISABLED'

  const label = (
    <Row className={'items-center gap-1'}>
      <AnswerStatus contract={contract} answer={answer} />
      {answer.isOther ? (
        <span>
          Other <InfoTooltip className="text-ink-600!" text={OTHER_TOOLTIP_TEXT} />
        </span>
      ) : (
        <CreatorAndAnswerLabel
          text={answer.text}
          createdTime={answer.createdTime}
          creator={addAnswersMode === 'ANYONE' ? (answerCreator ?? false) : undefined}
          className={clsx('items-center text-sm leading-none! sm:text-base')}
        />
      )}
    </Row>
  )

  // Read-only while a resolution stands: the live market can show the
  // resolution a moment after the request that made it returns.
  if (settled) {
    return (
      <Col>
        <AnswerBar
          color={color}
          prob={prob}
          label={label}
          end={
            status && selectedResolution ? (
              <Row className="items-center">
                <PickLabel
                  resolution={selectedResolution}
                  percent={percent}
                  struck={status.kind === 'conflict'}
                  className="text-sm"
                />
                <StatusTag status={status} />
              </Row>
            ) : null
          }
        />
      </Col>
    )
  }

  const handleOutcomeSelect = (outcome: resolution | undefined) => {
    if (!outcome) {
      onRemoveResolution(answer.id)
    } else {
      onSelectResolution(answer.id, outcome)

      // A partial resolution starts at the answer's chance
      if (outcome === 'MKT' && !percentText)
        onSetPercentText(answer.id, `${Math.round(prob * 100)}`)
    }
  }

  return (
    <Col>
      <AnswerBar
        color={color}
        prob={prob}
        label={label}
        end={
          selectedResolution ? (
            <PickLabel resolution={selectedResolution} percent={percent} className="text-sm" />
          ) : null
        }
      />
      <div className="mt-2">
        <Row className="flex-wrap gap-4">
          {isAdmin && !isCreator && <ModActionTag admin className="self-start" />}
          <YesNoCancelSelector
            selected={selectedResolution as resolution | undefined}
            onSelect={handleOutcomeSelect}
          />

          {selectedResolution === 'MKT' && (
            <Row className="items-center gap-2">
              <span className="text-ink-500 text-sm">Resolve to</span>
              <PercentInput
                inputClassName="w-24 h-9"
                text={percentText ?? ''}
                ariaLabel={`Resolution percentage for ${answer.text}`}
                onChange={(text) => onSetPercentText(answer.id, text)}
              />
            </Row>
          )}

          {selectedResolution && (
            <Button color="gray-outline" size="xs" onClick={() => onRemoveResolution(answer.id)}>
              Remove
            </Button>
          )}
        </Row>
      </div>
      <hr className="border-ink-300 mb-2 mt-4" />
    </Col>
  )
}

function IndependentUnresolveAnswerItem(props: {
  contract: MultiContract
  answer: Answer
  color: string
  isSelected: boolean
  onToggle: (answerId: string) => void
}) {
  const { contract, answer, color, isSelected, onToggle } = props
  const answerCreator = useDisplayUserByIdOrAnswer(answer)
  const addAnswersMode = contract.addAnswersMode ?? 'DISABLED'
  const prob = getAnswerProbability(contract, answer.id)
  const isResolved = !!answer.resolution

  return (
    <Col>
      <AnswerBar
        color={color}
        prob={prob}
        label={
          <Row className={'items-center gap-1'}>
            <AnswerStatus contract={contract} answer={answer} />
            {answer.isOther ? (
              <span>
                Other <InfoTooltip className="text-ink-600!" text={OTHER_TOOLTIP_TEXT} />
              </span>
            ) : (
              <CreatorAndAnswerLabel
                text={answer.text}
                createdTime={answer.createdTime}
                creator={addAnswersMode === 'ANYONE' ? (answerCreator ?? false) : undefined}
                className={clsx('items-center text-sm leading-none! sm:text-base')}
              />
            )}
          </Row>
        }
        end={
          isResolved ? (
            <input
              className="checked:bg-primary-600!"
              type="checkbox"
              name="unresolve-opt"
              checked={isSelected}
              onChange={() => onToggle(answer.id)}
              value={answer.id}
            />
          ) : (
            <span className="text-ink-600 text-sm">Not resolved</span>
          )
        }
      />
    </Col>
  )
}
