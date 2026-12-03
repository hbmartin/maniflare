import { Bet } from 'common/bet'
import { User } from 'common/user'
import { Visibility } from 'common/contract'
import { QuestType } from 'common/quest'
import { Answer } from 'common/answer'
import { AnyTxnCategory, Txn } from './txn'

export type AnyBalanceChangeType = BetBalanceChange | TxnBalanceChange

export type BalanceChange = {
  type: string
  key: string
  amount: number
  createdTime: number
}

type MinimalContract = {
  question: string
  slug?: string
  visibility: Visibility
  creatorUsername: string
  token: 'MANA' | 'CASH'
}

export const BET_BALANCE_CHANGE_TYPES = [
  'create_bet',
  'sell_shares',
  'redeem_shares',
  'fill_bet',
  'loan_payment',
] as const

export type BetBalanceChange = BalanceChange & {
  type: (typeof BET_BALANCE_CHANGE_TYPES)[number]
  bet: Pick<Bet, 'outcome' | 'shares'>
  answer: Pick<Answer, 'text' | 'id'> | undefined
  contract: MinimalContract
}

export type TxnBalanceChange = BalanceChange & {
  type: AnyTxnCategory
  token: Txn['token']
  contract?: MinimalContract
  questType?: QuestType
  user?: Pick<User, 'username' | 'name'>
  description?: string
  answerText?: string
}

export const isBetChange = (
  change: AnyBalanceChangeType
): change is BetBalanceChange =>
  BET_BALANCE_CHANGE_TYPES.includes(change.type as any)

export const isTxnChange = (
  change: AnyBalanceChangeType
): change is TxnBalanceChange => !('bet' in change)

export const BALANCE_CHANGE_TYPE_LABELS: Record<
  (typeof BET_BALANCE_CHANGE_TYPES)[number] | AnyTxnCategory,
  string
> = {
  // Bet types
  create_bet: 'Buy shares',
  sell_shares: 'Sell shares',
  redeem_shares: 'Redeem shares',
  fill_bet: 'Fill order',
  loan_payment: 'Loan repayment',
  // Common txn types
  ADD_SUBSIDY: 'Add market subsidy',
  LEAGUE_PRIZE: 'League prize',
  LOAN: 'Daily loan',
  MARGIN_LOAN: 'Margin loan',
  CREATE_CONTRACT_ANTE: 'Market creation ante',
  LOAN_PAYMENT: 'Loan payment',
  REMOVE_SUBSIDY: 'Remove subsidy',
  CONTRACT_RESOLUTION_PAYOUT: 'Resolution payout',
  TIP: 'Tip',
  UNIQUE_BETTOR_BONUS: 'Unique trader bonus',
  MANA_PAYMENT: 'User payment',
  QUEST_REWARD: 'Quest reward',
  // Less-common txn types
  ADMIN_REWARD: 'Admin reward',
  AIR_DROP: 'Airdrop (2024 pivot)',
  BOT_COMMENT_FEE: 'Bot comment fee',
  BOUNTY_ADDED: 'Bounty added',
  BOUNTY_AWARDED: 'Bounty awarded',
  BOUNTY_CANCELED: 'Bounty canceled',
  BOUNTY_POSTED: 'Bounty posted',
  CONTRACT_RESOLUTION_FEE: 'Resolution fee',
  UNDO_CONTRACT_RESOLUTION_FEE: 'Undo resolution fee',
  CONTRACT_UNDO_RESOLUTION_PAYOUT: 'Undo resolution payout',
  LIKE_PURCHASE: 'Like purchase',
  LOOTBOX_PURCHASE: 'Lootbox purchase',
  MANALINK: 'Manalink',
  MANIFOLD_TOP_UP: 'Manifold top-up',
  QF_ADD_POOL: 'QF pool contribution',
  QF_DIVIDEND: 'QF dividend',
  QF_PAYMENT: 'QF payment',
  RECLAIM_MANA: 'Mana reclaimed',
  SIGNUP_BONUS: 'Signup bonus (initial)',
  CANCEL_UNIQUE_BETTOR_BONUS: 'Undo unique trader bonus',
  RESTORE_UNIQUE_BETTOR_BONUS: 'Restore unique trader bonus',
}
