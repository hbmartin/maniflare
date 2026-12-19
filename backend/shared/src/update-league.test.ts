import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { groupBy, keyBy } from 'lodash'
import { Answer } from 'common/answer'
import { Bet, LimitBet } from 'common/bet'
import { getProfitMetrics } from 'common/calculate'
import { Contract, CPMMMultiContract } from 'common/contract'
import { noFees } from 'common/fees'
import { excludeSelfTrades, filterBetsForLeagueScoring } from 'common/leagues'
import { getBetDownToOneMultiBetInfo } from 'common/new-bet'
import { getAnswerCostFromLiquidity } from 'common/tier'
import { SupabaseDirectClient } from './supabase/init'
import { getSeasonStartAndEnd } from './supabase/leagues'
import { bulkUpdate } from './supabase/utils'
import { sqliteAvailable, testDatabase, TestDatabase } from './test/d1'
import { seedAnswers } from './test/market-fixtures'
import { updateLeague } from '../../scheduler/src/jobs/update-league'

// Only service boundaries are replaced. The scheduler runs its real SQL on
// the real D1 schema (node:sqlite with every migration) and uses the real
// scorer.
vi.mock('./supabase/init', () => ({
  createSupabaseDirectClient: vi.fn(() => {
    throw new Error('This test must not create a network database client')
  }),
}))
vi.mock('./supabase/leagues', () => ({
  getEffectiveCurrentSeason: vi.fn(),
  getSeasonStartAndEnd: vi.fn(),
}))
vi.mock('./supabase/utils', () => ({ bulkUpdate: vi.fn() }))
vi.mock('./utils', async () => {
  const { nativeContractColumnsArray } =
    await vi.importActual<typeof import('common/contract')>('common/contract')
  return {
    contractColumnsToSelectWithPrefix: (prefix: string) =>
      nativeContractColumnsArray.map((column) => `${prefix}.${column}`).join(','),
    log: Object.assign(vi.fn(), { error: vi.fn() }),
  }
})

vi.setConfig({ testTimeout: 30_000 })
const describeSqlite = sqliteAvailable ? describe : describe.skip

const SEASON = 42
const START = Date.parse('2026-10-01T00:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000
const END = Date.now() + 30 * DAY
const NOW = START + 3 * DAY
let t: TestDatabase
let chunkRequests: string[][]
let returnedBetIds: string[][]
let candidateIds: string[]
let bonusQueries: number
let failOnChunk: number | undefined

// The facade over the test database, recording what the job asks for.
const client = {
  tx: (...args: Parameters<TestDatabase['db']['tx']>) => t.db.tx(...args),
  multi: async (sql: string, params: unknown[]) => {
    const results = await t.db.multi(sql, params)
    candidateIds = (results[1] as { data: Contract }[]).map((row) => row.data.id)
    return results
  },
  map: async (sql: string, params: unknown[], mapper: (row: { data: Bet }) => Bet) => {
    chunkRequests.push([...(params[1] as string[])])
    if (chunkRequests.length === failOnChunk) {
      throw new Error('Later chunk unavailable')
    }
    const rows = await t.db.manyOrNone<{ data: Bet }>(sql, params)
    returnedBetIds.push(rows.map((row) => row.data.id))
    return rows.map(mapper)
  },
  manyOrNone: async (sql: string, params: unknown[]) => {
    bonusQueries++
    return await t.db.manyOrNone(sql, params)
  },
} as unknown as SupabaseDirectClient

const binary = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    slug: id,
    token: 'MANA',
    visibility: 'public',
    mechanism: 'cpmm-1',
    outcomeType: 'BINARY',
    creatorId: 'creator',
    createdTime: START - DAY,
    lastBetTime: START + 1000,
    pool: { YES: 100, NO: 100 },
    p: 0.5,
    ...extra,
  }) as unknown as Contract

const bet = (id: string, contractId: string, extra: Partial<Bet> = {}): Bet => ({
  id,
  contractId,
  userId: 'member',
  createdTime: START + 1000,
  outcome: 'YES',
  amount: 10,
  shares: 24,
  probBefore: 0.5,
  probAfter: 0.5,
  fees: noFees,
  isRedemption: false,
  ...extra,
})

const seedMembers = async (ids: string[], season = SEASON) => {
  const known = new Set(t.query<{ id: string }>('select id from users').map((r) => r.id))
  const fresh = ids.filter((id) => !known.has(id))
  if (fresh.length)
    t.insert(
      'users',
      fresh.map((id) => ({ id, username: id, data: {} }))
    )
  if (ids.length)
    t.insert(
      'leagues',
      ids.map((id) => ({ user_id: id, season, division: 1, cohort: 'c' }))
    )
}

// The table's other columns are generated from data. A multiple-choice
// market's answers go in their table too, as a copy of them is in data.
const seedContracts = async (contracts: Contract[]) => {
  t.insert(
    'contracts',
    contracts.map((c) => ({ id: c.id, data: c }))
  )
  for (const c of contracts) if ('answers' in c) seedAnswers(t, c.id, c.answers)
}

const seedBets = async (bets: Bet[]) =>
  t.insert(
    'contract_bets',
    bets.map((b) => ({
      bet_id: b.id,
      contract_id: b.contractId,
      created_time: b.createdTime,
      data: b,
    }))
  )

type LeagueUpdate = { user_id: string; mana_earned: number }
const writtenProfits = () => {
  const calls = vi.mocked(bulkUpdate).mock.calls
  expect(calls).toHaveLength(1)
  expect(calls[0].slice(1, 3)).toEqual(['leagues', ['user_id', 'season']])
  return Object.fromEntries(
    (calls[0][3] as LeagueUpdate[]).map((row) => [row.user_id, row.mana_earned])
  )
}

// The old whole-season selection and user-first scoring loop are an independent
// oracle. In particular, this does not use the optimized row predicate or the
// new per-contract accumulator.
const legacyProfit = async (userIds: string[]) => {
  const contracts = await t.db.manyOrNone<{ data: Contract }>(
    `select distinct c.data from contracts c
     join contract_bets cb on c.id = cb.contract_id
     where cb.created_time > $1
       and cb.created_time < $2
       and c.visibility = 'public'
       and coalesce(c.data ->> '$.isRanked', 1) = 1`,
    [START, END]
  )
  const bets = await t.db.manyOrNone<{ data: Bet }>(
    `select data from contract_bets
     where created_time > $1 and created_time < $2`,
    [START, END]
  )
  const contractsById = keyBy(
    contracts.map((row) => row.data),
    'id'
  )
  const betsByUser = groupBy(
    bets.map((row) => row.data),
    'userId'
  )
  const excludedSlugs = new Set([
    'will-there-be-another-wellrecognize-393de260ec26',
    'will-there-be-another-wellrecognize-511a499bd82e',
    'will-there-be-another-wellrecognize',
  ])
  return Object.fromEntries(
    userIds.map((userId) => {
      let total = 0
      for (const [contractId, contractBets] of Object.entries(
        groupBy(betsByUser[userId] ?? [], 'contractId')
      )) {
        const contract = contractsById[contractId]
        if (!contract || excludedSlugs.has(contract.slug)) continue
        const relevant = filterBetsForLeagueScoring(
          excludeSelfTrades(contractBets, userId),
          contract,
          userId
        )
        if (!relevant.length) continue
        const { profit } = getProfitMetrics(contract, relevant)
        if (!isNaN(profit)) total += profit
      }
      return [userId, total]
    })
  )
}

beforeEach(() => {
  if (!sqliteAvailable) return
  t = testDatabase()
  vi.clearAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  vi.mocked(getSeasonStartAndEnd).mockResolvedValue({
    seasonStart: START,
    seasonEnd: END,
    standingsPublishedAt: null,
    status: 'active',
  })
  t.insert('leagues_season_end_times', { season: SEASON, end_time: END })
  chunkRequests = []
  returnedBetIds = []
  candidateIds = []
  bonusQueries = 0
  failOnChunk = undefined
})

afterEach(() => vi.restoreAllMocks())

describeSqlite('updateLeague on the D1 schema', () => {
  it.each([undefined, START - DAY])(
    'includes synthetic season shares with lastBetTime %s',
    async (lastBetTime) => {
      await seedMembers(['member', 'idle'])
      const contract = binary('old-market', {
        mechanism: 'cpmm-multi-2',
        outcomeType: 'MULTIPLE_CHOICE',
        lastBetTime,
        answers: [
          { id: 'other', prob: 0 },
          { id: 'new', prob: 1, resolution: 'YES' },
        ],
      })
      await seedContracts([contract])
      await seedBets([
        bet('free-shares', contract.id, {
          answerId: 'new',
          amount: 0,
          shares: 20,
          isRedemption: true,
        }),
      ])
      const expected = await legacyProfit(['member', 'idle'])
      expect(expected).toEqual({ member: 20, idle: 0 })
      await updateLeague(SEASON, client)
      expect(writtenProfits()).toEqual(expected)
      expect(candidateIds).toEqual(['old-market'])
    }
  )

  // A fill moved the answer from 50% to 80% after the job last copied the
  // market's answers for lists: the standings score it at 80%.
  it("scores a multiple-choice market at its answers' prices, not the list copy's", async () => {
    await seedMembers(['member'])
    const contract = binary('choice-market', {
      mechanism: 'cpmm-multi-1',
      outcomeType: 'MULTIPLE_CHOICE',
      shouldAnswersSumToOne: false,
      answers: [{ id: 'yes-answer', prob: 0.5, p: 0.5, poolYes: 100, poolNo: 100 }],
    })
    await seedContracts([contract])
    t.query(`update answers set prob = 0.8, p = 0.8, pool_yes = 50, pool_no = 200`)
    await seedBets([bet('fill', contract.id, { answerId: 'yes-answer', amount: 25, shares: 50 })])
    await updateLeague(SEASON, client)
    // 50 YES shares at 80%, for Ṁ25.
    expect(writtenProfits().member).toBeCloseTo(15, 8)
  })

  it('preserves a zero-value arbitrage marker matched to a creator first-hour order', async () => {
    await seedMembers(['creator', 'idle'])
    const contract = binary('creator-market', {
      creatorId: 'creator',
      createdTime: NOW - 2 * HOUR,
      lastBetTime: NOW,
      mechanism: 'cpmm-multi-1',
      outcomeType: 'MULTIPLE_CHOICE',
      shouldAnswersSumToOne: true,
      totalLiquidity: 100,
      collectedFees: noFees,
    }) as CPMMMultiContract
    const answer = (id: string, index: number, liquidity: number): Answer => ({
      id,
      contractId: contract.id,
      userId: 'creator',
      text: id,
      index,
      createdTime: contract.createdTime,
      prob: 0.5,
      p: 0.5,
      poolYes: liquidity,
      poolNo: liquidity,
      totalLiquidity: liquidity,
      subsidyPool: 0,
      probChanges: { day: 0, week: 0, month: 0 },
      volume: 0,
      isOther: id === 'other',
    })
    const existing = answer('existing', 0, 25)
    const other = answer('other', 1, 25)
    const answerCost = getAnswerCostFromLiquidity(contract.totalLiquidity, 2)
    expect(answerCost).toBe(25)
    // Same balanced-Other split as createAnswerAndSumAnswersToOne.
    const mana = answerCost + Math.min(other.poolYes, other.poolNo)
    const newLiquidity = Math.min(answerCost, mana / 2)
    const answers = [
      existing,
      answer('new', 1, newLiquidity),
      answer('other', 2, mana - newLiquidity),
    ]
    const order: LimitBet = {
      ...bet('maker', contract.id, {
        userId: 'creator',
        answerId: existing.id,
        createdTime: contract.createdTime + 1000,
        amount: 0,
        shares: 0,
      }),
      orderAmount: 100,
      limitProb: 0.4,
      isFilled: false,
      isCancelled: false,
      fills: [],
    }
    const { betResults } = getBetDownToOneMultiBetInfo(contract, answers, [order], {
      creator: 1000,
    })
    const bets: Bet[] = []
    for (const [index, result] of betResults.entries()) {
      const taker: Bet = {
        ...result.bet,
        id: `taker-${index}`,
        userId: 'creator',
      }
      bets.push(taker)
      for (const maker of result.makers) {
        // Same filled-order fields persisted by updateMakers.
        bets.push({
          ...maker.bet,
          amount: maker.amount,
          shares: maker.shares,
          fills: [
            {
              amount: maker.amount,
              shares: maker.shares,
              matchedBetId: taker.id,
              timestamp: maker.timestamp,
            },
          ],
        })
      }
    }
    expect(bets.filter((b) => b.id === 'maker')).toHaveLength(1)
    const marker = bets.find((b) => b.id === 'taker-0')!
    expect([marker.amount, marker.shares]).toEqual([0, 0])
    expect(marker.fills!.some((fill) => fill.matchedBetId === 'maker')).toBe(true)
    expect(marker.createdTime).toBeGreaterThanOrEqual(contract.createdTime + HOUR)
    // The existing answer later wins, without changing these bet rows.
    contract.answers = answers
    contract.resolution = 'MKT'
    contract.resolutions = { existing: 100 }
    await seedContracts([contract])
    await seedBets(bets)
    const expected = await legacyProfit(['creator', 'idle'])
    expect(expected.creator).toBeCloseTo(6.969349057201551, 8)
    await updateLeague(SEASON, client)
    expect(writtenProfits().creator).toBeCloseTo(expected.creator, 8)
    expect(writtenProfits().idle).toBe(0)
    expect(returnedBetIds.flat()).toContain('taker-0')
  })

  it('keeps strict season boundaries and current league membership in the SQL', async () => {
    await seedMembers(['member', 'idle'])
    await seedMembers(['previous-member'], SEASON - 1)
    const contracts = [binary('ordinary'), binary('boundary-only')]
    await seedContracts(contracts)
    await seedBets([
      bet('ordinary', 'ordinary'),
      bet('at-start', 'ordinary', { createdTime: START, shares: 1000 }),
      bet('at-end', 'ordinary', { createdTime: END, shares: 1000 }),
      bet('before', 'ordinary', { createdTime: START - 1, shares: 1000 }),
      bet('after', 'ordinary', { createdTime: END + 1, shares: 1000 }),
      bet('outsider', 'ordinary', { userId: 'outsider', shares: 1000 }),
      bet('previous', 'ordinary', { userId: 'previous-member', shares: 1000 }),
      bet('boundary-only', 'boundary-only', {
        createdTime: START,
        shares: 1000,
      }),
    ])
    const expected = await legacyProfit(['member', 'idle'])
    expect(expected).toEqual({ member: 2, idle: 0 })
    await updateLeague(SEASON, client)
    expect(writtenProfits()).toEqual(expected)
    expect(candidateIds).toEqual(['ordinary'])
    expect(returnedBetIds.flat()).toEqual(['ordinary'])
  })

  it('drops zero-value rows whose fills name no other bet, keeping matched fills and nullable values', async () => {
    await seedMembers(['member'])
    await seedContracts([binary('ordinary')])
    await seedBets([
      bet('ordinary', 'ordinary'),
      bet('missing-fills', 'ordinary', { amount: 0, shares: 0 }),
      bet('empty-fills', 'ordinary', { amount: 0, shares: 0, fills: [] }),
      bet('cancelled-empty', 'ordinary', {
        amount: 0,
        shares: 0,
        fills: [],
        isCancelled: true,
      }),
      bet('marker', 'ordinary', {
        amount: 0,
        shares: 0,
        isRedemption: true,
        fills: [{ matchedBetId: null, amount: 1, shares: 2, timestamp: START + 1000 }],
      }),
      bet('nullable', 'ordinary', {
        amount: null as unknown as number,
        shares: 0,
      }),
      bet('null-fills', 'ordinary', {
        amount: 0,
        shares: 0,
        fills: null as unknown as Bet['fills'],
      }),
    ])
    const expected = await legacyProfit(['member'])
    await updateLeague(SEASON, client)
    expect(writtenProfits()).toEqual(expected)
    // 'marker' is a zero-amount redemption whose only fill is against the AMM
    // (matchedBetId null): nothing in getProfitMetrics or excludeSelfTrades can
    // read it, so it is not fetched. The creator-first-hour test above covers
    // the zero-amount row with a matched fill that must stay.
    expect(returnedBetIds.flat().sort()).toEqual(['nullable', 'ordinary'])
  })

  it('scores 501 contracts in three bounded chunks without duplicate rows', async () => {
    await seedMembers(['member', 'idle'])
    const contracts = Array.from({ length: 501 }, (_, i) => binary(`market-${i}`))
    await seedContracts(contracts)
    await seedBets(contracts.map((contract) => bet(contract.id, contract.id)))
    const expected = await legacyProfit(['member', 'idle'])
    expect(expected).toEqual({ member: 1002, idle: 0 })
    await updateLeague(SEASON, client)
    expect(writtenProfits()).toEqual(expected)
    expect(chunkRequests.map((ids) => ids.length)).toEqual([250, 250, 1])
    expect(new Set(chunkRequests.flat()).size).toBe(501)
    expect(new Set(returnedBetIds.flat()).size).toBe(501)
    expect(returnedBetIds.map((ids) => ids.length)).toEqual([250, 250, 1])
  })

  it.each([{ members: [] }, { members: ['idle'] }])(
    'handles no season bets for $members',
    async ({ members }) => {
      await seedMembers(members)
      await updateLeague(SEASON, client)
      expect(writtenProfits()).toEqual(Object.fromEntries(members.map((id) => [id, 0])))
      expect(chunkRequests).toEqual([])
    }
  )

  it('discards a score if its season has closed by publication', async () => {
    await seedMembers(['member'])
    const contract = binary('before-cutoff')
    await seedContracts([contract])
    await seedBets([bet('pre-cutoff', contract.id)])
    t.sqlite.exec(`update leagues_season_end_times set end_time = 1 where season = ${SEASON}`)
    await updateLeague(SEASON, client)
    expect(t.query('select mana_earned from leagues')).toEqual([{ mana_earned: 0 }])
    expect(t.query('select standings_published_at from leagues_season_end_times')).toEqual([
      { standings_published_at: null },
    ])
  })

  it('does not write partial standings when a later chunk fails', async () => {
    await seedMembers(['member'])
    const contracts = Array.from({ length: 251 }, (_, i) => binary(`market-${i}`))
    await seedContracts(contracts)
    await seedBets(contracts.map((contract) => bet(contract.id, contract.id)))
    failOnChunk = 2
    await expect(updateLeague(SEASON, client)).rejects.toThrow('Later chunk unavailable')
    expect(chunkRequests.map((ids) => ids.length)).toEqual([250, 1])
    expect(returnedBetIds[0]).toHaveLength(250)
    expect(bonusQueries).toBe(0)
    expect(bulkUpdate).not.toHaveBeenCalled()
  })
})
