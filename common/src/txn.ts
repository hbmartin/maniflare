// A txn (pronounced "texan") respresents a payment between two ids on Manifold
// Shortened from "transaction" to distinguish from database transactions (and save chars)

import { QuestType } from 'common/quest'
import { league_user_info } from './leagues'

type AnyTxnType =
  | Tip
  | LootBoxPurchase
  | AdminReward
  | Manalink
  | UniqueBettorBonus
  | CancelUniqueBettorBonus
  | RestoreUniqueBettorBonus
  | SignupBonus
  | ContractOldResolutionPayout
  | QfPayment
  | QfAddPool
  | QfDividend
  | QuestReward
  | LeaguePrize
  | BountyPosted
  | BountyAwarded
  | BountyAdded
  | BountyCanceled
  | ManaPay
  | MarginLoan
  | Loan
  | LoanPayment
  | LikePurchase
  | ContractUndoOldResolutionPayout
  | ContractAnte
  | AddSubsidy
  | RemoveSubsidy
  | ReclaimMana
  | BotCommentFee
  | AirDrop
  | ManifoldTopUp
  | ProfitFee
  | UndoResolutionFee

export type AnyTxnCategory = AnyTxnType['category']

export type SourceType = 'USER' | 'CONTRACT' | 'BANK'

export type Txn<T extends AnyTxnType = AnyTxnType> = {
  id: string
  createdTime: number

  fromId: string
  fromType: SourceType

  toId: string
  toType: SourceType

  amount: number
  token: 'M$' | 'SHARE' | 'SPICE' | 'CASH' // if you add a new type, update the check in txn table schema

  category: AnyTxnType['category']

  /** Human-readable description. In data->>'description' in the db */
  description?: string

  /** Any extra data. For legacy reasons, in data->'data' in the db */
  data?: { [key: string]: any }
} & T

type LootBoxPurchase = {
  category: 'LOOTBOX_PURCHASE'
  fromType: 'USER'
  toType: 'BANK'
  token: 'M$'
}

type Tip = {
  fromType: 'USER'
  toType: 'USER'
  category: 'TIP'
  data: {
    commentId: string
    contractId?: string
    groupId?: string
  }
}

type Manalink = {
  fromType: 'USER'
  toType: 'USER'
  category: 'MANALINK'
}

type UniqueBettorBonus = {
  fromType: 'BANK'
  toType: 'USER'
  category: 'UNIQUE_BETTOR_BONUS'
  data: {
    contractId: string
    uniqueNewBettorId?: string
    // Old unique bettor bonus txns stored all unique bettor ids
    uniqueBettorIds?: string[]
    uniqueTraderMultiplier?: number
  }
}

type RestoreUniqueBettorBonus = {
  fromType: 'BANK'
  toType: 'USER'
  category: 'RESTORE_UNIQUE_BETTOR_BONUS'
  data: { contractId: string; revertsTxnId: string }
}

type CancelUniqueBettorBonus = {
  fromType: 'USER'
  toType: 'BANK'
  category: 'CANCEL_UNIQUE_BETTOR_BONUS'
  data: {
    contractId: string
  }
}

type SignupBonus = {
  fromType: 'BANK'
  toType: 'USER'
  category: 'SIGNUP_BONUS'
}

type ContractOldResolutionPayout = {
  fromType: 'CONTRACT'
  toType: 'USER'
  category: 'CONTRACT_RESOLUTION_PAYOUT'
  token: 'M$' | 'CASH'
  data: {
    /** @deprecated - we use CONTRACT_UNDO_RESOLUTION_PAYOUT **/
    reverted?: boolean
    deposit?: number
    payoutStartTime?: number
    answerId?: string
    // The resolutionTime the resolution that paid this wrote to its answer or
    // market: which resolution's payout it is. Unresolving takes back the
    // payouts of the resolution it undoes by this. Payouts from before it was
    // recorded don't have it.
    resolutionTime?: number
  }
}

type ContractAnte = {
  fromType: 'USER' | 'BANK'
  toType: 'CONTRACT'
  category: 'CREATE_CONTRACT_ANTE'
  token: 'M$' | 'CASH'
}

type ContractUndoOldResolutionPayout = {
  fromType: 'USER'
  toType: 'CONTRACT'
  category: 'CONTRACT_UNDO_RESOLUTION_PAYOUT'
  token: 'M$' | 'CASH'
  data: {
    revertsTxnId: string
  }
}

type QfId = {
  qfId: string
}

type QfPayment = {
  category: 'QF_PAYMENT'
  fromType: 'USER'
  toType: 'USER'
  data: {
    answerId: string
  }
}

type QfAddPool = {
  category: 'QF_ADD_POOL'
  fromType: 'USER'
  toType: 'CONTRACT'
}

type QfDividend = {
  category: 'QF_DIVIDEND'
  fromType: 'CONTRACT'
  toType: 'USER'
}

type QuestReward = {
  category: 'QUEST_REWARD'
  fromType: 'BANK'
  toType: 'USER'
  data: {
    questType: QuestType
    questCount: number
    // Start (epoch ms) of the day or week this reward pays for. Each quest
    // pays once per period. Missing on rewards paid before Nov 2026.
    periodStart?: number
    questMultiplier?: number
  }
}

type LeaguePrize = {
  category: 'LEAGUE_PRIZE'
  fromType: 'BANK'
  toType: 'USER'
  data: league_user_info
}

type BountyPosted = {
  category: 'BOUNTY_POSTED'
  fromType: 'USER'
  toType: 'CONTRACT'
  token: 'M$'
}

type BountyAdded = {
  category: 'BOUNTY_ADDED'
  fromType: 'USER'
  toType: 'CONTRACT'
  token: 'M$'
}

type BountyAwarded = {
  category: 'BOUNTY_AWARDED'
  fromType: 'CONTRACT'
  toType: 'USER'
  token: 'M$'
}

type BountyCanceled = {
  category: 'BOUNTY_CANCELED'
  fromType: 'CONTRACT'
  toType: 'USER'
  token: 'M$'
}

type ManaPay = {
  category: 'MANA_PAYMENT'
  fromType: 'USER'
  toType: 'USER'
  token: 'M$' | 'SPICE' | 'CASH'
  data: {
    visibility: 'public' | 'private'
    message: string
    groupId: string // for multiple payments
  }
}

type MarginLoan = {
  category: 'MARGIN_LOAN'
  fromType: 'BANK'
  toType: 'USER'
  token: 'M$'
}

type Loan = {
  category: 'LOAN'
  fromType: 'BANK'
  toType: 'USER'
  token: 'M$'
}

type LoanPayment = {
  category: 'LOAN_PAYMENT'
  fromType: 'USER'
  toType: 'BANK'
  token: 'M$'
  data?: { amountRepaid: number; contractId?: string }
}

type LikePurchase = {
  category: 'LIKE_PURCHASE'
  fromType: 'USER'
  toType: 'BANK'
  token: 'M$'
}

type AddSubsidy = {
  category: 'ADD_SUBSIDY'
  fromType: 'USER'
  toType: 'CONTRACT'
  token: 'M$' | 'CASH'
}

type RemoveSubsidy = {
  category: 'REMOVE_SUBSIDY'
  fromType: 'CONTRACT'
  toType: 'USER'
  token: 'M$' | 'CASH'
}

type ReclaimMana = {
  category: 'RECLAIM_MANA'
  fromType: 'USER'
  toType: 'BANK'
  token: 'M$'
}

type BotCommentFee = {
  category: 'BOT_COMMENT_FEE'
  fromType: 'USER'
  toType: 'BANK'
  token: 'M$'
}

type AirDrop = {
  category: 'AIR_DROP'
  fromType: 'BANK'
  toType: 'USER'
  token: 'M$' | 'CASH'
}

type ManifoldTopUp = {
  category: 'MANIFOLD_TOP_UP'
  fromType: 'BANK'
  toType: 'USER'
  token: 'M$'
}

type ProfitFee = {
  category: 'CONTRACT_RESOLUTION_FEE'
  fromType: 'USER'
  toType: 'BANK'
  token: 'M$' | 'CASH'
  data: {
    contractId: string
    payoutStartTime: number
    answerId?: string
  }
}

type UndoResolutionFee = {
  category: 'UNDO_CONTRACT_RESOLUTION_FEE'
  fromType: 'BANK'
  toType: 'USER'
  token: 'M$' | 'CASH'
  data: {
    revertsTxnId: string
    contractId: string
  }
}

// Mana an Admin grants a User; the Admin's message is the description.
type AdminReward = {
  category: 'ADMIN_REWARD'
  fromType: 'BANK'
  toType: 'USER'
  token: 'M$'
  data: {
    grantedBy: string
  }
}

export type AddSubsidyTxn = Txn & AddSubsidy
export type RemoveSubsidyTxn = Txn & RemoveSubsidy
export type TipTxn = Txn & Tip
export type ManalinkTxn = Txn & Manalink
export type UniqueBettorBonusTxn = Txn & UniqueBettorBonus
export type CancelUniqueBettorBonusTxn = Txn & CancelUniqueBettorBonus
export type SignupBonusTxn = Txn & SignupBonus
export type ContractOldResolutionPayoutTxn = Txn & ContractOldResolutionPayout
export type ContractUndoOldResolutionPayoutTxn = Txn &
  ContractUndoOldResolutionPayout
export type QfTxn = Txn & QfId
export type QfPaymentTxn = QfTxn & QfPayment
export type QfAddPoolTxn = QfTxn & QfAddPool
export type QfDividendTxn = QfTxn & QfDividend
export type QuestRewardTxn = Txn & QuestReward
export type LootBoxPurchaseTxn = Txn & LootBoxPurchase
export type LeaguePrizeTxn = Txn & LeaguePrize
export type BountyAwardedTxn = Txn & BountyAwarded
export type BountyPostedTxn = Txn & BountyPosted
export type BountyAddedTxn = Txn & BountyAdded
export type BountyCanceledTxn = Txn & BountyCanceled
export type ManaPayTxn = Txn & ManaPay
export type MarginLoanTxn = Txn & MarginLoan
export type LoanTxn = Txn & Loan
export type LoanPaymentTxn = Txn & LoanPayment
export type LikePurchaseTxn = Txn & LikePurchase
export type ReclaimManaTxn = Txn & ReclaimMana
export type BotCommentFeeTxn = Txn & BotCommentFee
export type AirDropTxn = Txn & AirDrop
export type ManifoldTopUpTxn = Txn & ManifoldTopUp
export type ProfitFeeTxn = Txn & ProfitFee
export type UndoResolutionFeeTxn = Txn & UndoResolutionFee
export type AdminRewardTxn = Txn & AdminReward
