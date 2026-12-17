import { ArrowUpIcon, PlusIcon, XMarkIcon } from '@heroicons/react/20/solid'
import { sum } from 'lodash'

import { MAX_ANSWERS, MAX_ANSWER_LENGTH } from 'common/answer'
import { roundAnswerProbs, withAnswerProbRemoved, withAnswerProbSet } from 'common/answer-probs'
import { MAX_MULTI_NUMERIC_ANSWERS } from 'common/multi-numeric'
import { getAnswerProbsError } from 'common/new-contract'
import { POLL_SEE_RESULTS_ANSWER } from 'web/components/answers/answer-constants'
import { AnswerProbInput } from 'web/components/answers/multiple-choice-answers'
import { InfoTip } from 'web/components/widgets/info-tip'
import type { ValidationErrors } from 'web/lib/validation/contract-validation'
import type { FormState } from './contextual-editor-panel'

export const inputStyle =
  'bg-canvas-0 text-ink-1000 border-ink-300 focus:border-primary-500 focus:ring-primary-500 aria-invalid:border-scarlet-500 w-full rounded-lg border px-3 py-2 text-base min-h-11'

export function AnswerFields(props: {
  state: FormState
  errors: ValidationErrors
  onEdit: (answers: string[], probabilities?: number[]) => void
  onToggleSeeResults: () => void
}) {
  const { state, errors, onEdit, onToggleSeeResults } = props
  const { answers, answerProbs, addAnswersMode, shouldAnswersSumToOne = true, outcomeType } = state
  const mc = outcomeType === 'MULTIPLE_CHOICE'
  const poll = outcomeType === 'POLL'
  const name = poll ? 'Option' : mc ? 'Answer' : 'Range'
  const limit =
    mc || poll ? MAX_ANSWERS - Number(poll && !!state.includeSeeResults) : MAX_MULTI_NUMERIC_ANSWERS
  const hasOther = mc && !!addAnswersMode && addAnswersMode !== 'DISABLED' && shouldAnswersSumToOne
  const minimum = mc && addAnswersMode && addAnswersMode !== 'DISABLED' ? Number(!hasOther) : 2
  const count = answers.filter((a) => a.trim()).length
  const probabilities = answerProbs?.filter((_, i) => !!answers[i]?.trim())
  const total = sum(probabilities)
  const probabilityError =
    probabilities &&
    getAnswerProbsError({
      answerProbs: probabilities,
      numAnswers: count,
      shouldAnswersSumToOne,
      hasOtherAnswer: hasOther,
    })
  const equalShare = (named: number) =>
    !shouldAnswersSumToOne ? 50 : total > 0 ? total / named : 100 / (named + Number(hasOther))
  const changeText = (index: number, text: string) => {
    const changed = answers.map((a, i) => (i === index ? text : a))
    if (!answerProbs || !!text.trim() === !!answers[index].trim())
      return onEdit(changed, answerProbs)
    // A blank slot holds no probability. Redistribute it only among named answers.
    const share = text.trim() ? equalShare(count + 1) : 0
    onEdit(
      changed,
      shouldAnswersSumToOne
        ? withAnswerProbSet(answerProbs, index, share)
        : answerProbs.map((p, i) => (i === index ? share : p))
    )
  }
  const focus = (i: number) =>
    requestAnimationFrame(() => document.getElementById('answer-input-' + i)?.focus())
  const add = () => {
    if (answers.length >= limit) return
    onEdit([...answers, ''], answerProbs && [...answerProbs, 0])
    focus(answers.length)
  }
  const remove = (index: number) => {
    if (answers.length <= minimum) return
    onEdit(
      answers.filter((_, i) => i !== index),
      answerProbs &&
        (shouldAnswersSumToOne
          ? withAnswerProbRemoved(answerProbs, index)
          : answerProbs.filter((_, i) => i !== index))
    )
    focus(Math.max(0, index - 1))
  }
  const moveUp = (index: number) => {
    const swap = <T,>(values: T[]) =>
      values.map((v, i) => (i === index ? values[i - 1] : i === index - 1 ? values[index] : v))
    onEdit(swap(answers), answerProbs && swap(answerProbs))
    focus(index - 1)
  }
  return (
    <fieldset id="answers-section" className="min-w-0 space-y-2">
      <legend className="text-ink-1000 font-semibold">
        {poll ? 'Poll options' : mc ? 'Answers' : 'Answer ranges'}
      </legend>
      {answers.map((answer, i) => (
        <div key={i} className="flex items-center gap-1 sm:gap-2">
          <label
            htmlFor={'answer-input-' + i}
            className="text-ink-700 w-5 shrink-0 text-center font-semibold tabular-nums"
          >
            <span className="sr-only">{name} </span>
            {i + 1}
          </label>
          <textarea
            id={'answer-input-' + i}
            className={inputStyle + ' min-w-0 flex-1 field-sizing-content'}
            placeholder={name + ' ' + (i + 1)}
            rows={1}
            maxLength={MAX_ANSWER_LENGTH}
            value={answer}
            aria-invalid={!!errors.answers}
            aria-describedby={errors.answers ? 'answers-error' : undefined}
            onChange={(e) => changeText(i, e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.key !== 'Enter' || e.shiftKey) return
              e.preventDefault()
              if (i === answers.length - 1) add()
              else focus(i + 1)
            }}
          />
          {i > 0 && (
            <button
              type="button"
              onClick={() => moveUp(i)}
              className="text-ink-600 hover:bg-canvas-50 flex h-11 w-8 shrink-0 items-center justify-center rounded-lg sm:w-11"
              aria-label={'Move ' + name.toLowerCase() + ' ' + (i + 1) + ' up'}
            >
              <ArrowUpIcon className="h-4 w-4" />
            </button>
          )}
          {answers.length > minimum && (
            <button
              type="button"
              onClick={() => remove(i)}
              className="text-ink-600 hover:bg-canvas-50 flex h-11 w-8 shrink-0 items-center justify-center rounded-lg sm:w-11"
              aria-label={'Remove ' + name.toLowerCase() + ' ' + (i + 1)}
            >
              <XMarkIcon className="h-5 w-5" />
            </button>
          )}
        </div>
      ))}
      {hasOther && (
        <p className="text-ink-700 text-sm">“Other” covers outcomes added after publishing.</p>
      )}
      {errors.answers && (
        <p id="answers-error" className="text-scarlet-600 text-sm font-semibold">
          {errors.answers}
        </p>
      )}
      {answers.length < limit && (
        <button
          type="button"
          className="text-primary-700 inline-flex min-h-11 items-center gap-1 font-semibold"
          onClick={add}
        >
          <PlusIcon className="h-4 w-4" /> Add {name.toLowerCase()}
        </button>
      )}
      {poll &&
        (!state.pollType || state.pollType === 'single') &&
        !answers.some((a) => a.toLowerCase().trim() === POLL_SEE_RESULTS_ANSWER.toLowerCase()) && (
          <label htmlFor="see-results" className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              id="see-results"
              checked={!!state.includeSeeResults}
              onChange={onToggleSeeResults}
              disabled={answers.length >= MAX_ANSWERS && !state.includeSeeResults}
            />
            Add “See results” as an option
          </label>
        )}
      {mc && (!!count || answerProbs) && (
        <>
          <div className="flex items-center gap-1">
            <label className="flex min-h-11 items-center gap-2 font-medium" htmlFor="set-probs">
              <input
                type="checkbox"
                id="set-probs"
                checked={!!answerProbs}
                onChange={(e) =>
                  onEdit(
                    answers,
                    e.target.checked
                      ? roundAnswerProbs(answers.map((a) => (a.trim() ? equalShare(count) : 0)))
                      : undefined
                  )
                }
              />
              Set starting probabilities
            </label>
            <InfoTip title="Starting probabilities">
              {shouldAnswersSumToOne
                ? 'By default, each answer has the same chance. The total must be 100%, including Other.'
                : 'Each answer starts at 50% by default. The chances are independent.'}
            </InfoTip>
          </div>
          {answerProbs && (
            <div id="probability-fields" className="space-y-2">
              {answers.map(
                (answer, i) =>
                  answer.trim() && (
                    <div key={i} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 wrap-break-word">{answer}</span>
                      <AnswerProbInput
                        className="min-h-11"
                        label={'Starting chance for ' + answer}
                        prob={answerProbs[i] ?? 0}
                        onChange={(prob) =>
                          onEdit(
                            answers,
                            answerProbs.map((p, j) => (j === i ? prob : p))
                          )
                        }
                      />
                    </div>
                  )
              )}
              {shouldAnswersSumToOne && (
                <p className="text-ink-700 text-sm">
                  {hasOther
                    ? Math.round((100 - total) * 10) / 10 + '% left for Other'
                    : 'Total ' + Math.round(total * 10) / 10 + '%'}
                </p>
              )}
              {probabilityError && (
                <p className="text-scarlet-600 text-sm font-semibold">{probabilityError}</p>
              )}
            </div>
          )}
        </>
      )}
    </fieldset>
  )
}
