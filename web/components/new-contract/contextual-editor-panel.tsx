import type { CreateableOutcomeType, PollType } from 'common/contract'
import type { Group } from 'common/group'
import type { MarketLinkRelation } from 'common/market-links'
import { PollsDontCountNotice } from 'web/components/home/polls-dont-count-notice'
import { InfoTip } from 'web/components/widgets/info-tip'
import type { ValidationErrors } from 'web/lib/validation/contract-validation'
import { inputStyle } from './answer-fields'

export type FormState = {
  question: string
  outcomeType: CreateableOutcomeType | null
  description?: string
  answers: string[]
  closeDate?: string
  closeHoursMinutes?: string
  neverCloses: boolean
  // Persist creator intent so reloading a linked draft preserves its close time.
  hasManuallyEditedCloseDate?: boolean
  // Parent whose deadline was loaded for preview; this is not an override.
  inheritedCloseTimeFrom?: string
  selectedGroups: Group[]
  visibility: 'public' | 'unlisted'
  liquidityTier: number
  // The cover emoji the creator picked; unset, the card guesses one.
  coverEmoji?: string
  // The cover image the creator uploaded, as the path the upload gave.
  coverImageUrl?: string
  shouldAnswersSumToOne?: boolean
  addAnswersMode?: 'DISABLED' | 'ONLY_CREATOR' | 'ANYONE'
  // Starting probability of each answer, in percent. Undefined means an even split.
  answerProbs?: number[]
  probability?: number
  min?: number
  max?: number
  minString?: string
  maxString?: string
  unit?: string
  midpoints?: number[]
  isAnnouncement?: boolean
  isChangeLog?: boolean
  includeSeeResults?: boolean // For POLLs - adds "See results" option
  // Poll-specific options
  pollType?: PollType // 'single' | 'multi-select' | 'ranked-choice'
  maxSelections?: number // For multi-select polls
  // The market this one is about (common/market-links), and how.
  linkedToContractId?: string
  linkRelation?: MarketLinkRelation
}

export function ContextualEditorPanel(props: {
  state: FormState
  update: (field: string, value: unknown) => void
  errors: ValidationErrors
  toggleSumToOne: () => void
  generateRanges: () => void
  setAddMode: (value: NonNullable<FormState['addAnswersMode']>) => void
}) {
  const { state, update, errors, toggleSumToOne, generateRanges, setAddMode } = props
  const { outcomeType, shouldAnswersSumToOne, addAnswersMode, pollType, probability, answers } =
    state
  if (outcomeType === 'BINARY')
    return (
      <details className="text-ink-700">
        <summary className="text-primary-700 min-h-11 cursor-pointer py-2 font-semibold">
          Starting chance · {probability ?? 50}% Yes
        </summary>
        <p className="text-sm">
          Leave this at 50% if you’re unsure. The chance changes as members bet.
        </p>
        <div className="flex items-center gap-3">
          <label htmlFor="initial-probability">Yes</label>
          <input
            id="initial-probability"
            aria-label="Starting chance of Yes"
            type="range"
            min={5}
            max={95}
            className="accent-primary-600 h-11 w-full min-w-0 flex-1"
            value={probability ?? 50}
            onChange={(e) => update('probability', Number(e.target.value))}
          />
          <output
            htmlFor="initial-probability"
            className="text-primary-700 font-semibold tabular-nums"
          >
            {probability ?? 50}%
          </output>
        </div>
      </details>
    )
  if (outcomeType === 'MULTIPLE_CHOICE')
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="answer-winners" className="font-semibold">
            Can more than one answer win?
          </label>
          <select
            id="answer-winners"
            className={inputStyle + ' mt-1'}
            value={shouldAnswersSumToOne ? 'single' : 'multiple'}
            onChange={toggleSumToOne}
          >
            <option value="single">No, one winner</option>
            <option value="multiple">Yes, decide each separately</option>
          </select>
        </div>
        <div>
          <label htmlFor="extra-answers" className="font-semibold">
            Who can add answers later?
          </label>
          <select
            id="extra-answers"
            className={inputStyle + ' mt-1'}
            value={addAnswersMode ?? 'DISABLED'}
            onChange={(e) => setAddMode(e.target.value as NonNullable<FormState['addAnswersMode']>)}
          >
            <option value="DISABLED">No one</option>
            <option value="ONLY_CREATOR">Only me</option>
            <option value="ANYONE">Any member</option>
          </select>
        </div>
      </div>
    )
  if (outcomeType === 'POLL')
    return (
      <div className="space-y-2">
        <p className="text-ink-700 text-sm">Members vote without placing bets.</p>
        <PollsDontCountNotice />
        <label htmlFor="poll-type" className="block font-semibold">
          Voting method
        </label>
        <select
          id="poll-type"
          className={inputStyle}
          value={pollType ?? 'single'}
          onChange={(e) => {
            update('pollType', e.target.value)
            if (e.target.value !== 'single') update('includeSeeResults', false)
          }}
        >
          <option value="single">Choose one option</option>
          <option value="multi-select">Choose multiple options</option>
          <option value="ranked-choice">Rank the options</option>
        </select>
        {pollType === 'multi-select' && (
          <>
            <label htmlFor="max-selections" className="block font-semibold">
              Maximum votes per member (optional)
            </label>
            <input
              id="max-selections"
              type="number"
              inputMode="numeric"
              min={1}
              max={answers.filter((a) => a.trim()).length}
              aria-invalid={!!errors.maxSelections}
              aria-describedby={errors.maxSelections ? 'votes-error' : undefined}
              placeholder="All options"
              value={state.maxSelections ?? ''}
              className={inputStyle}
              onChange={(e) =>
                update('maxSelections', e.target.value ? Number(e.target.value) : undefined)
              }
            />
            {errors.maxSelections && (
              <p id="votes-error" className="text-error text-sm font-semibold">
                {errors.maxSelections}
              </p>
            )}
          </>
        )}
      </div>
    )
  const date = outcomeType === 'DATE'
  return (
    <fieldset className="space-y-2">
      <legend className="text-ink-1000 font-semibold">
        {date ? 'Dates to consider' : 'Possible values'}
      </legend>
      {date && (
        <p className="text-ink-700 text-sm">
          Use years, quarters or months such as Q1 2028 or March 2028.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(['min', 'max'] as const).map((key) => {
          const id = key === 'min' ? 'range-start' : 'range-end'
          const field = date ? (key === 'min' ? 'minString' : 'maxString') : key
          return (
            <label key={key} htmlFor={id} className="min-w-28 flex-1">
              {date ? (key === 'min' ? 'Start' : 'End') : key === 'min' ? 'Minimum' : 'Maximum'}
              <input
                id={id}
                type={date ? 'text' : 'number'}
                className={inputStyle + ' mt-1'}
                step={date ? undefined : 'any'}
                aria-invalid={!!errors.range}
                aria-describedby={errors.range ? 'range-error' : undefined}
                value={state[field] ?? ''}
                onChange={(e) =>
                  update(
                    field,
                    date ? e.target.value : e.target.value ? Number(e.target.value) : undefined
                  )
                }
              />
            </label>
          )
        })}
        {!date && (
          <label htmlFor="market-unit" className="min-w-28 flex-1">
            Unit (optional)
            <input
              id="market-unit"
              className={inputStyle + ' mt-1'}
              type="text"
              value={state.unit ?? ''}
              onChange={(e) => update('unit', e.target.value)}
            />
          </label>
        )}
      </div>
      {errors.range && (
        <p id="range-error" className="text-error text-sm font-semibold">
          {errors.range}
        </p>
      )}
      {outcomeType !== 'PSEUDO_NUMERIC' && (
        <>
          <div className="flex items-center gap-1">
            <label htmlFor="range-style" className="font-medium">
              Range format
            </label>
            <InfoTip title="Range format">
              With separate ranges, one answer wins. With thresholds, several predictions can be
              right.
            </InfoTip>
          </div>
          <select
            id="range-style"
            value={shouldAnswersSumToOne ? 'single' : 'multiple'}
            className={inputStyle}
            onChange={toggleSumToOne}
          >
            <option value="single">Separate ranges</option>
            <option value="multiple">{date ? 'Before each date' : 'Above each number'}</option>
          </select>
          <button
            type="button"
            id="generate-ranges"
            onClick={generateRanges}
            className="text-primary-700 min-h-11 font-semibold"
          >
            {answers.length ? 'Regenerate answer ranges' : 'Generate answer ranges'}
          </button>
        </>
      )}
    </fieldset>
  )
}
