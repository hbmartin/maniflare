/**
 * A win that paid back at least double: the Member called it. `invested` is
 * all they put in (totalAmountInvested), and `profit` what they got back
 * beyond it, sales included (calculate-metrics: payout + sold - invested),
 * so a Position sold at a small gain before it paid nothing doesn't count.
 * Cards stamp it and the resolution reveal says it.
 */
export const calledIt = (position: { invested: number; profit: number }) =>
  position.profit > 0 && position.profit >= position.invested
