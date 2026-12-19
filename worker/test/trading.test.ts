import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Bet, LimitBet } from 'common/bet'
import type { CPMMContract, CPMMMultiContract, Contract } from 'common/contract'
import { getDefaultMetric } from 'common/calculate-metrics'
import { getUniqueBettorBonusAmount } from 'common/economy'
import type { CoordinatorStub } from 'shared/coordinator/commands'
import { creatorOf, seedBet, seedMarket, seedMetric, setStoredMarketToken } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, type Member } from './helpers'

// Trading through the Worker: bets, limit orders, sales and multi-answer
// trades, each run in the write coordinator and committed in one batch.
// The steps share one database and run in order.

const one = async <T = any>(sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<T>()) as T
const all = async <T = any>(sql: string, ...params: unknown[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...params)
      .all<T>()
  ).results

const balanceOf = (who: Member) =>
  one<{ balance: number }>(`select balance from users where id = ?`, who.id).then((r) => r.balance)
const contractOf = <T extends Contract = Contract>(id: string) =>
  one<{ data: string }>(`select data from contracts where id = ?`, id).then(
    (r) => JSON.parse(r.data) as T
  )
const betOf = (id: string) =>
  one<{ data: string }>(`select data from contract_bets where bet_id = ?`, id).then(
    (r) => JSON.parse(r.data) as Bet
  )
const betsOn = (contractId: string) =>
  all<{ data: string }>(
    `select data from contract_bets where contract_id = ? order by rowid`,
    contractId
  ).then((rows) => rows.map((r) => JSON.parse(r.data) as Bet))
const metricOf = (who: Member, contractId: string, answerId?: string) =>
  one<{ data: string; has_yes_shares: number; has_shares: number }>(
    `select data, has_yes_shares, has_shares from user_contract_metrics
     where user_id = ? and contract_id = ? and answer_id is ?`,
    who.id,
    contractId,
    answerId ?? null
  )

beforeAll(captureLogs)

describe('trading', () => {
  let operator: Member
  let alice: Member
  let bob: Member
  let carol: Member

  beforeAll(async () => {
    operator = await operatorMember()
    alice = await member('alice', { startingMana: 1000 })
    bob = await member('bob', { startingMana: 1000 })
    carol = await member('carol', { startingMana: 1000 })
    const byOperator = creatorOf(operator, 'Operator')
    await seedMarket(byOperator, 'coin', { ante: 1000 })
    await seedMarket(byOperator, 'pick', {
      outcomeType: 'MULTIPLE_CHOICE',
      answers: ['Red', 'Green', 'Blue'],
      shouldAnswersSumToOne: true,
      addAnswersMode: 'DISABLED',
      cpmmMulti2Enabled: false,
      ante: 1000,
    })
  })

  const bet = (who: Member, props: Record<string, unknown>) =>
    apiCall(who, 'bet', { contractId: 'coin', ...props })

  describe('a binary Market', () => {
    it('previews a bet without placing it', async () => {
      const preview = await json(await bet(alice, { amount: 100, outcome: 'YES', dryRun: true }))
      expect(preview).toMatchObject({ betId: 'dry-run', amount: 100 })
      expect(await betsOn('coin')).toEqual([])
      expect(await balanceOf(alice)).toBe(1000)
    })

    it('places a bet, paying the creator a new-trader bonus', async () => {
      const before = await contractOf<CPMMContract>('coin')
      const operatorBefore = await balanceOf(operator)
      const placed = await json(await bet(alice, { amount: 100, outcome: 'YES' }))
      expect(placed).toMatchObject({ amount: 100, outcome: 'YES' })
      expect(await balanceOf(alice)).toBe(900)

      const after = await contractOf('coin')
      expect(after.volume).toBe(before.volume + 100)
      expect(after.uniqueBettorCount).toBe(1)
      expect((after as any).prob).toBeCloseTo(placed.probAfter, 10)
      expect(await betOf(placed.betId)).toMatchObject({
        userId: alice.id,
        amount: 100,
        shares: placed.shares,
      })
      const metric = await metricOf(alice, 'coin')
      expect(metric).toMatchObject({ has_shares: 1, has_yes_shares: 1 })
      expect(JSON.parse(metric.data).totalShares.YES).toBeCloseTo(placed.shares, 10)

      const bonus = getUniqueBettorBonusAmount(before.totalLiquidity, 0)
      const bonuses = await all<{ amount: number }>(
        `select amount from txns where category = 'UNIQUE_BETTOR_BONUS' and to_id = ?`,
        operator.id
      )
      expect(bonuses).toEqual(bonus > 0 ? [{ amount: bonus }] : [])
      expect(await balanceOf(operator)).toBeCloseTo(operatorBefore + bonus, 10)

      // A second bet by the same trader earns no second bonus.
      await json(await bet(alice, { amount: 10, outcome: 'YES' }))
      expect(
        await all(
          `select 1 from txns where category = 'UNIQUE_BETTOR_BONUS' and to_id = ?`,
          operator.id
        )
      ).toHaveLength(bonuses.length)
    })

    it('refuses a bet larger than the balance, writing nothing', async () => {
      const count = (await betsOn('coin')).length
      await json(await bet(carol, { amount: 5000, outcome: 'YES' }), 403)
      expect(await betsOn('coin')).toHaveLength(count)
      expect(await balanceOf(carol)).toBe(1000)
    })

    it('rests a limit order, then fills it from a later bet', async () => {
      const order = await json(await bet(bob, { amount: 50, outcome: 'NO', limitProb: 0.65 }))
      expect(order).toMatchObject({
        amount: 0,
        orderAmount: 50,
        isFilled: false,
      })
      expect(await balanceOf(bob)).toBe(1000)

      const taker = await json(await bet(carol, { amount: 400, outcome: 'YES' }))
      expect(taker.fills.map((f: any) => f.matchedBetId)).toContain(order.betId)
      expect(await balanceOf(carol)).toBeCloseTo(600, 10)

      const filled = (await betOf(order.betId)) as LimitBet
      expect(filled.fills).toHaveLength(1)
      expect(filled.fills[0].matchedBetId).toBe(taker.betId)
      expect(filled.amount).toBeCloseTo(filled.fills[0].amount, 10)
      expect(filled.isFilled).toBe(filled.amount >= 50 - 1e-9)
      expect(await balanceOf(bob)).toBeCloseTo(1000 - filled.amount, 10)
      expect((await metricOf(bob, 'coin')).has_shares).toBe(1)
    })

    it("cancels, rather than fills, an order whose maker can't pay", async () => {
      const dave = await member('dave', { startingMana: 100 })
      const erin = await member('erin', { startingMana: 1000 })
      await seedMarket(creatorOf(operator, 'Operator'), 'dice', { ante: 1000 })
      const order = await json(
        await bet(dave, {
          contractId: 'dice',
          amount: 100,
          outcome: 'NO',
          limitProb: 0.6,
        })
      )
      // dave spends his mana elsewhere, leaving the order unbacked.
      await json(await bet(dave, { amount: 100, outcome: 'NO' }))
      expect(await balanceOf(dave)).toBe(0)

      const taker = await json(await bet(erin, { contractId: 'dice', amount: 400, outcome: 'YES' }))
      expect(taker.fills.map((f: any) => f.matchedBetId)).not.toContain(order.betId)
      expect(await betOf(order.betId)).toMatchObject({
        amount: 0,
        isCancelled: true,
      })
      expect(await balanceOf(dave)).toBe(0)
      expect(await balanceOf(erin)).toBeCloseTo(600, 10)
    })

    it('expires a limit order past its time, as a command', async () => {
      const fay = await member('fay', { startingMana: 500 })
      const order = await json(
        await bet(fay, {
          amount: 40,
          outcome: 'NO',
          limitProb: 0.9,
          expiresAt: Date.now() + 200,
        })
      )
      await new Promise((r) => setTimeout(r, 300))
      const coordinator = env.COORDINATOR.get(
        env.COORDINATOR.idFromName('global')
      ) as unknown as CoordinatorStub
      expect(await coordinator.exec({ name: 'expire-limit-orders', args: {} })).toMatchObject({
        ok: true,
      })
      expect(await betOf(order.betId)).toMatchObject({
        amount: 0,
        isCancelled: true,
      })
    })

    it('cancels a resting limit order, once, and only its owner', async () => {
      const order = await json(await bet(bob, { amount: 30, outcome: 'NO', limitProb: 0.95 }))
      const cancel = (who: Member) => apiCall(who, 'bet/cancel/:betId', { betId: order.betId })
      await json(await cancel(alice), 403)
      expect(await json(await cancel(bob))).toMatchObject({
        id: order.betId,
        isCancelled: true,
      })
      expect(await betOf(order.betId)).toMatchObject({ isCancelled: true })
      await json(await cancel(bob), 403)
    })

    it("cancels a creator's orders when they block themself from betting", async () => {
      await seedMarket(creatorOf(alice, 'Alice'), 'alices-coin', {
        ante: 1000,
      })
      const order = await json(
        await apiCall(alice, 'bet', {
          contractId: 'alices-coin',
          amount: 20,
          outcome: 'YES',
          limitProb: 0.1,
        })
      )
      await json(
        await apiCall(alice, 'market/:contractId/update', {
          contractId: 'alices-coin',
          creatorBannedFromBetting: true,
        })
      )
      expect(await betOf(order.betId)).toMatchObject({ isCancelled: true })
    })

    it('sells shares', async () => {
      const before = await balanceOf(alice)
      const { totalShares } = JSON.parse((await metricOf(alice, 'coin')).data)
      const sale = await json(
        await apiCall(alice, 'market/:contractId/sell', {
          contractId: 'coin',
          outcome: 'YES',
        })
      )
      expect(sale.shares).toBeCloseTo(-totalShares.YES, 6)
      expect(await balanceOf(alice)).toBeCloseTo(before - sale.amount, 10)
      expect((await metricOf(alice, 'coin')).has_shares).toBe(0)
      await json(
        await apiCall(alice, 'market/:contractId/sell', {
          contractId: 'coin',
          outcome: 'YES',
        }),
        403
      )
    })
  })

  describe('a multi-choice Market whose answers sum to one', () => {
    const answerIds = async () =>
      (await contractOf<CPMMMultiContract>('pick')).answers.map((a) => a.id)
    const probSum = async (contractId = 'pick') =>
      (
        await all<{ prob: number }>(`select prob from answers where contract_id = ?`, contractId)
      ).reduce((sum, a) => sum + a.prob, 0)

    it('bets on one answer, arbitraging the others in one group', async () => {
      const [red] = await answerIds()
      const placed = await json(
        await apiCall(alice, 'bet', {
          contractId: 'pick',
          answerId: red,
          amount: 100,
          outcome: 'YES',
        })
      )
      expect(placed.betGroupId).toEqual(expect.any(String))
      const group = (await betsOn('pick')).filter((b) => b.betGroupId === placed.betGroupId)
      expect(group.length).toBeGreaterThan(1)
      expect(group.every((b) => b.userId === alice.id)).toBe(true)
      expect(await probSum()).toBeCloseTo(1, 6)
      const redRow = await one<{ prob: number }>(`select prob from answers where id = ?`, red)
      expect(redRow.prob).toBeCloseTo(placed.probAfter, 6)
    })

    it('buys several answers at once, and sells them again', async () => {
      const [red, green] = await answerIds()
      const legs = await json(
        await apiCall(bob, 'multi-bet', {
          contractId: 'pick',
          answerIds: [red, green],
          amount: 100,
        })
      )
      expect(legs.map((l: Bet) => l.answerId).sort()).toEqual([red, green].sort())
      expect(new Set(legs.map((l: any) => l.betGroupId)).size).toBe(1)
      expect(await balanceOf(bob)).toBeLessThan(1000 - 99)
      expect(await probSum()).toBeCloseTo(1, 6)

      const balanceBefore = await balanceOf(bob)
      const sold = await json(
        await apiCall(bob, 'multi-sell', {
          contractId: 'pick',
          answerIds: [red, green],
        })
      )
      expect(sold).toHaveLength(2)
      expect(await balanceOf(bob)).toBeGreaterThan(balanceBefore)
      expect(await probSum()).toBeCloseTo(1, 6)
      for (const id of [red, green]) expect((await metricOf(bob, 'pick', id)).has_shares).toBe(0)
    })

    // dev-docs/cpmm-multi-2-follow-ups.md #2: the sale buys YES in the
    // answers it isn't selling, which moves their pools through any order
    // resting there; multi-sell used to load only the sold answers' orders.
    it('fills an order resting on an answer it is not selling', async () => {
      await seedMarket(creatorOf(operator, 'Operator'), 'stack', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Green', 'Blue'],
        shouldAnswersSumToOne: true,
        addAnswersMode: 'DISABLED',
        cpmmMulti2Enabled: false,
        ante: 1000,
      })
      const [red, green, blue] = (await contractOf<CPMMMultiContract>('stack')).answers.map(
        (a) => a.id
      )
      const blueProb = async () =>
        (await one<{ prob: number }>(`select prob from answers where id = ?`, blue)).prob
      const blueAtStart = await blueProb()
      await json(
        await apiCall(alice, 'multi-bet', {
          contractId: 'stack',
          answerIds: [red, green],
          amount: 200,
        })
      )
      const blueAfterBuy = await blueProb()
      // Between where Blue fell to and where the sale will take it back.
      const limitProb = Math.round(((blueAfterBuy + blueAtStart) / 2) * 100) / 100
      expect(limitProb).toBeGreaterThan(blueAfterBuy)
      expect(limitProb).toBeLessThan(blueAtStart)
      const { betId } = await json(
        await apiCall(carol, 'bet', {
          contractId: 'stack',
          answerId: blue,
          outcome: 'NO',
          amount: 20,
          limitProb,
        })
      )
      const carolBefore = await balanceOf(carol)
      expect((await betOf(betId)).fills ?? []).toEqual([])

      await json(
        await apiCall(alice, 'multi-sell', {
          contractId: 'stack',
          answerIds: [red, green],
        })
      )

      const order = (await betOf(betId)) as LimitBet
      expect(order.fills.length).toBeGreaterThan(0)
      expect(order.amount).toBeGreaterThan(0)
      expect(order.amount).toBeLessThanOrEqual(order.orderAmount + 1e-9)
      expect(await balanceOf(carol)).toBeCloseTo(carolBefore - order.amount, 6)
      expect(await probSum('stack')).toBeCloseTo(1, 6)
    })

    async function seedMultiSale(id: string, v2: boolean, holdings: [number, number]) {
      const market = (await seedMarket(creatorOf(operator, 'Operator'), id, {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Green', 'Blue'],
        shouldAnswersSumToOne: true,
        addAnswersMode: 'DISABLED',
        cpmmMulti2Enabled: v2,
        ante: 1000,
      })) as CPMMMultiContract
      const answers = market.answers.map((answer, i) => {
        const prob = [0.5, 0.3, 0.2][i]
        const poolYes = 100 * Math.sqrt((1 - prob) / prob)
        return { ...answer, prob, poolYes, poolNo: 10000 / poolYes, p: 0.5 }
      })
      await env.DB.batch(
        answers.map((answer) =>
          env.DB.prepare(
            `update answers set pool_yes = ?, pool_no = ?, prob = ?, p = ? where id = ?`
          ).bind(answer.poolYes, answer.poolNo, answer.prob, answer.p, answer.id)
        )
      )
      for (const [i, shares] of holdings.entries()) {
        const answerId = answers[i].id
        await seedBet(alice, id, {
          answerId,
          shares,
          amount: shares / 3,
          isFilled: true,
        })
        await seedMetric(alice, id, { answerId, totalShares: { YES: shares } })
      }
      return answers.map((answer) => answer.id)
    }

    const placeRestingOrder = (
      who: Member,
      contractId: string,
      answerId: string,
      outcome: 'YES' | 'NO',
      limitProb: number,
      orderAmount = 40
    ) => {
      const order: Partial<LimitBet> = {
        answerId,
        outcome,
        limitProb,
        orderAmount,
        amount: 0,
        shares: 0,
        isFilled: false,
        isCancelled: false,
        fills: [],
      }
      return seedBet(who, contractId, order)
    }

    it('settles a complementary fill on an answer sold in a previous round', async () => {
      const id = 'cross-round-sale'
      const [red, green] = await seedMultiSale(id, false, [200, 10])
      const order = await placeRestingOrder(carol, id, green, 'NO', 0.31)
      const [makerBefore, sellerBefore] = await Promise.all([balanceOf(carol), balanceOf(alice)])
      const sold = await json<Bet[]>(
        await apiCall(alice, 'multi-sell', {
          contractId: id,
          answerIds: [red, green],
        })
      )
      expect(sold.map((leg) => leg.answerId).sort()).toEqual([red, green].sort())
      const updated = (await betOf(order.id)) as LimitBet
      expect(updated.amount).toBeGreaterThan(0)
      expect(updated.fills[0].matchedBetId).toBeTruthy()
      expect(JSON.parse((await metricOf(carol, id, green)).data).totalShares.NO).toBeCloseTo(
        updated.shares,
        6
      )
      expect(await balanceOf(carol)).toBeCloseTo(makerBefore - updated.amount, 6)
      expect(await balanceOf(alice)).toBeCloseTo(
        sellerBefore - sold.reduce((sum, leg) => sum + leg.amount, 0),
        6
      )
      expect(await probSum(id)).toBeCloseTo(1, 6)
    })

    it.each([false, true])(
      'rejects an unsettled shared-maker correction atomically (v2=%s)',
      async (v2) => {
        const id = `unsettled-sale-${v2}`
        const [red, green, blue] = await seedMultiSale(id, v2, [100, 200])
        const bidder = await member(`bidder_${v2}`, { startingMana: 10 })
        await placeRestingOrder(bidder, id, green, 'YES', 0.29, 500)
        await placeRestingOrder(bidder, id, blue, 'YES', 0.19, 500)
        await placeRestingOrder(carol, id, blue, 'NO', 0.21, 500)
        const snapshot = async () =>
          Promise.all([
            betsOn(id),
            all(
              `select id, pool_yes, pool_no, prob from answers where contract_id = ? order by id`,
              id
            ),
            balanceOf(alice),
            balanceOf(bidder),
            balanceOf(carol),
          ])
        const before = await snapshot()
        await json(
          await apiCall(alice, 'multi-sell', {
            contractId: id,
            answerIds: [red, green],
          }),
          403
        )
        expect(await snapshot()).toEqual(before)
      }
    )

    it('rejects a stale quoted basket without selling its remaining answers', async () => {
      const id = 'stale-quoted-sale'
      const [red, green, blue] = await seedMultiSale(id, false, [200, 10])
      await json(
        await apiCall(alice, 'multi-sell', {
          contractId: id,
          answerIds: [green],
          requireAllAnswers: true,
        })
      )
      const snapshot = () =>
        Promise.all([
          betsOn(id),
          balanceOf(alice),
          metricOf(alice, id, red),
          metricOf(alice, id, green),
        ])
      const before = await snapshot()
      await json(
        await apiCall(alice, 'multi-sell', {
          contractId: id,
          answerIds: [red, green],
          requireAllAnswers: true,
        }),
        409
      )
      await json(
        await apiCall(alice, 'multi-sell', {
          contractId: id,
          answerIds: [red, blue],
        }),
        400
      )
      expect(await snapshot()).toEqual(before)
    })

    // An earlier sale can leave a holding of rounding error. Selling it would
    // price a leg whose proceeds are noise on either side of zero.
    it('skips an answer that holds only rounding error', async () => {
      const id = 'dust-sale'
      const [red, green] = await seedMultiSale(id, false, [200, 1e-13])
      await json(
        await apiCall(alice, 'multi-sell', {
          contractId: id,
          answerIds: [green],
        }),
        400
      )
      const sellerBefore = await balanceOf(alice)
      const betsBefore = await betsOn(id)
      await json(
        await apiCall(alice, 'multi-sell', {
          contractId: id,
          answerIds: [red, green],
          requireAllAnswers: true,
        }),
        409
      )
      expect(await balanceOf(alice)).toBe(sellerBefore)
      expect(await betsOn(id)).toEqual(betsBefore)

      const sold = await json<Bet[]>(
        await apiCall(alice, 'multi-sell', {
          contractId: id,
          answerIds: [red, green],
        })
      )
      expect(sold.map((leg) => leg.answerId)).toEqual([red])
      expect(await balanceOf(alice)).toBeGreaterThan(sellerBefore)
      expect((await metricOf(alice, id, red)).has_shares).toBe(0)
      expect(await probSum(id)).toBeCloseTo(1, 6)
    })

    it("refuses to sell an answer that isn't in the market", async () => {
      const [red] = await answerIds()
      await json(
        await apiCall(bob, 'multi-sell', {
          contractId: 'pick',
          answerIds: [red, 'not-an-answer'],
        }),
        400
      )
    })

    it.each([0, 3])(
      'settles the Market loan on rebalance with %i extra YES shares',
      async (extraYes) => {
        const trader = await member(`rebalance_loans_${extraYes}`, {
          startingMana: 100,
        })
        const answers = await answerIds()
        const marginPrincipal = extraYes ? 2 : 0
        const interest = marginPrincipal ? 0.3 : 0
        await env.DB.batch(
          answers.map((answer, index) =>
            env.DB.prepare(
              `insert into user_contract_metrics (user_id, contract_id, answer_id, data, loan, margin_loan, has_shares, has_no_shares)
           values (?, 'pick', ?, ?, 5, ?, 1, 1)`
            ).bind(
              trader.id,
              answer,
              JSON.stringify({
                ...getDefaultMetric(trader.id, 'pick', answer),
                totalShares: { YES: index === 0 ? extraYes : 0, NO: 10 },
                marginLoan: index === 0 ? marginPrincipal : 0,
                hasShares: true,
                hasNoShares: true,
                loan: 5,
              }),
              index === 0 ? marginPrincipal : 0
            )
          )
        )
        if (marginPrincipal)
          await env.DB.prepare(
            `insert into user_contract_loans (user_id, contract_id, answer_id, loan_day_integral, last_loan_update_time)
           values (?, 'pick', ?, 1000, ?)`
          )
            .bind(trader.id, answers[0], Date.now())
            .run()
        await env.DB.prepare('update users set balance = -20 where id = ?').bind(trader.id).run()
        await json(
          await apiCall(trader, 'market/:contractId/rebalance', {
            contractId: 'pick',
          }),
          403
        )
        const original = await one<{ total: number }>(
          "select sum(loan) as total from user_contract_metrics where user_id = ? and contract_id = 'pick'",
          trader.id
        )
        expect(original.total).toBe(answers.length * 5)
        await env.DB.prepare('update users set balance = 100 where id = ?').bind(trader.id).run()
        const before = await balanceOf(trader)
        const expectedPrincipal = answers.length * 5 + marginPrincipal
        const expectedRedeemed = (answers.length - 1) * 10
        const result = await json(
          await apiCall(trader, 'market/:contractId/rebalance', {
            contractId: 'pick',
          })
        )
        expect(result).toMatchObject({
          loanPaid: expectedPrincipal,
          cashRedeemed: expectedRedeemed,
        })
        expect(result.interestPaid).toBeCloseTo(interest, 6)
        expect(await balanceOf(trader)).toBeCloseTo(
          before + expectedRedeemed - expectedPrincipal - interest,
          6
        )
        const rows = await all<{
          loan: number
          margin_loan: number
          has_shares: number
        }>(
          `select loan, margin_loan, has_shares from user_contract_metrics
         where user_id = ? and contract_id = 'pick' and answer_id is not null`,
          trader.id
        )
        expect(rows).toHaveLength(answers.length)
        expect(rows.every((row) => !row.loan && !row.margin_loan)).toBe(true)
        expect(rows.filter((row) => row.has_shares)).toHaveLength(extraYes ? 1 : 0)
      }
    )

    it('refuses multi-sell and rebalance to a User banned from trading', async () => {
      const [red, green] = await answerIds()
      await json(
        await apiCall(carol, 'multi-bet', {
          contractId: 'pick',
          answerIds: [red, green],
          amount: 50,
        })
      )
      await env.DB.prepare(
        `insert into user_bans (user_id, ban_type, reason) values (?, 'trading', 'Test')`
      )
        .bind(carol.id)
        .run()
      try {
        await json(
          await apiCall(carol, 'multi-sell', {
            contractId: 'pick',
            answerIds: [red, green],
          }),
          403
        )
        await json(
          await apiCall(carol, 'market/:contractId/rebalance', {
            contractId: 'pick',
          }),
          403
        )
      } finally {
        await env.DB.prepare(`delete from user_bans where user_id = ? and ban_type = 'trading'`)
          .bind(carol.id)
          .run()
      }
      // Unbanned, she can.
      await json(
        await apiCall(carol, 'market/:contractId/rebalance', {
          contractId: 'pick',
        })
      )
    })
  })

  describe('older market currencies', () => {
    it('refuses quotes and resting orders for a market with an explicit cash token', async () => {
      const { id } = await seedMarket(creatorOf(operator, 'Operator'), 'legacy-cash-orders')
      await setStoredMarketToken(id, 'CASH')
      const before = await contractOf(id)
      const balance = await balanceOf(alice)

      const order = { contractId: id, amount: 10, outcome: 'YES', limitProb: 0.4 }
      expect(await json(await bet(alice, { ...order, dryRun: true }), 403)).toMatchObject({
        message: 'Only mana markets are supported',
      })
      expect(await json(await bet(alice, order), 403)).toMatchObject({
        message: 'Only mana markets are supported',
      })
      expect(await betsOn(id)).toEqual([])
      expect(await balanceOf(alice)).toBe(balance)
      expect(await contractOf(id)).toEqual(before)
    })

    it('refuses rebalance for a market with an explicit cash token', async () => {
      const { id } = await seedMarket(creatorOf(operator, 'Operator'), 'legacy-cash-rebalance', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Blue'],
        shouldAnswersSumToOne: true,
        addAnswersMode: 'DISABLED',
        cpmmMulti2Enabled: false,
      })
      await setStoredMarketToken(id, 'CASH')
      const before = await contractOf(id)
      const balance = await balanceOf(alice)

      expect(
        await json(await apiCall(alice, 'market/:contractId/rebalance', { contractId: id }), 403)
      ).toMatchObject({ message: 'Only mana markets are supported' })
      expect(await betsOn(id)).toEqual([])
      expect(await balanceOf(alice)).toBe(balance)
      expect(await contractOf(id)).toEqual(before)
    })
  })

  // The coordinator runs trades one at a time, so many at once on one Market
  // leave the books as some order of them would: every balance what its
  // bets and transfers say, every order's fills adding up, and no mana made
  // or lost in the pool.
  it('conserves mana under 50 concurrent bets and limit orders', async () => {
    const traders = await Promise.all(
      ['tia', 'uma', 'val', 'wyn', 'xia'].map((name) => member(name, { startingMana: 600 }))
    )
    await seedMarket(creatorOf(operator, 'Operator'), 'busy', { ante: 1000 })
    const before = await contractOf<CPMMContract>('busy')

    // A fixed mix: market bets both ways, and orders either side of 50%.
    const trades = Array.from({ length: 50 }, (_, i) => {
      const who = traders[i % traders.length]
      const outcome = i % 3 === 0 ? 'NO' : 'YES'
      const amount = 10 + ((i * 37) % 90)
      const limitProb =
        i % 4 === 0 ? (outcome === 'YES' ? 0.3 + (i % 5) * 0.03 : 0.55 + (i % 5) * 0.03) : undefined
      return { who, props: { contractId: 'busy', outcome, amount, limitProb } }
    })
    const responses = await Promise.all(trades.map(({ who, props }) => apiCall(who, 'bet', props)))
    // Placed, or refused for want of mana: nothing else.
    const statuses = responses.map((r) => r.status)
    expect(statuses.every((s) => s === 200 || s === 403)).toBe(true)
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThan(30)

    const bets = await betsOn('busy')
    const after = await contractOf<CPMMContract>('busy')

    for (const trader of traders) {
      const spent = bets.filter((b) => b.userId === trader.id).reduce((sum, b) => sum + b.amount, 0)
      const balance = await balanceOf(trader)
      expect(balance).toBeGreaterThanOrEqual(-1e-9)
      expect(balance).toBeCloseTo(600 - spent, 9)
    }

    const byId = Object.fromEntries(bets.map((b) => [b.id, b]))
    for (const b of bets) {
      const filled = (b.fills ?? []).reduce((sum, f) => sum + f.amount, 0)
      if (b.limitProb !== undefined) {
        const order = b as LimitBet
        expect(order.amount).toBeCloseTo(filled, 9)
        expect(order.amount).toBeLessThanOrEqual(order.orderAmount + 1e-9)
        if (order.isFilled) expect(order.amount).toBeGreaterThanOrEqual(order.orderAmount - 1e-9)
      }
      for (const fill of b.fills ?? []) {
        if (!fill.matchedBetId) continue
        // The bet it matched exists, and records the match back.
        const matched = byId[fill.matchedBetId]
        expect(matched).toBeDefined()
        expect((matched.fills ?? []).some((f) => f.matchedBetId === b.id)).toBe(true)
      }
    }

    // Every mana in mints one YES and one NO share: the pool and the bets'
    // shares account for all of it.
    const paidIn = bets.reduce((sum, b) => sum + b.amount, 0)
    const sharesOf = (outcome: string) =>
      bets.filter((b) => b.outcome === outcome).reduce((sum, b) => sum + b.shares, 0)
    expect(after.pool.YES + sharesOf('YES')).toBeCloseTo(before.pool.YES + paidIn, 6)
    expect(after.pool.NO + sharesOf('NO')).toBeCloseTo(before.pool.NO + paidIn, 6)
  })
})

describe('independent answer trades without a current embedded copy', () => {
  it.each(['empty', 'absent', 'stale'])(
    'quotes and pays the correct bonus with a %s copy',
    async (copy) => {
      const creator = await member('author' + copy, { startingMana: 1000 })
      const buyer = await member('buyer' + copy, { startingMana: 1000 })
      const id = 'independent-' + copy
      const market = (await seedMarket(creatorOf(creator, 'Creator'), id, {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: Array.from({ length: 10 }, (_, i) => 'Option ' + i),
        shouldAnswersSumToOne: false,
        addAnswersMode: 'DISABLED',
        cpmmMulti2Enabled: false,
        ante: 250,
        data: { totalLiquidity: 250 },
      })) as CPMMMultiContract
      const answerId = market.answers[2].id
      const body = { contractId: id, answerId, outcome: 'YES', amount: 10 }
      const before = await json(await apiCall(buyer, 'bet', { ...body, dryRun: true }))
      if (copy === 'absent') {
        await env.DB.prepare("update contracts set data=json_remove(data, '$.answers') where id=?")
          .bind(id)
          .run()
      } else {
        const stale =
          copy === 'empty' ? [] : [{ ...market.answers[2], userId: buyer.id, poolYes: 1 }]
        await env.DB.prepare(
          "update contracts set data=json_set(data, '$.answers', json(?)) where id=?"
        )
          .bind(JSON.stringify(stale), id)
          .run()
      }
      const after = await json(await apiCall(buyer, 'bet', { ...body, dryRun: true }))
      expect(after.shares).toBeCloseTo(before.shares, 10)
      expect(await betsOn(id)).toEqual([])
      const placed = await json(await apiCall(buyer, 'bet', body))
      expect(placed.shares).toBeCloseTo(before.shares, 10)
      expect(await balanceOf(buyer)).toBeCloseTo(990, 10)
      expect(await balanceOf(creator)).toBeCloseTo(1006, 10)
      expect(
        await all(
          "select amount from txns where category='UNIQUE_BETTOR_BONUS' and to_id=?",
          creator.id
        )
      ).toEqual([{ amount: 6 }])
    }
  )
})
