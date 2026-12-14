import type { CreateableOutcomeType } from 'common/contract'

export const marketTypes = {
  BINARY: { label: 'Yes or no', example: 'Will it rain during our picnic on Saturday?' },
  MULTIPLE_CHOICE: {
    label: 'Multiple choice',
    example: 'Which team will win the league this season?',
  },
  POLL: { label: 'Poll', example: 'Where should we meet for dinner?' },
  MULTI_NUMERIC: { label: 'Number', example: 'How many people will finish the race?' },
  DATE: { label: 'Date', example: 'When will the first snow fall this winter?' },
} as const

export function getMarketType(type: CreateableOutcomeType | null) {
  return type && type in marketTypes ? marketTypes[type as keyof typeof marketTypes] : undefined
}
