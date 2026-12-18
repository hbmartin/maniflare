import { describe, it, expect } from 'vitest'

import { ENV_CONFIG } from '../envs/constants'
import {
  MINUS,
  formatChance,
  formatResolutionPercent,
  formatMoney,
  formatMoneyChange,
  formatMoneyNoMoniker,
  formatMoneyAtMost,
  formatMoneyPrecise,
  formatMoneyWithDecimals,
  formatNumber,
  formatPercentOfShown,
  formatShares,
  formatWithToken,
  getMoneyNumber,
} from './format'

// The style guide's number rule (dev-docs/ui-style-guide.md). Numbers use one
// fixed locale, en-US, whatever the runtime's.
const mana = ENV_CONFIG.moneyMoniker

describe('formatMoney', () => {
  it('rounds to the nearest whole mana, never truncating', () => {
    expect(formatMoney(0)).toBe(`${mana}0`)
    expect(formatMoney(0.4)).toBe(`${mana}0`)
    expect(formatMoney(0.6)).toBe(`${mana}1`)
    expect(formatMoney(5.8)).toBe(`${mana}6`)
    expect(formatMoney(929.336)).toBe(`${mana}929`)
    expect(formatMoney(1_040.2)).toBe(`${mana}1,040`)
    expect(formatMoney(499.9999999999999)).toBe(`${mana}500`)
  })

  it('writes a loss with a minus sign before the Ṁ', () => {
    expect(formatMoney(-2.9)).toBe(`${MINUS}${mana}3`)
    expect(formatMoney(-7)).toBe(`${MINUS}${mana}7`)
    expect(formatMoney(-1_234.5)).toBe(`${MINUS}${mana}1,235`)
    expect(formatMoney(-0.4)).toBe(`${mana}0`)
    expect(formatMoney(-0)).toBe(`${mana}0`)
    expect(MINUS).toBe('\u2212')
  })

  it('reads non-finite input as zero', () => {
    expect(formatMoney(Number.NaN)).toBe(`${mana}0`)
    expect(getMoneyNumber(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

describe('formatMoneyChange', () => {
  it('signs a change either way, and not nothing', () => {
    expect(formatMoneyChange(6.2)).toBe(`+${mana}6`)
    expect(formatMoneyChange(-7)).toBe(`${MINUS}${mana}7`)
    expect(formatMoneyChange(0.3)).toBe(`${mana}0`)
  })
})

describe('formatMoneyNoMoniker', () => {
  it('rounds and signs without the Ṁ', () => {
    expect(formatMoneyNoMoniker(929.336)).toBe('929')
    expect(formatMoneyNoMoniker(-2.9)).toBe(`${MINUS}3`)
  })
})

describe('formatWithToken', () => {
  it('shortens only from Ṁ10,000 up', () => {
    expect(formatWithToken({ amount: 9_999, token: 'MANA', short: true })).toBe(`${mana}9,999`)
    expect(formatWithToken({ amount: 12_500, token: 'MANA', short: true })).toBe(`${mana}13k`)
    expect(formatWithToken({ amount: -12_500, token: 'MANA', short: true })).toBe(
      `${MINUS}${mana}13k`
    )
  })
})

describe('formatMoneyWithDecimals', () => {
  it('keeps two decimals, sign first', () => {
    expect(formatMoneyWithDecimals(7.5)).toBe(`${mana}7.50`)
    expect(formatMoneyWithDecimals(-7.5)).toBe(`${MINUS}${mana}7.50`)
    expect(formatMoneyWithDecimals(-0.001)).toBe(`${mana}0.00`)
  })
})

describe('formatShares', () => {
  it('shows one decimal, and none for a whole number', () => {
    expect(formatShares(36)).toBe('36')
    expect(formatShares(45.48)).toBe('45.5')
    expect(formatShares(1_234.04)).toBe('1,234')
    expect(formatShares(0.01)).toBe('0')
  })
})

describe('formatPercentOfShown', () => {
  it('works from the rounded numbers on screen', () => {
    // A profit of 5.8 on 20 shows as Ṁ6 and +30%, not +29%.
    expect(formatPercentOfShown(5.8, 20)).toBe('+30%')
    expect(formatPercentOfShown(-7.4, 10)).toBe(`${MINUS}70%`)
    expect(formatPercentOfShown(0.2, 20)).toBe('0%')
    expect(formatPercentOfShown(5, 0.2)).toBeUndefined()
  })
})

describe('formatChance', () => {
  it('is a whole percent, with <1% and >99% at the ends', () => {
    expect(formatChance(0.714)).toBe('71%')
    expect(formatChance(0)).toBe('0%')
    expect(formatChance(0.003)).toBe('<1%')
    expect(formatChance(0.005)).toBe('<1%')
    expect(formatChance(0.995)).toBe('>99%')
    expect(formatChance(0.997)).toBe('>99%')
    expect(formatChance(1)).toBe('100%')
  })
})

describe('formatResolutionPercent', () => {
  it('shows a tenth of a percent, and the ends as they are', () => {
    expect(formatResolutionPercent(0)).toBe('0%')
    expect(formatResolutionPercent(0.004)).toBe('0.4%')
    expect(formatResolutionPercent(0.125)).toBe('12.5%')
    expect(formatResolutionPercent(0.7)).toBe('70%')
    expect(formatResolutionPercent(0.999)).toBe('99.9%')
    expect(formatResolutionPercent(1)).toBe('100%')
  })

  it('keeps the digits of a value recorded more finely than a tenth', () => {
    expect(formatResolutionPercent(0.0004)).toBe('0.04%')
    expect(formatResolutionPercent(0.9996)).toBe('99.96%')
    expect(formatResolutionPercent(0.5004)).toBe('50.04%')
    expect(formatResolutionPercent(0.07)).toBe('7%')
  })

  it('never reads as an end the value didn’t reach', () => {
    expect(formatResolutionPercent(1e-12)).toBe('<0.000001%')
    expect(formatResolutionPercent(1 - 1e-12)).toBe('>99.999999%')
  })
})

describe('formatMoneyAtMost', () => {
  it('rounds a limit down to the cent, so the amount named is always allowed', () => {
    expect(formatMoneyAtMost(12.349)).toBe(`${mana}12.34`)
    expect(formatMoneyAtMost(9.999)).toBe(`${mana}9.99`)
    expect(formatMoneyAtMost(1_000)).toBe(`${mana}1,000.00`)
    // A cent held exactly in floating point stays whole.
    expect(formatMoneyAtMost(0.29)).toBe(`${mana}0.29`)
  })
})

describe('formatMoneyPrecise', () => {
  it('keeps cents and groups larger values', () => {
    expect(formatMoneyPrecise(0)).toBe(`${mana}0`)
    expect(formatMoneyPrecise(0.01)).toBe(`${mana}0.01`)
    expect(formatMoneyPrecise(12.345)).toBe(`${mana}12.35`)
    expect(formatMoneyPrecise(1_234.5)).toBe(`${mana}1,234.50`)
  })

  it('preserves non-zero sub-cent values at two significant digits', () => {
    expect(formatMoneyPrecise(0.009)).toBe(`${mana}0.009`)
    expect(formatMoneyPrecise(0.001234)).toBe(`${mana}0.0012`)
    // Two significant digits round up across the cent boundary cleanly.
    expect(formatMoneyPrecise(0.0099999)).toBe(`${mana}0.01`)
    // The smallest real fee (M$1 at 1x, 10 bps) survives.
    expect(formatMoneyPrecise(0.001)).toBe(`${mana}0.001`)
  })

  it('reads float dust below a micro-mana as zero, never as exponent notation', () => {
    expect(formatMoneyPrecise(1e-9)).toBe(`${mana}0`)
    expect(formatMoneyPrecise(-5e-8)).toBe(`${mana}0`)
    expect(formatMoneyPrecise(9.9e-7)).toBe(`${mana}0`)
    expect(formatMoneyPrecise(1e-6)).toBe(`${mana}0.000001`)
  })

  it('places a minus sign before the moniker', () => {
    expect(formatMoneyPrecise(-0.02)).toBe(`${MINUS}${mana}0.02`)
    expect(formatMoneyPrecise(-1_234.5)).toBe(`${MINUS}${mana}1,234.50`)
    expect(formatMoneyPrecise(-0)).toBe(`${mana}0`)
  })

  it('fails closed on non-finite values', () => {
    expect(formatMoneyPrecise(Number.NaN)).toBe(`${mana}0`)
    expect(formatMoneyPrecise(Number.POSITIVE_INFINITY)).toBe(`${mana}0`)
    expect(formatMoneyPrecise(Number.NEGATIVE_INFINITY)).toBe(`${mana}0`)
  })
})

describe('formatNumber', () => {
  it('uses en-US whatever the runtime locale', () => {
    expect(formatNumber(1_234.5678)).toBe('1,235')
    expect(formatNumber(1_234.5678, { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe(
      '1,234.57'
    )
  })
})
