import fc from 'fast-check'
import { expect, it } from 'vitest'

import type { Answer } from './answer'
import type { LimitBet } from './bet'
import {
  calculateCpmmPurchase,
  computeFills,
  cpmmMulti2SumToOneCreationPools,
  getCpmmProbability,
} from './calculate-cpmm'
import { calculateCpmmMultiArbitrageYesBets } from './calculate-cpmm-arbitrage'
import { getFeeTotal, noFees } from './fees'
import { propertyParameters } from './test/property-testing'

const outcome = fc.constantFrom('YES' as const, 'NO' as const)
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const tolerance = 1e-6

it('preserves the weighted pool invariant in binary purchases', () => {
  fc.assert(
    fc.property(
      fc.record({
        yes: fc.integer({ min: 20, max: 5000 }),
        no: fc.integer({ min: 20, max: 5000 }),
        weight: fc.integer({ min: 20, max: 80 }),
        amount: fc.integer({ min: 1, max: 200_000 }),
        outcome,
      }),
      ({ yes, no, weight, amount, outcome }) => {
        const p = weight / 100
        const pool = { YES: yes, NO: no }
        const { newPool, newP } = calculateCpmmPurchase(
          { pool, p, collectedFees: noFees },
          amount / 1000,
          outcome,
          true
        )

        for (const reserve of Object.values(newPool)) {
          expect(Number.isFinite(reserve)).toBe(true)
          expect(reserve).toBeGreaterThan(0)
        }
        const logGeometricMean = (pool: { YES: number; NO: number }) =>
          p * Math.log(pool.YES) + (1 - p) * Math.log(pool.NO)
        expect(logGeometricMean(newPool)).toBeCloseTo(logGeometricMean(pool), 9)
        const before = getCpmmProbability(pool, p)
        const after = getCpmmProbability(newPool, newP)
        expect(outcome === 'YES' ? after - before : before - after).toBeGreaterThanOrEqual(
          -tolerance
        )
      }
    ),
    propertyParameters(150)
  )
})

it('keeps tiny positive reserves when subtraction rounds away a pool side', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 10, max: 100 }),
      fc.integer({ min: 2000, max: 4000 }),
      fc.integer({ min: 2, max: 7 }),
      outcome,
      (reserve, amount, weight, outcome) => {
        const p = outcome === 'YES' ? weight / 100 : 1 - weight / 100
        const { newPool } = calculateCpmmPurchase(
          { pool: { YES: reserve, NO: reserve }, p, collectedFees: noFees },
          amount,
          outcome,
          true
        )
        expect(newPool[outcome]).toBeGreaterThan(0)
        expect(Number.isFinite(newPool[outcome])).toBe(true)
        expect(Math.log(newPool[outcome])).toBeCloseTo(
          Math.log(reserve) - (100 / weight - 1) * Math.log1p(amount / reserve),
          8
        )
      }
    ),
    propertyParameters(100)
  )
})

it('caps partial fills by order size and shared maker balance', () => {
  fc.assert(
    fc.property(
      fc.record({
        outcome,
        balance: fc.integer({ min: 0, max: 300 }),
        takerBudget: fc.integer({ min: 1, max: 600 }),
        priceCents: fc.integer({ min: 35, max: 65 }),
        orders: fc.array(
          fc.record({
            filled: fc.integer({ min: 1, max: 40 }),
            remaining: fc.integer({ min: 1, max: 100 }),
          }),
          { minLength: 2, maxLength: 5 }
        ),
      }),
      ({ outcome, balance, takerBudget, priceCents, orders }) => {
        const limitProb = priceCents / 100
        const takerPrice = outcome === 'YES' ? limitProb : 1 - limitProb
        const makerPrice = 1 - takerPrice
        const makerOutcome = outcome === 'YES' ? 'NO' : 'YES'
        const bets: LimitBet[] = orders.map(({ filled, remaining }, index) => ({
          id: `maker-${index}`,
          userId: 'maker',
          contractId: 'market',
          createdTime: index,
          amount: filled,
          loanAmount: 0,
          outcome: makerOutcome,
          shares: filled / makerPrice,
          probBefore: limitProb,
          probAfter: limitProb,
          fees: noFees,
          isRedemption: false,
          orderAmount: filled + remaining,
          limitProb,
          isFilled: false,
          isCancelled: false,
          fills: [
            {
              matchedBetId: 'earlier',
              shares: filled / makerPrice,
              amount: filled,
              timestamp: index,
            },
          ],
        }))

        const result = computeFills(
          {
            pool: { YES: 20 * (100 - priceCents), NO: 20 * priceCents },
            p: 0.5,
            collectedFees: noFees,
          },
          outcome,
          takerBudget,
          undefined,
          bets,
          { maker: balance }
        )

        expect(sum(result.takers.map(({ amount }) => amount))).toBeLessThanOrEqual(
          takerBudget + tolerance
        )
        const expectedMakerSpend = Math.min(
          balance,
          sum(orders.map(({ remaining }) => remaining)),
          (takerBudget * makerPrice) / takerPrice
        )
        expect(sum(result.makers.map(({ amount }) => amount))).toBeCloseTo(expectedMakerSpend, 8)
        expect(getFeeTotal(result.totalFees)).toBe(0)
        if (balance > 0) expect(result.makers.length).toBeGreaterThan(0)

        for (const maker of result.makers) {
          expect(maker.amount + maker.bet.amount).toBeLessThanOrEqual(
            maker.bet.orderAmount + tolerance
          )
          const taker = result.takers.find(({ matchedBetId }) => matchedBetId === maker.bet.id)
          expect(taker?.shares).toBe(maker.shares)
          expect(maker.amount).toBeCloseTo(maker.shares * makerPrice, 8)
          expect(taker!.amount).toBeCloseTo(maker.shares * takerPrice, 8)
          expect(maker.amount + taker!.amount - getFeeTotal(taker!.fees ?? noFees)).toBeCloseTo(
            maker.shares,
            8
          )
        }
      }
    ),
    propertyParameters(150)
  )
})

it('preserves cost, positive reserves and total probability on linked CPMM trades', () => {
  fc.assert(
    fc.property(
      fc.record({
        weights: fc.array(fc.integer({ min: 25, max: 100 }), {
          minLength: 3,
          maxLength: 5,
        }),
        ante: fc.integer({ min: 200, max: 5000 }),
        units: fc.oneof(
          fc.constantFrom(1, 999, 1000, 1001),
          fc.integer({ min: 1000, max: 50_000 })
        ),
        basketHint: fc.nat(4),
      }),
      ({ weights, ante, units, basketHint }) => {
        const totalWeight = sum(weights)
        const pools = cpmmMulti2SumToOneCreationPools(
          weights.map((weight) => weight / totalWeight),
          ante
        )
        const answers: Answer[] = pools.map((pool, index) => ({
          id: `answer-${index}`,
          contractId: 'market',
          userId: 'creator',
          text: `Answer ${index}`,
          createdTime: 0,
          index,
          ...pool,
          totalLiquidity: 0,
          subsidyPool: 0,
          probChanges: { day: 0, week: 0, month: 0 },
          volume: 0,
        }))
        const basketSize = 1 + (basketHint % (answers.length - 1))
        const amount = units / 1000
        const result = calculateCpmmMultiArbitrageYesBets(
          answers,
          answers.slice(0, basketSize),
          amount,
          undefined,
          [],
          {},
          noFees,
          'cpmm-multi-2'
        )
        const totalCost = sum(
          [...result.newBetResults, ...result.otherBetResults].flatMap((result) =>
            result.takers.map(({ amount }) => amount)
          )
        )
        expect(Math.abs(totalCost - amount)).toBeLessThan(tolerance)
        expect(Math.abs(sum(result.updatedAnswers.map(({ prob }) => prob)) - 1)).toBeLessThan(
          tolerance
        )
        for (const { poolYes, poolNo } of result.updatedAnswers) {
          expect(Number.isFinite(poolYes) && Number.isFinite(poolNo)).toBe(true)
          expect(Math.min(poolYes, poolNo)).toBeGreaterThan(0)
        }
      }
    ),
    propertyParameters(100)
  )
})
