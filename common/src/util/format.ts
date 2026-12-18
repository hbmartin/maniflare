import { ENV_CONFIG } from '../envs/constants'
import type { MarketContract } from 'common/contract'
import { isMultiCpmm } from 'common/cpmm-market'
import { STONK_NO, STONK_YES } from 'common/stonk'
import { floatingEqual } from './math'
import { numberFormat } from './intl'

export type InputTokenType = 'M$' | 'MANA'

export function formatWithToken(variables: {
  amount: number
  token: InputTokenType
  toDecimal?: number
  short?: boolean
}) {
  const { amount, toDecimal, short } = variables
  if (toDecimal) {
    return formatMoneyWithDecimals(amount)
  }
  if (short) {
    return formatMoneyShort(amount)
  }
  return formatMoney(amount)
}

/** A real minus sign, which a loss is written with: −Ṁ7. */
export const MINUS = '\u2212'

const signOf = (amount: number) => (amount < 0 ? MINUS : '')

/**
 * Mana as the style guide writes it: rounded to the nearest whole number
 * (never truncated), grouped (Ṁ1,040), and a loss with a minus sign before
 * the Ṁ (−Ṁ7).
 */
export function formatMoney(amount: number) {
  const newAmount = getMoneyNumber(amount)
  return `${signOf(newAmount)}${ENV_CONFIG.moneyMoniker}${formatNumber(Math.abs(newAmount))}`
}

/**
 * A change or a profit: always signed, +Ṁ6 or −Ṁ7, and Ṁ0 for nothing.
 */
export function formatMoneyChange(amount: number) {
  const newAmount = getMoneyNumber(amount)
  return `${newAmount > 0 ? '+' : ''}${formatMoney(newAmount)}`
}

/** formatMoney without the Ṁ, for beside a coin: 1,040 or −7. */
export function formatMoneyNoMoniker(amount: number) {
  const newAmount = getMoneyNumber(amount)
  return `${signOf(newAmount)}${formatNumber(Math.abs(newAmount))}`
}

/** For tight chips only: shortened from Ṁ10,000 up (Ṁ12.5k). */
function formatMoneyShort(amount: number) {
  const newAmount = getMoneyNumber(amount)
  const abs = Math.abs(newAmount)
  const text = abs < 10_000 ? formatNumber(abs) : shortFormatNumber(abs)
  return `${signOf(newAmount)}${ENV_CONFIG.moneyMoniker}${text}`
}

export function formatMoneyNumber(amount: number) {
  return formatMoneyNoMoniker(amount)
}

/**
 * The whole number of mana shown for `amount`: rounded half away from zero,
 * so −2.9 is −3 and 0.6 is 1. Never −0, and non-finite input reads as 0.
 */
export function getMoneyNumber(amount: number) {
  if (!Number.isFinite(amount)) return 0
  // 2.4999999999999996 is float noise for 2.5.
  const rounded = Math.sign(amount) * Math.round(Math.abs(amount) + 1e-9)
  return rounded === 0 ? 0 : rounded
}

export function getMoneyNumberToDecimal(amount: number) {
  return Math.abs(amount - Math.round(amount)) < 0.0001
    ? Math.round(amount).toFixed(0)
    : amount.toFixed(1)
}

/** Two decimals, for inside the bet and sell dialogs: −Ṁ7.50. */
export function formatMoneyWithDecimals(amount: number) {
  const value = Math.abs(amount) < 0.005 ? 0 : amount
  return `${signOf(value)}${ENV_CONFIG.moneyMoniker}${formatNumber(Math.abs(value), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** Below this, a non-zero amount is float dust (no fee or payout is that
 * small: the smallest possible fee is M$0.001). formatMoneyPrecise reads it
 * as zero rather than as JavaScript's exponent notation, and callers that
 * word a sign ("Paying …") should treat it as nothing rather than as a
 * direction with a zero amount. */
const MONEY_PRECISE_DUST = 1e-6

/**
 * Mana formatting for exact fractional financial values such as fees,
 * PnL, payouts and per-period funding. Values of at least 0.01 use cents;
 * smaller non-zero values use two significant digits so a real debit never
 * collapses to zero. Both go through formatNumber (en-US, as formatMoney).
 * A loss has a minus sign before the moniker; non-finite input reads as zero.
 */
export function formatMoneyPrecise(amount: number) {
  if (!Number.isFinite(amount)) return ENV_CONFIG.moneyMoniker + '0'
  const absoluteAmount = Math.abs(amount)
  if (absoluteAmount < MONEY_PRECISE_DUST) return ENV_CONFIG.moneyMoniker + '0'

  const fractionDigits =
    absoluteAmount >= 0.01
      ? 2
      : // Two significant digits: count the decimals they occupy. The value
        // is ≥ 1e-6, so its string form is never in exponent notation.
        (String(Number(absoluteAmount.toPrecision(2))).split('.')[1] ?? '').length
  const numberText = formatNumber(absoluteAmount, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })
  return `${signOf(amount)}${ENV_CONFIG.moneyMoniker}${numberText}`
}

/**
 * formatMoneyPrecise for a limit, rounded down to the cent: "up to Ṁ12.34"
 * never names more than is there, so the amount it names is always accepted.
 */
export function formatMoneyAtMost(amount: number) {
  return formatMoneyPrecise(Math.floor(amount * 100 + 1e-9) / 100)
}

export function formatWithCommas(amount: number) {
  return formatNumber(Math.floor(amount))
}

/** A share count: one decimal, and whole numbers without one (36, 45.5). */
export function formatShares(amount: number) {
  const value = Math.abs(amount) < 0.05 ? 0 : amount
  return `${signOf(value)}${formatNumber(Math.abs(value), { maximumFractionDigits: 1 })}`
}

/**
 * A percentage worked out from the numbers shown beside it, so the arithmetic
 * on screen checks out: Ṁ6 on Ṁ20 spent is +30%. Both are rounded as
 * formatMoney rounds them first. Undefined when nothing was spent.
 */
export function formatPercentOfShown(amount: number, of: number) {
  const shownOf = Math.abs(getMoneyNumber(of))
  if (shownOf === 0) return undefined
  const percent = Math.round((getMoneyNumber(amount) / shownOf) * 100)
  return `${percent > 0 ? '+' : percent < 0 ? MINUS : ''}${Math.abs(percent)}%`
}

/** A Chance: a whole percent, with <1% and >99% at the ends. */
export function formatChance(zeroToOne: number) {
  if (zeroToOne > 0 && zeroToOne <= 0.005) return '<1%'
  if (zeroToOne < 1 && zeroToOne >= 0.995) return '>99%'
  return `${Math.round(zeroToOne * 100)}%`
}

/**
 * The percentage an answer was resolved at, as recorded: 0%, 12.5%, 100%.
 * The resolver sets a tenth of a percent, but a value recorded more finely,
 * like 0.04%, keeps its digits, so it never reads as an end it didn't reach
 * or as a pick it differs from. Unlike a Chance, the ends aren't hedged.
 */
export function formatResolutionPercent(zeroToOne: number) {
  const percent = zeroToOne * 100
  // Six places drop floating-point noise (0.07 * 100 is 7.000000000000001)
  const shown = Number(percent.toFixed(6))
  if (shown === 0 && percent > 0) return '<0.000001%'
  if (shown === 100 && percent < 100) return '>99.999999%'
  return `${shown}%`
}

export function formatPercentShort(zeroToOne: number) {
  return getPercent(zeroToOne).toFixed(0) + '%'
}

function getPercent(zeroToOne: number) {
  return Math.min(zeroToOne * 100, 99)
}

function getPercentDecimalPlaces(zeroToOne: number) {
  return zeroToOne < 0.02 || zeroToOne > 0.98 ? 1 : 0
}

export function formatPercent(zeroToOne: number) {
  // Show 1 decimal place if <2% or >98%, giving more resolution on the tails
  const decimalPlaces = getPercentDecimalPlaces(zeroToOne)
  const percent = zeroToOne * 100
  return percent.toFixed(decimalPlaces) + '%'
}

const showPrecision = (x: number, sigfigs: number) =>
  // convert back to number for weird formatting reason
  `${Number(x.toPrecision(sigfigs))}`

// Eg 1234567.89 => 1.23M; 5678 => 5.68K
export function formatLargeNumber(num: number, sigfigs = 2): string {
  const absNum = Math.abs(num)
  if (floatingEqual(absNum, 0)) return '0'
  if (absNum < 0.1) return showPrecision(num, 1)
  if (absNum < 1) return showPrecision(num, sigfigs)

  if (absNum < 100) return showPrecision(num, 2)
  if (absNum < 1000) return showPrecision(num, 3)
  if (absNum < 10000) return showPrecision(num, 4)

  const suffix = ['', 'k', 'm', 'b', 't', 'q']
  const i = Math.floor(Math.log10(absNum) / 3)

  const numStr = showPrecision(num / Math.pow(10, 3 * i), sigfigs)
  return `${numStr}${suffix[i] ?? ''}`
}

export function shortFormatNumber(num: number): string {
  if (floatingEqual(num, 0)) return '0'
  if (num < 10 && num > -10) return showPrecision(num, 1)
  if (num < 100 && num > -100) return showPrecision(num, 2)
  if (num < 1000 && num > -1000) return showPrecision(num, 3)

  const suffix = ['', 'k', 'm', 'b', 't', 'q']
  const i = Math.floor(Math.log10(Math.abs(num)) / 3)

  const numStr = showPrecision(num / Math.pow(10, 3 * i), 2)
  return `${numStr}${suffix[i] ?? ''}`
}

export function maybePluralize(word: string, num: number, plural: string = 's'): string {
  return num === 1 ? word : word + plural
}

export const formatOutcomeLabel = (
  contract: MarketContract,
  outcomeLabel: 'YES' | 'NO',
  outcomePseudonym?: string
) => {
  if (outcomePseudonym) {
    return outcomePseudonym
  }
  if (contract.outcomeType === 'BINARY' || isMultiCpmm(contract)) {
    return outcomeLabel
  }
  if (contract.outcomeType === 'STONK') {
    return outcomeLabel === 'YES' ? STONK_YES : STONK_NO
  }
  return outcomeLabel === 'YES' ? 'HIGHER' : 'LOWER'
}

export function formatNumber(
  amount: number,
  options?: {
    minimumFractionDigits?: number
    maximumFractionDigits?: number
  }
) {
  // One fixed locale, so the server and every browser write the same digits
  // (the style guide's rule), from a cached formatter.
  return numberFormat('en-US', {
    minimumFractionDigits: options?.minimumFractionDigits ?? 0,
    maximumFractionDigits: options?.maximumFractionDigits ?? 0,
  }).format(amount)
}
