import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { CPMMMultiContract } from 'common/contract'
import { ratingFromReviewerAverages } from 'common/review'
import { creatorOf, DAY_MS, HOUR_MS, seedBet, seedMarket, seedMetric } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, seed, type Member } from './helpers'

// The reads that replace the web client's direct database queries, one
// domain at a time. The steps share one database.

beforeAll(captureLogs)

const get = async <T = any>(
  who: Member,
  name: Parameters<typeof apiCall>[1],
  props: Record<string, unknown> = {},
  status = 200
) => json<T>(await apiCall(who, name, props), status)

describe('client reads', () => {
  let alice: Member // creates the markets
  let bob: Member
  let carol: Member

  beforeAll(async () => {
    alice = await member('reader_alice')
    bob = await member('reader_bob')
    carol = await member('reader_carol')
    await seedMarket(creatorOf(alice, 'Alice'), 'reads-bin')
  })

  describe('positions', () => {
    beforeAll(async () => {
      await seedMetric(bob, 'reads-bin', { profit: 20 })
      await seedMetric(carol, 'reads-bin', {
        profit: -10,
        hasYesShares: false,
        hasNoShares: true,
        totalShares: { NO: 80 },
      })
      // Sold out, but still in profit.
      await seedMetric(alice, 'reads-bin', {
        profit: 5,
        hasShares: false,
        hasYesShares: false,
        totalShares: {},
      })
    })

    it('counts holders, and traders in profit and at a loss', async () => {
      expect(await get(alice, 'market/:id/position-counts', { id: 'reads-bin' })).toEqual({
        total: 2,
        yes: 1,
        no: 1,
        profit: 2,
        loss: 1,
        answers: {},
      })
      expect(
        await get(alice, 'market/:id/profit-rank', {
          id: 'reads-bin',
          profit: 10,
        })
      ).toEqual({ rank: 2 })
    })

    it('pages positions, and finds several Users at once', async () => {
      const page = await get(alice, 'market/:id/positions', {
        id: 'reads-bin',
        top: 1,
        bottom: 1,
        offset: 1,
      })
      expect(page.map((m: { userId: string }) => m.userId)).toEqual([alice.id])
      const some = await get(alice, 'market/:id/positions', {
        id: 'reads-bin',
        userIds: [bob.id, carol.id],
      })
      expect(some.map((m: { userId: string }) => m.userId).sort()).toEqual(
        [bob.id, carol.id].sort()
      )
      expect(
        await get(alice, 'get-held-market-ids', {
          userId: bob.id,
          contractIds: ['reads-bin', 'nowhere'],
        })
      ).toEqual(['reads-bin'])
      expect(
        await get(alice, 'get-held-market-ids', {
          userId: alice.id,
          contractIds: ['reads-bin'],
        })
      ).toEqual([])
    })

    it('counts each holder once across multiple-choice answers', async () => {
      const multi = (await seedMarket(creatorOf(alice, 'Alice'), 'reads-multi', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Blue', 'Green'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: true,
      })) as CPMMMultiContract
      const [red, blue] = multi.answers
      await seedMetric(bob, multi.id, { answerId: red.id })
      await seedMetric(bob, multi.id, { answerId: blue.id })
      await seedMetric(carol, multi.id, { answerId: blue.id })
      await seedMetric(alice, multi.id, {
        answerId: red.id,
        hasShares: false,
        hasYesShares: false,
        totalShares: {},
      })

      const counts = await get(alice, 'market/:id/position-counts', {
        id: multi.id,
      })
      expect(counts.total).toBe(2)
      expect(counts.answers).toEqual({
        [red.id]: { total: 1, yes: 1, no: 0 },
        [blue.id]: { total: 2, yes: 2, no: 0 },
      })
      expect(
        await get(alice, 'market/:id/positions', {
          id: multi.id,
          userId: bob.id,
          summaryOnly: true,
        })
      ).toEqual([])
      expect(
        await get(alice, 'market/:id/positions', {
          id: multi.id,
          userId: bob.id,
          summaryOnly: false,
        })
      ).toHaveLength(2)
    })

    it('ranks the two sides of a versus market', async () => {
      const versus = (await seedMarket(creatorOf(alice, 'Alice'), 'reads-vs', {
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Blue'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: true,
      })) as CPMMMultiContract
      const [main, other] = versus.answers
      await seedMetric(bob, 'reads-vs', {
        answerId: main.id,
        totalShares: { YES: 100 },
      })
      await seedMetric(carol, 'reads-vs', {
        answerId: other.id,
        totalShares: { YES: 50 },
      })
      expect(
        await get(alice, 'market/:id/versus-positions', {
          id: 'reads-vs',
          mainAnswerId: main.id,
          otherAnswerId: other.id,
        })
      ).toEqual({ yes: [bob.id], no: [carol.id] })
      const counts = await get(alice, 'market/:id/position-counts', {
        id: 'reads-vs',
      })
      expect(counts.answers).toEqual({
        [main.id]: { total: 1, yes: 1, no: 0 },
        [other.id]: { total: 1, yes: 1, no: 0 },
      })
    })
  })

  describe('market details', () => {
    it('lists liquidity, chart annotations and edits', async () => {
      await seed('contract_liquidity', {
        contract_id: 'reads-bin',
        liquidity_id: 'liq1',
        data: {
          id: 'liq1',
          userId: alice.id,
          contractId: 'reads-bin',
          createdTime: Date.now(),
          amount: 100,
          isAnte: true,
        },
      })
      const liquidity = await get(alice, 'market/:id/liquidity', {
        id: 'reads-bin',
      })
      expect(liquidity).toMatchObject([{ id: 'liq1', contractId: 'reads-bin', amount: 100 }])

      const annotation = (eventTime: number, text: string) => ({
        contract_id: 'reads-bin',
        event_time: eventTime,
        text,
        creator_id: alice.id,
        creator_name: 'Alice',
        creator_username: alice.username,
        creator_avatar_url: '',
      })
      await seed('chart_annotations', [
        annotation(Date.now(), 'later'),
        annotation(Date.now() - DAY_MS, 'earlier'),
      ])
      const annotations = await get(alice, 'market/:id/chart-annotations', {
        id: 'reads-bin',
      })
      expect(annotations.map((a: { text: string }) => a.text)).toEqual(['earlier', 'later'])

      await seed('contract_edits', [
        {
          contract_id: 'reads-bin',
          editor_id: alice.id,
          data: { question: 'First?' },
          updated_keys: ['question'],
          created_time: Date.now() - HOUR_MS,
        },
        {
          contract_id: 'reads-bin',
          editor_id: alice.id,
          data: { question: 'Second?' },
          updated_keys: ['question'],
        },
      ])
      expect(
        await get(alice, 'market/:id/edits', {
          id: 'reads-bin',
          countOnly: true,
        })
      ).toEqual({ count: 2 })
      const { edits } = await get(alice, 'market/:id/edits', {
        id: 'reads-bin',
      })
      expect(edits.map((e: { data: { question: string } }) => e.data)).toEqual([
        { question: 'Second?' },
        { question: 'First?' },
      ])
      expect(edits[0].updated_keys).toEqual(['question'])
    })

    it("shows the caller's poll votes and follows", async () => {
      await seed('votes', [
        { id: 'opt2', contract_id: 'reads-bin', user_id: bob.id, rank: 2 },
        { id: 'opt1', contract_id: 'reads-bin', user_id: bob.id, rank: 1 },
      ])
      expect(await get(bob, 'get-my-poll-vote', { contractId: 'reads-bin' })).toEqual({
        optionIds: ['opt1', 'opt2'],
      })
      expect(await get(alice, 'get-my-poll-vote', { contractId: 'reads-bin' })).toEqual({
        optionIds: [],
      })
      expect(await get(alice, 'get-is-following-market', { contractId: 'reads-bin' })).toEqual({
        following: true,
      })
      expect(await get(bob, 'get-is-following-market', { contractId: 'reads-bin' })).toEqual({
        following: false,
      })
    })

    it('reads the latest platform calibration', async () => {
      expect(await get(alice, 'get-platform-calibration')).toEqual({
        calibration: null,
      })
      await seed('platform_calibration', [
        { data: { points: [1] }, created_time: Date.now() - DAY_MS },
        { data: { points: [2] } },
      ])
      expect(await get(alice, 'get-platform-calibration')).toEqual({
        calibration: { points: [2] },
      })
    })

    it('lists markets by Topic', async () => {
      const creator = creatorOf(alice, 'Alice')
      await seedMarket(creator, 'reads-sci', {
        data: { groupSlugs: ['science'] },
      })
      await seedMarket(creator, 'reads-sci-ignored', {
        data: { groupSlugs: ['science', 'ignored'] },
      })
      await seedMarket(creator, 'reads-sci-unlisted', {
        visibility: 'unlisted',
        data: { groupSlugs: ['science'] },
      })
      const ids = async (props: Record<string, unknown>) =>
        (await get(alice, 'markets-in-topics', props)).map((c: { id: string }) => c.id)
      expect(await ids({ topicSlugs: ['science'], ignoreSlugs: ['ignored'] })).toEqual([
        'reads-sci',
      ])
      expect((await ids({ topicSlugs: ['science'] })).sort()).toEqual([
        'reads-sci',
        'reads-sci-ignored',
      ])
      expect(await ids({ topicSlugs: ['science'], contractIds: ['reads-bin'] })).toEqual([])
    })
  })

  describe('comments', () => {
    beforeAll(async () => {
      const comment = (id: string, data: Record<string, unknown> = {}) => ({
        contract_id: 'reads-bin',
        comment_id: id,
        data: {
          id,
          contractId: 'reads-bin',
          userId: bob.id,
          createdTime: Date.now(),
          commentType: 'contract',
          content: { type: 'doc', content: [] },
          visibility: 'public',
          ...data,
        },
      })
      await seed('contract_comments', [
        comment('pinned', { pinned: true }),
        comment('pinned-deleted', { pinned: true, deleted: true }),
        comment('plain'),
      ])
    })

    it('reads one comment, the pinned ones, and the count', async () => {
      expect(await get(alice, 'get-comment', { commentId: 'plain' })).toMatchObject({
        id: 'plain',
        userId: bob.id,
      })
      await get(alice, 'get-comment', { commentId: 'nope' }, 404)
      const pinned = await get(alice, 'pinned-comments', {
        contractId: 'reads-bin',
      })
      expect(pinned.map((c: { id: string }) => c.id)).toEqual(['pinned'])
      expect(await get(alice, 'comment-count', { contractId: 'reads-bin' })).toEqual({ count: 3 })
    })

    it("lists a comment's edits, newest first", async () => {
      await seed('contract_comment_edits', [
        {
          contract_id: 'reads-bin',
          comment_id: 'plain',
          editor_id: bob.id,
          data: { text: 'v1' },
          created_time: Date.now() - HOUR_MS,
        },
        {
          contract_id: 'reads-bin',
          comment_id: 'plain',
          editor_id: bob.id,
          data: { text: 'v2' },
        },
      ])
      const edits = await get(alice, 'comment-edits', { commentId: 'plain' })
      expect(edits.map((e: { data: { text: string } }) => e.data.text)).toEqual(['v2', 'v1'])
    })
  })

  describe('reviews', () => {
    it("rates a creator from their markets' reviews", async () => {
      await seed('reviews', [
        {
          reviewer_id: bob.id,
          market_id: 'reads-bin',
          vendor_id: alice.id,
          rating: 5,
        },
        {
          reviewer_id: carol.id,
          market_id: 'reads-bin',
          vendor_id: alice.id,
          rating: 3,
          created_time: Date.now() - DAY_MS,
        },
      ])
      const rating = await get(alice, 'get-user-rating', { userId: alice.id })
      expect(rating.count).toBe(2)
      expect(rating.averageRating).toBe(4)
      expect(rating.rating).toBeCloseTo(ratingFromReviewerAverages([5, 3]))
      expect(await get(alice, 'get-user-rating', { userId: bob.id })).toMatchObject({
        count: 0,
        averageRating: null,
      })

      const reviews = await get(alice, 'get-user-reviews', { userId: alice.id })
      expect(reviews.map((r: { reviewer_id: string }) => r.reviewer_id)).toEqual([bob.id, carol.id])
      expect((await get(bob, 'get-my-review', { contractId: 'reads-bin' })).review).toMatchObject({
        rating: 5,
        vendor_id: alice.id,
      })
      expect(await get(alice, 'get-my-review', { contractId: 'reads-bin' })).toEqual({
        review: null,
      })
    })
  })

  describe('Topics', () => {
    it('lists Topic roles, finds Topics by slug, and unfollows', async () => {
      const { group } = await get(alice, 'creategroup', {
        name: 'Readers Club',
        memberIds: [],
        privacyStatus: 'public',
      })
      expect(await get(alice, 'get-my-group-roles')).toEqual([{ groupId: group.id, role: 'admin' }])
      await get(bob, 'follow-topic', { groupId: group.id })
      expect(await get(bob, 'get-my-group-roles', { groupId: group.id })).toEqual([
        { groupId: group.id, role: 'member' },
      ])
      await get(bob, 'follow-topic', { groupId: group.id, follow: false })
      expect(await get(bob, 'get-my-group-roles')).toEqual([])

      const found = await get(alice, 'groups-by-slugs', {
        slugs: [group.slug, 'nothing'],
      })
      expect(found.map((g: { id: string }) => g.id)).toEqual([group.id])
      // A slug with a collision suffix leads to the original Topic.
      expect(
        (
          await get(alice, 'group/:slug', {
            slug: `${group.slug}-abcdef123456`,
          })
        ).id
      ).toBe(group.id)
      await get(alice, 'group/:slug', { slug: 'no-such-topic' }, 404)
    })

    it('lists the trending Topics by importance, without the rating ones', async () => {
      const { group: low } = await get(alice, 'creategroup', {
        name: 'Quiet Corner',
        memberIds: [],
        privacyStatus: 'public',
      })
      const { group: high } = await get(alice, 'creategroup', {
        name: 'Busy Square',
        memberIds: [],
        privacyStatus: 'public',
      })
      const { group: rating } = await get(alice, 'creategroup', {
        name: 'Not Predictive',
        memberIds: [],
        privacyStatus: 'public',
      })
      const score = (id: string, importance: number, slug?: string) =>
        env.DB.prepare(
          `update groups set importance_score = ?, slug = coalesce(?, slug)
           where id = ?`
        )
          .bind(importance, slug ?? null, id)
          .run()
      await score(high.id, 0.9)
      await score(low.id, 0.1)
      await score(rating.id, 1, 'nonpredictive')
      const trending = await get(alice, 'trending-topics', { limit: 100 })
      const ids = trending.map((g: { id: string }) => g.id)
      expect(ids).not.toContain(rating.id)
      expect(ids.indexOf(high.id)).toBeLessThan(ids.indexOf(low.id))
      expect(ids.indexOf(high.id)).toBeGreaterThanOrEqual(0)
    })
  })

  describe('Users', () => {
    it('counts Users and ranks them', async () => {
      const { count } = await get(alice, 'get-user-count')
      expect(count).toBeGreaterThanOrEqual(4)

      // Ranked by Betting profit, live.
      const setProfit = (who: Member, profit: number) =>
        env.DB.prepare(`update users set balance = total_deposits + ? where id = ?`)
          .bind(profit, who.id)
          .run()
      await setProfit(bob, 50_000)
      await setProfit(carol, 100_000)
      await setProfit(alice, -100_000)
      const creatorTraders = (who: Member, allTime: number) =>
        env.DB.prepare(
          `update users set data = json_set(data, '$.creatorTraders',
             json_object('allTime', ?)) where id = ?`
        )
          .bind(allTime, who.id)
          .run()
      await creatorTraders(alice, 10)
      await creatorTraders(bob, 5)

      const ranks = (who: Member) => get(alice, 'get-user-ranks', { userId: who.id })
      expect(await ranks(bob)).toMatchObject({ profitRank: 2, totalGainRank: 2, creatorRank: 2 })
      expect(await ranks(carol)).toMatchObject({ profitRank: 1, totalGainRank: 1 })
      const last = await ranks(alice)
      expect(last).toMatchObject({ profitRank: last.rankedCount, creatorRank: 1 })
      // A bot isn't ranked.
      await env.DB.prepare(`update users set is_bot = 1 where id = ?`).bind(alice.id).run()
      expect(await ranks(alice)).toMatchObject({
        profitRank: null,
        totalGainRank: null,
        rankedCount: last.rankedCount - 1,
        creatorRank: 1,
      })
      await env.DB.prepare(`update users set is_bot = 0 where id = ?`).bind(alice.id).run()
    })

    it("counts a creator's closed markets awaiting resolution", async () => {
      const creator = creatorOf(alice, 'Alice')
      await seedMarket(creator, 'reads-closed', {
        closeTime: Date.now() - DAY_MS,
      })
      await seedMarket(creator, 'reads-resolved', {
        closeTime: Date.now() - DAY_MS,
        data: { resolution: 'YES', resolutionTime: Date.now() - HOUR_MS },
      })
      expect(await get(bob, 'get-unresolved-markets-count', { userId: alice.id })).toEqual({
        count: 1,
      })
    })

    it('lists liked markets', async () => {
      await seed('user_reactions', {
        user_id: bob.id,
        content_id: 'reads-bin',
        content_type: 'contract',
        content_owner_id: alice.id,
      })
      expect(await get(alice, 'get-liked-markets', { userId: bob.id })).toEqual({
        markets: [
          {
            id: 'reads-bin',
            question: 'Will reads-bin happen?',
            slug: 'reads-bin',
            outcomeType: 'BINARY',
          },
        ],
        count: 1,
      })
    })

    it('shows who follows whom', async () => {
      await get(bob, 'follow-user', { userId: alice.id, follow: true })
      expect(await get(carol, 'get-user-follows', { userId: alice.id })).toEqual({
        following: [],
        followers: [bob.id],
      })
      expect((await get(carol, 'get-user-follows', { userId: bob.id })).following).toEqual([
        alice.id,
      ])
      const isFollowing = (userId: string, followId: string) =>
        get(carol, 'get-is-following', { userId, followId })
      expect(await isFollowing(bob.id, alice.id)).toEqual({ following: true })
      expect(await isFollowing(alice.id, bob.id)).toEqual({ following: false })
    })
  })

  describe('quests and manalinks', () => {
    it("reads a User's quest scores", async () => {
      await seed('user_quest_metrics', {
        user_id: bob.id,
        score_id: 'shares',
        score_value: 2,
        idempotency_key: 'week-1',
      })
      expect(
        await get(alice, 'get-quest-scores', {
          userId: bob.id,
          scoreIds: ['shares', 'markets'],
        })
      ).toEqual({
        shares: { score: 2, idempotencyKey: 'week-1' },
        markets: { score: 0, idempotencyKey: null },
      })
    })

    it('reads a manalink and its claims', async () => {
      await seed('manalinks', {
        id: 'readslink',
        creator_id: alice.id,
        amount: 50,
        max_uses: 3,
        message: 'Enjoy',
      })
      await seed('txns', {
        id: 'readstxn',
        from_id: alice.id,
        from_type: 'USER',
        to_id: bob.id,
        to_type: 'USER',
        amount: 50,
        category: 'MANALINK',
        data: {},
      })
      await seed('manalink_claims', {
        manalink_id: 'readslink',
        txn_id: 'readstxn',
      })
      expect(await get(bob, 'get-manalink', { slug: 'readslink' })).toEqual({
        slug: 'readslink',
        creatorId: alice.id,
        expiresTime: null,
        maxUses: 3,
        amount: 50,
        message: 'Enjoy',
        numClaims: 1,
        claimedByMe: true,
      })
      expect((await get(alice, 'get-manalink', { slug: 'readslink' })).claimedByMe).toBe(false)
      await get(bob, 'get-manalink', { slug: 'nope' }, 404)
      const mine = await get(alice, 'get-my-manalinks')
      expect(mine.manalinks.map((m: { slug: string }) => m.slug)).toEqual(['readslink'])
      expect(mine.claims).toEqual([
        { manalinkId: 'readslink', userId: bob.id, ts: expect.any(Number) },
      ])
      expect(await get(bob, 'get-my-manalinks')).toEqual({
        manalinks: [],
        claims: [],
      })
    })
  })

  describe('unlisted markets', () => {
    // Carol's activity is all on an unlisted market.
    beforeAll(async () => {
      await seedMarket(creatorOf(alice, 'Alice'), 'reads-hidden', {
        visibility: 'unlisted',
      })
      await seed('contract_follows', {
        contract_id: 'reads-hidden',
        follow_id: carol.id,
      })
      await seed('user_reactions', {
        user_id: carol.id,
        content_id: 'reads-hidden',
        content_type: 'contract',
        content_owner_id: alice.id,
      })
      await seed('contract_comments', {
        contract_id: 'reads-hidden',
        comment_id: 'hidden-comment',
        data: {
          id: 'hidden-comment',
          contractId: 'reads-hidden',
          userId: carol.id,
          createdTime: Date.now(),
          commentType: 'contract',
          content: { type: 'doc', content: [] },
          visibility: 'unlisted',
        },
      })
      await seedBet(carol, 'reads-hidden', {
        amount: 0,
        shares: 0,
        limitProb: 0.4,
        orderAmount: 50,
        isFilled: false,
        isCancelled: false,
        fills: [],
        visibility: 'unlisted',
      } as never)
      await seed('txns', {
        id: 'hidden-subsidy',
        from_id: carol.id,
        from_type: 'USER',
        to_id: 'reads-hidden',
        to_type: 'CONTRACT',
        amount: 10,
        category: 'ADD_SUBSIDY',
        created_time: Date.now(),
        data: {},
      })
    })

    it("leaves them out of others' listings of a User's activity", async () => {
      const listings = async (who: Member) => {
        const userId = carol.id
        const watched = await get(who, 'get-watched-markets', { userId })
        const liked = await get(who, 'get-liked-markets', { userId })
        const comments = await get(who, 'comments', { userId })
        const orders = await get(who, 'get-user-limit-orders-with-contracts', {
          userId,
          count: 10,
        })
        const txns = await get(who, 'txns', { fromId: userId })
        const changes = await get(who, 'get-balance-changes', {
          userId,
          changeType: 'ADD_SUBSIDY',
        })
        const ids = (rows: { id: string }[]) => rows.map((r) => r.id)
        return {
          watched: [ids(watched.contracts), watched.totalCount],
          liked: [ids(liked.markets), liked.count],
          comments: ids(comments),
          orders: [ids(orders.contracts), orders.bets.length],
          txns: ids(txns),
          changes: changes.changes.map(
            (change: { contract?: { slug: string } }) => change.contract?.slug
          ),
        }
      }
      const all = {
        watched: [['reads-hidden'], 1],
        liked: [['reads-hidden'], 1],
        comments: ['hidden-comment'],
        orders: [['reads-hidden'], 1],
        txns: ['hidden-subsidy'],
        changes: ['reads-hidden'],
      }
      // Carol sees her own, and an Admin sees them;
      expect(await listings(carol)).toEqual(all)
      expect(await listings(await operatorMember())).toEqual(all)
      // anyone else sees none of it,
      expect(await listings(bob)).toEqual({
        watched: [[], 0],
        liked: [[], 0],
        comments: [],
        orders: [[], 0],
        txns: [],
        changes: [],
      })
      const everyTxn = await get(bob, 'txns', {})
      expect(everyTxn.map((t: { id: string }) => t.id)).not.toContain('hidden-subsidy')
      // but the market's own comments are there for anyone with its link.
      const onMarket = await get(bob, 'comments', {
        contractId: 'reads-hidden',
      })
      expect(onMarket.map((c: { id: string }) => c.id)).toEqual(['hidden-comment'])
      expect(await get(bob, 'comments', { contractSlug: 'no-such-market' })).toEqual([])
    })
  })
})
