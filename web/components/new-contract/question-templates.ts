import type { CreateableOutcomeType } from 'common/contract'
import type { FormState } from './contextual-editor-panel'

// The four ways to start a question on Create (Q25). Picking one fills the
// question with its pattern, sets the answer format, starts the rules, and
// shows a family-friendly example as the question's placeholder.

/** A blank in a pattern, for the Member to replace with their own words. */
export const BLANK = '___'

export type QuestionTemplate = {
  id: 'will-by' | 'how-many' | 'who-will' | 'when-will'
  /** The question, with a BLANK for each part the Member fills in. */
  pattern: string
  outcomeType: CreateableOutcomeType
  /** A first rule that suits most questions of this shape. */
  rules: string
  /** A question of this shape, as placeholder text. */
  example: string
}

export const QUESTION_TEMPLATES: readonly QuestionTemplate[] = [
  {
    id: 'will-by',
    pattern: `Will ${BLANK} by ${BLANK}?`,
    outcomeType: 'BINARY',
    rules: 'Resolves YES if it happens by the date in the question, and NO if it hasn’t by then.',
    example: 'Will the sunflowers grow taller than Dad by August 1?',
  },
  {
    id: 'how-many',
    pattern: `How many ${BLANK}?`,
    outcomeType: 'MULTI_NUMERIC',
    rules: 'Resolves by the final count, once it’s known.',
    example: 'How many pancakes will we eat at Sunday breakfast?',
  },
  {
    id: 'who-will',
    pattern: `Who will ${BLANK}?`,
    outcomeType: 'MULTIPLE_CHOICE',
    rules:
      'Resolves to the answer that does it. If none of them does, the market is cancelled and every bet undone.',
    example: 'Who will win family game night on Friday?',
  },
  {
    id: 'when-will',
    pattern: `When will ${BLANK}?`,
    outcomeType: 'DATE',
    rules: 'Resolves by the date it first happens, once it’s known.',
    example: 'When will the first tomato ripen in our garden?',
  },
]

/** The pattern as a screen reader should say it: "Will blank by blank?". */
export const spokenPattern = (template: QuestionTemplate) =>
  template.pattern.replaceAll(BLANK, 'blank')

/** Whether the text still has a blank to fill in. */
export const hasBlank = (text: string) => text.includes(BLANK)

/** Where the first blank is, to select it for typing over. */
export function firstBlank(text: string): [number, number] | undefined {
  const start = text.indexOf(BLANK)
  return start < 0 ? undefined : [start, start + BLANK.length]
}

/**
 * Whether picking a template may replace this question: it's empty, or a
 * template's pattern no one has filled in yet. A Member's own words stay.
 */
export const canReplaceQuestion = (question: string) =>
  !question.trim() || QUESTION_TEMPLATES.some((t) => t.pattern === question.trim())

/** Whether this text is a template's rules, as it filled them in. */
export const isTemplateRules = (text: string) =>
  QUESTION_TEMPLATES.some((t) => t.rules === text.trim())

const USES_ANSWERS: readonly (CreateableOutcomeType | null)[] = ['MULTIPLE_CHOICE', 'POLL']
const USES_RANGE: readonly (CreateableOutcomeType | null)[] = [
  'MULTI_NUMERIC',
  'DATE',
  'PSEUDO_NUMERIC',
]

/**
 * What the Member has filled in that switching the draft to `to` would
 * clear, in words ("your 3 answers"), for a confirmation to name. The same
 * fields the Create panel's type change resets.
 */
export function formatWorkLost(
  state: Pick<
    FormState,
    'outcomeType' | 'answers' | 'answerProbs' | 'minString' | 'maxString' | 'unit'
  >,
  to: CreateableOutcomeType
): string[] {
  const { outcomeType, answers, answerProbs, minString, maxString, unit } = state
  if (outcomeType === to) return []
  const lost: string[] = []
  const written = answers.filter((a) => a.trim()).length
  if (USES_ANSWERS.includes(outcomeType) && !USES_ANSWERS.includes(to) && written > 0)
    lost.push(written === 1 ? 'your answer' : `your ${written} answers`)
  if (answerProbs?.length) lost.push('the starting chances you set')
  if (!USES_RANGE.includes(to) && (minString?.trim() || maxString?.trim())) lost.push('the range')
  if (to !== 'MULTI_NUMERIC' && unit?.trim()) lost.push('the unit')
  return lost
}

/** Whether switching the draft to `to` would clear anything the Member wrote. */
export const hasFormatWork = (
  state: Parameters<typeof formatWorkLost>[0],
  to: CreateableOutcomeType
) => formatWorkLost(state, to).length > 0

/** "Your 3 answers and the unit will be cleared." */
export function lostSentence(lost: string[]) {
  const list =
    lost.length < 2 ? lost.join('') : `${lost.slice(0, -1).join(', ')} and ${lost[lost.length - 1]}`
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} will be cleared.`
}
