import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Bet, LimitBet } from 'common/bet'
import { creatorOf, seedMarket } from './fixtures'
import {
  apiCall,
  captureLogs,
  member,
  operatorMember,
  type Member,
} from './helpers'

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
      const limitProb =
        i % 3 === 0 ? (outcome === 'YES' ? 0.47 : 0.53) : undefined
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
    const { data } = (await env.DB.prepare(
      `select data from contracts where id = 'race'`
    ).first<{ data: string }>())!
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
      const spent = bets
        .filter((b) => b.userId === trader.id)
        .reduce((sum, b) => sum + b.amount, 0)
      expect(balance).toBeCloseTo(received - sent - spent, 6)
    }

    // The trades exercised fills and redemptions.
    expect(orders.filter((b) => b.amount > 0).length).toBeGreaterThan(0)
    expect(bets.filter((b) => b.isRedemption).length).toBeGreaterThan(0)
  })
})
