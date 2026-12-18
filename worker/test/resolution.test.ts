import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import { setStoredMarketToken } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, type Member } from './helpers'

// Resolving Markets, and unresolving them: payouts are paid, and taken back,
// in the write coordinator, each in one batch with the Market's writes.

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
const payoutsFrom = (contractId: string) =>
  all<{ to_id: string; amount: number }>(
    `select to_id, amount from txns
     where from_id = ? and category = 'CONTRACT_RESOLUTION_PAYOUT'`,
    contractId
  )
const undoneTo = (contractId: string) =>
  all<{ from_id: string; amount: number }>(
    `select from_id, amount from txns
     where to_id = ? and category = 'CONTRACT_UNDO_RESOLUTION_PAYOUT'`,
    contractId
  )
const paidTo = (payouts: { to_id: string; amount: number }[], who: Member) =>
  payouts.filter((p) => p.to_id === who.id).reduce((sum, p) => sum + p.amount, 0)

// After-work, such as the creation quest's payout, lands a moment after a
// response. Waits for the creator's balance to settle.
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

beforeAll(captureLogs)

describe('resolution', () => {
  let creator: Member
  let yes: Member
  let no: Member

  beforeAll(async () => {
    await operatorMember()
    creator = await member('creator', { startingMana: 5000 })
    yes = await member('yesman', { startingMana: 1000 })
    no = await member('noman', { startingMana: 1000 })
  })

  const create = async (props: Record<string, unknown> = {}) => {
    const market = await json(
      await apiCall(creator, 'market', {
        question: 'Will the bridge open on time?',
        outcomeType: 'BINARY',
        initialProb: 50,
        liquidityTier: 100,
        ...props,
      })
    )
    await settled(creator)
    return market.id as string
  }
  const bet = (who: Member, contractId: string, outcome: string, amount = 100) =>
    apiCall(who, 'bet', { contractId, outcome, amount }).then((r) => json(r))
  const resolve = (contractId: string, props: Record<string, unknown>) =>
    apiCall(creator, 'market/:contractId/resolve', { contractId, ...props })

  describe('a binary Market', () => {
    let marketId: string
    let creatorBefore: number

    beforeAll(async () => {
      marketId = await create()
      await bet(yes, marketId, 'YES')
      await bet(no, marketId, 'NO')
      creatorBefore = await settled(creator)
    })

    it('pays the winners and the liquidity, once', async () => {
      const yesBefore = await balanceOf(yes)
      const noBefore = await balanceOf(no)
      // No answer was resolved on its own, so there is no answer's revision.
      expect(await json(await resolve(marketId, { outcome: 'YES' }))).toEqual({
        message: 'success',
      })
      expect(await contractOf(marketId)).toMatchObject({
        isResolved: true,
        resolution: 'YES',
      })
      const payouts = await payoutsFrom(marketId)
      expect(paidTo(payouts, yes)).toBeGreaterThan(100)
      expect(paidTo(payouts, no)).toBe(0)
      expect(await balanceOf(yes)).toBeCloseTo(yesBefore + paidTo(payouts, yes), 9)
      expect(await balanceOf(no)).toBe(noBefore)
      expect(await balanceOf(creator)).toBeCloseTo(creatorBefore + paidTo(payouts, creator), 9)
      // The Market's pool is paid out in full: the winners' shares, and the
      // liquidity, to its provider.
      expect(
        await all(
          `select 1 from contract_edits where contract_id = ? and idempotency_key like 'resolution:%'`,
          marketId
        )
      ).toHaveLength(1)

      await json(await resolve(marketId, { outcome: 'NO' }), 403)
      expect(await payoutsFrom(marketId)).toHaveLength(payouts.length)
    })

    it('takes the payouts back when unresolved, and resolves again', async () => {
      const payouts = await payoutsFrom(marketId)
      const yesBefore = await balanceOf(yes)
      await json(await apiCall(creator, 'unresolve', { contractId: marketId }))
      const contract = await contractOf(marketId)
      expect(contract.isResolved).toBe(false)
      expect(contract.resolution).toBeUndefined()
      const undone = await undoneTo(marketId)
      expect(undone).toHaveLength(payouts.length)
      expect(await balanceOf(yes)).toBeCloseTo(yesBefore - paidTo(payouts, yes), 9)
      // Unresolving twice takes nothing back twice.
      await json(await apiCall(creator, 'unresolve', { contractId: marketId }), 400)

      await json(await resolve(marketId, { outcome: 'NO' }))
      const second = (await payoutsFrom(marketId)).slice(payouts.length)
      expect(paidTo(second, no)).toBeGreaterThan(100)
      expect(paidTo(second, yes)).toBe(0)
    })

    // As the market shows it: the chance it paid out at, not "A chance".
    it('records the chance a partial resolution with no percentage paid at', async () => {
      const partial = await create({ question: 'Will the lighthouse be lit?' })
      await bet(yes, partial, 'YES')
      const { prob } = await contractOf(partial)
      expect(prob).not.toBe(0.5)
      await json(await resolve(partial, { outcome: 'MKT' }))
      expect(await contractOf(partial)).toMatchObject({
        resolution: 'MKT',
        resolutionProbability: prob,
      })
    })

    it('refuses a resolution by someone else', async () => {
      const other = await create({ question: 'Will the ferry run?' })
      await json(
        await apiCall(yes, 'market/:contractId/resolve', {
          contractId: other,
          outcome: 'YES',
        }),
        403
      )
      expect((await contractOf(other)).isResolved).toBeFalsy()
    })
  })

  it('cancels a Market, refunding each trader and taking back the new-trader bonus', async () => {
    const marketId = await create({ question: 'Will the tunnel open?' })
    const yesBefore = await balanceOf(yes)
    await bet(yes, marketId, 'YES', 60)
    const bonuses = await all<{ amount: number }>(
      `select amount from txns where category = 'UNIQUE_BETTOR_BONUS'
       and data ->> '$.data.contractId' = ?`,
      marketId
    )
    const creatorBefore = await settled(creator)
    await json(await resolve(marketId, { outcome: 'CANCEL' }))
    expect(await balanceOf(yes)).toBeCloseTo(yesBefore, 9)
    const clawback = await all<{ amount: number }>(
      `select amount from txns where category = 'CANCEL_UNIQUE_BETTOR_BONUS'
       and from_id = ?  and data ->> '$.data.contractId' = ?`,
      creator.id,
      marketId
    )
    const bonus = bonuses.reduce((sum, b) => sum + b.amount, 0)
    expect(clawback.map((c) => c.amount)).toEqual(bonus > 0 ? [bonus] : [])
    const payouts = await payoutsFrom(marketId)
    expect(await balanceOf(creator)).toBeCloseTo(
      creatorBefore + paidTo(payouts, creator) - bonus,
      9
    )
  })

  describe('an independent multi-choice Market', () => {
    const createMarket = async () => {
      const market = await json(
        await apiCall(creator, 'market', {
          question: 'Which of these will happen?',
          outcomeType: 'MULTIPLE_CHOICE',
          answers: ['Rain', 'Wind'],
          shouldAnswersSumToOne: false,
          addAnswersMode: 'DISABLED',
          liquidityTier: 100,
        })
      )
      await settled(creator)
      const answers = await all<{ id: string }>(
        `select id from answers where contract_id = ? order by "index"`,
        market.id
      )
      const [rain, wind] = answers.map((a) => a.id)
      return { market, rain, wind }
    }

    it('resolves one answer at a time, and unresolves one', async () => {
      const { market, rain, wind } = await createMarket()
      await json(
        await apiCall(yes, 'bet', {
          contractId: market.id,
          answerId: rain,
          outcome: 'YES',
          amount: 50,
        })
      )
      // Each resolution and unresolve advances the answer's revision, which
      // the reply says, so a resolver can tell which of what it hears is newer.
      expect(await json(await resolve(market.id, { answerId: rain, outcome: 'YES' }))).toEqual({
        message: 'success',
        resolutionRevision: 1,
      })
      const resolvedRain = await one<{ resolution: string; resolution_revision: number }>(
        `select resolution, resolution_revision from answers where id = ?`,
        rain
      )
      expect(resolvedRain).toEqual({ resolution: 'YES', resolution_revision: 1 })
      expect((await contractOf(market.id)).isResolved).toBeFalsy()
      expect(paidTo(await payoutsFrom(market.id), yes)).toBeGreaterThan(50)

      await json(
        await apiCall(creator, 'unresolve', {
          contractId: market.id,
          answerId: rain,
        })
      )
      expect(
        await one(
          `select resolution, resolution_time, resolution_revision from answers where id = ?`,
          rain
        )
      ).toEqual({ resolution: null, resolution_time: null, resolution_revision: 2 })

      expect(await json(await resolve(market.id, { answerId: rain, outcome: 'NO' }))).toEqual({
        message: 'success',
        resolutionRevision: 3,
      })
      await json(await resolve(market.id, { answerId: wind, outcome: 'NO' }))
      expect(await contractOf(market.id)).toMatchObject({
        isResolved: true,
        resolution: 'MKT',
      })
    })

    // So a resolver racing another one can show what stands.
    it('refuses an answer already resolved, saying what it was resolved to', async () => {
      const { market, rain, wind } = await createMarket()
      await json(await resolve(market.id, { answerId: rain, outcome: 'MKT', probabilityInt: 30 }))

      const again = await json(await resolve(market.id, { answerId: rain, outcome: 'YES' }), 403)
      expect(again).toMatchObject({
        message: `${rain} answer is already resolved`,
        details: {
          reason: 'answer-already-resolved',
          answerId: rain,
          resolution: 'MKT',
          resolutionProbability: 0.3,
          resolutionRevision: 1,
        },
      })

      // Even once the whole market has resolved.
      await json(await resolve(market.id, { answerId: wind, outcome: 'NO' }))
      expect((await contractOf(market.id)).isResolved).toBe(true)
      const late = await json(await resolve(market.id, { answerId: wind, outcome: 'YES' }), 403)
      expect(late.details).toMatchObject({ answerId: wind, resolution: 'NO' })
    })

    // What was recorded is only for a request this market could take.
    it('refuses a request it can’t take before saying what was recorded', async () => {
      const { market, rain, wind } = await createMarket()
      await json(await resolve(market.id, { answerId: rain, outcome: 'NO' }))

      // CHOOSE_ONE is for answers that sum to one.
      const chooseOne = { answerId: rain, outcome: 'CHOOSE_ONE' }
      const refusedOutcome = [expect.objectContaining({ field: 'outcome' })]
      const open = await json(await resolve(market.id, chooseOne), 400)
      expect(open.details).toEqual(refusedOutcome)

      // Even once the whole market has resolved.
      await json(await resolve(market.id, { answerId: wind, outcome: 'YES' }))
      expect((await contractOf(market.id)).isResolved).toBe(true)
      const late = await json(await resolve(market.id, chooseOne), 400)
      expect(late.details).toEqual(refusedOutcome)
    })

    it('resolves an answer partly to a tenth of a percent at most', async () => {
      const { market, rain, wind } = await createMarket()
      // A percentage it doesn't give isn't read as the answer's chance.
      const none = await json(await resolve(market.id, { answerId: rain, outcome: 'MKT' }), 400)
      expect(none.message).toBe('Give probabilityInt to resolve an answer partly')
      const finer = await json(
        await resolve(market.id, { answerId: rain, outcome: 'MKT', probabilityInt: 12.55 }),
        400
      )
      expect(finer.message).toBe('Resolve an answer partly to a tenth of a percent at most')
      expect(await one(`select resolution from answers where id = ?`, rain)).toEqual({
        resolution: null,
      })

      await json(await resolve(market.id, { answerId: rain, outcome: 'MKT', probabilityInt: 12.5 }))
      expect(
        await one(`select resolution, resolution_probability from answers where id = ?`, rain)
      ).toEqual({ resolution: 'MKT', resolution_probability: 0.125 })

      // Within the tolerance of the grid, it is put on it.
      await json(
        await resolve(market.id, { answerId: wind, outcome: 'MKT', probabilityInt: 1e-11 })
      )
      expect(await one(`select resolution_probability from answers where id = ?`, wind)).toEqual({
        resolution_probability: 0,
      })
    })
  })

  it('resolves a Market whose answers sum to one, all at once', async () => {
    const market = await json(
      await apiCall(creator, 'market', {
        question: 'Who will chair the meeting?',
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Ada', 'Bo', 'Cy'],
        shouldAnswersSumToOne: true,
        addAnswersMode: 'DISABLED',
        liquidityTier: 100,
      })
    )
    await settled(creator)
    const [ada] = (
      await all<{ id: string }>(
        `select id from answers where contract_id = ? order by "index"`,
        market.id
      )
    ).map((a) => a.id)
    await json(
      await apiCall(no, 'bet', {
        contractId: market.id,
        answerId: ada,
        outcome: 'YES',
        amount: 80,
      })
    )
    await json(await resolve(market.id, { outcome: 'CHOOSE_ONE', answerId: ada }))
    const contract = await contractOf(market.id)
    expect(contract).toMatchObject({ isResolved: true })
    expect(paidTo(await payoutsFrom(market.id), no)).toBeGreaterThan(80)
    const times = await all<{ resolution_time: number | null }>(
      `select resolution_time from answers where contract_id = ?`,
      market.id
    )
    expect(times.every((t) => t.resolution_time === contract.resolutionTime)).toBe(true)
  })

  describe('legacy market currency', () => {
    const patchMarket = (id: string, data: Record<string, unknown>) =>
      env.DB.prepare('update contracts set data = json_patch(data, ?) where id = ?')
        .bind(JSON.stringify(data), id)
        .run()

    const accounting = async (id: string) => ({
      market: await contractOf(id),
      balances: await all(
        'select id, balance, total_deposits from users where id in (?, ?) order by id',
        creator.id,
        yes.id
      ),
      bets: await all('select bet_id from contract_bets where contract_id = ? order by bet_id', id),
      txns: await all('select id from txns where from_id = ? or to_id = ? order by id', id, id),
      edits: await all('select id from contract_edits where contract_id = ? order by id', id),
    })

    const createWithPosition = async () => {
      const id = await create()
      await bet(yes, id, 'YES')
      await Promise.all([settled(creator), settled(yes)])
      return id
    }

    it('refuses settlement with an explicit cash token', async () => {
      const id = await createWithPosition()
      await setStoredMarketToken(id, 'CASH')
      const before = await accounting(id)

      const error = await json(await resolve(id, { outcome: 'YES' }), 403)

      expect(error.message).toBe('Only mana markets are supported')
      expect(await accounting(id)).toEqual(before)
    })

    it('settles and reverses a Mana payout without a stored token', async () => {
      const id = await createWithPosition()
      await setStoredMarketToken(id, undefined)
      const before = await balanceOf(yes)

      await json(await resolve(id, { outcome: 'YES' }))
      const payout = paidTo(await payoutsFrom(id), yes)
      expect(payout).toBeGreaterThan(0)
      expect(await balanceOf(yes)).toBeCloseTo(before + payout, 9)

      await json(await apiCall(creator, 'unresolve', { contractId: id }))
      expect(await contractOf(id)).toMatchObject({ isResolved: false })
      expect(await balanceOf(yes)).toBeCloseTo(before, 9)
    })

    it.each([
      { label: 'a cash market', data: { token: 'CASH' }, status: 403 },
      {
        label: 'a prize-point payout',
        data: { isSpicePayout: true },
        status: 400,
      },
    ])('refuses to reverse $label', async ({ data, status }) => {
      const id = await createWithPosition()
      await json(await resolve(id, { outcome: 'YES' }))
      await patchMarket(id, data)
      const before = await accounting(id)

      await json(await apiCall(creator, 'unresolve', { contractId: id }), status)

      expect(await accounting(id)).toEqual(before)
    })

    it('refuses a trade on a cash market without changing accounting', async () => {
      const id = await createWithPosition()
      await setStoredMarketToken(id, 'CASH')
      const before = await accounting(id)

      const error = await json(
        await apiCall(yes, 'bet', {
          contractId: id,
          outcome: 'NO',
          amount: 100,
        }),
        403
      )

      expect(error.message).toBe('Only mana markets are supported')
      expect(await accounting(id)).toEqual(before)
    })
  })
})
