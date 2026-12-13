import { env } from 'cloudflare:test'
import fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Bet, LimitBet } from 'common/bet'
import { propertyParameters } from 'common/test/property-testing'
import { creatorOf, seedMarket } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, type Member } from './helpers'

// Many trades on one Market at once. The write coordinator runs them one at
// a time, so every trade sees the one before it: mana is conserved, no
// balance goes negative, and the limit orders' fills add up.

const all = async <T = any>(sql: string, ...params: unknown[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...params)
      .all<T>()
  ).results

const EPSILON = 1e-6

beforeAll(captureLogs)

describe('concurrent trading', () => {
  let traders: Member[]

  beforeAll(async () => {
    const operator = await operatorMember()
    traders = []
    for (const name of ['ann', 'ben', 'cat', 'dan'])
      traders.push(await member(name, { startingMana: 3000 }))
    await seedMarket(creatorOf(operator, 'Operator'), 'race', { ante: 1000 })
  })

  it('serializes 50 bets and limit orders on one Market', async () => {
    // Runs of four bets on one side swing the Market back and forth through
    // the limit orders, so they fill, and leave each trader holding both
    // sides, so shares are redeemed.
    const requests = Array.from({ length: 50 }, (_, i) => {
      const who = traders[i % traders.length]
      const outcome = Math.floor(i / 4) % 2 ? 'YES' : 'NO'
      const amount = 40 + ((i * 13) % 80)
      // Every third is a limit order a little away from even odds.
      const limitProb = i % 3 === 0 ? (outcome === 'YES' ? 0.47 : 0.53) : undefined
      return apiCall(who, 'bet', {
        contractId: 'race',
        outcome,
        amount,
        ...(limitProb ? { limitProb } : {}),
      })
    })
    const responses = await Promise.all(requests)
    const statuses = responses.map((r) => r.status)
    // A trade may be refused for its balance, never for a race.
    expect(statuses.every((s) => s === 200 || s === 403)).toBe(true)
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThan(40)

    const bets = (
      await all<{ data: string }>(
        `select data from contract_bets where contract_id = 'race' order by rowid`
      )
    ).map((r) => JSON.parse(r.data) as Bet)

    const orders = bets.filter((b) => b.limitProb !== undefined)

    // Each trade starts from the probability the one before it left.
    const trades = bets.filter((b) => !b.isRedemption)
    for (let i = 1; i < trades.length; i++)
      expect(trades[i].probBefore).toBeCloseTo(trades[i - 1].probAfter, 9)
    const { data } = (await env.DB.prepare(`select data from contracts where id = 'race'`).first<{
      data: string
    }>())!
    expect(JSON.parse(data).prob).toBeCloseTo(trades.at(-1)!.probAfter, 9)

    // A limit order's amount is what its fills add up to.
    for (const order of orders) {
      const { fills, amount, orderAmount, isFilled } = order as LimitBet
      const filled = fills.reduce((sum, f) => sum + f.amount, 0)
      expect(amount).toBeCloseTo(filled, 9)
      expect(amount).toBeLessThanOrEqual(orderAmount + EPSILON)
      expect(isFilled).toBe(Math.abs(amount - orderAmount) < EPSILON)
    }

    // Each balance is the mana received less the mana bet: nothing lost.
    for (const trader of traders) {
      const [{ balance }] = await all<{ balance: number }>(
        `select balance from users where id = ?`,
        trader.id
      )
      expect(balance).toBeGreaterThanOrEqual(-EPSILON)
      const [{ received }] = await all<{ received: number }>(
        `select coalesce(sum(amount), 0) as received from txns where to_id = ?`,
        trader.id
      )
      const [{ sent }] = await all<{ sent: number }>(
        `select coalesce(sum(amount), 0) as sent from txns where from_id = ?`,
        trader.id
      )
      const spent = bets.filter((b) => b.userId === trader.id).reduce((sum, b) => sum + b.amount, 0)
      expect(balance).toBeCloseTo(received - sent - spent, 6)
    }

    // The trades exercised fills and redemptions.
    expect(orders.filter((b) => b.amount > 0).length).toBeGreaterThan(0)
    expect(bets.filter((b) => b.isRedemption).length).toBeGreaterThan(0)
  })
})

it('preserves partial fills through generated trade and cancellation sequences', async () => {
  const operator = await operatorMember()
  const maker = await member('sequence_maker', { startingMana: 1000 })
  const taker = await member('sequence_taker', { startingMana: 10000 })
  let scenario = 0
  const balance = async (who: Member) =>
    (await all<{ balance: number }>('select balance from users where id = ?', who.id))[0].balance
  const orderById = async (betId: string) =>
    JSON.parse(
      (await all<{ data: string }>('select data from contract_bets where bet_id = ?', betId))[0]
        .data
    ) as LimitBet

  const trade = fc.record({
    amount: fc.integer({ min: 2, max: 30 }),
    outcome: fc.constantFrom('YES' as const, 'NO' as const),
  })
  await fc.assert(
    fc.asyncProperty(
      fc.array(trade, { maxLength: 5 }),
      fc.array(trade, { minLength: 1, maxLength: 5 }),
      async (beforeCancellation, afterCancellation) => {
        const contractId = `fill-sequence-${++scenario}`
        // Reset these actors so generated cases and shrinking are independent.
        await env.DB.batch([
          env.DB.prepare('update users set balance = 1000 where id = ?').bind(maker.id),
          env.DB.prepare('update users set balance = 10000 where id = ?').bind(taker.id),
        ])
        await seedMarket(creatorOf(operator, 'Operator'), contractId, { ante: 1000 })
        const makerBefore = await balance(maker)
        const takerBefore = await balance(taker)
        const order = await json<{ betId: string }>(
          await apiCall(maker, 'bet', {
            contractId,
            amount: 500,
            outcome: 'NO',
            limitProb: 0.51,
          })
        )
        const fill = async (tradeProps: { amount: number; outcome: 'YES' | 'NO' }) =>
          json(await apiCall(taker, 'bet', { contractId, ...tradeProps }))

        await fill({ amount: 50, outcome: 'YES' })
        for (const trade of beforeCancellation) await fill(trade)
        const partial = await orderById(order.betId)
        expect(partial.amount).toBeGreaterThan(0)
        expect(partial.amount).toBeLessThan(partial.orderAmount)

        const cancel = () => apiCall(maker, 'bet/cancel/:betId', { betId: order.betId })
        await json(await cancel())
        for (const trade of afterCancellation) await fill(trade)
        await fill({ amount: 50, outcome: 'YES' })
        await json(await cancel(), 403)

        const final = await orderById(order.betId)
        expect(final).toMatchObject({
          amount: partial.amount,
          fills: partial.fills,
          isCancelled: true,
          isFilled: false,
        })
        expect(final.amount).toBeCloseTo(
          final.fills.reduce((total, fill) => total + fill.amount, 0),
          8
        )
        expect(final.amount).toBeLessThanOrEqual(final.orderAmount + EPSILON)
        expect(await balance(maker)).toBeCloseTo(makerBefore - final.amount, 6)
        const [spent] = await all<{ amount: number }>(
          `select coalesce(sum(amount), 0) as amount
           from contract_bets where user_id = ? and contract_id = ?`,
          taker.id,
          contractId
        )
        expect(await balance(taker)).toBeCloseTo(takerBefore - spent.amount, 6)
      }
    ),
    propertyParameters(12)
  )
}, 30_000)
