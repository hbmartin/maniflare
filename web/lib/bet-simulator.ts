import { addCpmmLiquidity, calculateCpmmPurchase, getCpmmProbability } from 'common/calculate-cpmm'
import { noFees } from 'common/fees'

export const initialScenario = {
  amount: '10',
  yes: '100',
  no: '100',
  weight: '0.5',
  liquidity: '0',
}
type Scenario = typeof initialScenario

// Keep the raw field strings. An empty input is different from a zero and
// should never fall back to a hidden value when calculating the preview.
export function simulateBet(fields: Scenario, side: 'YES' | 'NO') {
  const amount = Number(fields.amount)
  const yes = Number(fields.yes)
  const no = Number(fields.no)
  const weight = Number(fields.weight)
  const liquidity = Number(fields.liquidity)

  function invalid(field: keyof Scenario, message: string) {
    return { field, message }
  }
  if (!fields.amount.trim() || !Number.isFinite(amount) || amount < 0)
    return invalid('amount', 'Enter a bet amount of zero or more.')
  if (!Number.isFinite(yes) || yes <= 0)
    return invalid('yes', 'Enter a Yes pool greater than zero.')
  if (!Number.isFinite(no) || no <= 0)
    return invalid('no', 'Enter a No pool greater than zero.')
  if (!(weight > 0 && weight < 1))
    return invalid('weight', 'Enter a weight between 0 and 1, excluding both endpoints.')
  if (!fields.liquidity.trim() || !Number.isFinite(liquidity) || liquidity < 0)
    return invalid('liquidity', 'Enter zero or a positive amount of extra liquidity.')
  if (amount === 0 && liquidity === 0)
    return invalid('amount', 'Enter a bet amount greater than zero or add liquidity in Advanced.')

  const pool = { YES: yes, NO: no }
  const before = getCpmmProbability(pool, weight)
  const funded = addCpmmLiquidity(pool, weight, liquidity)
  const { newPool, newP, shares } = amount
    ? calculateCpmmPurchase(
        { pool: funded.newPool, p: funded.newP, collectedFees: noFees },
        amount,
        side,
        true
      )
    : { ...funded, shares: 0 }
  const after = getCpmmProbability(newPool, newP)
  if (
    ![before, after, newPool.YES, newPool.NO, newP, shares].every(Number.isFinite) ||
    newPool.YES <= 0 ||
    newPool.NO <= 0 ||
    newP <= 0 ||
    newP >= 1 ||
    (amount > 0 && shares < amount)
  )
    return invalid('amount', 'Try a smaller bet, larger pools or a weight closer to 0.5.')

  return {
    before,
    after,
    shares,
    profit: shares - amount,
    next: {
      // A liquidity-only action is complete. Start the next preview with
      // the example bet instead of landing in a zero-bet validation error.
      amount: amount > 0 ? fields.amount : initialScenario.amount,
      yes: String(newPool.YES),
      no: String(newPool.NO),
      weight: String(newP),
      liquidity: '0',
    },
  }
}
