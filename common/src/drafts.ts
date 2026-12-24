import { Visibility, PollType, add_answers_mode } from './contract'
import { Group } from './group'
import { CreateableOutcomeType } from './contract'
import { MarketLinkRelation } from './market-links'

export type MarketDraft = {
  id: number
  data: {
    question: string
    description?: string
    outcomeType: CreateableOutcomeType
    answers: string[]
    liquidityTier?: number
    shouldAnswersSumToOne?: boolean
    addAnswersMode?: add_answers_mode
    answerProbs?: number[]
    probability?: number
    min?: number
    max?: number
    minString?: string
    maxString?: string
    unit?: string
    includeSeeResults?: boolean
    pollType?: PollType
    maxSelections?: number
    closeDate?: string
    closeHoursMinutes?: string
    neverCloses?: boolean
    hasManuallyEditedCloseDate?: boolean
    inheritedCloseTimeFrom?: string
    linkedToContractId?: string
    linkRelation?: MarketLinkRelation
    visibility: Visibility
    selectedGroups: Group[]
    coverEmoji?: string
    coverImageUrl?: string
    savedAt: number
  }
  createdAt: string
}
