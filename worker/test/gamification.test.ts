import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import { getApproximateSeasonDates } from 'common/leagues'
import { creatorOf, DAY_MS, HOUR_MS, seedBet, seedMarket } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, seed, type Member } from './helpers'

// The gamification domain through the Worker: leagues and their seasons,
// league activity, the sharing quest, achievements, and the daily
// Predictle. The steps share one database and run in order.

const now = Date.now()
const one = async <T = any>(sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<T>()) as T

beforeAll(captureLogs)

describe('gamification', () => {
  let alice: Member
  let bob: Member
  let carol: Member
  const season1End = now - 10 * DAY_MS
  const season2End = now + 20 * DAY_MS

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice', { startingMana: 1000 })
    bob = await member('bob', { startingMana: 1000 })
    carol = await member('carol')
    await seed('leagues_season_end_times', [
      { season: 1, end_time: season1End, status: 'complete' },
      { season: 2, end_time: season2End, status: 'active' },
    ])
    await seed('leagues', [
      {
        user_id: alice.id,
        season: 2,
        division: 5,
        cohort: 'alpha',
        mana_earned: 50,
      },
      {
        user_id: bob.id,
        season: 2,
        division: 5,
        cohort: 'alpha',
        mana_earned: 10,
      },
      {
        user_id: alice.id,
        season: 1,
        division: 6,
        cohort: 'omega',
        mana_earned: 80,
      },
    ])
  })

  describe('leagues', () => {
    it('lists league rows by User, season or cohort', async () => {
      const mine = await json(await apiCall(bob, 'leagues', { userId: alice.id }))
      expect(mine.map((l: { season: number }) => l.season).sort()).toEqual([1, 2])
      const cohort = await json(await apiCall(bob, 'leagues', { season: 2, cohort: 'alpha' }))
      expect(cohort).toHaveLength(2)
      await json(await apiCall(bob, 'leagues', {}), 400)
    })

    it("ranks a season's league rows within each cohort", async () => {
      const standings = await json(await apiCall(carol, 'league-standings', { season: 2 }))
      expect(standings.map((l: { user_id: string; rank: number }) => [l.user_id, l.rank])).toEqual([
        [alice.id, 1],
        [bob.id, 2],
      ])
      const bobs = await json(
        await apiCall(carol, 'league-standings', { season: 2, userId: bob.id })
      )
      expect(bobs).toEqual([
        expect.objectContaining({
          user_id: bob.id,
          cohort: 'alpha',
          division: 5,
          mana_earned: 10,
          rank: 2,
        }),
      ])
      expect(
        await json(
          await apiCall(carol, 'league-standings', {
            season: 1,
            userId: bob.id,
          })
        )
      ).toEqual([])
    })

    it('tells when a season starts and ends', async () => {
      expect(await json(await apiCall(bob, 'get-season-info', { season: 2 }))).toEqual({
        season: 2,
        // The Club's seasons are numbered from its first.
        firstSeason: 1,
        startTime: season1End,
        endTime: null, // a secret while the season runs
        status: 'active',
        standingsPublishedAt: null,
      })
      expect((await json(await apiCall(bob, 'get-season-info', {}))).season).toBe(2)
      expect(await json(await apiCall(bob, 'get-season-info', { season: 1 }))).toEqual({
        season: 1,
        firstSeason: 1,
        startTime: getApproximateSeasonDates(1).start.getTime(),
        endTime: season1End,
        status: 'complete',
        standingsPublishedAt: null,
      })
      await json(await apiCall(bob, 'get-season-info', { season: 9 }), 404)
    })

    it("shows a cohort's trades and comments this season", async () => {
      await seedMarket(creatorOf(carol, 'Carol'), 'mkt', {
        data: { createdTime: now - 5 * DAY_MS },
      })
      const bet = await seedBet(alice, 'mkt', { createdTime: now - HOUR_MS })
      await seedBet(alice, 'mkt', { createdTime: season1End - HOUR_MS })
      await seed('contract_comments', {
        contract_id: 'mkt',
        comment_id: 'c1',
        data: {
          id: 'c1',
          contractId: 'mkt',
          userId: bob.id,
          createdTime: now - HOUR_MS,
          commentType: 'contract',
          content: { type: 'doc', content: [] },
          visibility: 'public',
        },
      })
      const activity = await json(
        await apiCall(bob, 'league-activity', { season: 2, cohort: 'alpha' })
      )
      expect(activity.contracts.map((c: { id: string }) => c.id)).toEqual(['mkt'])
      expect(activity.bets.map((b: { id: string }) => b.id)).toEqual([bet.id])
      expect(activity.comments.map((c: { id: string }) => c.id)).toEqual(['c1'])
    })
  })

  describe('quests', () => {
    it('pays the sharing quest once a day', async () => {
      const rewards = () =>
        one<{ n: number }>(
          `select count(*) as n from txns where to_id = ? and category = 'QUEST_REWARD'`,
          bob.id
        ).then((r) => r.n)
      expect(await json(await apiCall(bob, 'completequest', { questType: 'SHARES' }))).toEqual({
        count: 0,
      })
      await seed('user_contract_interactions', {
        user_id: bob.id,
        contract_id: 'mkt',
        name: 'page share',
        created_time: now,
      })
      await json(await apiCall(bob, 'completequest', { questType: 'SHARES' }))
      expect(await rewards()).toBe(1)
      await json(await apiCall(bob, 'completequest', { questType: 'SHARES' }))
      expect(await rewards()).toBe(1)
    })
  })

  describe('achievements', () => {
    it("counts a User's trades, Markets, comments and seasons", async () => {
      const mine = await json(await apiCall(bob, 'get-user-achievements', { userId: alice.id }))
      expect(mine).toMatchObject({
        userId: alice.id,
        totalTradesCount: 2,
        seasonsDiamondOrHigher: 2,
        seasonsMasters: 1,
        largestLeagueSeasonEarnings: 80,
        totalMarketsCreated: 0,
        accountAgeYears: 0,
      })
      expect(mine.ranks.trades).toEqual({ rank: 1, percentile: null })

      const carols = await json(await apiCall(bob, 'get-user-achievements', { userId: carol.id }))
      expect(carols).toMatchObject({
        totalTradesCount: 0,
        totalMarketsCreated: 1,
      })
      expect(carols.ranks.trades.rank).toBeNull()
      const bobs = await json(await apiCall(bob, 'get-user-achievements', { userId: bob.id }))
      expect(bobs.numberOfComments).toBe(1)
    })
  })

  describe('Predictle', () => {
    let puzzleNumber: number

    it('returns an empty day when there are too few eligible or distinct markets', async () => {
      const empty = async () => {
        const response = await apiCall(bob, 'get-predictle-markets', {})
        expect(response.status).toBe(200)
        expect(await json(response)).toMatchObject({
          markets: [],
          correctOrder: {},
          puzzleNumber: 0,
        })
      }
      await empty()
      for (let i = 0; i < 5; i++)
        await seedMarket(creatorOf(carol, 'Carol'), `similar-${i}`, {
          initialProb: 50,
          closeTime: now + 30 * DAY_MS,
          data: { createdTime: now - 2 * DAY_MS, uniqueBettorCount: 25, prob: 0.5 } as never,
        })
      await empty()
      expect(await one('SELECT COUNT(*) AS count FROM predictle_daily')).toEqual({ count: 0 })
    })

    it("picks the day's Markets once, spread out in probability", async () => {
      const byCarol = creatorOf(carol, 'Carol')
      for (const [i, prob] of [0.1, 0.3, 0.5, 0.7, 0.9, 0.52].entries())
        await seedMarket(byCarol, `p${i}`, {
          initialProb: prob * 100,
          closeTime: now + 30 * DAY_MS,
          data: {
            createdTime: now - 2 * DAY_MS,
            uniqueBettorCount: 25,
            prob,
          } as never,
        })
      const puzzle = await json(await apiCall(bob, 'get-predictle-markets', {}))
      puzzleNumber = puzzle.puzzleNumber
      expect(puzzleNumber).toBe(1)
      expect(puzzle.markets).toHaveLength(5)
      // At least 5 points apart: p5 (0.52) is too close to p2 (0.5).
      const ids = puzzle.markets.map((m: { id: string }) => m.id)
      expect(ids).not.toContain(ids.includes('p2') ? 'p5' : 'p2')
      expect(await json(await apiCall(carol, 'get-predictle-markets', {}))).toEqual(puzzle)
    })

    it("keeps each player's game and ranks them", async () => {
      const game = (won: boolean, tries: number) => ({
        orderedMarketIds: ['p0', 'p1'],
        attempts: [
          {
            marketId: 'p0',
            feedback: Array(tries).fill(won ? 'correct' : 'incorrect'),
          },
        ],
      })
      const save = (who: Member, won: boolean, tries: number) =>
        apiCall(who, 'save-predictle-result', {
          puzzleNumber,
          won,
          gameState: game(won, tries),
        }).then((r) => json(r))
      await save(bob, true, 2)
      await save(alice, true, 4)
      await save(carol, false, 3)
      await save(bob, true, 2) // saving again replaces it

      expect(await json(await apiCall(bob, 'get-predictle-result', { puzzleNumber }))).toEqual({
        hasResult: true,
        result: { won: true, gameState: game(true, 2) },
      })
      expect(await json(await apiCall(bob, 'get-predictle-result', { puzzleNumber: 99 }))).toEqual({
        hasResult: false,
      })

      // bob beat alice (more tries) and carol (lost).
      expect(
        await json(
          await apiCall(bob, 'get-predictle-percentile', {
            puzzleNumber,
            attempts: 2,
          })
        )
      ).toEqual({ percentile: 67, totalUsers: 3 })
    })
  })
})
