import { env } from 'cloudflare:test'
import { sortBy } from 'lodash'
import { beforeAll, describe, expect, it } from 'vitest'

import { DAY_MS } from 'common/util/time'
import type { CoordinatorStub } from 'shared/coordinator/commands'
import { creatorOf, seedMarket } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, type Member } from './helpers'

// Mana sent between Users (managrams, manalinks, bounties), loans, poll votes
// and the coordinator's own commands (one-off transfers, league prizes, the
// drizzle): each runs in the write coordinator, its reads then its writes in
// one batch.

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
const contractOf = (id: string) =>
  one<{ data: string }>(`select data from contracts where id = ?`, id).then((r) =>
    JSON.parse(r.data)
  )
const txnsOf = (category: string) =>
  all<{ from_id: string; to_id: string; amount: number }>(
    `select from_id, to_id, amount from txns where category = ?
     order by created_time`,
    category
  )

// After-work, such as the creation quest's payout, lands a moment after a
// response. Waits for a balance to settle.
const settled = async (who: Member) => {
  let last = await balanceOf(who)
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 50))
    const now = await balanceOf(who)
    if (now === last && i > 3) return now
    last = now
  }
  return last
}

const coordinator = () =>
  env.COORDINATOR.get(env.COORDINATOR.idFromName('global')) as unknown as CoordinatorStub

beforeAll(captureLogs)

describe('transfers', () => {
  let admin: Member
  let ann: Member
  let ben: Member
  let cal: Member

  beforeAll(async () => {
    admin = await operatorMember()
    ann = await member('ann', { startingMana: 3000 })
    ben = await member('ben', { startingMana: 1000 })
    cal = await member('cal', { startingMana: 1000 })
  })

  describe('managrams', () => {
    it('sends each recipient the amount, from the sender, in one batch', async () => {
      await json(
        await apiCall(ann, 'managram', {
          toIds: [ben.id, cal.id],
          amount: 25,
          message: 'thanks',
        })
      )
      expect(await balanceOf(ann)).toBe(2950)
      expect(await balanceOf(ben)).toBe(1025)
      expect(await balanceOf(cal)).toBe(1025)
      const sent = await txnsOf('MANA_PAYMENT')
      expect(
        sortBy(
          sent.map((t) => [t.from_id, t.to_id, t.amount]),
          ([, to]) => (to === ben.id ? 0 : 1)
        )
      ).toEqual([
        [ann.id, ben.id, 25],
        [ann.id, cal.id, 25],
      ])
    })

    it('refuses more than the balance, writing nothing', async () => {
      // The message names the exact amounts; the details carry them.
      expect(
        await json(
          await apiCall(ben, 'managram', {
            toIds: [ann.id, cal.id],
            amount: 600,
            message: '',
          }),
          403
        )
      ).toEqual({
        message: 'Your balance is too low: this transfer needs Ṁ1,200.00 and you have Ṁ1,025.00',
        details: { needed: 1200, balance: 1025 },
      })
      expect(await balanceOf(ben)).toBe(1025)
      expect(await txnsOf('MANA_PAYMENT')).toHaveLength(2)
    })

    it('refuses sending to oneself, and less than 10 from a User', async () => {
      await json(
        await apiCall(ben, 'managram', {
          toIds: [ben.id],
          amount: 20,
          message: '',
        }),
        400
      )
      await json(
        await apiCall(ben, 'managram', {
          toIds: [ann.id],
          amount: 5,
          message: '',
        }),
        403
      )
    })

    it('pays out every concurrent managram once, and none past the balance', async () => {
      const dee = await member('dee', { startingMana: 100 })
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          apiCall(dee, 'managram', {
            toIds: [ann.id],
            amount: 30,
            message: '',
          })
        )
      )
      const ok = results.filter((r) => r.status === 200).length
      expect(ok).toBe(3)
      expect(await balanceOf(dee)).toBe(10)
    })
  })

  describe('manalinks', () => {
    it('lets an Admin make one, and each other User claim it once', async () => {
      const adminBefore = await balanceOf(admin)
      const { slug } = await json(await apiCall(admin, 'manalink', { amount: 40, maxUses: 2 }))
      await json(await apiCall(admin, 'claimmanalink', { slug }), 403)

      const annBefore = await balanceOf(ann)
      await json(await apiCall(ann, 'claimmanalink', { slug }))
      expect(await balanceOf(ann)).toBe(annBefore + 40)
      await json(await apiCall(ann, 'claimmanalink', { slug }), 403)

      await json(await apiCall(ben, 'claimmanalink', { slug }))
      // Its two uses are spent.
      await json(await apiCall(cal, 'claimmanalink', { slug }), 403)
      expect(await balanceOf(admin)).toBe(adminBefore - 80)
      expect(await all(`select 1 from manalink_claims where manalink_id = ?`, slug)).toHaveLength(2)
    })

    it('refuses a User who is not an Admin', async () => {
      await json(await apiCall(ann, 'manalink', { amount: 10 }), 403)
    })
  })

  describe('bounties', () => {
    let questionId: string
    let commentId: string

    beforeAll(async () => {
      const question = await json(
        await apiCall(ann, 'market', {
          question: 'Who can explain the tides best?',
          outcomeType: 'BOUNTIED_QUESTION',
          totalBounty: 1000,
          liquidityTier: 100,
        })
      )
      questionId = question.id
      await settled(ann)
      const comment = await json(
        await apiCall(ben, 'comment', {
          contractId: questionId,
          markdown: 'The moon pulls on the sea.',
        })
      )
      commentId = comment.id
    })

    it('adds to the bounty from another User', async () => {
      const calBefore = await balanceOf(cal)
      await json(
        await apiCall(cal, 'market/:contractId/add-bounty', {
          contractId: questionId,
          amount: 50,
        })
      )
      expect(await balanceOf(cal)).toBe(calBefore - 50)
      expect(await contractOf(questionId)).toMatchObject({
        totalBounty: 1050,
        bountyLeft: 1050,
      })
    })

    it('awards part of it to a comment, only from its creator', async () => {
      await json(
        await apiCall(cal, 'market/:contractId/award-bounty', {
          contractId: questionId,
          commentId,
          amount: 10,
        }),
        403
      )
      const benBefore = await balanceOf(ben)
      await json(
        await apiCall(ann, 'market/:contractId/award-bounty', {
          contractId: questionId,
          commentId,
          amount: 100,
        })
      )
      expect(await balanceOf(ben)).toBe(benBefore + 100)
      expect((await contractOf(questionId)).bountyLeft).toBe(950)
      const comment = await one<{ data: string }>(
        `select data from contract_comments where comment_id = ?`,
        commentId
      )
      expect(JSON.parse(comment.data).bountyAwarded).toBe(100)
      // No more than is left.
      await json(
        await apiCall(ann, 'market/:contractId/award-bounty', {
          contractId: questionId,
          commentId,
          amount: 951,
        }),
        400
      )
    })

    it('cancels it, returning what is left to the creator', async () => {
      const annBefore = await balanceOf(ann)
      await json(await apiCall(ann, 'cancel-bounty', { contractId: questionId }))
      expect(await balanceOf(ann)).toBe(annBefore + 950)
      expect(await contractOf(questionId)).toMatchObject({
        bountyLeft: 0,
        isResolved: true,
      })
      await json(await apiCall(ann, 'cancel-bounty', { contractId: questionId }), 403)
    })
  })

  it('runs a one-off transfer as a command, refusing an overdraft', async () => {
    const before = await balanceOf(cal)
    expect(
      await coordinator().exec({
        name: 'transfer',
        args: {
          category: 'BOT_COMMENT_FEE',
          token: 'M$',
          fromId: cal.id,
          fromType: 'USER',
          toId: 'BANK',
          toType: 'BANK',
          amount: 1,
        },
        uid: cal.id,
      })
    ).toMatchObject({ ok: true })
    expect(await balanceOf(cal)).toBe(before - 1)
    expect(
      await coordinator().exec({
        name: 'transfer',
        args: {
          category: 'BOT_COMMENT_FEE',
          token: 'M$',
          fromId: cal.id,
          fromType: 'USER',
          toId: 'BANK',
          toType: 'BANK',
          amount: 1e9,
        },
        uid: cal.id,
      })
    ).toMatchObject({ ok: false, code: 403 })
    expect(await balanceOf(cal)).toBe(before - 1)
  })

  it('counts every concurrent vote on a poll', async () => {
    const poll = await json(
      await apiCall(ann, 'market', {
        question: 'Which snack for the meeting?',
        outcomeType: 'POLL',
        answers: ['Fruit', 'Biscuits'],
        liquidityTier: 100,
      })
    )
    const { options } = await contractOf(poll.id)
    const voters = await Promise.all(['vee', 'wes', 'xan', 'yul'].map((name) => member(name)))
    const results = await Promise.all(
      voters.map((who) =>
        apiCall(who, 'cast-poll-vote', {
          contractId: poll.id,
          voteId: options[0].id,
        })
      )
    )
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200])
    const after = await contractOf(poll.id)
    expect(after.options[0].votes).toBe(4)
    expect(after.uniqueBettorCount).toBe(4)
    await json(
      await apiCall(voters[0], 'cast-poll-vote', {
        contractId: poll.id,
        voteId: options[1].id,
      }),
      403
    )
  })
})

describe('loans', () => {
  it('lends against a position once a day, and takes repayment', async () => {
    const lee = await member('lee', { startingMana: 1000 })
    const host = await member('host', { startingMana: 2000 })
    // Loans go only against Markets a day old with more than ten traders.
    const market = await seedMarket(creatorOf(host, 'Host'), 'lending', {
      ante: 1000,
      data: { createdTime: Date.now() - 2 * DAY_MS, uniqueBettorCount: 20 },
    })
    await json(
      await apiCall(lee, 'bet', {
        contractId: market.id,
        outcome: 'YES',
        amount: 500,
      })
    )
    const before = await balanceOf(lee)
    const loan = await json(await apiCall(lee, 'claim-free-loan', {}))
    expect(loan.amount).toBeGreaterThan(0)
    expect(await balanceOf(lee)).toBeCloseTo(before + loan.amount, 9)
    const metric = await one<{ loan: number }>(
      `select loan from user_contract_metrics
       where user_id = ? and contract_id = ? and answer_id is null`,
      lee.id,
      market.id
    )
    expect(metric.loan).toBeCloseTo(loan.amount, 9)
    // Once a day.
    await json(await apiCall(lee, 'claim-free-loan', {}), 400)

    const repaid = await json(await apiCall(lee, 'repay-loan', { amount: loan.amount / 2 }))
    expect(repaid.repaid).toBeCloseTo(loan.amount / 2, 9)
    expect(await balanceOf(lee)).toBeCloseTo(before + loan.amount / 2, 9)
    const after = await one<{ loan: number }>(
      `select loan from user_contract_metrics
       where user_id = ? and contract_id = ? and answer_id is null`,
      lee.id,
      market.id
    )
    expect(after.loan).toBeCloseTo(loan.amount / 2, 9)
  })
})

describe("the coordinator's own commands", () => {
  it('pays league prizes once', async () => {
    const pat = await member('pat', { startingMana: 0 })
    // First of their cohort in season 900, and placed for season 901.
    await env.DB.batch([
      env.DB.prepare(
        `insert into leagues_season_end_times (season, end_time, status, standings_published_at)
         values (900, 1000, 'processing', 900)`
      ),
      env.DB.prepare(
        `insert into leagues (user_id, season, division, cohort, mana_earned, rank_snapshot)
         values (?, 900, 3, 'c1', 100, 1)`
      ).bind(pat.id),
      env.DB.prepare(
        `insert into leagues (user_id, season, division, cohort, mana_earned)
         values (?, 901, 4, 'c2', 0)`
      ).bind(pat.id),
    ])
    const pay = () =>
      coordinator().exec({
        name: 'league-prizes',
        args: { prevSeason: 900, newSeason: 901 },
      })
    expect(await pay()).toMatchObject({ ok: true })
    const prizes = await all<{ amount: number }>(
      `select amount from txns where category = 'LEAGUE_PRIZE' and to_id = ?`,
      pat.id
    )
    expect(prizes).toHaveLength(1)
    expect(await balanceOf(pat)).toBe(prizes[0].amount)
    expect(await pay()).toMatchObject({ ok: true })
    expect(
      await all(`select 1 from txns where category = 'LEAGUE_PRIZE' and to_id = ?`, pat.id)
    ).toHaveLength(1)
  })

  it("drizzles a binary Market's pending subsidy into its pool", async () => {
    const host = await member('drizzler', { startingMana: 3000 })
    const market = await json(
      await apiCall(host, 'market', {
        question: 'Will the ferry leave on time?',
        outcomeType: 'BINARY',
        initialProb: 50,
        liquidityTier: 100,
        extraLiquidity: 200,
      })
    )
    const before = await contractOf(market.id)
    expect(before.subsidyPool).toBe(200)
    const result = await coordinator().exec({
      name: 'drizzle-market',
      args: { contractId: market.id },
    })
    expect(result).toMatchObject({ ok: true })
    const after = await contractOf(market.id)
    if ((result as { value: { waits: boolean } }).value.waits) {
      // A new Market's price can wait out its window: nothing moves.
      expect(after.subsidyPool).toBe(200)
      expect(after.pool).toEqual(before.pool)
    } else {
      expect(after.subsidyPool).toBeLessThan(200)
      const added = 200 - after.subsidyPool
      expect(after.pool.YES + after.pool.NO).toBeGreaterThan(before.pool.YES + before.pool.NO)
      expect(after.pool.YES - before.pool.YES).toBeCloseTo(added, 9)
      expect(after.prob).toBeCloseTo(before.prob, 9)
    }
  })
})
