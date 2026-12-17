import { CalendarIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import type { Editor } from '@tiptap/react'
import { useEffect, useState } from 'react'

import type { Contract, CreateableOutcomeType } from 'common/contract'
import type { Group } from 'common/group'
import { MAX_QUESTION_LENGTH } from 'common/contract'
import { Modal } from 'web/components/layout/modal'
import { ContractTopicsList } from 'web/components/topics/contract-topics-list'
import { NoTopicsYet, useClubHasTopics } from 'web/components/topics/no-topics'
import { TopicTag } from 'web/components/topics/topic-tag'
import { TextEditor } from 'web/components/widgets/editor'
import { InfoTip } from 'web/components/widgets/info-tip'
import { detectAmbiguousDates } from 'web/lib/util/date-ambiguity'
import { detectAmbiguousTemporalPhrases } from 'web/lib/util/temporal-ambiguity'
import { ValidationErrors } from 'web/lib/validation/contract-validation'
import { inputStyle } from './answer-fields'
import { FormState } from './contextual-editor-panel'
import { AddImageButton } from './add-image-button'
import { getMarketType } from './create-contract-types'
import { MarketTypeSuggestionBanner } from './market-type-suggestion-banner'
import { suggestMarketType } from './market-type-suggestions'
import type { QuestionTemplate } from './question-templates'
import { SimilarContractsSection } from './similar-contracts-section'
import { TemporalAmbiguityBanner } from './temporal-ambiguity-banner'

export function QuestionField(props: {
  state: FormState
  /** The template the question started from: its example shows as the placeholder. */
  template?: QuestionTemplate
  error?: string
  onEditQuestion: (question: string) => void
  onSwitchMarketType: (
    type: CreateableOutcomeType,
    shouldSumToOne?: boolean,
    addAnswersMode?: FormState['addAnswersMode'],
    removeOtherAnswer?: boolean
  ) => void
  similarContracts: Contract[]
  setSimilarContracts: (contracts: Contract[]) => void
  setDismissedSimilarContractTitles: (func: (titles: string[]) => string[]) => void
}) {
  const {
    state,
    template,
    error,
    onEditQuestion,
    onSwitchMarketType,
    similarContracts,
    setSimilarContracts,
    setDismissedSimilarContractTitles,
  } = props
  const { question, outcomeType, answers, addAnswersMode, shouldAnswersSumToOne } = state
  const [dismissedSuggestion, setDismissedSuggestion] = useState(false)
  const [dismissedDate, setDismissedDate] = useState(false)
  const [dismissedTime, setDismissedTime] = useState(false)
  const [touched, setTouched] = useState(false)
  const invalid = error || (touched && !question.trim() ? 'Enter a question.' : undefined)
  const example = template?.example ?? getMarketType(outcomeType)?.example
  const suggestion =
    outcomeType &&
    !dismissedSuggestion &&
    suggestMarketType(question, outcomeType, answers, addAnswersMode, shouldAnswersSumToOne)
  const date = !dismissedDate && detectAmbiguousDates(question)[0]
  const time = !dismissedTime && detectAmbiguousTemporalPhrases(question)[0]

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="market-preview-title-input" className="text-ink-1000 text-lg font-semibold">
          Question
        </label>
        <span className="text-ink-600 text-sm tabular-nums">
          {question.length} / {MAX_QUESTION_LENGTH}
        </span>
      </div>
      <textarea
        id="market-preview-title-input"
        value={question}
        onChange={(e) => onEditQuestion(e.target.value.replace(/[\r\n]+/g, ' '))}
        onBlur={(e) => setTouched(e.currentTarget.matches(':user-invalid') || !!question.length)}
        required
        aria-invalid={!!invalid}
        aria-describedby={invalid ? 'question-error' : 'question-hint'}
        placeholder={template?.example ?? "What's your question?"}
        className={inputStyle + ' min-h-20 text-lg font-semibold field-sizing-content sm:text-xl'}
        rows={2}
        maxLength={MAX_QUESTION_LENGTH}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
      <p id="question-error" className="text-error text-sm font-semibold" aria-live="polite">
        {invalid}
      </p>
      <p id="question-hint" className="text-ink-700 text-sm">
        {example ? 'Example · ' + example : 'Use a clear deadline and an outcome you can verify.'}
      </p>
      {similarContracts.length > 0 && outcomeType && (
        <SimilarContractsSection
          {...{
            similarContracts,
            setSimilarContracts,
            setDismissedSimilarContractTitles,
            outcomeType,
            question,
          }}
        />
      )}
      {date && (
        <div className="bg-primary-50 flex items-start gap-2 rounded-lg p-3 text-sm">
          <p className="flex-1">
            “{date.original}” can be read two ways. Spell out the month to make the date clear.
          </p>
          <button
            type="button"
            onClick={() => setDismissedDate(true)}
            className="rounded-sm p-1"
            aria-label="Dismiss date suggestion"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
      )}
      {time && (
        <TemporalAmbiguityBanner
          match={time}
          onApplyReplacement={(original, replacement) => {
            onEditQuestion(question.replace(original, replacement))
            setDismissedTime(true)
          }}
          onDismiss={() => setDismissedTime(true)}
        />
      )}
      {suggestion && (
        <MarketTypeSuggestionBanner
          suggestion={suggestion}
          onSwitchType={onSwitchMarketType}
          onDismiss={() => setDismissedSuggestion(true)}
        />
      )}
    </div>
  )
}

export function MarketRules(props: {
  poll: boolean
  editor: Editor | null
  deadline: string
  inherited: boolean
  onOpenCloseDateModal: () => void
  errors: ValidationErrors
}) {
  const { poll, editor, deadline, inherited, onOpenCloseDateModal, errors } = props
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const element = editor.view.dom
    element.setAttribute('role', 'textbox')
    element.setAttribute('aria-multiline', 'true')
    element.setAttribute('aria-labelledby', 'rule-label')
    element.setAttribute('aria-describedby', errors.description ? 'description-error' : 'rule-hint')
    element.setAttribute('aria-invalid', String(!!errors.description))
  }, [editor, errors.description])
  return (
    <section className="space-y-4">
      <div>
        <div className="mb-1 flex items-center gap-1">
          <h2 className="text-ink-1000 text-lg font-semibold">
            {poll ? 'When does voting close?' : 'When does betting close?'}
          </h2>
          <InfoTip title="Closing time">
            {poll
              ? 'After this time the poll stops accepting votes.'
              : 'Bets stop at this time. Once you know the result, come back to this market to choose the outcome.'}
          </InfoTip>
        </div>
        <button
          type="button"
          id="market-deadline"
          onClick={onOpenCloseDateModal}
          aria-describedby={errors.closeDate ? 'deadline-error' : undefined}
          data-invalid={!!errors.closeDate}
          className="bg-canvas-0 text-ink-900 border-ink-300 hover:border-primary-400 data-[invalid=true]:border-error flex min-h-12 w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-left"
        >
          <CalendarIcon className="text-primary-600 h-5 w-5" />
          <span className="sr-only">Close date </span>
          <span className="min-w-0 flex-1 font-medium">{deadline}</span>
          <span className="text-primary-700 font-semibold">Edit</span>
        </button>
        {inherited && (
          <p className="text-ink-700 mt-1 text-sm">
            Uses the linked market’s deadline when you publish.
          </p>
        )}
        {errors.closeDate && (
          <p id="deadline-error" className="text-error mt-1 text-sm font-semibold">
            {errors.closeDate}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <h2 id="rule-label" className="text-ink-1000 text-lg font-semibold">
          {poll ? 'About this poll' : 'How will you decide?'}
        </h2>
        <p id="rule-hint" className="text-ink-700 pb-1 text-sm">
          {poll
            ? 'Optional. Give members context before they vote.'
            : 'You’ll choose the result. Include the source you’ll check and what happens if it’s unclear.'}
        </p>
        {editor && (
          <div
            id="rule-editor"
            className="focus-within:ring-primary-500 rounded-lg focus-within:ring-2"
          >
            <TextEditor editor={editor} simple hideToolbar>
              <div className="mr-auto">
                <AddImageButton editor={editor} />
              </div>
            </TextEditor>
          </div>
        )}
        {errors.description && (
          <p id="description-error" className="text-error text-sm font-semibold">
            {errors.description}
          </p>
        )}
      </div>
    </section>
  )
}

export function MarketTopics({
  groups,
  update,
}: {
  groups: Group[]
  update: (value: Group[]) => void
}) {
  const [open, setOpen] = useState(false)
  const hasTopics = useClubHasTopics()
  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        {groups.map((topic) => (
          <TopicTag key={topic.id} topic={topic} location="create page" />
        ))}
        {hasTopics === false && groups.length === 0 ? (
          // Nothing to add yet: make the Club's first topic, and add it.
          <NoTopicsYet onCreate={(topic) => update([...groups, topic])} />
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="text-primary-700 inline-flex min-h-11 items-center gap-1 font-semibold"
          >
            <PlusIcon className="h-4 w-4" /> {groups.length ? 'Edit topics' : 'Add topics'}
          </button>
        )}
        <InfoTip title="Topics">
          Choose topics to help members find this market alongside related markets.
        </InfoTip>
      </div>
      <Modal open={open} setOpen={setOpen} size="md">
        <div className="bg-canvas-0 max-h-[70vh] overflow-auto rounded-xl p-5">
          <ContractTopicsList
            canEdit
            canEditTopic={() => true}
            topics={groups}
            addTopic={async (topic) => update([...groups, topic as Group])}
            removeTopic={async (topic) => update(groups.filter((g) => g.id !== topic.id))}
          />
          <button
            type="button"
            className="text-primary-700 min-h-11 font-semibold"
            onClick={() => setOpen(false)}
          >
            Done
          </button>
        </div>
      </Modal>
    </>
  )
}
