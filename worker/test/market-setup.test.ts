import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Answer } from 'common/answer'
import type { CoordinatorStub } from 'shared/coordinator/commands'
import { setStoredMarketToken } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, type Member } from './helpers'

// Creating Markets and answers, and adding and withdrawing their liquidity:
// each runs in the write coordinator, and moves mana with its writes in one
// batch.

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
    r ? JSON.parse(r.data) : undefined
  )
const answersOf = (contractId: string) =>
  all<{
    id: string
    index: number
    text: string
    prob: number
    subsidy_pool: number
    total_liquidity: number
    is_other: number
  }>(
    `select id, "index", text, prob, subsidy_pool, total_liquidity, is_other
     from answers where contract_id = ? order by "index"`,
    contractId
  )
const txnsTo = (id: string, category: string) =>
  all<{ amount: number; from_id: string }>(
    `select amount, from_id from txns where to_id = ? and category = ?
     order by created_time`,
    id,
    category
  )
const provisionsOf = (contractId: string) =>
  all<{ data: string }>(
    `select data from contract_liquidity where contract_id = ? order by rowid`,
    contractId
  ).then((rows) => rows.map((r) => JSON.parse(r.data)))

// Work that runs after a command, such as a quest payout, lands a moment
// after its response.
const eventually = async <T>(read: () => Promise<T>, done: (v: T) => boolean) => {
  for (let i = 0; i < 50; i++) {
    const value = await read()
    if (done(value)) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  return read()
}

const coordinator = () =>
  env.COORDINATOR.get(env.COORDINATOR.idFromName('global')) as unknown as CoordinatorStub

beforeAll(captureLogs)

describe('market setup', () => {
  let maker: Member
  let backer: Member

  beforeAll(async () => {
    await operatorMember()
    maker = await member('maker', { startingMana: 5000 })
    backer = await member('backer', { startingMana: 2000 })
  })

  const create = (who: Member, props: Record<string, unknown>) =>
    apiCall(who, 'market', {
      question: 'Will it rain tomorrow?',
      outcomeType: 'BINARY',
      initialProb: 50,
      liquidityTier: 100,
      ...props,
    })

  describe('creating a Market', () => {
    let binaryId: string

    it('charges the ante, records its provision, and pays the creation quest', async () => {
      const market = await json(await create(maker, { extraLiquidity: 50 }))
      binaryId = market.id
      const contract = await contractOf(binaryId)
      expect(contract).toMatchObject({ totalLiquidity: 150, subsidyPool: 50 })
      expect((await txnsTo(binaryId, 'CREATE_CONTRACT_ANTE')).map((t) => t.amount)).toEqual([100])
      expect((await txnsTo(binaryId, 'ADD_SUBSIDY')).map((t) => t.amount)).toEqual([50])
      expect((await provisionsOf(binaryId)).map((p) => p.amount)).toEqual([100, 50])

      // The first question of the week earns the creation quest, paid after
      // the response.
      const rewards = await eventually(
        () => txnsTo(maker.id, 'QUEST_REWARD'),
        (r) => r.length > 0
      )
      expect(rewards.map((r) => r.amount)).toEqual([100])
      expect(await balanceOf(maker)).toBeCloseTo(5000 - 150 + 100, 9)
    })

    it("gives a Market another slug than a profile page's", async () => {
      for (const question of ['Performance', 'Calibration?']) {
        const { slug } = await json(await create(maker, { question }))
        expect(slug).toMatch(
          new RegExp(`^${question.replace('?', '').toLowerCase()}-[A-Za-z0-9]+$`)
        )
      }
    })

    it('takes a cover image uploaded here, and no other', async () => {
      const coverImageUrl = `/media/user-images/${maker.id}/cover.png`
      const market = await json(await create(maker, { coverImageUrl, coverEmoji: '🌨️' }))
      expect(await contractOf(market.id)).toMatchObject({ coverImageUrl, coverEmoji: '🌨️' })
      const read = await json(await apiCall(maker, 'get-contract', { contractId: market.id }))
      expect(read.coverImageUrl).toBe(coverImageUrl)

      const before = await balanceOf(maker)
      for (const url of [
        'https://images.example.test/banner.jpg',
        `/media/user-images/${maker.id}/rules.pdf`,
      ])
        await json(await create(maker, { coverImageUrl: url }), 400)
      expect(await balanceOf(maker)).toBe(before)
    })

    it('refuses a Market its creator cannot pay for, writing nothing', async () => {
      const poor = await member('poor', { startingMana: 50 })
      await json(await create(poor, {}), 403)
      expect(await balanceOf(poor)).toBe(50)
      expect(await all(`select 1 from contracts where creator_id = ?`, poor.id)).toEqual([])
    })

    it("splits an independent Market's extra liquidity among its answers", async () => {
      const market = await json(
        await create(maker, {
          question: 'Which colours will the flag have?',
          outcomeType: 'MULTIPLE_CHOICE',
          answers: ['Red', 'Green', 'Blue'],
          shouldAnswersSumToOne: false,
          addAnswersMode: 'DISABLED',
          extraLiquidity: 300,
        })
      )
      const answers = await answersOf(market.id)
      expect(answers.map((a) => a.subsidy_pool)).toEqual([100, 100, 100])
      const provisions = await provisionsOf(market.id)
      expect(provisions.at(-1)).toMatchObject({
        amount: 300,
        answerIds: answers.map((a) => a.id),
      })
      expect(await contractOf(market.id)).toMatchObject({
        mechanism: 'cpmm-multi-2',
        subsidyPool: 0,
      })
    })

    describe('adding liquidity', () => {
      it('to a binary Market, as its pending subsidy', async () => {
        const before = await balanceOf(backer)
        const provision = await json(
          await apiCall(backer, 'market/:contractId/add-liquidity', {
            contractId: binaryId,
            amount: 40,
          })
        )
        expect(provision).toMatchObject({ userId: backer.id, amount: 40 })
        expect(await balanceOf(backer)).toBe(before - 40)
        expect(await contractOf(binaryId)).toMatchObject({
          totalLiquidity: 190,
          subsidyPool: 90,
        })
      })

      it('refuses more than the balance, writing nothing', async () => {
        const before = await balanceOf(backer)
        await json(
          await apiCall(backer, 'market/:contractId/add-liquidity', {
            contractId: binaryId,
            amount: 1e6,
          }),
          403
        )
        expect(await balanceOf(backer)).toBe(before)
        expect(await contractOf(binaryId)).toMatchObject({
          totalLiquidity: 190,
        })
      })
    })

    it('withdraws liquidity for the creator, paying each provider', async () => {
      const makerBefore = await balanceOf(maker)
      const backerBefore = await balanceOf(backer)
      await json(
        await apiCall(maker, 'market/:contractId/remove-liquidity', {
          contractId: binaryId,
          amount: 50,
        })
      )
      const after = await contractOf(binaryId)
      expect(after.totalLiquidity).toBeLessThan(190)
      const credits = await all<{ to_id: string; amount: number }>(
        `select to_id, amount from txns
         where from_id = ? and category = 'REMOVE_SUBSIDY'`,
        binaryId
      )
      expect(credits.length).toBeGreaterThan(0)
      const paid = (who: Member) =>
        credits.filter((c) => c.to_id === who.id).reduce((sum, c) => sum + c.amount, 0)
      expect(await balanceOf(maker)).toBeCloseTo(makerBefore + paid(maker), 9)
      expect(await balanceOf(backer)).toBeCloseTo(backerBefore + paid(backer), 9)
      expect(190 - after.totalLiquidity).toBeCloseTo(
        credits.reduce((sum, c) => sum + c.amount, 0),
        9
      )
    })

    it('adds the house subsidy as a command', async () => {
      const before = await contractOf(binaryId)
      expect(
        await coordinator().exec({
          name: 'house-subsidy',
          args: { contractId: binaryId, amount: 25 },
        })
      ).toMatchObject({ ok: true })
      expect(await contractOf(binaryId)).toMatchObject({
        totalLiquidity: before.totalLiquidity + 25,
        subsidyPool: before.subsidyPool + 25,
      })
      expect((await provisionsOf(binaryId)).at(-1)).toMatchObject({
        amount: 25,
      })
    })

    it('adds the Topics it was created in', async () => {
      const { group } = await json(
        await apiCall(maker, 'creategroup', {
          name: 'Weather',
          memberIds: [],
          privacyStatus: 'public',
        })
      )
      const market = await json(
        await create(maker, {
          question: 'Will it hail this week?',
          groupIds: [group.id],
        })
      )
      expect((await contractOf(market.id)).groupSlugs).toEqual([group.slug])
      expect(
        await all(`select group_id from group_contracts where contract_id = ?`, market.id)
      ).toEqual([{ group_id: group.id }])
    })

    it('stores its rules as plain text, and refuses rich text', async () => {
      const rules = 'Resolves YES if it hails.\nhttps://example.com/forecast'
      const market = await json(
        await create(maker, { question: 'Will the rules stay plain?', description: rules })
      )
      expect((await contractOf(market.id)).description).toBe(rules)

      const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
      for (const props of [
        { description: doc },
        { descriptionJson: JSON.stringify(doc) },
        { descriptionHtml: '<p>Hi</p>' },
        { descriptionMarkdown: '**Hi**' },
      ])
        await json(await create(maker, { question: 'Will this be refused?', ...props }), 400)
      await json(
        await apiCall(maker, 'market/:contractId/update', {
          contractId: market.id,
          description: doc,
        }),
        400
      )
    })
  })

  describe('adding liquidity to older markets', () => {
    const add = (id: string) =>
      apiCall(backer, 'market/:contractId/add-liquidity', { contractId: id, amount: 40 })

    const marketAccounting = async (id: string) => ({
      balance: await balanceOf(backer),
      market: await contractOf(id),
      provisions: await provisionsOf(id),
      subsidyTxns: await txnsTo(id, 'ADD_SUBSIDY'),
    })

    it('refuses an explicit cash token before writing any liquidity', async () => {
      const { id } = await json<{ id: string }>(
        await create(maker, { question: 'Will the older cash market resolve?' })
      )
      await setStoredMarketToken(id, 'CASH')
      const before = await marketAccounting(id)

      expect(await json(await add(id), 403)).toMatchObject({
        message: 'Only mana markets are supported',
      })
      expect(await marketAccounting(id)).toEqual(before)
    })

    it('uses the Mana switch and allows deposits and withdrawals when the token is null', async () => {
      const { id } = await json<{ id: string }>(
        await create(maker, { question: 'Will the market without a currency resolve?' })
      )
      await setStoredMarketToken(id, null)
      const before = await marketAccounting(id)
      const operator = await operatorMember()
      const toggle = async () =>
        json(await apiCall(operator, 'toggle-system-trading-status', { token: 'MANA' }))

      const paused = await toggle()
      try {
        expect(paused).toEqual({ status: false })
        expect(await json(await add(id), 403)).toMatchObject({
          message: 'Betting with MANA is currently disabled.',
        })
        expect(await marketAccounting(id)).toEqual(before)
      } finally {
        expect(await toggle()).toEqual({ status: true })
      }

      expect(await json(await add(id))).toMatchObject({ amount: 40, userId: backer.id })
      expect(await balanceOf(backer)).toBe(before.balance - 40)
      const funded = await contractOf(id)
      await json(
        await apiCall(maker, 'market/:contractId/remove-liquidity', { contractId: id, amount: 10 })
      )
      expect((await contractOf(id)).totalLiquidity).toBeLessThan(funded.totalLiquidity)
    })
  })

  describe('adding an answer', () => {
    it('splits Other on a Market whose answers sum to one', async () => {
      const market = await json(
        await create(maker, {
          question: 'Who will win the race?',
          outcomeType: 'MULTIPLE_CHOICE',
          answers: ['Ann', 'Ben'],
          shouldAnswersSumToOne: true,
          addAnswersMode: 'ANYONE',
          liquidityTier: 1000,
        })
      )
      const before = await answersOf(market.id)
      expect(before.map((a) => a.text)).toEqual(['Ann', 'Ben', 'Other'])
      const backerBefore = await balanceOf(backer)
      const { newAnswerId } = await json(
        await apiCall(backer, 'market/:contractId/answer', {
          contractId: market.id,
          text: 'Cat',
        })
      )
      const after = await answersOf(market.id)
      expect(after.map((a) => a.text)).toEqual(['Ann', 'Ben', 'Cat', 'Other'])
      expect(after.find((a) => a.text === 'Cat')?.id).toBe(newAnswerId)
      expect(after.reduce((sum, a) => sum + a.prob, 0)).toBeCloseTo(1, 9)
      const cost = backerBefore - (await balanceOf(backer))
      expect(cost).toBeGreaterThan(0)
      expect((await contractOf(market.id)).totalLiquidity).toBeCloseTo(1000 + cost, 9)
      expect((await provisionsOf(market.id)).at(-1)).toMatchObject({
        userId: backer.id,
        amount: cost,
        answerId: newAnswerId,
      })
    })

    it('adds an independent answer with its own pool', async () => {
      const market = await json(
        await create(maker, {
          question: 'Which will happen this year?',
          outcomeType: 'MULTIPLE_CHOICE',
          answers: ['Snow', 'Hail'],
          shouldAnswersSumToOne: false,
          addAnswersMode: 'ANYONE',
        })
      )
      await json(
        await apiCall(backer, 'market/:contractId/answer', {
          contractId: market.id,
          text: 'Fog',
        })
      )
      const answers = await answersOf(market.id)
      const fog = answers.find((a) => a.text === 'Fog') as unknown as Answer & {
        prob: number
      }
      expect(fog).toMatchObject({ index: 2, prob: 0.5 })
    })

    it("adds liquidity to an independent Market's open answers, or one of them", async () => {
      const market = await json(
        await create(maker, {
          question: 'Which bands will tour?',
          outcomeType: 'MULTIPLE_CHOICE',
          answers: ['Ash', 'Elm', 'Oak'],
          shouldAnswersSumToOne: false,
          addAnswersMode: 'DISABLED',
        })
      )
      const add = (props: Record<string, unknown>) =>
        apiCall(backer, 'market/:contractId/add-liquidity', {
          contractId: market.id,
          ...props,
        })
      await json(await add({ amount: 90 }))
      const [ash, elm, oak] = await answersOf(market.id)
      expect([ash, elm, oak].map((a) => a.subsidy_pool)).toEqual([30, 30, 30])

      await json(await add({ amount: 20, answerId: elm.id }))
      expect((await answersOf(market.id)).map((a) => a.subsidy_pool)).toEqual([30, 50, 30])
      const before = (await contractOf(market.id)).totalLiquidity
      expect(before).toBeCloseTo(
        [ash, elm, oak].reduce((sum, a) => sum + a.total_liquidity, 0) + 20,
        9
      )
      expect((await provisionsOf(market.id)).at(-1)).toMatchObject({
        amount: 20,
        answerId: elm.id,
      })
    })

    it('refuses an answer its creator cannot pay for', async () => {
      const market = await json(
        await create(maker, {
          question: 'Which city next?',
          outcomeType: 'MULTIPLE_CHOICE',
          answers: ['Oslo', 'Rome'],
          shouldAnswersSumToOne: true,
          addAnswersMode: 'ANYONE',
          liquidityTier: 1000,
        })
      )
      const broke = await member('broke', { startingMana: 1 })
      await json(
        await apiCall(broke, 'market/:contractId/answer', {
          contractId: market.id,
          text: 'Lima',
        }),
        403
      )
      expect((await answersOf(market.id)).map((a) => a.text)).toEqual(['Oslo', 'Rome', 'Other'])
      expect(await balanceOf(broke)).toBe(1)
    })
  })
})
