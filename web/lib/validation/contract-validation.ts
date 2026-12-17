import { OutcomeType, PollType } from 'common/contract'
import dayjs from 'dayjs'
import { JSONContent } from '@tiptap/core'
import { getAnswerProbsError } from 'common/new-contract'
import { formatMoney } from 'common/util/format'

type ContractFormState = {
  question: string
  outcomeType: OutcomeType
  description?: JSONContent
  answers: string[]
  closeDate?: string
  closeHoursMinutes?: string
  neverCloses: boolean
  visibility: 'public' | 'unlisted'
  liquidityTier: number
  shouldAnswersSumToOne?: boolean
  addAnswersMode?: 'DISABLED' | 'ONLY_CREATOR' | 'ANYONE'
  answerProbs?: number[]
  probability?: number
  totalBounty?: number
  min?: number
  max?: number
  minString?: string
  maxString?: string
  unit?: string
  midpoints?: number[]
  initialValue?: number
  isLogScale?: boolean
  precision?: number
  pollType?: PollType
  maxSelections?: number
}

export type ValidationErrors = {
  [key: string]: string
}

type ValidationWarnings = {
  [key: string]: string
}

type ValidationResult = {
  errors: ValidationErrors
  warnings: ValidationWarnings
  isValid: boolean
}

const MAX_QUESTION_LENGTH = 120
const MAX_DESCRIPTION_LENGTH = 16000
const MIN_ANSWERS = 2
const MIN_BOUNTY = 100

export function validateContractForm(
  state: ContractFormState
): ValidationResult {
  const errors: ValidationErrors = {}
  const warnings: ValidationWarnings = {}

  const {
    question,
    outcomeType,
    description,
    answers,
    closeDate,
    neverCloses,
    totalBounty,
    min,
    max,
    initialValue,
    precision,
  } = state

  // Question validation
  if (!question || question.trim().length === 0) {
    errors.question = 'Question is required'
  } else if (question.length > MAX_QUESTION_LENGTH) {
    errors.question = `Question must be ${MAX_QUESTION_LENGTH} characters or less`
  }

  // Description validation
  if (description) {
    const descriptionText = JSON.stringify(description)
    if (descriptionText.length > MAX_DESCRIPTION_LENGTH) {
      errors.description = `Description is too long (max ${MAX_DESCRIPTION_LENGTH} characters)`
    }
  }

  if (!neverCloses && outcomeType !== 'STONK' && outcomeType !== 'BOUNTIED_QUESTION') {
    const deadlineError = validateDeadline(closeDate, state.closeHoursMinutes, outcomeType === 'POLL')
    if (deadlineError) errors.closeDate = deadlineError
  }

  if (['MULTIPLE_CHOICE', 'POLL', 'DATE', 'MULTI_NUMERIC'].includes(outcomeType)) {
    const named = answers.map((answer) => answer.trim().toLowerCase()).filter(Boolean)
    if (new Set(named).size !== named.length) errors.answers = 'Give each answer a different name.'
    if (outcomeType === 'POLL' && state.pollType === 'multi-select' && state.maxSelections !== undefined &&
      (!Number.isInteger(state.maxSelections) || state.maxSelections < 1 || state.maxSelections > named.length)
    ) errors.maxSelections = 'Choose a whole number from 1 to the number of poll options.'
  }

  // Type-specific validation
  switch (outcomeType) {
    case 'MULTIPLE_CHOICE': {
      const nonEmptyAnswers = answers
        ? answers.filter((a) => a.trim().length > 0)
        : []

      // Backend rules:
      // 1. If addAnswersMode is DISABLED (or undefined): need 2 user answers
      // 2. If addAnswersMode is enabled: need 1 total (user answers + Other if applicable)
      const addAnswersModeEnabled =
        state.addAnswersMode === 'ONLY_CREATOR' ||
        state.addAnswersMode === 'ANYONE'

      if (!addAnswersModeEnabled) {
        // Must have 2 user answers
        if (nonEmptyAnswers.length < MIN_ANSWERS) {
          errors.answers = `At least ${MIN_ANSWERS} answers are required`
        }
      } else {
        // addAnswersMode is enabled - "Other" is added when shouldAnswersSumToOne
        const hasOtherAnswer = state.shouldAnswersSumToOne === true
        const totalAnswers = nonEmptyAnswers.length + (hasOtherAnswer ? 1 : 0)
        if (totalAnswers < 1) {
          errors.answers = 'At least 1 answer is required'
        }
      }

      // Manually set starting probabilities, if the creator turned them on.
      // Blank answer slots get dropped on submit, so their probability goes too.
      if (state.answerProbs) {
        const namedAnswerProbs = state.answerProbs.filter(
          (_, i) => !!answers?.[i]?.trim()
        )
        const answerProbsError = getAnswerProbsError({
          answerProbs: namedAnswerProbs,
          numAnswers: nonEmptyAnswers.length,
          shouldAnswersSumToOne: state.shouldAnswersSumToOne ?? true,
          hasOtherAnswer:
            addAnswersModeEnabled && state.shouldAnswersSumToOne === true,
        })
        if (answerProbsError) errors.answerProbs = answerProbsError
      }
      break
    }

    case 'POLL':
      if (!answers || answers.length < MIN_ANSWERS) {
        errors.answers = `At least ${MIN_ANSWERS} answers are required`
      } else {
        const nonEmptyAnswers = answers.filter((a) => a.trim().length > 0)
        if (nonEmptyAnswers.length < MIN_ANSWERS) {
          errors.answers = `At least ${MIN_ANSWERS} non-empty answers are required`
        }
      }

      break

    case 'MULTI_NUMERIC':
      if (min === undefined || max === undefined) {
        errors.range = 'Min and max values are required'
      } else if (min >= max) {
        errors.range = 'Max must be greater than min'
      }

      if (!answers || answers.length < MIN_ANSWERS) {
        errors.answers = `At least ${MIN_ANSWERS} answers are required`
      } else {
        const nonEmptyAnswers = answers.filter((a) => a.trim().length > 0)

        // Check every non-empty range has a midpoint
        if (
          !state.midpoints ||
          state.midpoints.length < nonEmptyAnswers.length ||
          state.midpoints.some((m) => !Number.isFinite(m))
        ) {
          errors.answers =
            'Each range needs a number, like "10 - 20" or "Above 50"'
        } else if (nonEmptyAnswers.length < MIN_ANSWERS) {
          errors.answers = `At least ${MIN_ANSWERS} non-empty answers are required`
        }
      }
      break

    case 'DATE':
      // Date markets need date range strings
      if (!state.minString || !state.maxString) {
        errors.range = 'Start and end dates are required'
      }

      if (!answers || answers.length < MIN_ANSWERS) {
        errors.answers = `At least ${MIN_ANSWERS} answers are required`
      } else {
        const nonEmptyAnswers = answers.filter((a) => a.trim().length > 0)

        // Check every non-empty range has a midpoint
        if (
          !state.midpoints ||
          state.midpoints.length < nonEmptyAnswers.length ||
          state.midpoints.some((m) => !Number.isFinite(m))
        ) {
          errors.answers =
            'Each range needs a date, like "2026", "Q1 2026", "Jan 2026" or "Before 2027"'
        } else if (nonEmptyAnswers.length < MIN_ANSWERS) {
          errors.answers = `At least ${MIN_ANSWERS} non-empty answers are required`
        }
      }
      break

    case 'PSEUDO_NUMERIC':
      if (min === undefined || max === undefined) {
        errors.range = 'Min and max values are required'
      } else if (min >= max) {
        errors.range = 'Max must be greater than min'
      } else if (max - min < 0.01) {
        errors.range = 'Range must be at least 0.01'
      }

      if (
        initialValue !== undefined &&
        min !== undefined &&
        max !== undefined
      ) {
        if (initialValue < min || initialValue > max) {
          errors.initialValue = 'Initial value must be between min and max'
        }
      }
      break

    case 'NUMBER':
      if (min === undefined || max === undefined) {
        errors.range = 'Min and max values are required'
      } else if (min >= max) {
        errors.range = 'Max must be greater than min'
      }

      if (precision !== undefined) {
        if (precision < 1 || precision > 50) {
          errors.precision = 'Precision must be between 1 and 50'
        }
      }
      break

    case 'BOUNTIED_QUESTION':
      if (!totalBounty || totalBounty < MIN_BOUNTY) {
        errors.totalBounty = `Bounty must be at least ${formatMoney(MIN_BOUNTY)}`
      }
      break

    case 'BINARY':
      // Binary markets always need a close date unless it's a STONK
      if (!neverCloses && !closeDate) {
        errors.closeDate = 'Close date is required'
      }
      break
  }

  return {
    errors,
    warnings,
    isValid: Object.keys(errors).length === 0,
  }
}

// Compare the exact local minute that will be sent to the API. A local time in
// a daylight-saving gap otherwise rolls forward silently in the Date constructor.
export function validateDeadline(date?: string, time = '23:59', allowNever = false) {
  if (!date) return allowNever ? undefined : 'Choose a close date.'
  const local = date + 'T' + time
  const instant = new Date(local)
  if (!Number.isFinite(instant.getTime()) || dayjs(instant).format('YYYY-MM-DDTHH:mm') !== local)
    return 'Choose a valid date and time in your time zone.'
  if (instant.getTime() <= Date.now()) return 'Close date must be in the future'
  return undefined
}
