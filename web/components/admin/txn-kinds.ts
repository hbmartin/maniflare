import type { AnyTxnCategory } from 'common/txn'

// What each kind of transaction is called on Admin → Transactions, in the
// glossary's words. The categories themselves are Manifold's.

const LABELS: Record<AnyTxnCategory, string> = {
  MANA_PAYMENT: 'Transfer',
  ADMIN_REWARD: 'Mana grant',
  SIGNUP_BONUS: 'Starting mana',
  MANALINK: 'Manalink claimed',
  CONTRACT_RESOLUTION_PAYOUT: 'Payout',
  CONTRACT_UNDO_RESOLUTION_PAYOUT: 'Payout undone',
  CREATE_CONTRACT_ANTE: 'Liquidity for a new market',
  ADD_SUBSIDY: 'Liquidity added',
  REMOVE_SUBSIDY: 'Liquidity withdrawn',
  UNIQUE_BETTOR_BONUS: 'Creator bonus',
  CANCEL_UNIQUE_BETTOR_BONUS: 'Creator bonus taken back',
  RESTORE_UNIQUE_BETTOR_BONUS: 'Creator bonus restored',
  QUEST_REWARD: 'Quest reward',
  LEAGUE_PRIZE: 'League prize',
  LOAN: 'Loan',
  MARGIN_LOAN: 'Margin loan',
  LOAN_PAYMENT: 'Loan repaid',
  BOUNTY_POSTED: 'Bounty posted',
  BOUNTY_ADDED: 'Bounty added',
  BOUNTY_AWARDED: 'Bounty awarded',
  BOUNTY_CANCELED: 'Bounty cancelled',
  TIP: 'Tip',
  BOT_COMMENT_FEE: 'Bot comment fee',
  RECLAIM_MANA: 'Mana reclaimed',
  // Kinds Manifold made that this club doesn't.
  LIKE_PURCHASE: 'Like (old)',
  LOOTBOX_PURCHASE: 'Loot box (old)',
  QF_PAYMENT: 'Quadratic funding (old)',
  QF_ADD_POOL: 'Quadratic funding added (old)',
  QF_DIVIDEND: 'Quadratic funding paid (old)',
  AIR_DROP: 'Airdrop (old)',
  MANIFOLD_TOP_UP: 'Top-up (old)',
}

/** A transaction kind's name: "Transfer", "Payout"; an unknown one in sentence case. */
export function txnKindLabel(category: string) {
  if (category in LABELS) return LABELS[category as AnyTxnCategory]
  const words = category.toLowerCase().replaceAll('_', ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The kinds the Kind filter offers: the ones this club makes, by name. */
export const TXN_KIND_FILTERS: AnyTxnCategory[] = (Object.keys(LABELS) as AnyTxnCategory[])
  .filter((category) => !LABELS[category].endsWith('(old)'))
  .sort((a, b) => LABELS[a].localeCompare(LABELS[b], 'en-US'))
