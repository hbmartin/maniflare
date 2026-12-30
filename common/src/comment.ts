import { type ContractToken, type Visibility } from './contract'

export const MAX_COMMENT_LENGTH = 10000

export type AnyCommentType = OnContract

// Currently, comments are created after the bet, not atomically with the bet.
// They're uniquely identified by the pair contractId/betId.
export type Comment<T extends AnyCommentType = AnyCommentType> = {
  id: string
  replyToCommentId?: string
  userId: string

  /** Plain text (ADR 0008). */
  content: string
  /**
   * The Members `content` mentions, by username as spelled when it was saved
   * (ADR 0010). None on text from before that.
   */
  mentions?: string[]
  createdTime: number

  // Denormalized, for rendering comments
  userName: string
  userUsername: string
  userAvatarUrl?: string
  /** @deprecated Not actually deprecated: kept in its own database column, not in the data column */
  likes?: number
  dislikes?: number
  hidden?: boolean
  hiddenTime?: number
  hiderId?: string
  pinned?: boolean
  pinnedTime?: number
  pinnerId?: string
  deleted?: boolean
  deletedTime?: number
  deleterId?: string
  visibility: Visibility
  editedTime?: number
  isApi?: boolean
  // Posted by a mod or admin acting as a moderator (shows a "Mod comment" label)
  isModComment?: boolean
} & T

export type OnContract = {
  commentType: 'contract'
  contractId: string
  answerOutcome?: string // reply to answer.id
  betId?: string

  // denormalized from main contract
  contractSlug: string
  contractQuestion: string

  // denormalized from bet
  betAmount?: number
  betOutcome?: string
  betAnswerId?: string
  // denormalized from the contract you are betting on
  betToken?: ContractToken

  // Used to respond to another user's bet
  bettorUsername?: string
  bettorName?: string
  betLimitProb?: number
  betOrderAmount?: number
  bettorId?: string

  // denormalized based on betting history
  commenterPositionProb?: number // binary only
  commenterPositionShares?: number
  commenterPositionOutcome?: string
  commenterPositionAnswerId?: string

  bountyAwarded?: number
  betReplyAmountsByOutcome?: { [outcome: string]: number }
}

export type ContractComment = Comment<OnContract>

export type CommentWithTotalReplies = ContractComment & {
  totalReplies?: number
}
