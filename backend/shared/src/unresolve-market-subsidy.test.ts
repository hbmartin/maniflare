// What unresolving puts back of the pending subsidy a resolution took: an
// independent market's pool, an answer's own, a binary or linked market's.
//
// A fully resolved independent market's pool was taken, all of it, by the last
// answer to resolve. Unresolving used to restore that pool whichever answer
// was being unresolved: resolve A, add a subsidy, resolve B (which pays the
// subsidy out), unresolve A, and the subsidy was back in the pool for A to pay
// out again. And an answer unresolved while the market was still open got
// none of its share back.
//
// Each resolution records the market as it found it in its own batch, under
// a key that names it (getResolutionEditKey), and unresolving puts back what
// that record says it took, added to what the pools hold. A resolution with
// no record of its own is not undone. Each payout carries the resolutionTime
// of the resolution that paid it, no payout is taken back twice, and a
// resolution is not undone while a payout that isn't its own is standing.
//
// Liquidity added to the whole of an independent market goes to the answers
// open at that moment, as each one's own pending subsidy, and records them
// (addSubsidyToOpenAnswers, which runs here as it is). The market's pool only
// holds what was added before that, by provisions that record no answers.
//
// The real resolveMarketHelper and the real unresolve handler run here, one
// after the other on the same market, on the D1 schema (shared/test/d1): the
// market, its answers and provisions, the payouts, the balances and the edits
// are rows, read and written by the handlers' own SQL. Scenarios about row
// locks, retries and resolutions from before edits were keyed are gone with
// Postgres: the write coordinator runs one command at a time, and its batch
// is atomic. No live database or network is used.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('api/helpers/endpoint', async () => ({
  APIError: (await vi.importActual<typeof import('common/api/utils')>('common/api/utils')).APIError,
}))
vi.mock('api/helpers/rate-limit', () => ({
  onlyUsersWhoCanPerformAction: (_action: string, handler: unknown) => handler,
}))
vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  log: Object.assign(vi.fn(), { warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('shared/analytics', () => ({ trackPublicEvent: vi.fn() }))
vi.mock('shared/create-notification', () => ({
  createContractResolvedNotifications: vi.fn(),
}))
vi.mock('shared/helpers/user-contract-metrics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared/helpers/user-contract-metrics')>()
  return {
    ...actual,
    bulkUpdateContractMetricsQuery: vi.fn(actual.bulkUpdateContractMetricsQuery),
  }
})
vi.mock('shared/websockets/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/websockets/helpers')>()),
  broadcastUpdatedContract: vi.fn(),
  broadcastUpdatedAnswers: vi.fn(),
}))

import { unresolveMain } from 'api/unresolve'
import type { AuthedUser } from 'api/helpers/endpoint'
import { CPMMMultiContract, MarketContract } from 'common/contract'
import { LiquidityProvision } from 'common/liquidity-provision'
import { User } from 'common/user'
import { bulkUpdateContractMetricsQuery } from 'shared/helpers/user-contract-metrics'
import { resolveMarketHelper } from 'shared/resolve-market-helpers'
import { addSubsidyToOpenAnswers } from 'shared/supabase/answers'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { insertLiquidity } from 'shared/supabase/liquidity'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { getContract } from 'shared/utils'
import { withWholeResolution } from 'common/api/answer-resolution'
import { broadcastUpdatedAnswers, broadcastUpdatedContract } from 'shared/websockets/helpers'

const describeSqlite = sqliteAvailable ? describe : describe.skip

const CREATOR = 'creator'
const creator = { id: CREATOR } as User
const ANTE = 100

// An independent multiple choice market, with no answers yet.
const independent = {
  id: 'market',
  slug: 'market',
  question: 'Which will happen?',
  creatorId: CREATOR,
  creatorUsername: CREATOR,
  createdTime: 0,
  visibility: 'public',
  mechanism: 'cpmm-multi-2',
  outcomeType: 'MULTIPLE_CHOICE',
  shouldAnswersSumToOne: false,
  token: 'MANA',
  subsidyPool: 0,
  uniqueBettorCount: 0,
  isResolved: false,
  answers: [],
}

describeSqlite('unresolving a market', () => {
  let t: TestDatabase
  let provisions: number

  const query = <R = Record<string, any>>(sql: string) => t.query<R>(sql)
  const exec = (sql: string) => t.sqlite.exec(sql)

  // Mana paid to the market's creator, its only provider, by resolutions,
  // less what unresolves took back: its balance, which starts at 0.
  const paid = () =>
    query<{ balance: number }>(`select balance from users where id = '${CREATOR}'`)[0].balance

  const marketNow = async () => (await getContract(t.db, 'market')) as CPMMMultiContract
  const poolNow = async () => (await marketNow()).subsidyPool
  const isResolvedNow = async () => !!(await marketNow()).isResolved
  const answerNow = async (id: string) => (await marketNow()).answers.find((a) => a.id === id)!
  const pendingOf = async (id: string) => (await answerNow(id)).subsidyPool

  // Resolutions and unresolves a millisecond apart would share a payout time.
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

  // A provision, as the payouts read them.
  const provide = (provision: Omit<LiquidityProvision, 'id' | 'userId' | 'contractId'>) => {
    const id = `provision-${provisions++}`
    t.insert('contract_liquidity', {
      contract_id: 'market',
      liquidity_id: id,
      data: { id, userId: CREATOR, contractId: 'market', ...provision },
    })
  }

  const addAnswer = (id: string, index: number) => {
    t.insert('answers', {
      id,
      contract_id: 'market',
      index,
      text: id,
      user_id: CREATOR,
      pool_yes: ANTE,
      pool_no: ANTE,
      p: 0.5,
      prob: 0.5,
      total_liquidity: ANTE,
      subsidy_pool: 0,
    })
    provide({ createdTime: 0, isAnte: true, answerId: id, amount: ANTE })
  }

  const addToMarketPool = (amount: number) =>
    exec(
      `update contracts set data = json_set(data, '$.subsidyPool',
        json_extract(data, '$.subsidyPool') + ${amount})
      where id = 'market'`
    )

  // As adding liquidity to the whole of an independent market does: to the
  // answers open now, in equal shares, as each one's own pending subsidy,
  // with a provision that records them. The split is the handler's own.
  const addSubsidy = async (amount: number) => {
    await tick()
    const taken = await t.db.tx(async (tx) => {
      const market = (await getContract(tx, 'market')) as CPMMMultiContract
      const answers = await addSubsidyToOpenAnswers(tx, market.answers, amount)
      if (answers.length > 0)
        await insertLiquidity(tx, {
          userId: CREATOR,
          contractId: 'market',
          createdTime: Date.now(),
          amount,
          answerIds: answers.map((a) => a.id),
        })
      return answers
    })
    return taken.map((a) => a.id)
  }

  // As it did before provisions recorded their answers, and still does for a
  // binary or linked market: into the market's pending subsidy pool, with a
  // provision that names no answer. Independent markets hold such provisions
  // from before.
  const addUnrecordedSubsidy = async (amount: number) => {
    await tick()
    addToMarketPool(amount)
    provide({ createdTime: Date.now(), amount })
  }

  // As adding liquidity to one answer does: its pending subsidy, with a
  // provision of its own.
  const addAnswerSubsidy = (answerId: string, amount: number) => {
    exec(
      `update answers set subsidy_pool = subsidy_pool + ${amount}
      where id = '${answerId}'`
    )
    provide({ createdTime: Date.now(), answerId, amount })
  }

  // The drizzle, as far as these cases need it: mana out of the market's
  // pending pool into an answer's pool,
  const drizzleInto = (answerId: string, amount: number) => {
    addToMarketPool(-amount)
    exec(
      `update answers
      set pool_yes = pool_yes + ${amount}, pool_no = pool_no + ${amount}
      where id = '${answerId}'`
    )
  }

  // and an answer's own pending subsidy into its pool.
  const drizzleOwn = (answerId: string) =>
    exec(
      `update answers
      set pool_yes = pool_yes + subsidy_pool, pool_no = pool_no + subsidy_pool,
        subsidy_pool = 0
      where id = '${answerId}'`
    )

  const resolveWith = async (params: Parameters<typeof resolveMarketHelper>[3]) => {
    const before = paid()
    const market = (await marketNow()) as unknown as MarketContract
    await t.run(() => resolveMarketHelper(market, creator, creator, params))
    return paid() - before
  }

  const resolve = async (answerId: string, outcome: 'YES' | 'NO' | 'CANCEL') => {
    await tick()
    return resolveWith({ outcome, answerId })
  }

  // A resolution at a given millisecond on the resolver's clock.
  const resolveAt = async (answerId: string, outcome: 'YES' | 'NO' | 'CANCEL', time: number) => {
    await tick()
    const now = vi.spyOn(Date, 'now').mockReturnValue(time)
    try {
      return await resolveWith({ outcome, answerId })
    } finally {
      now.mockRestore()
    }
  }

  // A binary market resolved YES or NO, or a linked one resolved to an answer.
  const resolveMarket = async (outcome: string) => {
    await tick()
    const { mechanism } = await marketNow()
    return resolveWith(
      (mechanism as string) === 'cpmm-1'
        ? { outcome }
        : { outcome, resolutions: { [outcome]: 100 } }
    )
  }

  const unresolve = async (answerId?: string) => {
    await tick()
    const before = paid()
    await t.run(() =>
      unresolveMain(
        { contractId: 'market', answerId },
        { uid: CREATOR, creds: { kind: 'session' } } as AuthedUser,
        {} as Request
      )
    )
    return paid() - before
  }

  // Refused, with nothing paid or taken back.
  const expectRefused = async (attempt: Promise<unknown>, code = 403) => {
    const before = paid()
    await expect(attempt).rejects.toMatchObject({ code })
    expect(paid()).toBe(before)
  }

  const undoneCount = () =>
    query<{ n: number }>(
      `select count(*) as n from txns
      where category = 'CONTRACT_UNDO_RESOLUTION_PAYOUT'`
    )[0].n

  const keys = () =>
    query<{ idempotency_key: string }>(
      `select idempotency_key from contract_edits
      where idempotency_key is not null order by id`
    ).map((r) => r.idempotency_key)

  beforeEach(() => {
    vi.clearAllMocks()
    provisions = 0
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    t.insert('users', {
      id: CREATOR,
      username: CREATOR,
      balance: 0,
      total_deposits: 0,
      data: { id: CREATOR, name: CREATOR, username: CREATOR },
    })
    t.insert('contracts', { id: 'market', data: independent })
    addAnswer('A', 0)
    addAnswer('B', 1)
  })

  describe('an answer that was not the last to resolve', () => {
    // Resolve A, add a subsidy, resolve B, unresolve A: B's resolution paid
    // the subsidy out, and its payout stands. The subsidy went to B, the one
    // answer open when it was added.
    const untilAIsReopened = async () => {
      expect(await resolve('A', 'YES')).toBe(ANTE)
      expect(await addSubsidy(1000)).toEqual(['B'])
      expect(await poolNow()).toBe(0)
      expect(await pendingOf('B')).toBe(1000)
      expect(await resolve('B', 'YES')).toBe(ANTE + 1000)
      expect(await isResolvedNow()).toBe(true)

      expect(await unresolve('A')).toBe(-ANTE)
      expect(await isResolvedNow()).toBe(false)
    }

    it('leaves the subsidy the last answer paid out where it went', async () => {
      await untilAIsReopened()
      // Was 1,000 in the market's pool: the pool as B's resolution found it.
      expect(await poolNow()).toBe(0)
      expect(await pendingOf('A')).toBe(0)
    })

    it.each(['YES', 'NO', 'CANCEL'] as const)(
      'then pays the market out for what was put into it, resolving it %s',
      async (outcome) => {
        await untilAIsReopened()
        // Was 1,100 for YES or NO and 600 for CANCEL, on top of B's 1,100:
        // 2,200 or 1,700 paid out of the 1,200 put in.
        expect(await resolve('A', outcome)).toBe(ANTE)
        expect(paid()).toBe(2 * ANTE + 1000)
        expect(await isResolvedNow()).toBe(true)
      }
    )

    // The same with a provision from before they recorded their answers: it
    // is in the market's pool, and B's resolution takes all of it.
    // Afterwards nothing says that A had none of it, but A holds none of it
    // to refund.
    it.each(['YES', 'NO', 'CANCEL'] as const)(
      'pays it out for what was put into it with a provision that records no answers too, resolving it %s',
      async (outcome) => {
        expect(await resolve('A', 'YES')).toBe(ANTE)
        await addUnrecordedSubsidy(1000)
        expect(await resolve('B', 'YES')).toBe(ANTE + 1000)

        expect(await unresolve('A')).toBe(-ANTE)
        expect(await poolNow()).toBe(0)
        expect(await resolve('A', outcome)).toBe(ANTE)
        expect(paid()).toBe(2 * ANTE + 1000)
      }
    )

    // Both answers took half of the pool. Unresolving the first used to put
    // back the pool as the second found it, which here happens to be the
    // same amount.
    it('puts back the share its own resolution took', async () => {
      await addUnrecordedSubsidy(1000)
      expect(await resolve('A', 'YES')).toBe(ANTE + 500)
      expect(await resolve('B', 'NO')).toBe(ANTE + 500)

      expect(await unresolve('A')).toBe(-(ANTE + 500))
      expect(await isResolvedNow()).toBe(false)
      expect(await poolNow()).toBe(500)

      expect(await resolve('A', 'NO')).toBe(ANTE + 500)
      expect(paid()).toBe(2 * ANTE + 1000)
    })

    it('puts back unequal shares, each its own', async () => {
      addAnswer('C', 2)
      await addUnrecordedSubsidy(1200)
      expect(await resolve('A', 'YES')).toBe(ANTE + 400)
      drizzleInto('B', 200)
      expect(await resolve('B', 'YES')).toBe(ANTE + 200 + 300)
      expect(await resolve('C', 'YES')).toBe(ANTE + 300)

      // Was 300, the pool as C found it.
      await unresolve('A')
      expect(await poolNow()).toBe(400)
      expect(await resolve('A', 'NO')).toBe(ANTE + 400)
      await unresolve('B')
      expect(await poolNow()).toBe(300)
      expect(await resolve('B', 'NO')).toBe(ANTE + 200 + 300)
      expect(paid()).toBe(3 * ANTE + 1200)
    })

    it('does not restore it for any of several earlier answers', async () => {
      addAnswer('C', 2)
      await resolve('A', 'NO')
      await resolve('C', 'NO')
      expect(await addSubsidy(1000)).toEqual(['B'])
      await resolve('B', 'YES')

      await unresolve('A')
      expect(await poolNow()).toBe(0)
      expect(await resolve('A', 'YES')).toBe(ANTE)
      // The market is resolved again, by A, which took an empty pool.
      await unresolve('C')
      expect(await poolNow()).toBe(0)
      expect(await resolve('C', 'YES')).toBe(ANTE)
      expect(paid()).toBe(3 * ANTE + 1000)
    })
  })

  describe('the answer whose resolution resolved the market', () => {
    it('puts back the pool that resolution took', async () => {
      await addUnrecordedSubsidy(1000)
      expect(await resolve('A', 'YES')).toBe(ANTE + 500)
      expect(await resolve('B', 'NO')).toBe(ANTE + 500)
      expect(await isResolvedNow()).toBe(true)

      expect(await unresolve('B')).toBe(-(ANTE + 500))
      expect(await isResolvedNow()).toBe(false)
      expect(await poolNow()).toBe(500)

      expect(await resolve('B', 'YES')).toBe(ANTE + 500)
      expect(paid()).toBe(2 * ANTE + 1000)
    })

    it('puts it back after a cancellation too', async () => {
      await addUnrecordedSubsidy(1000)
      await resolve('A', 'YES')
      expect(await resolve('B', 'CANCEL')).toBe(ANTE + 500)
      await unresolve('B')
      expect(await poolNow()).toBe(500)
      expect(await resolve('B', 'NO')).toBe(ANTE + 500)
      expect(paid()).toBe(2 * ANTE + 1000)
    })

    // A boost of a market whose answers have all resolved is not taken at
    // all (addHouseSubsidy), where it went into the pool for the next
    // unresolve.
    it('finds no answer to take a subsidy while the market is resolved', async () => {
      await resolve('A', 'YES')
      await resolve('B', 'NO')
      expect(await addSubsidy(70)).toEqual([])
    })
  })

  describe('an answer while the market is still open', () => {
    // It used to get none of it back, and the share stayed out of the pool
    // for good.
    it('puts back the share of the pool its resolution took', async () => {
      addAnswer('C', 2)
      await addUnrecordedSubsidy(900)
      expect(await resolve('A', 'YES')).toBe(ANTE + 300)
      expect(await poolNow()).toBe(600)

      expect(await unresolve('A')).toBe(-(ANTE + 300))
      expect(await isResolvedNow()).toBe(false)
      expect(await poolNow()).toBe(900)

      expect(await resolve('A', 'NO')).toBe(ANTE + 300)
      expect(await resolve('B', 'NO')).toBe(ANTE + 300)
      expect(await resolve('C', 'NO')).toBe(ANTE + 300)
      expect(paid()).toBe(3 * ANTE + 900)
    })

    it('adds it to what the pool holds by then', async () => {
      addAnswer('C', 2)
      await addUnrecordedSubsidy(900)
      await resolve('A', 'YES')
      drizzleInto('B', 200)
      expect(await poolNow()).toBe(400)

      await unresolve('A')
      expect(await poolNow()).toBe(700)
    })
  })

  describe('an answer that had pending subsidy of its own', () => {
    it('puts back what its resolution took', async () => {
      addAnswerSubsidy('B', 400)
      expect(await resolve('B', 'YES')).toBe(ANTE + 400)
      expect(await pendingOf('B')).toBe(0)

      await unresolve('B')
      expect(await pendingOf('B')).toBe(400)
      expect(await resolve('B', 'NO')).toBe(ANTE + 400)
      expect(paid()).toBe(ANTE + 400)
    })

    // Another answer's edit, recorded later, also shows B unresolved, with
    // more pending than B's resolution found.
    it("puts back what its own resolution's edit holds, whatever was recorded since", async () => {
      addAnswerSubsidy('B', 400)
      expect(await resolve('A', 'NO')).toBe(ANTE)
      exec(
        `update answers
        set pool_yes = pool_yes + 150, pool_no = pool_no + 150,
          subsidy_pool = subsidy_pool - 150
        where id = 'B'`
      )
      expect(await resolve('B', 'YES')).toBe(ANTE + 150 + 250)
      // A's edit arrives after B's.
      exec(
        `update contract_edits set created_time = created_time + 60000
        where idempotency_key like 'resolution:A:%'`
      )

      await unresolve('B')
      // Was 400, from A's edit.
      expect(await pendingOf('B')).toBe(250)
      expect(await resolve('B', 'YES')).toBe(ANTE + 150 + 250)
      expect(paid()).toBe(2 * ANTE + 400)
    })

    it('keeps a subsidy that came in for it while it was resolved', async () => {
      addAnswerSubsidy('B', 400)
      expect(await resolve('B', 'YES')).toBe(ANTE + 400)
      // addHouseSubsidyToAnswer once did not check that the answer is open.
      addAnswerSubsidy('B', 30)

      await unresolve('B')
      // Was 400: the 30 written over.
      expect(await pendingOf('B')).toBe(430)
    })
  })

  describe('cancelling every answer', () => {
    // A subsidy from before provisions recorded their answers, drizzled into
    // the two answers there were, and a third listed afterwards.
    it('returns all of an older subsidy, from the answers that hold it', async () => {
      await addUnrecordedSubsidy(1000)
      drizzleInto('A', 500)
      drizzleInto('B', 500)
      addAnswer('C', 2)

      // Were 100 + 1,000 / 3 each under the limit alone: 966.67 of 1,300.
      expect(await resolve('A', 'CANCEL')).toBe(ANTE + 500)
      expect(await resolve('B', 'CANCEL')).toBe(ANTE + 500)
      expect(await resolve('C', 'CANCEL')).toBe(ANTE)
      expect(paid()).toBe(3 * ANTE + 1000)
    })

    it('returns what an answer listed later took of one still pending', async () => {
      await addUnrecordedSubsidy(900)
      addAnswer('C', 2)
      drizzleInto('C', 300)

      // A and B share what the pool still holds with it; C holds 300.
      expect(await resolve('C', 'CANCEL')).toBe(ANTE + 300 + 200)
      expect(await resolve('A', 'CANCEL')).toBe(ANTE + 200)
      expect(await resolve('B', 'CANCEL')).toBe(ANTE + 200)
      expect(paid()).toBe(3 * ANTE + 900)
    })
  })

  describe('liquidity added to the whole market, with the answers it went to', () => {
    // The report: a subsidy, a wait for some of it to drizzle, more answers
    // listed, the first answers resolved, the later ones cancelled.
    it('is paid out once when answers listed later are cancelled', async () => {
      expect(await addSubsidy(1000)).toEqual(['A', 'B'])
      expect(await pendingOf('A')).toBe(500)
      drizzleOwn('A')
      addAnswer('C', 2)
      addAnswer('D', 3)

      expect(await resolve('A', 'YES')).toBe(ANTE + 500)
      expect(await resolve('B', 'NO')).toBe(ANTE + 500)
      // Were 100 + 1,000 / 4 each.
      expect(await resolve('C', 'CANCEL')).toBe(ANTE)
      expect(await resolve('D', 'CANCEL')).toBe(ANTE)
      expect(paid()).toBe(4 * ANTE + 1000)
    })

    it('reaches an answer whose pending subsidy was never set', async () => {
      exec(
        `update answers set subsidy_pool = null, total_liquidity = null
        where id = 'A'`
      )
      expect(await addSubsidy(1000)).toEqual(['A', 'B'])
      expect(await pendingOf('A')).toBe(500)
      // Was 100: its share of the subsidy lost.
      expect(await resolve('A', 'YES')).toBe(ANTE + 500)
    })

    it('comes back to the answer that took it when its resolution is undone', async () => {
      await addSubsidy(1000)
      expect(await resolve('A', 'YES')).toBe(ANTE + 500)
      expect(await pendingOf('A')).toBe(0)

      expect(await unresolve('A')).toBe(-(ANTE + 500))
      expect(await pendingOf('A')).toBe(500)
      expect(await poolNow()).toBe(0)

      // A cancellation refunds the share it records for this answer.
      expect(await resolve('A', 'CANCEL')).toBe(ANTE + 500)
      expect(await resolve('B', 'CANCEL')).toBe(ANTE + 500)
      expect(paid()).toBe(2 * ANTE + 1000)
    })

    it('made while an answer was resolved neither reaches it nor keeps it from reopening', async () => {
      await resolve('A', 'YES')
      expect(await addSubsidy(1000)).toEqual(['B'])

      expect(await unresolve('A')).toBe(-ANTE)
      expect(await pendingOf('A')).toBe(0)
      expect(await resolve('A', 'CANCEL')).toBe(ANTE)
      expect(await resolve('B', 'CANCEL')).toBe(ANTE + 1000)
      expect(paid()).toBe(2 * ANTE + 1000)
    })

    it('is shared with what the pool still held from before, each by its own rule', async () => {
      await addUnrecordedSubsidy(600)
      await addSubsidy(1000)
      addAnswer('C', 2)

      // A: its ante, its 500, and a third of the pool C now shares.
      expect(await resolve('A', 'YES')).toBe(ANTE + 500 + 200)
      // C holds its ante and half of what the pool has left: none of the
      // provision that records A and B.
      expect(await resolve('C', 'CANCEL')).toBe(ANTE + 200)
      expect(await resolve('B', 'CANCEL')).toBe(ANTE + 500 + 200)
      expect(paid()).toBe(3 * ANTE + 1600)
    })
  })

  describe('what is refused', () => {
    it('a second unresolve, which takes nothing back twice', async () => {
      await resolve('A', 'YES')
      expect(await unresolve('A')).toBe(-ANTE)
      await expectRefused(unresolve('A'), 400)
      expect(undoneCount()).toBe(1)
    })

    // A resolution records its edit in the batch that pays it out, so this
    // is a resolution from before that, or one whose edit was removed.
    it('a resolution with no edit of its own, writing nothing', async () => {
      await addUnrecordedSubsidy(1000)
      await resolve('A', 'YES')
      exec(`delete from contract_edits`)

      await expectRefused(unresolve('A'))
      expect((await answerNow('A')).resolution).toBe('YES')
      expect(await poolNow()).toBe(500)
      expect(undoneCount()).toBe(0)
    })

    // Its batch is all of it or none: the payouts taken back, the market
    // and answer reopened, the edit's key given up.
    it('nothing of an unresolve whose batch fails, which goes through after', async () => {
      await resolve('A', 'YES')
      await resolve('B', 'NO')
      vi.mocked(bulkUpdateContractMetricsQuery).mockReturnValueOnce(
        `insert into no_such_table (id) values (1)`
      )

      const before = paid()
      await expect(unresolve('B')).rejects.toThrow()
      expect(paid()).toBe(before)
      expect(await isResolvedNow()).toBe(true)
      expect((await answerNow('B')).resolution).toBe('NO')
      expect(undoneCount()).toBe(0)
      expect(keys()).toEqual([
        expect.stringMatching(/^resolution:A:\d+$/),
        expect.stringMatching(/^resolution:B:\d+$/),
      ])

      expect(await unresolve('B')).toBe(-ANTE)
      expect(await isResolvedNow()).toBe(false)
    })

    it('an answer of another market, leaving it resolved', async () => {
      const resolvedAt = Date.now() - 1000
      t.insert('contracts', {
        id: 'other',
        data: { ...independent, id: 'other', slug: 'other' },
      })
      t.insert('answers', {
        id: 'X',
        contract_id: 'other',
        index: 0,
        text: 'X',
        user_id: CREATOR,
        pool_yes: ANTE,
        pool_no: ANTE,
        prob: 1,
        resolution: 'YES',
        resolution_time: resolvedAt,
        resolver_id: CREATOR,
      })

      await expectRefused(unresolve('X'), 400)
      expect(query(`select resolution, resolution_time from answers where id = 'X'`)).toEqual([
        { resolution: 'YES', resolution_time: resolvedAt },
      ])
    })

    it('an answer that does not exist', async () => {
      await expectRefused(unresolve('missing'), 400)
    })
  })

  describe('taking back the payouts of the resolution being undone', () => {
    const payoutsOf = (amount: number) =>
      `category = 'CONTRACT_RESOLUTION_PAYOUT' and amount = ${amount}`

    // The resolver of an earlier resolution, since undone, had its clock
    // ahead of this one's.
    it('takes back its payouts, not an earlier resolution stamped later', async () => {
      expect(await resolve('A', 'YES')).toBe(ANTE)
      expect(await unresolve('A')).toBe(-ANTE)
      await addUnrecordedSubsidy(1000)
      expect(await resolve('A', 'YES')).toBe(ANTE + 500)
      exec(
        `update txns set data = json_set(data, '$.data.payoutStartTime',
          json_extract(data, '$.data.payoutStartTime') + 600000)
        where ${payoutsOf(ANTE)}`
      )

      // Was -100: the first resolution's payout a second time, while this
      // one's 600 stood and its share of the pool was put back to pay out
      // again.
      expect(await unresolve('A')).toBe(-(ANTE + 500))
      expect(await poolNow()).toBe(1000)

      expect(await resolve('A', 'NO')).toBe(ANTE + 500)
      expect(await resolve('B', 'NO')).toBe(ANTE + 500)
      expect(paid()).toBe(2 * ANTE + 1000)
    })

    it('takes back nothing when it paid nothing out', async () => {
      expect(await resolve('A', 'YES')).toBe(ANTE)
      expect(await unresolve('A')).toBe(-ANTE)
      await resolve('A', 'YES')
      // As if this resolution had written no payouts.
      exec(
        `delete from txns where id = (
          select id from txns where ${payoutsOf(ANTE)}
          order by created_time desc, rowid desc limit 1
        )`
      )

      // Was -100: the first resolution's payout, taken back before.
      expect(await unresolve('A')).toBe(0)
    })

    // A payout that doesn't carry its resolution's time is not this
    // resolution's.
    it('is refused while a payout that is not its own is standing', async () => {
      expect(await resolve('A', 'YES')).toBe(ANTE)
      exec(`update txns set data = json_remove(data, '$.data.resolutionTime')`)

      await expectRefused(unresolve('A'))
      expect((await answerNow('A')).resolution).toBe('YES')
    })
  })

  describe('one edit for one resolution', () => {
    it('gives the edit an unresolve used another key', async () => {
      await resolve('A', 'YES')
      expect(keys()).toEqual([expect.stringMatching(/^resolution:A:\d+$/)])
      await unresolve('A')
      expect(keys()).toEqual([expect.stringMatching(/^undone:\d+:resolution:A:\d+$/)])
    })

    // The second resolution finds less pending subsidy than the first did.
    // Their edits had the same key, and the first was taken for the
    // second's.
    it('undoes a later resolution in the same millisecond from its own edit', async () => {
      const time = Date.now() + 1000
      await addUnrecordedSubsidy(1000)
      expect(await resolveAt('A', 'YES', time)).toBe(ANTE + 500)
      expect(await unresolve('A')).toBe(-(ANTE + 500))
      drizzleInto('A', 250)
      drizzleInto('B', 250)
      expect(await poolNow()).toBe(500)

      expect(await resolveAt('A', 'YES', time)).toBe(ANTE + 250 + 250)
      // Recorded at the same time as the first, and told apart from it by the
      // answer's revision: one each for the resolutions and the unresolve.
      expect(await answerNow('A')).toMatchObject({ resolutionTime: time, resolutionRevision: 3 })
      expect(await unresolve('A')).toBe(-(ANTE + 250 + 250))
      expect((await answerNow('A')).resolutionRevision).toBe(4)
      // Was 750: 500 from the first resolution's edit.
      expect(await poolNow()).toBe(500)

      expect(await resolve('A', 'NO')).toBe(ANTE + 250 + 250)
      expect(await resolve('B', 'NO')).toBe(ANTE + 250 + 250)
      expect(paid()).toBe(2 * ANTE + 1000)
    })

    // The earlier resolution's edit still holds the key: it was undone by
    // code that doesn't give it another.
    it('refuses a resolution whose key another edit holds, before paying anything', async () => {
      const time = Date.now() + 1000
      await resolveAt('A', 'YES', time)
      await unresolve('A')
      exec(
        `update contract_edits set idempotency_key = 'resolution:A:${time}'
        where idempotency_key like 'undone:%'`
      )

      const before = paid()
      await expect(resolveAt('A', 'YES', time)).rejects.toMatchObject({
        code: 409,
      })
      expect(paid()).toBe(before)
      expect((await answerNow('A')).resolution).toBeUndefined()
      // A moment later it goes through.
      expect(await resolve('A', 'YES')).toBe(ANTE)
    })
  })

  // A Mod's ban cancels the open markets of the Member it bans, as a whole,
  // even one partly settled (super-ban).
  describe('cancelling a partly settled market as a whole', () => {
    it('broadcasts each answer with its resolution as recorded, at its new revision', async () => {
      await resolve('A', 'YES')
      vi.mocked(broadcastUpdatedAnswers).mockClear()
      await tick()
      await resolveWith({ outcome: 'CANCEL' })

      const [[, updates]] = vi.mocked(broadcastUpdatedAnswers).mock.calls
      for (const id of ['A', 'B']) {
        const recorded = await answerNow(id)
        // As it goes out: an update with a revision says its whole resolution.
        const sent = withWholeResolution(updates.find((u) => u.id === id)!)
        expect(sent).toMatchObject({
          resolution: recorded.resolution ?? null,
          resolutionRevision: recorded.resolutionRevision,
        })
      }
      // Was null: the outcome left out, and cleared as it went out.
      expect(await answerNow('A')).toMatchObject({ resolution: 'YES', resolutionRevision: 2 })
    })
  })

  // A page holding older pools takes a price and the pools it is computed
  // from together, or its row and a position disagree.
  describe('what a resolution or unresolve sends of an answer', () => {
    it('carries the pools and p of its price, as recorded', async () => {
      const sentAsRecorded = async (ids: string[]) => {
        const [, updates] = vi.mocked(broadcastUpdatedAnswers).mock.calls.at(-1)!
        for (const id of ids) {
          const { poolYes, poolNo, p, prob, resolutionRevision } = await answerNow(id)
          expect(updates.find((u) => u.id === id)).toMatchObject({
            poolYes,
            poolNo,
            p,
            prob,
            resolutionRevision,
          })
        }
      }
      await resolve('A', 'YES')
      await sentAsRecorded(['A'])
      await unresolve('A')
      await sentAsRecorded(['A'])
      await tick()
      await resolveWith({ outcome: 'CANCEL' })
      await sentAsRecorded(['A', 'B'])
    })

    it('advances the market revision with each, and sends it with every update', async () => {
      const revision = () =>
        query<{ revision: number }>(`select revision from contracts where id = 'market'`)[0]
          .revision
      const sentWith = () => [
        vi.mocked(broadcastUpdatedAnswers).mock.calls.at(-1)![2],
        vi.mocked(broadcastUpdatedContract).mock.calls.at(-1)![2],
      ]
      const before = revision()
      await resolve('A', 'YES')
      expect(revision()).toBe(before + 1)
      expect(sentWith()).toEqual([before + 1, before + 1])
      await unresolve('A')
      expect(revision()).toBe(before + 2)
      expect(sentWith()).toEqual([before + 2, before + 2])
      await tick()
      await resolveWith({ outcome: 'CANCEL' })
      expect(revision()).toBe(before + 3)
      expect(sentWith()).toEqual([before + 3, before + 3])
    })

    // An answer edit can commit after the resolution read the answers: a
    // list of them would take the edit back on a page that heard it.
    it("doesn't list the market's answers in what it sends of the market", async () => {
      await resolve('A', 'YES')
      expect(vi.mocked(broadcastUpdatedContract).mock.calls.at(-1)![1]).not.toHaveProperty(
        'answers'
      )
      await tick()
      await resolveWith({ outcome: 'CANCEL' })
      const [, sent] = vi.mocked(broadcastUpdatedContract).mock.calls.at(-1)!
      expect(sent).toMatchObject({ resolution: 'CANCEL' })
      expect(sent).not.toHaveProperty('answers')
    })

    // The pools are sent, not written: a pool the write check refuses, as a
    // degenerate one stored before it, doesn't stop a resolution.
    it('resolves an answer, or cancels the market, whose stored pool is 0', async () => {
      exec(`update answers set pool_yes = 0 where id = 'A'`)
      await resolve('A', 'YES')
      expect((await answerNow('A')).resolution).toBe('YES')
      expect((await answerNow('A')).poolYes).toBe(0)
      await unresolve('A')

      exec(`update answers set pool_yes = 0 where id = 'B'`)
      await tick()
      await resolveWith({ outcome: 'CANCEL' })
      expect((await marketNow()).resolution).toBe('CANCEL')
      expect((await answerNow('B')).poolYes).toBe(0)
    })
  })

  describe('a binary market', () => {
    beforeEach(() => {
      exec(`delete from answers; delete from contract_liquidity;
        delete from contracts`)
      const { answers: _answers, shouldAnswersSumToOne: _s, ...base } = independent
      t.insert('contracts', {
        id: 'market',
        data: {
          ...base,
          mechanism: 'cpmm-1',
          outcomeType: 'BINARY',
          pool: { YES: 100, NO: 100 },
          p: 0.5,
          prob: 0.5,
          subsidyPool: 300,
        },
      })
      provide({ createdTime: 0, amount: 400 })
    })

    it('puts back the pending subsidy its resolution took', async () => {
      expect(await resolveMarket('YES')).toBe(400)
      expect(await poolNow()).toBe(0)

      expect(await unresolve()).toBe(-400)
      expect(await isResolvedNow()).toBe(false)
      expect(await poolNow()).toBe(300)

      expect(await resolveMarket('NO')).toBe(400)
      expect(paid()).toBe(400)
    })

    it('is not unresolved twice', async () => {
      await resolveMarket('YES')
      await unresolve()
      await expectRefused(unresolve(), 400)
      expect(undoneCount()).toBe(1)
    })

    // The message is what a page gets: it merges it into the market it
    // holds, so a field the message leaves out stays as it was, "Resolved
    // YES" and all.
    it('tells open pages that the resolution is gone, once it has committed', async () => {
      await resolveMarket('YES')
      vi.mocked(broadcastUpdatedContract).mockClear()
      await unresolve()

      const messages = vi.mocked(broadcastUpdatedContract).mock.calls
      expect(messages).toHaveLength(1)
      expect(JSON.parse(JSON.stringify(messages[0][1]))).toMatchObject({
        id: 'market',
        isResolved: false,
        resolution: null,
        resolutionTime: null,
        subsidyPool: 300,
      })
    })

    it('keeps a subsidy that came in while the market was resolved', async () => {
      await resolveMarket('YES')
      // addHouseSubsidy once did not check that the market is open.
      addToMarketPool(50)

      await unresolve()
      // Was 300: the 50 written over.
      expect(await poolNow()).toBe(350)
    })
  })

  describe('a linked multiple choice market', () => {
    beforeEach(() => {
      exec(
        `update contracts set data = json_set(data,
          '$.shouldAnswersSumToOne', json('true'), '$.subsidyPool', 100)
        where id = 'market';
        update answers set subsidy_pool = 50`
      )
    })

    it("puts back the market's and the answers' pending subsidy", async () => {
      // A's YES side, B's NO side, and all the pending subsidy.
      expect(await resolveMarket('A')).toBe(2 * ANTE + 100 + 2 * 50)
      expect(await poolNow()).toBe(0)
      expect(await pendingOf('A')).toBe(0)

      await unresolve()
      expect(await isResolvedNow()).toBe(false)
      expect(await poolNow()).toBe(100)
      expect(await pendingOf('A')).toBe(50)
      expect(await pendingOf('B')).toBe(50)

      expect(await resolveMarket('B')).toBe(400)
      expect(paid()).toBe(400)
    })
  })
})
