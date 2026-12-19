import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Bet } from 'common/bet'
import type { Contract, CPMMMultiContract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import type { User } from 'common/user'
import { creatorOf, DAY_MS, HOUR_MS, seedBet, seedMarket, seedMetric } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, seed, type Member } from './helpers'

// The market-reads domain through the Worker: Markets, answers, bets,
// positions, feeds, polls, views, follows, drafts and the edits that move no
// mana, against fixtures written to D1. Markets are seeded, since creating
// one moves mana (Phase 3). The steps share one database and run in order.

const now = Date.now()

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

beforeAll(captureLogs)

describe('markets', () => {
  let alice: Member
  let bob: Member
  let moddy: Member
  let creator: User

  const market = (id: string, props?: Parameters<typeof seedMarket>[2]) =>
    seedMarket(creator, id, props)
  const bet = seedBet
  const metric = seedMetric

  let multi: CPMMMultiContract
  let poll: Contract
  const bets: Record<string, Bet> = {}

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice', { startingMana: 1000 })
    bob = await member('bob', { startingMana: 1000 })
    moddy = await member('moddy', { role: 'mod' })
    creator = creatorOf(alice, 'Alice')

    await market('bin', {
      importanceScore: 0.9,
      data: { createdTime: now - 3 * DAY_MS, uniqueBettorCountDay: 2 },
    })
    multi = (await market('multi', {
      outcomeType: 'MULTIPLE_CHOICE',
      answers: ['Red', 'Blue'],
      addAnswersMode: 'DISABLED',
      shouldAnswersSumToOne: true,
      cpmmMulti2Enabled: false,
      importanceScore: 0.5,
      data: { createdTime: now - 2 * DAY_MS },
    })) as CPMMMultiContract
    poll = await market('poll', {
      outcomeType: 'POLL',
      answers: ['Yes', 'No'],
      voterVisibility: 'everyone',
      pollType: 'single',
      importanceScore: 0.1,
      data: { createdTime: now - DAY_MS },
    })
    await market('resolved', {
      data: {
        createdTime: now - 5 * DAY_MS,
        resolution: 'CANCEL',
        resolutionTime: now - DAY_MS,
        isResolved: true,
      },
    })
    await market('hidden', {
      visibility: 'unlisted',
      data: { createdTime: now - 4 * DAY_MS },
    })

    await seed('groups', {
      id: 'g-sci',
      slug: 'science',
      name: 'Science',
      privacy_status: 'public',
      creator_id: alice.id,
    })
    await seed('group_contracts', [
      { group_id: 'g-sci', contract_id: 'bin' },
      { group_id: 'g-sci', contract_id: 'multi' },
    ])

    bets.yes = await bet(bob, 'bin', {
      createdTime: now - 2 * HOUR_MS,
      betGroupId: 'group1',
    })
    bets.no = await bet(alice, 'bin', {
      outcome: 'NO',
      amount: 50,
      shares: 80,
      probBefore: 0.6,
      probAfter: 0.55,
      createdTime: now - HOUR_MS,
    })
    bets.red = await bet(bob, 'multi', {
      answerId: multi.answers[0].id,
      createdTime: now - 30 * 60 * 1000,
    })
    // Unfilled, so it leaves the probability where the NO bet put it.
    bets.order = await bet(bob, 'bin', {
      amount: 0,
      shares: 0,
      probBefore: 0.55,
      probAfter: 0.55,
      limitProb: 0.4,
      orderAmount: 200,
      isFilled: false,
      isCancelled: false,
      fills: [],
      createdTime: now - 10 * 60 * 1000,
    } as Partial<Bet>)

    // The ante create-market records for the creator.
    await seed('contract_liquidity', {
      contract_id: 'bin',
      liquidity_id: 'ante',
      data: {
        id: 'ante',
        userId: alice.id,
        contractId: 'bin',
        createdTime: now - 3 * DAY_MS,
        isAnte: true,
        amount: 100,
      },
    })

    await metric(bob, 'bin')
    await metric(alice, 'bin', {
      hasYesShares: false,
      hasNoShares: true,
      totalShares: { NO: 80 },
      invested: 50,
      payout: 40,
      profit: -10,
      profitPercent: -20,
    })
    // A multi Market's positions are its answers'; the summary row is left
    // out of the per-market totals.
    await metric(bob, 'multi', { answerId: multi.answers[0].id, profit: 10 })
    await metric(bob, 'multi', { profit: 50 })
  }, 30_000)

  describe('a Market', () => {
    it('reads by id, slug and lite', async () => {
      const full = await json(await apiCall(bob, 'market/:id', { id: 'bin' }))
      expect(full).toMatchObject({
        id: 'bin',
        slug: 'bin',
        creatorId: alice.id,
        outcomeType: 'BINARY',
        probability: expect.any(Number),
      })
      const bySlug = await json(await apiCall(bob, 'slug/:slug', { slug: 'bin' }))
      expect(bySlug.id).toBe('bin')
      const lite = await json(await apiCall(bob, 'market/:id/lite', { id: 'bin' }))
      expect(lite.id).toBe('bin')
      expect(lite.description).toBeUndefined()

      await json(await apiCall(bob, 'market/:id', { id: 'nope' }), 404)
    })

    it('reads a Market as stored', async () => {
      const contract = await json(await apiCall(bob, 'get-contract', { contractId: 'multi' }))
      expect(contract).toMatchObject({ id: 'multi', mechanism: 'cpmm-multi-1' })
      expect(contract.answers).toHaveLength(2)
      const bySlug = await json(await apiCall(bob, 'get-contract', { slug: contract.slug }))
      expect(bySlug).toMatchObject({ id: 'multi' })
      await json(await apiCall(bob, 'get-contract', { contractId: 'nope' }), 404)
      await json(await apiCall(bob, 'get-contract', { slug: 'nope' }), 404)
    })

    it('reads probabilities, now and over time', async () => {
      const prob = await json(await apiCall(bob, 'market/:id/prob', { id: 'bin' }))
      expect(prob.prob).toBeCloseTo(0.5)
      const multiProb = await json(await apiCall(bob, 'market/:id/prob', { id: 'multi' }))
      expect(Object.keys(multiProb.answerProbs)).toHaveLength(2)

      const probs = await json(await apiCall(bob, 'market-probs', { ids: ['bin', 'multi'] }))
      expect(probs.bin.prob).toBeCloseTo(0.5)
      expect(Object.keys(probs.multi.answerProbs)).toEqual(multi.answers.map((a) => a.id))

      const step = HOUR_MS
      const start = Math.floor((now - DAY_MS) / step) * step
      const history = await json(
        await apiCall(bob, 'market-probs-history', {
          ids: ['bin'],
          start,
          step,
        })
      )
      // Each bet's prob_after, at the end of its step; the limit order isn't
      // a trade. The first point is the probability before the window's
      // first bet.
      const at = (t: number) => Math.ceil((t - start) / step)
      expect(history.times[0]).toBe(start)
      expect(history.markets.bin.prob).toEqual([
        [0, 0.5],
        [at(bets.yes.createdTime), 0.6],
        [at(bets.no.createdTime), 0.55],
      ])
    })

    it('reads answers', async () => {
      const answers = await json(
        await apiCall(bob, 'market/:contractId/answers', {
          contractId: 'multi',
        })
      )
      expect(answers.map((a: { text: string }) => a.text)).toEqual(['Red', 'Blue'])
      const answer = await json(
        await apiCall(bob, 'answer/:answerId', {
          answerId: multi.answers[1].id,
        })
      )
      expect(answer).toMatchObject({ text: 'Blue', contractId: 'multi' })
    })

    it('lists Markets, by ids, newest first, by creator and Topic', async () => {
      const byIds = await json(
        await apiCall(bob, 'markets-by-ids', { ids: ['bin', 'multi', 'nope'] })
      )
      expect(byIds.map((c: Contract) => c.id).sort()).toEqual(['bin', 'multi'])

      const listed = await json<Contract[]>(await apiCall(bob, 'markets'))
      const ids = listed.map((c) => c.id)
      expect(ids).not.toContain('hidden')
      expect(ids.indexOf('poll')).toBeLessThan(ids.indexOf('bin'))
      // Paging: the Markets created before the given one.
      const older = await json<Contract[]>(await apiCall(bob, 'markets', { before: ids[0] }))
      expect(older.map((c) => c.id)).toEqual(ids.slice(1))

      const inTopic = await json<Contract[]>(await apiCall(bob, 'markets', { groupId: 'g-sci' }))
      expect(inTopic.map((c) => c.id).sort()).toEqual(['bin', 'multi'])

      const byCreator = await json<Contract[]>(await apiCall(bob, 'markets', { userId: bob.id }))
      expect(byCreator).toEqual([])

      // My bets → Created must include the signed-in creator's unlisted
      // markets. Public listings above deliberately omit them.
      const ownMarkets = await json<Contract[]>(
        await apiCall(alice, 'search-markets-full', {
          creatorId: alice.id,
          sort: 'newest',
          filter: 'all',
          limit: 1000,
        })
      )
      expect(ownMarkets.find((market) => market.id === 'hidden')?.visibility).toBe('unlisted')
    })

    it('returns compact Market rows with the caller’s holdings', async () => {
      const ids = ['bin', 'multi', 'nope']
      const snapshots = await json(await apiCall(bob, 'market-row-snapshots', { ids }))
      expect(snapshots.heldIds.sort()).toEqual(['bin', 'multi'])
      expect(snapshots.rows.map((row: Contract) => row.id).sort()).toEqual(['bin', 'multi'])
      const market = snapshots.rows.find((row: Contract) => row.id === 'multi')
      expect(market.description).toBeUndefined()
      expect(market.answers.map((answer: { text: string }) => answer.text)).toEqual(['Red', 'Blue'])
      const otherMember = await json(await apiCall(alice, 'market-row-snapshots', { ids }))
      expect(otherMember.heldIds).toEqual(['bin'])
    })

    // Lists hold the stored copy of a market's answers, which can be older
    // than the market's revision: only reads of the answers' table say which
    // revision the answers were read at.
    it("says the revision a market's answers were read at, from their table or of the stored copy", async () => {
      // The stored copy was read at revision 1, and a stray answersRevision
      // in data counts for nothing.
      await env.DB.prepare(
        `update contracts set revision = 4,
          data = json_set(data, '$.answersCopyRevision', 1, '$.answersRevision', 3)
          where id = 'multi'`
      ).run()
      const [byIds] = await json<Contract[]>(
        await apiCall(bob, 'markets-by-ids', { ids: ['multi'] })
      )
      const { rows } = await json(await apiCall(bob, 'market-row-snapshots', { ids: ['multi'] }))
      const page = await json<Contract>(await apiCall(bob, 'get-contract', { contractId: 'multi' }))
      for (const read of [byIds, rows[0], page]) {
        expect(read).toMatchObject({ id: 'multi', revision: 4, answersRevision: 4 })
        expect(read).not.toHaveProperty('answersCopyRevision')
      }

      const listed = await json<Contract[]>(
        await apiCall(bob, 'search-markets-full', { sort: 'newest', filter: 'all', limit: 1000 })
      )
      const fromList = listed.find((market) => market.id === 'multi')
      expect(fromList).toMatchObject({ revision: 4, answersCopyRevision: 1 })
      expect(fromList).not.toHaveProperty('answersRevision')
      const [binary] = await json<Contract[]>(
        await apiCall(bob, 'markets-by-ids', { ids: ['bin'] })
      )
      expect(binary).not.toHaveProperty('answersRevision')
    })
  })

  describe('bets and positions', () => {
    it('lists bets by market, User and answer', async () => {
      const onBin = await json<Bet[]>(await apiCall(bob, 'bets', { contractId: 'bin' }))
      expect(onBin.map((b) => b.id)).toEqual([bets.order.id, bets.no.id, bets.yes.id])
      const bobs = await json<Bet[]>(await apiCall(bob, 'bets', { userId: bob.id }))
      expect(bobs.map((b) => b.id).sort()).toEqual([bets.yes.id, bets.red.id, bets.order.id].sort())
      const onAnswer = await json<Bet[]>(
        await apiCall(bob, 'bets', {
          contractId: 'multi',
          answerId: multi.answers[0].id,
        })
      )
      expect(onAnswer.map((b) => b.id)).toEqual([bets.red.id])
      const openOrders = await json<Bet[]>(
        await apiCall(bob, 'bets', { contractId: 'bin', kinds: 'open-limit' })
      )
      expect(openOrders.map((b) => b.id)).toEqual([bets.order.id])
      const several = await json<Bet[]>(
        await apiCall(bob, 'bets', { contractId: ['bin', 'multi'] })
      )
      expect(several).toHaveLength(4)

      const byName = await json<Bet[]>(
        await apiCall(bob, 'user/:username/bets', { username: 'alice' })
      )
      expect(byName.map((b) => b.id)).toEqual([bets.no.id])
    })

    // These queries are built with their values inlined, then formatted
    // again with {} (bets) or [] (txns): text in an id must stay text.
    it('reads ids that look like SQL placeholders as text', async () => {
      for (const id of ['$1', '$100', '${toString}', '$(constructor)']) {
        expect(await json<Bet[]>(await apiCall(bob, 'bets', { userId: id }))).toEqual([])
        expect(await json<unknown[]>(await apiCall(bob, 'txns', { toId: id }))).toEqual([])
      }
    })

    it('reads bet points and bettors', async () => {
      const points = await json(
        await apiCall(bob, 'bet-points', {
          contractId: 'bin',
          beforeTime: now,
          afterTime: now - DAY_MS,
        })
      )
      expect(points.length).toBeGreaterThan(0)

      const bettors = await json(
        await apiCall(bob, 'get-bettors-from-bet-ids', {
          betIds: [bets.yes.id, bets.no.id],
        })
      )
      expect(bettors[bets.yes.id]).toMatchObject({ username: 'bob' })
      expect(bettors[bets.no.id]).toMatchObject({ username: 'alice' })

      const groups = await json(await apiCall(bob, 'unique-bet-group-count', { contractId: 'bin' }))
      expect(groups).toEqual({ count: 1 })
    })

    it("lists a User's limit orders with their markets", async () => {
      const { bets: orders, contracts } = await json(
        await apiCall(bob, 'get-user-limit-orders-with-contracts', {
          userId: bob.id,
          count: 10,
        })
      )
      expect(orders.map((b: Bet) => b.id)).toEqual([bets.order.id])
      expect(contracts.map((c: Contract) => c.id)).toEqual(['bin'])
    })

    it('reads positions on a market', async () => {
      const positions = await json<ContractMetric[]>(
        await apiCall(bob, 'market/:id/positions', { id: 'bin' })
      )
      expect(positions.map((p) => p.userId).sort()).toEqual([alice.id, bob.id].sort())
      const top = await json<ContractMetric[]>(
        await apiCall(bob, 'market/:id/positions', {
          id: 'bin',
          top: 1,
          bottom: 1,
          order: 'profit',
        })
      )
      expect(top.map((p) => p.userId)).toEqual([bob.id, alice.id])
    })

    it("reads a User's positions with their markets", async () => {
      const result = await json(
        await apiCall(bob, 'get-user-contract-metrics-with-contracts', {
          userId: bob.id,
          limit: 10,
          order: 'profit',
        })
      )
      expect(result.contracts.map((c: Contract) => c.id)).toEqual(['bin', 'multi'])
      expect(Object.keys(result.metricsByContract).sort()).toEqual(['bin', 'multi'])

      const daily = await json(
        await apiCall(bob, 'get-daily-changed-metrics-and-contracts', {
          userId: bob.id,
          limit: 10,
          balance: 1000,
        })
      )
      expect(daily.balance).toBe(1000)
      // One row per market, though 'multi' has a metric per answer as well.
      expect(daily.manaMetrics.map((m: ContractMetric) => m.contractId).sort()).toEqual([
        'bin',
        'multi',
      ])
      expect(daily.contracts.map((c: Contract) => c.id).sort()).toEqual(['bin', 'multi'])
      await json(
        await apiCall(alice, 'get-daily-changed-metrics-and-contracts', {
          userId: bob.id,
          limit: 10,
          balance: 0,
        }),
        403
      )
      // Each limit used to be computed and cached on its own.
      await json(
        await apiCall(bob, 'get-daily-changed-metrics-and-contracts', {
          userId: bob.id,
          limit: 25,
          balance: 1000,
        }),
        400
      )
    })

    it('previews a liquidity withdrawal from what the providers hold', async () => {
      const preview = await json(
        await apiCall(alice, 'market/:contractId/liquidity-withdrawal-preview', {
          contractId: 'bin',
          amount: 10,
        })
      )
      // The creator's ante is all the liquidity, and a Market keeps a floor.
      expect(preview).toMatchObject({ ok: false, code: 'floor' })
      const refused = await json(
        await apiCall(bob, 'market/:contractId/liquidity-withdrawal-preview', {
          contractId: 'bin',
          amount: 10,
        })
      )
      expect(refused).toMatchObject({ ok: false, code: 'not-permitted' })
    })
  })

  describe('feeds', () => {
    it('ranks open Markets by importance', async () => {
      const feed = await json(await apiCall(bob, 'get-feed', { userId: bob.id, limit: 10 }))
      const ids = feed.contracts.map((c: Contract) => c.id)
      expect(ids.slice(0, 3)).toEqual(['bin', 'multi', 'poll'])
      expect(ids).not.toContain('resolved')
      expect(ids).not.toContain('hidden')

      const ignoring = await json(
        await apiCall(bob, 'get-feed', {
          userId: bob.id,
          ignoreContractIds: ['bin'],
        })
      )
      expect(ignoring.contracts.map((c: Contract) => c.id)).not.toContain('bin')
    })

    it("lists the Club's recent activity", async () => {
      const activity = await json(await apiCall(bob, 'get-site-activity', { minBetAmount: 10 }))
      expect(activity.bets.map((b: Bet) => b.id)).toEqual(
        expect.arrayContaining([bets.yes.id, bets.no.id, bets.red.id])
      )
      const inTopic = await json(
        await apiCall(bob, 'get-site-activity', {
          minBetAmount: 10,
          topicIds: ['g-sci'],
          types: ['bets'],
        })
      )
      expect(inTopic.bets).toHaveLength(3)
      const page = (offset: number) =>
        apiCall(bob, 'get-site-activity', {
          minBetAmount: 10,
          types: ['bets'],
          topicIds: ['g-sci'],
          limit: 2,
          offset,
        }).then((response) => json(response))
      const firstPage = await page(0)
      const lastPage = await page(2)
      expect(firstPage.hasMore).toBe(true)
      expect(lastPage.hasMore).toBe(false)
      expect([...firstPage.bets, ...lastPage.bets]).toEqual(inTopic.bets)
      await json(await apiCall(bob, 'get-site-activity', { limit: 7.5 }), 400)
      const blocked = await json(
        await apiCall(bob, 'get-site-activity', {
          minBetAmount: 10,
          blockedUserIds: [bob.id],
          types: ['bets'],
        })
      )
      expect(blocked.bets.map((b: Bet) => b.id)).toEqual([bets.no.id])
    })

    it('probes a full page of eligible activity and recognizes same-time inserts', async () => {
      const group = 'g-cursor'
      await market('cursor-market')
      await seed('groups', {
        id: group,
        slug: 'cursor-probe',
        name: 'Probe',
        privacy_status: 'public',
        creator_id: alice.id,
      })
      await seed('group_contracts', { group_id: group, contract_id: 'cursor-market' })
      await bet(bob, 'cursor-market', { createdTime: now })
      const params = {
        topicIds: [group],
        types: ['bets', 'results'] as const,
        limit: 8,
        minBetAmount: 1,
      }
      const initial = await json(
        await apiCall(bob, 'get-site-activity', {
          ...params,
          types: [...params.types],
          withActivityCursor: true,
        })
      )
      const added = []
      for (let i = 0; i < 9; i++) added.push(await bet(bob, 'cursor-market', { createdTime: now }))
      const probe = async () =>
        json(
          await apiCall(bob, 'get-site-activity', {
            ...params,
            types: [...params.types],
            activityAfter: initial.activityCursor,
          })
        )
      expect((await probe()).activityUpdate).toEqual({
        keys: added
          .slice(1)
          .reverse()
          .map((b) => `bet-${b.id}`),
        hasMore: true,
      })
      await env.DB.prepare(
        `update contracts
         set data = json_set(data, '$.resolution', 'CANCEL', '$.isResolved', json('true'), '$.resolutionTime', ?)
         where id = 'cursor-market'`
      )
        .bind(now + 1)
        .run()
      expect((await probe()).activityUpdate).toEqual({
        keys: [`result-cursor-market-${now + 1}`],
        hasMore: false,
      })
      // Keep the shared feed fixtures intact for the subsequent cases.
      await env.DB.batch([
        env.DB.prepare("delete from contract_bets where contract_id = 'cursor-market'"),
        env.DB.prepare("delete from group_contracts where group_id = 'g-cursor'"),
        env.DB.prepare("delete from contracts where id = 'cursor-market'"),
        env.DB.prepare("delete from groups where id = 'g-cursor'"),
      ])
    })

    it('lists results, newest resolution first, with the answer each chose', async () => {
      const results = await json(await apiCall(bob, 'get-site-activity', { types: ['results'] }))
      expect(results.resolvedContracts.map((c: Contract) => c.id)).toEqual(['resolved'])
      expect(results).toMatchObject({ bets: [], comments: [], newContracts: [], answerTexts: {} })

      // A multiple-choice market resolved to one answer names it.
      const resolve = (resolution: string) =>
        env.DB.prepare(
          `update contracts set data = json_set(data, '$.resolution', ?) where id = 'resolved'`
        )
          .bind(resolution)
          .run()
      await resolve(multi.answers[1].id)
      try {
        const chosen = await json(await apiCall(bob, 'get-site-activity', { types: ['results'] }))
        expect(chosen.answerTexts).toEqual({ [multi.answers[1].id]: 'Blue' })
      } finally {
        await resolve('CANCEL')
      }

      // Only Markets the Member follows: Bob follows none of them.
      const followed = await json(
        await apiCall(bob, 'get-site-activity', {
          types: ['results'],
          onlyFollowedContracts: true,
          userId: bob.id,
        })
      )
      expect(followed.resolvedContracts).toEqual([])
    })

    it('finds related and top Markets', async () => {
      const related = await json(
        await apiCall(bob, 'get-related-markets-by-group', {
          contractId: 'bin',
          limit: 10,
          offset: 0,
        })
      )
      expect(related.groupContracts.map((c: Contract) => c.id)).toEqual(['multi'])

      const top = await json(await apiCall(bob, 'get-top-markets-yesterday'))
      expect(top.topByTraders.map((t: any) => t.contract.id)).toEqual(['bin'])
    })
  })

  describe('polls', () => {
    it('records a vote and lists voters', async () => {
      const [yes] = (poll as any).options
      await json(
        await apiCall(bob, 'cast-poll-vote', {
          contractId: 'poll',
          voteId: yes.id,
        })
      )
      const voters = await json(await apiCall(alice, 'get-contract-voters', { contractId: 'poll' }))
      expect(voters).toEqual([
        expect.objectContaining({ id: bob.id, username: 'bob', isBot: false }),
      ])
      const optionVoters = await json(
        await apiCall(alice, 'get-contract-option-voters', {
          contractId: 'poll',
          optionId: yes.id,
        })
      )
      expect(optionVoters.map((u: User) => u.id)).toEqual([bob.id])
    })

    it('refuses votes once the poll has closed or resolved', async () => {
      const [yes] = (poll as any).options
      const setData = (path: string, value: unknown) =>
        env.DB.prepare(`update contracts set data = json_set(data, ?, json(?)) where id = 'poll'`)
          .bind(path, JSON.stringify(value))
          .run()
      const vote = () => apiCall(alice, 'cast-poll-vote', { contractId: 'poll', voteId: yes.id })

      await setData('$.closeTime', Date.now() - 1000)
      await json(await vote(), 403)
      await setData('$.closeTime', Date.now() + DAY_MS)
      await setData('$.isResolved', true)
      await json(await vote(), 403)
      await setData('$.isResolved', false)
      await json(await vote())
    })
  })

  describe('views and follows', () => {
    it('records views and reports seen Markets', async () => {
      await json(
        await apiCall(bob, 'record-contract-view', {
          userId: bob.id,
          contractId: 'bin',
          kind: 'page',
        })
      )
      await expect
        .poll(() =>
          one(
            `select page_views from user_contract_views
             where user_id = ? and contract_id = 'bin'`,
            bob.id
          )
        )
        .toEqual({ page_views: 1 })

      const seen = await json(
        await apiCall(bob, 'get-seen-market-ids', {
          contractIds: ['bin', 'multi'],
          since: now - DAY_MS,
        })
      )
      expect(seen).toEqual(['bin'])
      const seenCards = await json(
        await apiCall(bob, 'get-seen-market-ids', {
          contractIds: ['bin'],
          types: ['card'],
          since: now - DAY_MS,
        })
      )
      expect(seenCards).toEqual([])
    })

    it('records each request’s view on its own', async () => {
      const before = await one(`select view_count from contracts where id = 'multi'`)
      const view = (who: Member) =>
        apiCall(who, 'record-contract-view', {
          userId: who.id,
          contractId: 'multi',
          kind: 'page',
        }).then((r) => json(r))
      await Promise.all([view(alice), view(bob), view(alice)])
      const byUser = <T extends { user_id: string }>(rows: T[]) =>
        [...rows].sort((a, b) => (a.user_id < b.user_id ? -1 : 1))
      const views = async () =>
        byUser(
          await all(
            `select user_id, page_views from user_contract_views
             where contract_id = 'multi'`
          )
        )
      // Alice's second view within a minute isn't counted again.
      await expect.poll(views).toEqual(
        byUser([
          { user_id: alice.id, page_views: 1 },
          { user_id: bob.id, page_views: 1 },
        ])
      )
      await expect
        .poll(() => one(`select view_count from contracts where id = 'multi'`))
        .toEqual({ view_count: (before?.view_count ?? 0) + 2 })
    })

    it('records a share', async () => {
      await json(
        await apiCall(bob, 'record-contract-interaction', {
          contractId: 'bin',
          kind: 'page share',
        })
      )
      expect(
        await one(
          `select count(*) as n from user_contract_interactions
           where user_id = ? and name = 'page share'`,
          bob.id
        )
      ).toEqual({ n: 1 })
    })

    it('follows a Market and lists watched Markets', async () => {
      await json(
        await apiCall(bob, 'follow-contract', {
          contractId: 'multi',
          follow: true,
        })
      )
      const watched = await json(await apiCall(bob, 'get-watched-markets', { userId: bob.id }))
      expect(watched.contracts.map((c: Contract) => c.id)).toEqual(['multi'])
      expect(watched.totalCount).toBe(1)
      const searched = await json(
        await apiCall(bob, 'get-watched-markets', {
          userId: bob.id,
          term: 'nothing like it',
        })
      )
      expect(searched).toEqual({ contracts: [], totalCount: 0 })

      await json(
        await apiCall(bob, 'follow-contract', {
          contractId: 'multi',
          follow: false,
        })
      )
      expect(
        (await apiCall(bob, 'get-watched-markets', { userId: bob.id }).then((r) => json(r)))
          .totalCount
      ).toBe(0)
    })

    it('fingerprints the same visible follows as the list, including same-count changes', async () => {
      const reader = await member('follow_fingerprint')
      await env.DB.prepare(
        `insert into contract_follows (contract_id, follow_id, created_time)
         values ('multi', ?1, ?2), ('bin', ?1, ?3), ('hidden', ?1, ?3)`
      )
        .bind(reader.id, now, now - 1)
        .run()
      const read = (who: Member, term?: string) =>
        apiCall(who, 'get-watched-markets', {
          userId: reader.id,
          term,
          limit: 0,
          includeFollowFingerprint: true,
        }).then(json)
      const before = await read(reader)
      expect(before.contracts).toEqual([])
      expect(before.totalCount).toBe(3)
      expect(before.followFingerprint).toMatch(/^[a-f0-9]{64}$/)
      expect(await read(reader)).toEqual(before)
      // The list's first page carries the same fingerprint as the check, or
      // every check would start the list again.
      const firstPage = await apiCall(reader, 'get-watched-markets', {
        userId: reader.id,
        limit: 40,
        offset: 0,
        includeFollowFingerprint: true,
      }).then(json)
      expect(firstPage.contracts.map((c: { id: string }) => c.id)).toEqual([
        'multi',
        'hidden',
        'bin',
      ])
      expect(firstPage.followFingerprint).toBe(before.followFingerprint)
      // Paged: the count and fingerprint cover every follow, and only the
      // first page carries the fingerprint.
      const shortPage = await apiCall(reader, 'get-watched-markets', {
        userId: reader.id,
        limit: 2,
        offset: 0,
        includeFollowFingerprint: true,
      }).then(json)
      expect(shortPage.contracts.map((c: { id: string }) => c.id)).toEqual(['multi', 'hidden'])
      expect(shortPage.totalCount).toBe(3)
      expect(shortPage.followFingerprint).toBe(before.followFingerprint)
      const nextPage = await apiCall(reader, 'get-watched-markets', {
        userId: reader.id,
        limit: 2,
        offset: 2,
      }).then(json)
      expect(nextPage).toEqual({
        contracts: [expect.objectContaining({ id: 'bin' })],
        totalCount: 3,
      })

      const publicBefore = await read(bob)
      expect(publicBefore.totalCount).toBe(2)
      expect(publicBefore.followFingerprint).not.toBe(before.followFingerprint)
      await env.DB.prepare(
        `update contract_follows set contract_id = 'poll' where contract_id = 'bin' and follow_id = ?`
      )
        .bind(reader.id)
        .run()
      const after = await read(reader)
      expect(after.totalCount).toBe(before.totalCount)
      expect(after.followFingerprint).not.toBe(before.followFingerprint)
      expect((await read(reader, 'does not match a market')).totalCount).toBe(0)
    })
  })

  describe('drafts', () => {
    it('saves, lists and deletes a draft', async () => {
      await json(
        await apiCall(alice, 'save-market-draft', {
          data: {
            question: 'Draft?',
            outcomeType: 'BINARY',
            visibility: 'public',
            selectedGroups: [],
            savedAt: now,
          },
        })
      )
      const drafts = await json(await apiCall(alice, 'get-market-drafts'))
      expect(drafts).toHaveLength(1)
      expect(await json(await apiCall(bob, 'get-market-drafts'))).toEqual([])
      await json(await apiCall(alice, 'delete-market-draft', { id: drafts[0].id }))
      expect(await json(await apiCall(alice, 'get-market-drafts'))).toEqual([])
    })
  })

  describe('edits', () => {
    it('blocks and unblocks a Market for a User', async () => {
      await json(await apiCall(bob, 'market/:contractId/block', { contractId: 'poll' }))
      const blocked = await one(
        `select data ->> '$.blockedContractIds' as ids
         from private_users where id = ?`,
        bob.id
      )
      expect(JSON.parse(blocked.ids)).toEqual(['poll'])
      await json(
        await apiCall(bob, 'market/:contractId/unblock', {
          contractId: 'poll',
        })
      )
    })

    it("updates a Market's details, and only its creator or a Mod can", async () => {
      await json(
        await apiCall(alice, 'market/:contractId/update', {
          contractId: 'bin',
          question: 'Will bin really happen?',
        })
      )
      expect(await one(`select question from contracts where id = 'bin'`)).toEqual({
        question: 'Will bin really happen?',
      })
      await json(
        await apiCall(bob, 'market/:contractId/update', {
          contractId: 'bin',
          question: 'Hijacked',
        }),
        403
      )
    })

    it('closes a Market', async () => {
      const closeTime = now + DAY_MS
      await json(
        await apiCall(alice, 'market/:contractId/close', {
          contractId: 'bin',
          closeTime,
        })
      )
      expect(await one(`select close_time from contracts where id = 'bin'`)).toEqual({
        close_time: closeTime,
      })
    })

    it('edits an answer', async () => {
      await json(
        await apiCall(alice, 'edit-answer-cpmm', {
          contractId: 'multi',
          answerId: multi.answers[0].id,
          text: 'Crimson',
        })
      )
      expect(await one(`select text from answers where id = ?`, multi.answers[0].id)).toEqual({
        text: 'Crimson',
      })
    })

    it("doesn't edit another Market's answer through one's own", async () => {
      await seedMarket(creatorOf(bob, 'Bob'), 'bobs', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Up', 'Down'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: true,
      })
      await json(
        await apiCall(bob, 'edit-answer-cpmm', {
          contractId: 'bobs',
          answerId: multi.answers[0].id,
          text: 'Hijacked',
        }),
        404
      )
      expect(await one(`select text from answers where id = ?`, multi.answers[0].id)).toEqual({
        text: 'Crimson',
      })
    })

    it('adds and removes a chart annotation', async () => {
      await json(
        await apiCall(moddy, 'create-chart-annotation', {
          contractId: 'bin',
          eventTime: now - HOUR_MS,
          text: 'News',
        })
      )
      const [annotation] = await all(
        `select id, text from chart_annotations where contract_id = 'bin'`
      )
      expect(annotation.text).toBe('News')
      await json(
        await apiCall(bob, 'create-chart-annotation', {
          contractId: 'bin',
          eventTime: now,
          text: 'Mine',
        }),
        403
      )
      await json(await apiCall(moddy, 'delete-chart-annotation', { id: annotation.id }))
      expect(await all(`select id from chart_annotations where contract_id = 'bin'`)).toEqual([])
    })

    it('rejects a chart annotation timestamp outside the Date range', async () => {
      await json(
        await apiCall(moddy, 'create-chart-annotation', {
          contractId: 'bin',
          eventTime: Number.MAX_SAFE_INTEGER,
          text: 'Out of range',
        }),
        400
      )
      expect(await all(`select id from chart_annotations where contract_id = 'bin'`)).toEqual([])
    })

    it('links a Market to another and unlinks it', async () => {
      await json(
        await apiCall(alice, 'link-market', {
          contractId: 'multi',
          parentContractId: 'bin',
        })
      )
      const links = await json(await apiCall(bob, 'get-market-links', { contractId: 'bin' }))
      expect(links).toMatchObject({
        parent: null,
        childCount: 1,
        hiddenChildCount: 0,
        children: [expect.objectContaining({ id: 'multi', isResolved: false })],
      })
      // The parent is now a parent, so it can't become a child.
      await json(
        await apiCall(alice, 'link-market', {
          contractId: 'bin',
          parentContractId: 'poll',
        }),
        400
      )
      await json(await apiCall(alice, 'unlink-market', { contractId: 'multi' }))
      expect(
        (await json(await apiCall(bob, 'get-market-links', { contractId: 'bin' }))).childCount
      ).toBe(0)
    })

    it('deletes a cancelled Market', async () => {
      await json(await apiCall(alice, 'delete-market', { contractId: 'bin' }), 403)
      await json(await apiCall(alice, 'delete-market', { contractId: 'resolved' }))
      expect(await one(`select deleted from contracts where id = 'resolved'`)).toEqual({
        deleted: 1,
      })
    })
  })

  describe('the market page', () => {
    let carol: Member
    let dave: Member
    let pageMulti: CPMMMultiContract
    let pageVersus: CPMMMultiContract

    beforeAll(async () => {
      carol = await member('carol', { startingMana: 1000 })
      dave = await member('dave', { startingMana: 1000 })
      const resolved = (resolution: string) => ({
        createdTime: now - 4 * DAY_MS,
        resolution,
        resolutionTime: now - HOUR_MS,
        isResolved: true,
      })

      // Resolved YES. Dave bet first, but his first bet was NO; Carol's
      // first was YES, through the API.
      await market('page-yes', { data: resolved('YES') })
      await bet(dave, 'page-yes', { outcome: 'NO', probBefore: 0.4, createdTime: now - 3 * DAY_MS })
      await bet(dave, 'page-yes', { probBefore: 0.3, createdTime: now - 3 * DAY_MS + HOUR_MS })
      await bet(carol, 'page-yes', {
        probBefore: 0.35,
        createdTime: now - 2 * DAY_MS,
        isApi: true,
      } as Partial<Bet>)
      await metric(carol, 'page-yes', { profit: 60 })
      await metric(dave, 'page-yes', { profit: 30 })

      // Open: no results yet, and no API bets.
      await market('page-open', { data: { createdTime: now - 2 * DAY_MS } })
      await bet(carol, 'page-open', { createdTime: now - DAY_MS })
      await metric(carol, 'page-open', { profit: 10 })

      // Multiple choice, resolved to Blue. Dave's redemption on Blue came
      // first, but only Carol bought it.
      pageMulti = (await market('page-multi', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Blue'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: true,
        cpmmMulti2Enabled: false,
        data: { createdTime: now - 4 * DAY_MS },
      })) as CPMMMultiContract
      const [red, blue] = pageMulti.answers
      await env.DB.prepare(
        `update contracts set data = json_set(data, '$.resolution', ?, '$.resolutionTime', ?,
          '$.isResolved', json('true')) where id = 'page-multi'`
      )
        .bind(blue.id, now - HOUR_MS)
        .run()
      await bet(dave, 'page-multi', {
        answerId: blue.id,
        isRedemption: true,
        probBefore: 0.2,
        createdTime: now - 3 * DAY_MS,
      })
      await bet(dave, 'page-multi', {
        answerId: red.id,
        probBefore: 0.5,
        createdTime: now - 3 * DAY_MS + HOUR_MS,
      })
      await bet(carol, 'page-multi', {
        answerId: blue.id,
        probBefore: 0.45,
        createdTime: now - 2 * DAY_MS,
      })

      // Versus: Red against Blue, resolved to Blue. Dave backed Blue first,
      // through NO on Red, which is how the page's Blue button stores it.
      pageVersus = (await market('page-versus', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Blue'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: true,
        cpmmMulti2Enabled: false,
        data: { createdTime: now - 4 * DAY_MS },
      })) as CPMMMultiContract
      const [vRed, vBlue] = pageVersus.answers
      await env.DB.prepare(
        `update contracts set data = json_set(data, '$.resolution', ?, '$.resolutionTime', ?,
          '$.isResolved', json('true')) where id = 'page-versus'`
      )
        .bind(vBlue.id, now - HOUR_MS)
        .run()
      await bet(dave, 'page-versus', {
        answerId: vRed.id,
        outcome: 'NO',
        probBefore: 0.6,
        createdTime: now - 3 * DAY_MS,
      })
      await bet(carol, 'page-versus', {
        answerId: vBlue.id,
        probBefore: 0.45,
        createdTime: now - 2 * DAY_MS,
      })

      // A Limit order counts from when it filled, at its limit: Carol's was
      // placed first but filled after Dave bought.
      await market('page-fill', { data: resolved('YES') })
      await bet(carol, 'page-fill', {
        probBefore: 0.2,
        limitProb: 0.3,
        orderAmount: 100,
        isFilled: true,
        isCancelled: false,
        createdTime: now - 3 * DAY_MS,
        fills: [{ matchedBetId: 'x', amount: 100, shares: 150, timestamp: now - DAY_MS }],
      } as Partial<Bet>)
      await bet(dave, 'page-fill', {
        probBefore: 0.25,
        createdTime: now - 2 * DAY_MS,
        fills: [{ matchedBetId: null, amount: 100, shares: 150, timestamp: now - 2 * DAY_MS }],
      } as Partial<Bet>)
      // Filled before Dave bought, so Carol called it, at her limit.
      await market('page-fill-first', { data: resolved('YES') })
      await bet(carol, 'page-fill-first', {
        probBefore: 0.2,
        limitProb: 0.3,
        orderAmount: 100,
        isFilled: true,
        isCancelled: false,
        createdTime: now - 4 * DAY_MS,
        fills: [{ matchedBetId: 'x', amount: 100, shares: 150, timestamp: now - 3 * DAY_MS }],
      } as Partial<Bet>)
      await bet(dave, 'page-fill-first', { probBefore: 0.25, createdTime: now - 2 * DAY_MS })
      // Closed, with Blue resolved on its own: only Members holding Red are
      // still waiting, and an emptied Position waits for nothing.
      const indep = (await market('page-indep', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Blue'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: false,
        data: { createdTime: now - 4 * DAY_MS, closeTime: now - HOUR_MS },
      })) as CPMMMultiContract
      const [iRed, iBlue] = indep.answers
      await env.DB.prepare(
        `update answers set resolution = 'YES', resolution_time = ? where id = ?`
      )
        .bind(now - HOUR_MS, iBlue.id)
        .run()
      await metric(carol, 'page-indep', { answerId: iRed.id })
      await metric(dave, 'page-indep', { answerId: iBlue.id })
      await metric(dave, 'page-indep')
      await metric(bob, 'page-indep', { answerId: iRed.id, hasShares: false, totalShares: {} })
      // Older Bets carry no fills: they count from when they were placed.
      await market('page-nofills', { data: resolved('YES') })
      await bet(carol, 'page-nofills', { probBefore: 0.6, createdTime: now - 2 * DAY_MS })
      await bet(dave, 'page-nofills', { probBefore: 0.5, createdTime: now - 3 * DAY_MS })
    })

    it('names the first caller and biggest winner of a resolved Market', async () => {
      const details = await json(await apiCall(bob, 'market/:id/page-details', { id: 'page-yes' }))
      expect(details).toMatchObject({
        hasApiBets: true,
        firstCaller: {
          id: carol.id,
          username: carol.username,
          outcome: 'YES',
          prob: 0.35,
          time: now - 2 * DAY_MS,
        },
        biggestWinner: { id: carol.id, username: carol.username, profit: 60 },
      })
      expect(details.firstCaller.answerId).toBeUndefined()
    })

    it('waits for the resolution, and offers to hide API bets only when there are some', async () => {
      expect(
        await json(await apiCall(bob, 'market/:id/page-details', { id: 'page-open' }))
      ).toEqual({ hasApiBets: false, waitingHolders: 1 })
    })

    it('calls a multiple-choice Market for the first YES on its winning answer', async () => {
      const details = await json(
        await apiCall(bob, 'market/:id/page-details', { id: 'page-multi' })
      )
      expect(details.firstCaller).toMatchObject({
        id: carol.id,
        outcome: 'YES',
        answerId: pageMulti.answers[1].id,
        prob: 0.45,
      })
      expect(details.biggestWinner).toBeUndefined()
      await json(await apiCall(bob, 'market/:id/page-details', { id: 'nope' }), 404)
    })

    it('calls a versus Market for whoever backed the winner first, on either answer', async () => {
      const details = await json(
        await apiCall(bob, 'market/:id/page-details', { id: 'page-versus' })
      )
      expect(details.firstCaller).toMatchObject({
        id: dave.id,
        outcome: 'NO',
        answerId: pageVersus.answers[0].id,
        prob: 0.6,
      })
    })

    it('counts the Members still waiting: holders of an outcome not yet settled', async () => {
      const details = await json(
        await apiCall(bob, 'market/:id/page-details', { id: 'page-indep' })
      )
      expect(details.waitingHolders).toBe(1)
    })

    it('counts a Limit order from its first fill, at its limit Chance', async () => {
      const filled = await json(await apiCall(bob, 'market/:id/page-details', { id: 'page-fill' }))
      expect(filled.firstCaller).toMatchObject({
        id: dave.id,
        prob: 0.25,
        time: now - 2 * DAY_MS,
      })
      const placed = await json(
        await apiCall(bob, 'market/:id/page-details', { id: 'page-nofills' })
      )
      expect(placed.firstCaller).toMatchObject({ id: dave.id, time: now - 3 * DAY_MS })
      const first = await json(
        await apiCall(bob, 'market/:id/page-details', { id: 'page-fill-first' })
      )
      expect(first.firstCaller).toMatchObject({
        id: carol.id,
        prob: 0.3,
        time: now - 3 * DAY_MS,
      })
    })
  })
})
