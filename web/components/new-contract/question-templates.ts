import type { CreateableOutcomeType } from 'common/contract'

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
      'Resolves to the answer that does it. If none of them does, it resolves N/A and every bet is refunded.',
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
