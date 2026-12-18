import { sortBy, sum } from 'lodash'
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { CheckIcon, MagnifyingGlassIcon, XCircleIcon } from '@heroicons/react/20/solid'
import { MultiContract } from 'common/contract'
import { Col } from '../layout/col'
import { APIError, api } from 'web/lib/api/api'
import { Row } from '../layout/row'
import { ChooseCancelSelector } from '../bet/yes-no-selector'
import { ResolveConfirmationButton } from '../buttons/confirmation-button'
import { removeUndefinedProps } from 'common/util/object'
import { searchInAny } from 'common/util/search-text'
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
import { getAnswerColor } from 'web/components/charts/contract/answer-colors'
import { YesNoCancelSelector } from '../bet/yes-no-selector'
import { resolution } from 'common/contract'
import { GradientContainer } from '../widgets/gradient-container'
import { ModActionTag } from '../moderation/mod-action'
import {
  compareAnswerResolution,
  type ResolutionChoice,
  useIndependentResolutionSession,
} from './independent-resolution-session'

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

  const session = useIndependentResolutionSession()
  const { choices, results, review, setReview, processing, error } = session
  const draft = Object.entries(choices)
  const selectedCount = draft.length
  const remaining = draft.filter(([id]) => !results[id]).length
  const close = () => {
    session.discard()
    onClose()
  }

  if (review || contract.isResolved) {
    const finished = !processing && (remaining === 0 || contract.isResolved)
    const receipt = draft.length
      ? draft.map(([id, choice]) => {
          const answer = answers.find((a) => a.id === id)
          return {
            id,
            choice,
            answer,
            result:
              results[id] ??
              (contract.isResolved ? compareAnswerResolution(choice, answer ?? {}) : undefined),
          }
        })
      : answers.flatMap((answer) =>
          answer.resolution
            ? [
                {
                  id: answer.id,
                  answer,
                  choice: {
                    outcome: answer.resolution,
                    percent:
                      answer.resolution === 'MKT' && answer.resolutionProbability != null
                        ? answer.resolutionProbability * 100
                        : undefined,
                  },
                  result: undefined,
                },
              ]
            : []
        )
    const hasConflict = receipt.some(({ result }) => result?.status === 'conflict')
    return (
      <GradientContainer resolvePanel={!inModal}>
        <Col className="gap-3">
          <Row className="items-center justify-between gap-2">
            <h3 className="text-lg font-semibold">
              {processing
                ? 'Processing resolutions…'
                : finished
                  ? hasConflict
                    ? 'Resolutions complete with differences'
                    : 'Resolutions complete'
                  : remaining < selectedCount
                    ? 'Continue resolution'
                    : 'Confirm resolution'}
            </h3>
            <Button color="gray-outline" size="sm" onClick={close}>
              Close
            </Button>
          </Row>
          <div className="border-ink-200 max-h-60 overflow-y-auto rounded-sm border p-2">
            {receipt.map(({ id, choice, result, answer }) => {
              const recorded = result && result.status !== 'submitted' ? result.recorded : undefined
              return (
                <div
                  key={id}
                  className="border-ink-100 flex items-center justify-between gap-2 border-b py-2 last:border-0"
                >
                  <div className="font-medium">{answer?.text ?? id}</div>
                  <Col className="items-end text-right">
                    {result?.status === 'conflict' || result?.status === 'unavailable' ? (
                      <>
                        <span className="font-medium">
                          {result.status === 'conflict'
                            ? 'Resolved differently'
                            : 'Already resolved'}
                        </span>
                        <span>
                          Recorded:{' '}
                          {recorded ? resolutionChoiceLabel(recorded) : 'Outcome unavailable'}
                        </span>
                        <span className="text-ink-600">
                          Selected: {resolutionChoiceLabel(choice)}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="font-semibold">
                          {resolutionChoiceLabel(recorded ?? choice)}
                        </span>
                        {result?.status === 'submitted' && <span>Completed</span>}
                        {(result?.status === 'already-resolved' || !draft.length) && (
                          <span>Already resolved</span>
                        )}
                        {processing === id && <span>Processing…</span>}
                      </>
                    )}
                  </Col>
                </div>
              )
            })}
          </div>
          {error && !finished && (
            <div className="text-error" role="alert">
              {error}
            </div>
          )}
          <Row className="justify-end gap-3">
            {!processing && !finished && (
              <>
                {!contract.isResolved && (
                  <Button color="gray-outline" onClick={() => setReview(false)}>
                    Back
                  </Button>
                )}
                <Button color="indigo" onClick={session.submit}>
                  {remaining < selectedCount ? 'Continue resolving' : 'Submit all resolutions'}
                </Button>
              </>
            )}
            {finished && (
              <Button color="green" onClick={close}>
                Done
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
          onClose={close}
        />

        <ResolutionSearchInput query={query} setQuery={setQuery} />

        <Col className="gap-2">
          {filteredAnswers.map((answer) => (
            <IndependentResolutionAnswerItem
              key={answer.id}
              contract={contract}
              answer={answer}
              color={getAnswerColor(answer)}
              isAdmin={isAdmin}
              selectedResolution={choices[answer.id]?.outcome}
              resolutionProb={choices[answer.id]?.percent}
              onSelectResolution={session.select}
              onRemoveResolution={session.remove}
              onSetResolutionProb={session.setPercent}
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
            <div>
              <span className="font-medium">{selectedCount}</span> answer
              {selectedCount !== 1 ? 's' : ''} selected for resolution
            </div>
            <Button color="indigo" disabled={selectedCount === 0} onClick={() => setReview(true)}>
              Review & submit
            </Button>
          </Row>
        </div>
      </Col>
    </GradientContainer>
  )
}

const resolutionChoiceLabel = ({ outcome, percent }: ResolutionChoice) =>
  outcome === 'MKT'
    ? percent == null
      ? 'Partial percentage unavailable'
      : `${Number(percent.toPrecision(15))}%`
    : outcome === 'CANCEL'
      ? 'Cancelled'
      : outcome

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
  resolutionProb?: number
  onSelectResolution: (answerId: string, resolution: resolution) => void
  onRemoveResolution: (answerId: string) => void
  onSetResolutionProb: (answerId: string, prob?: number) => void
}) {
  const {
    contract,
    answer,
    color,
    isAdmin,
    selectedResolution,
    resolutionProb,
    onSelectResolution,
    onRemoveResolution,
    onSetResolutionProb,
  } = props

  const answerCreator = useDisplayUserByIdOrAnswer(answer)
  const user = useUser()
  const isCreator = user?.id === contract.creatorId

  const prob = getAnswerProbability(contract, answer.id)

  const addAnswersMode = contract.addAnswersMode ?? 'DISABLED'

  // Skip already resolved answers
  if (answer.resolution) {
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
          end={null}
        />
      </Col>
    )
  }

  const handleOutcomeSelect = (outcome: resolution | undefined) => {
    if (!outcome) {
      onRemoveResolution(answer.id)
    } else {
      onSelectResolution(answer.id, outcome)

      // Set default probability if MKT selected
      if (outcome === 'MKT' && resolutionProb == null) {
        onSetResolutionProb(answer.id, Math.round(prob * 100))
      }
    }
  }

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
          selectedResolution ? (
            <div
              className={clsx(
                'text-sm font-semibold',
                selectedResolution === 'YES'
                  ? 'text-teal-700'
                  : selectedResolution === 'NO'
                    ? 'text-scarlet-700'
                    : 'text-ink-700'
              )}
            >
              {selectedResolution}
              {selectedResolution === 'MKT' && resolutionProb != null && ` ${resolutionProb}%`}
            </div>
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
              <AmountInput
                inputClassName="w-20 h-9"
                label="%"
                amount={resolutionProb}
                allowFloat
                ariaLabel={`Resolution percentage for ${answer.text}`}
                onChangeAmount={(value) => onSetResolutionProb(answer.id, value)}
                disableClearButton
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
