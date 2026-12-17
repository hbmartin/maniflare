// The worked example on How it works (decision Q30): one Member's Balance,
// Net worth, Betting profit and Total gain, step by step. Neither the
// glossary nor the style guide had one, so this is it. The figures are worked
// out here from the glossary's definitions, so they always add up.

export const MARY = {
  /** Her Invitation's starting mana. */
  start: 1000,
  /** Her one bet, on Yes, and the shares it buys at `buyChance`. */
  bet: 200,
  shares: 400,
  buyChance: 0.5,
  /** Where the chance goes after her bet. */
  laterChance: 0.6,
  /** A Transfer from another Member. */
  transfer: 50,
} as const

export type MaryStep = {
  key: 'join' | 'bet' | 'rise' | 'transfer' | 'resolve'
  balance: number
  /** Her position's value now: its shares times the chance, or its payout once resolved. */
  positionValue: number
  /** All the mana she received other than by betting. */
  received: number
}

export const MARY_STEPS: MaryStep[] = [
  { key: 'join', balance: MARY.start, positionValue: 0, received: MARY.start },
  {
    key: 'bet',
    balance: MARY.start - MARY.bet,
    positionValue: MARY.shares * MARY.buyChance,
    received: MARY.start,
  },
  {
    key: 'rise',
    balance: MARY.start - MARY.bet,
    positionValue: MARY.shares * MARY.laterChance,
    received: MARY.start,
  },
  {
    key: 'transfer',
    balance: MARY.start - MARY.bet + MARY.transfer,
    positionValue: MARY.shares * MARY.laterChance,
    received: MARY.start + MARY.transfer,
  },
  {
    // Resolved Yes: each share pays 1, into her Balance.
    key: 'resolve',
    balance: MARY.start - MARY.bet + MARY.transfer + MARY.shares,
    positionValue: 0,
    received: MARY.start + MARY.transfer,
  },
]

/** The four figures, by the glossary (she has no Loans). */
export function maryFigures(step: MaryStep) {
  const netWorth = step.balance + step.positionValue
  return {
    balance: step.balance,
    netWorth,
    bettingProfit: netWorth - step.received,
    totalGain: netWorth - MARY.start,
  }
}
