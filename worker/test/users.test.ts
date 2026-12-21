import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import {
  apiCall,
  captureLogs,
  codesFor,
  json,
  member,
  operatorMember,
  requestCode,
  seed,
  settle,
  type Member,
} from './helpers'

// The users domain through the Worker: profiles, settings, blocks, follows,
// portfolios, txns and leaderboards, against fixtures written to D1. The
// steps share one database and run in order.

const DAY_MS = 24 * 60 * 60 * 1000
const now = Date.now()

const one = async <T = any>(sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<T>()) as T

beforeAll(captureLogs)

describe('users', () => {
  let admin: Member
  let alice: Member
  let bob: Member
  let moddy: Member

  beforeAll(async () => {
    admin = await operatorMember()
    alice = await member('alice', { startingMana: 1000 })
    bob = await member('bob')
    moddy = await member('moddy', { role: 'mod' })
  })

  describe('profiles', () => {
    it('says in Server-Timing where an API request spent its time', async () => {
      const response = await apiCall(alice, 'me')
      await json(response)
      const timings = (response.headers.get('server-timing') ?? '')
        .split(',')
        .map((entry) => entry.trim().split(';')[0])
      expect(timings).toEqual(expect.arrayContaining(['session', 'member', 'handler', 'total']))
      // Without a session, the request ends at the session lookup.
      const signedOut = await apiCall(null, 'me')
      expect(signedOut.status).toBe(401)
      expect(signedOut.headers.get('server-timing')).toMatch(
        /^session;dur=[\d.]+, total;dur=[\d.]+$/
      )
    })

    it("has only a User's mana, with no real-money balances", async () => {
      const me = await json(await apiCall(alice, 'me'))
      expect(me).toMatchObject({ balance: expect.any(Number) })
      for (const key of ['cashBalance', 'spiceBalance', 'totalCashDeposits'])
        expect(me).not.toHaveProperty(key)
    })

    it('omits legacy currency fields from full user responses', async () => {
      const original = await one<{
        data: string
        balance: number
        total_deposits: number
      }>('select data, balance, total_deposits from users where id = ?', alice.id)
      const updateData = (data: string) =>
        env.DB.prepare('update users set data = ? where id = ?').bind(data, alice.id).run()
      await updateData(
        JSON.stringify({
          ...JSON.parse(original.data),
          bio: 'A profile from an older instance',
          cashBalance: 0,
          spiceBalance: 12,
          totalCashDeposits: 3,
          balance: 9999,
          totalDeposits: 9999,
        })
      )

      try {
        const me = await json(await apiCall(alice, 'me'))
        const byId = await json(await apiCall(bob, 'user/by-id/:id', { id: alice.id }))
        for (const user of [me, byId]) {
          expect(user).toMatchObject({
            id: alice.id,
            bio: 'A profile from an older instance',
            balance: original.balance,
            totalDeposits: original.total_deposits,
          })
          for (const key of ['cashBalance', 'spiceBalance', 'totalCashDeposits'])
            expect(user).not.toHaveProperty(key)
        }
      } finally {
        await updateData(original.data)
      }
    })

    it('finds a User by id or username, in full or lite', async () => {
      const byId = await json(await apiCall(bob, 'user/by-id/:id', { id: alice.id }))
      expect(byId).toMatchObject({
        id: alice.id,
        username: 'alice',
        balance: 1000,
      })
      const byName = await json(await apiCall(bob, 'user/:username', { username: 'alice' }))
      expect(byName.id).toBe(alice.id)

      const lite = await json(await apiCall(bob, 'user/:username/lite', { username: 'alice' }))
      expect(lite).toEqual({
        id: alice.id,
        name: expect.any(String),
        username: 'alice',
        avatarUrl: expect.any(String),
        isBot: false,
      })
      expect(await json(await apiCall(bob, 'user/by-id/:id/lite', { id: alice.id }))).toEqual(lite)

      await json(await apiCall(bob, 'user/:username', { username: 'nobody' }), 404)
    })

    it('lists Users, newest first, and pages with `before`', async () => {
      const users = await json<{ id: string }[]>(await apiCall(bob, 'users'))
      expect(users.map((u) => u.id)).toEqual([moddy.id, bob.id, alice.id, admin.id])
      const older = await json<{ id: string }[]>(
        await apiCall(bob, 'users', { before: bob.id, limit: 1 })
      )
      expect(older.map((u) => u.id)).toEqual([alice.id])
    })

    it('looks up several Users, or one, by id', async () => {
      const users = await json(await apiCall(bob, 'users/by-id', { ids: [alice.id, bob.id] }))
      expect(users.map((u: { id: string }) => u.id).sort()).toEqual([alice.id, bob.id].sort())
      // The client sends a one-element array as `ids[]=…`.
      expect(await json(await apiCall(bob, 'users/by-id', { ids: [alice.id] }))).toHaveLength(1)
      expect(await json(await apiCall(bob, 'users/by-id/balance', { ids: [alice.id] }))).toEqual([
        { id: alice.id, balance: 1000 },
      ])
    })

    it('only accepts username changes and updates existing attributions atomically', async () => {
      await seed('contracts', {
        id: 'alices-market',
        data: {
          id: 'alices-market',
          slug: 'alices-market',
          question: 'Will it rain?',
          creatorId: alice.id,
          creatorName: 'alice',
          creatorUsername: 'alice',
          outcomeType: 'BINARY',
          mechanism: 'cpmm-1',
          visibility: 'public',
          createdTime: now - DAY_MS,
          token: 'MANA',
        },
      })
      await seed('contract_comments', {
        contract_id: 'alices-market',
        comment_id: 'c1',
        data: {
          id: 'c1',
          userId: alice.id,
          userName: 'alice',
          createdTime: now - DAY_MS,
        },
      })

      await seed('chart_annotations', {
        id: 1,
        contract_id: 'alices-market',
        event_time: now,
        creator_id: alice.id,
        creator_name: 'Former name',
        creator_username: 'alice',
        creator_avatar_url: '',
      })
      await seed('contract_edits', {
        id: 1,
        contract_id: 'alices-market',
        editor_id: bob.id,
        data: {
          creatorId: alice.id,
          creatorName: 'Former name',
          creatorUsername: 'alice',
          question: 'Will it rain tomorrow?',
        },
      })
      const search = (term: string) => apiCall(bob, 'search-users', { term }).then((r) => json(r))
      expect(await search('Former')).toEqual([])
      expect(await search('ali')).toEqual([
        expect.objectContaining({ name: 'alice', username: 'alice' }),
      ])

      const updated = await json(
        await apiCall(alice, 'me/update', {
          name: 'Ignored name',
          username: 'alice_new',
          bio: 'Hi',
        })
      )
      expect(updated).toMatchObject({
        name: 'alice_new',
        username: 'alice_new',
        bio: 'Hi',
      })
      await json(await apiCall(alice, 'me/update', { username: 'BOB', bio: 'Rejected' }), 403)
      expect(await json(await apiCall(bob, 'user/by-id/:id', { id: alice.id }))).toMatchObject({
        name: 'alice_new',
        username: 'alice_new',
        bio: 'Hi',
      })

      const market = await one<{ data: string }>(
        `select data from contracts where id = 'alices-market'`
      )
      expect(JSON.parse(market.data)).toMatchObject({
        creatorName: 'alice_new',
        creatorUsername: 'alice_new',
        question: 'Will it rain?',
      })
      const comment = await one<{ data: string }>(
        `select data from contract_comments where comment_id = 'c1'`
      )
      expect(JSON.parse(comment.data)).toMatchObject({
        userName: 'alice_new',
        userUsername: 'alice_new',
      })
      expect(await one(`select * from chart_annotations where id = 1`)).toMatchObject({
        creator_name: 'alice_new',
        creator_username: 'alice_new',
      })
      const { edits } = await json(await apiCall(bob, 'market/:id/edits', { id: 'alices-market' }))
      expect(edits[0].data).toMatchObject({
        creatorName: 'alice_new',
        creatorUsername: 'alice_new',
        question: 'Will it rain tomorrow?',
      })
    })

    it('orders birthdays saved at once by their revision', async () => {
      const save = async (birthday: string) => json(await apiCall(alice, 'me/update', { birthday }))
      expect(await save('03-05')).toMatchObject({ birthday: '03-05', birthdayRevision: 1 })
      const answers = await Promise.all(['04-05', '06-10', '07-11'].map(save))
      const me = await json(await apiCall(alice, 'me'))
      expect(me.birthdayRevision).toBe(4)
      // Of the answers, the highest revision has the birthday that stuck.
      const newest = answers.reduce((a, b) => (b.birthdayRevision > a.birthdayRevision ? b : a))
      expect(newest).toMatchObject({ birthday: me.birthday, birthdayRevision: 4 })
      // Other edits leave the revision alone, and a caller can't set it.
      await json(await apiCall(alice, 'me/update', { bio: 'Hello', birthdayRevision: 99 }))
      expect(await json(await apiCall(alice, 'me'))).toMatchObject({
        bio: 'Hello',
        birthday: me.birthday,
        birthdayRevision: 4,
      })
      expect(await save('')).toMatchObject({ birthday: '', birthdayRevision: 5 })
    })

    it("refuses a username that's taken, or a page's path", async () => {
      await json(await apiCall(alice, 'me/update', { username: 'bob' }), 403)
      for (const username of ['admin', 'Onboarding', 'linkaccount', 'MEDIA'])
        await json(await apiCall(alice, 'me/update', { username }), 403)
    })
  })

  describe('private data', () => {
    it('shows Users their own private data, and Admins anyone’s', async () => {
      const mine = await json(await apiCall(alice, 'me/private'))
      expect(mine.id).toBe(alice.id)

      await json(await apiCall(alice, 'get-user-private-data', { userId: bob.id }), 403)
      const bobs = await json(await apiCall(admin, 'get-user-private-data', { userId: bob.id }))
      expect(bobs.id).toBe(bob.id)
    })

    it('updates private settings', async () => {
      await json(
        await apiCall(alice, 'me/private/update', {
          email: 'alice.new@example.test',
        })
      )
      expect((await json(await apiCall(alice, 'me/private'))).email).toBe('alice.new@example.test')
    })
  })

  describe('blocks and follows', () => {
    it('blocks and unblocks a User, on both sides', async () => {
      await json(await apiCall(alice, 'user/by-id/:id/block', { id: bob.id }))
      expect((await json(await apiCall(alice, 'me/private'))).blockedUserIds).toEqual([bob.id])
      expect((await json(await apiCall(bob, 'me/private'))).blockedByUserIds).toEqual([alice.id])

      await json(await apiCall(alice, 'user/by-id/:id/unblock', { id: bob.id }))
      expect((await json(await apiCall(alice, 'me/private'))).blockedUserIds).toEqual([])
      expect((await json(await apiCall(bob, 'me/private'))).blockedByUserIds).toEqual([])
    })

    it("doesn't block Mods or oneself", async () => {
      await json(await apiCall(alice, 'user/by-id/:id/block', { id: moddy.id }), 400)
      await json(await apiCall(alice, 'user/by-id/:id/block', { id: alice.id }), 400)
    })

    it('follows and unfollows a User', async () => {
      const follows = () =>
        one<{ n: number }>(
          `select count(*) as n from user_follows where user_id = ? and follow_id = ?`,
          alice.id,
          bob.id
        )
      await json(await apiCall(alice, 'follow-user', { userId: bob.id, follow: true }))
      // Following twice is fine.
      await json(await apiCall(alice, 'follow-user', { userId: bob.id, follow: true }))
      expect((await follows()).n).toBe(1)
      await json(await apiCall(alice, 'follow-user', { userId: bob.id, follow: false }))
      expect((await follows()).n).toBe(0)
    })
  })

  describe('bot status', () => {
    it('lets a User mark themselves a bot, and only a Mod undo it', async () => {
      await json(
        await apiCall(alice, 'set-bot-status', {
          userId: alice.id,
          isBot: true,
        })
      )
      expect((await json(await apiCall(bob, 'user/by-id/:id/lite', { id: alice.id }))).isBot).toBe(
        true
      )
      await json(
        await apiCall(alice, 'set-bot-status', {
          userId: alice.id,
          isBot: false,
        }),
        403
      )
      await json(
        await apiCall(moddy, 'set-bot-status', {
          userId: alice.id,
          isBot: false,
        })
      )
      expect((await json(await apiCall(bob, 'user/by-id/:id/lite', { id: alice.id }))).isBot).toBe(
        false
      )
    })
  })

  describe('portfolios', () => {
    beforeAll(async () => {
      await seed('user_portfolio_history', [
        {
          user_id: alice.id,
          ts: now - 60 * DAY_MS,
          balance: 900,
          investment_value: 0,
          total_deposits: 1000,
          loan_total: 0,
        },
        {
          user_id: alice.id,
          ts: now - 2 * DAY_MS,
          balance: 950,
          investment_value: 0,
          total_deposits: 1000,
          loan_total: 0,
        },
        {
          user_id: alice.id,
          ts: now - 2 * DAY_MS + 1000,
          balance: 960,
          investment_value: 0,
          total_deposits: 1000,
          loan_total: 0,
        },
        {
          user_id: alice.id,
          ts: now - 60_000,
          balance: 1000,
          investment_value: 0,
          total_deposits: 1000,
          loan_total: 0,
        },
      ])
    })

    it("shows a User's live portfolio", async () => {
      const portfolio = await json(await apiCall(bob, 'get-user-portfolio', { userId: alice.id }))
      expect(portfolio).toMatchObject({
        userId: alice.id,
        balance: 1000,
        totalDeposits: 1000,
        investmentValue: 0,
      })
      // Only mana exists: the old real-money balances are gone.
      for (const key of ['cashBalance', 'spiceBalance', 'totalCashDeposits', 'cashInvestmentValue'])
        expect(portfolio).not.toHaveProperty(key)
    })

    it('shows portfolio history for a period, or all of it', async () => {
      const weekly = await json<{ timestamp: number; balance: number; profit: number }[]>(
        await apiCall(bob, 'get-user-portfolio-history', {
          userId: alice.id,
          period: 'weekly',
        })
      )
      // The week's three points, after the one that stood when it began,
      // placed at its start.
      expect(weekly).toHaveLength(4)
      // Each point carries its Betting profit, worked out from the snapshot.
      expect(weekly[0]).toMatchObject({ balance: 900, profit: -100 })
      expect(weekly.at(-1)).toMatchObject({ balance: 1000, profit: 0 })
      expect(weekly[0].timestamp).toBeGreaterThan(now - 8 * DAY_MS)
      expect(weekly[0].timestamp).toBeLessThan(now - 2 * DAY_MS)
      const allTime = await json<{ timestamp: number }[]>(
        await apiCall(bob, 'get-user-portfolio-history', {
          userId: alice.id,
          period: 'allTime',
        })
      )
      expect(allTime).toHaveLength(4)
      expect(allTime.map((p) => p.timestamp)).toEqual(
        [...allTime.map((p) => p.timestamp)].sort((a, b) => a - b)
      )
    })

    it('shows the last day a User viewed a market', async () => {
      expect(
        await json(await apiCall(bob, 'get-user-last-active-time', { userId: bob.id }))
      ).toEqual({ lastActiveTime: null })
      const viewed = now - 3 * DAY_MS
      await seed('user_contract_views', {
        user_id: alice.id,
        contract_id: 'alices-market',
        page_views: 1,
        card_views: 1,
        last_page_view_ts: viewed,
        last_card_view_ts: viewed - DAY_MS,
      })
      expect(
        await json(await apiCall(bob, 'get-user-last-active-time', { userId: alice.id }))
      ).toEqual({ lastActiveTime: viewed - (viewed % DAY_MS) })
    })

    it('shows calibration from resolved binary markets', async () => {
      await seed('contracts', {
        id: 'resolved',
        data: {
          id: 'resolved',
          slug: 'resolved',
          question: 'Did it?',
          creatorId: bob.id,
          outcomeType: 'BINARY',
          mechanism: 'cpmm-1',
          visibility: 'public',
          createdTime: now - 10 * DAY_MS,
          resolution: 'YES',
          resolutionTime: now - DAY_MS,
          token: 'MANA',
        },
      })
      await seed('contract_bets', {
        contract_id: 'resolved',
        created_time: now - 5 * DAY_MS,
        data: {
          userId: alice.id,
          contractId: 'resolved',
          amount: 10,
          shares: 20,
          outcome: 'YES',
          probBefore: 0.5,
          probAfter: 0.52,
          createdTime: now - 5 * DAY_MS,
        },
      })
      const calibration = await json(
        await apiCall(bob, 'get-user-calibration', { userId: alice.id })
      )
      expect(calibration.calibration).toMatchObject({
        yesPoints: [{ x: 0.5, y: 1 }],
        noPoints: [],
        totalBets: 1,
        markets: 1,
      })
      // A YES bet toward 52% on a market that resolved YES: (0.52 − 1)².
      expect(calibration.calibration.brierScore).toBeCloseTo(0.2304)
      // Betting profit now, and since the snapshot a year ago (none: all of it).
      const { bettingProfit, balance, investmentValue, totalDeposits } = await json(
        await apiCall(bob, 'get-user-portfolio', { userId: alice.id })
      )
      // The chart ends at the live figures the total comes from.
      expect(calibration.performanceStats).toEqual({
        totalProfit: bettingProfit,
        profit365: bettingProfit,
        live: { timestamp: expect.any(Number), balance, investmentValue, totalDeposits },
      })
      await json(await apiCall(bob, 'get-user-calibration', { userId: 'nobody' }), 404)
    })

    it("shows a profile's header figures, the same for every viewer", async () => {
      const stats = async (who: Member) =>
        json(await apiCall(bob, 'get-profile-stats', { userId: who.id }))
      const alices = await stats(alice)
      // Betting profit and its rank are the live ones the leaderboard uses.
      const portfolio = await json(await apiCall(bob, 'get-user-portfolio', { userId: alice.id }))
      const ranks = await json(await apiCall(bob, 'get-user-ranks', { userId: alice.id }))
      expect(alices).toMatchObject({
        bettingProfit: portfolio.bettingProfit,
        profitRank: ranks.profitRank,
        rankedCount: ranks.rankedCount,
        // The one resolved Yes/No market she bet on.
        calibrationMarkets: 1,
      })
      expect(await json(await apiCall(alice, 'get-profile-stats', { userId: alice.id }))).toEqual(
        alices
      )

      // Listed markets count; unlisted and deleted ones don't.
      const before = (await stats(bob)).marketsCreated
      const market = (id: string, extra: object) => ({
        id,
        data: {
          id,
          slug: id,
          question: 'Will it count?',
          creatorId: bob.id,
          outcomeType: 'BINARY',
          mechanism: 'cpmm-1',
          visibility: 'public',
          createdTime: now - DAY_MS,
          token: 'MANA',
          ...extra,
        },
      })
      await seed('contracts', [
        market('counted', {}),
        market('unlisted', { visibility: 'unlisted' }),
        market('deleted', { deleted: true }),
      ])
      expect((await stats(bob)).marketsCreated).toBe(before + 1)

      // Another bet on the same market is still one market.
      await seed('contract_bets', {
        contract_id: 'resolved',
        created_time: now - 4 * DAY_MS,
        data: {
          userId: alice.id,
          contractId: 'resolved',
          amount: 5,
          shares: 8,
          outcome: 'NO',
          probBefore: 0.52,
          probAfter: 0.5,
          createdTime: now - 4 * DAY_MS,
        },
      })
      expect((await stats(alice)).calibrationMarkets).toBe(1)
    })
  })

  describe('txns', () => {
    beforeAll(async () => {
      await seed('txns', [
        {
          id: 'gram',
          created_time: now - 2 * DAY_MS,
          from_id: alice.id,
          from_type: 'USER',
          to_id: bob.id,
          to_type: 'USER',
          amount: 25,
          category: 'MANA_PAYMENT',
          data: { description: 'thanks', data: { message: 'thanks' } },
        },
        {
          id: 'reward',
          created_time: now - DAY_MS,
          from_id: 'BANK',
          from_type: 'BANK',
          to_id: bob.id,
          to_type: 'USER',
          amount: 5,
          category: 'QUEST_REWARD',
          data: { data: { questType: 'SHARES' } },
        },
      ])
    })

    it('lists txns, newest first, with filters', async () => {
      const toBob = await json<{ id: string; category: string }[]>(
        await apiCall(bob, 'txns', { toId: bob.id })
      )
      // Bob's starting mana came last.
      expect(toBob.map((t) => t.id).slice(1)).toEqual(['reward', 'gram'])
      const notRewards = await json<{ id: string; category: string }[]>(
        await apiCall(bob, 'txns', {
          toId: bob.id,
          ignoreCategories: ['QUEST_REWARD'],
        })
      )
      expect(notRewards.map((t) => t.id)).toEqual(
        toBob.filter((t) => t.id !== 'reward').map((t) => t.id)
      )
      // Txns move mana only, so no other token is accepted.
      await json(await apiCall(bob, 'txns', { token: 'CASH' }), 400)
    })

    it('lists managrams', async () => {
      const grams = await json<{ id: string; amount: number }[]>(
        await apiCall(bob, 'managrams', { toId: bob.id })
      )
      expect(grams).toMatchObject([{ id: 'gram', amount: 25 }])
    })

    it("lists a User's balance changes, naming others by username", async () => {
      const { changes, balance } = await json<{
        changes: { key: string; user?: unknown }[]
        balance: number
      }>(await apiCall(bob, 'get-balance-changes', { userId: bob.id }))
      expect(changes.length).toBeGreaterThan(0)
      // The first page's running balances count back from the Balance now.
      expect(balance).toBe(
        (await one<{ balance: number }>('select balance from users where id = ?', bob.id)).balance
      )
      // Alice, the sender, by her current username alone.
      const { username } = await one<{ username: string }>(
        'select username from users where id = ?',
        alice.id
      )
      expect(changes.find((change) => change.key === 'gram')?.user).toEqual({
        username,
      })
    })
  })

  describe('leaderboards', () => {
    beforeAll(async () => {
      // Profit and loss rank Betting profit, live: balance and open
      // positions, minus the mana received other than from bets. A stale
      // snapshot says otherwise, and is ignored.
      for (const [userId, profit] of [
        [alice.id, 50],
        [bob.id, -20],
      ] as const) {
        await env.DB.prepare(`update users set balance = total_deposits + ? where id = ?`)
          .bind(profit, userId)
          .run()
        await env.DB.prepare(
          `insert into user_portfolio_history_latest
             (user_id, ts, balance, investment_value, total_deposits, last_calculated)
           values (?, ?, ?, 0, 0, ?)
           on conflict (user_id) do update set balance = excluded.balance`
        )
          .bind(userId, now, -profit * 10, now)
          .run()
      }
      await seed('user_contract_metrics', [
        {
          user_id: alice.id,
          contract_id: 'resolved',
          answer_id: null,
          profit: 10,
          data: { totalAmountInvested: 10, totalAmountSold: 2 },
        },
      ])
    })

    it('ranks by Betting profit and loss, live', async () => {
      const profit = await json<{ userId: string; score: number }[]>(
        await apiCall(bob, 'leaderboard', { kind: 'profit' })
      )
      expect(profit[0]).toEqual({ userId: alice.id, score: 50 })
      expect(profit.at(-1)).toEqual({ userId: bob.id, score: -20 })
      const loss = await json(await apiCall(bob, 'leaderboard', { kind: 'loss' }))
      expect(loss[0]).toEqual({ userId: bob.id, score: -20 })
      // Total gain counts from the mana a Member started with.
      const gain = await json<{ userId: string; score: number }[]>(
        await apiCall(bob, 'leaderboard', { kind: 'total-gain' })
      )
      expect(gain.find((e) => e.userId === alice.id)?.score).toBe(
        (await one<{ balance: number }>('select balance from users where id = ?', alice.id))
          .balance - 1000
      )
      // A Member's own portfolio agrees with the leaderboard.
      expect(
        await json(await apiCall(bob, 'get-user-portfolio', { userId: alice.id }))
      ).toMatchObject({ bettingProfit: 50, netWorth: expect.any(Number) })
    })

    it('ranks creators by traders and Users by volume', async () => {
      await env.DB.prepare(
        `update contracts set data = json_set(data, '$.uniqueBettorCount', 3) where id = 'resolved'`
      ).run()
      // Alice's market has no traders yet.
      expect(await json(await apiCall(bob, 'leaderboard', { kind: 'creator' }))).toEqual([
        { userId: bob.id, score: 3 },
        { userId: alice.id, score: null },
      ])
      expect(await json(await apiCall(bob, 'leaderboard', { kind: 'volume' }))).toEqual([
        { userId: alice.id, score: 12 },
      ])
    })

    it("ranks every Member on the Club's Leaderboard, live", async () => {
      type Board = {
        since: number | null
        entries: {
          userId: string
          score: number
          rank: number
          hasBets: boolean
          rankChange: number | null
        }[]
      }
      const board = await json<Board>(await apiCall(bob, 'club-leaderboard', {}))
      expect(board.since).toBeNull()
      const byId = Object.fromEntries(board.entries.map((e) => [e.userId, e]))
      // Everyone, best first: Members who never bet show at 0.
      expect(board.entries[0]).toMatchObject({ userId: alice.id, score: 50, rank: 1 })
      expect(board.entries.at(-1)).toMatchObject({ userId: bob.id, score: -20 })
      expect(byId[moddy.id]).toMatchObject({ score: 0, rank: 2, hasBets: false })
      expect(byId[admin.id]).toMatchObject({ score: 0, rank: 2 })
      expect(byId[alice.id].hasBets).toBe(true)
      // Nobody was a Member a week ago.
      expect(board.entries.every((e) => e.rankChange === null)).toBe(true)

      const gain = await json<Board>(await apiCall(bob, 'club-leaderboard', { kind: 'total-gain' }))
      expect(gain.entries.find((e) => e.userId === alice.id)?.score).toBe(
        (await one<{ balance: number }>('select balance from users where id = ?', alice.id))
          .balance - 1000
      )
    })

    it('says how far each Member moved this week, from snapshots', async () => {
      // Alice and Bob joined long ago. Alice had bet before her snapshot of
      // 60 days ago, which showed −Ṁ100; Bob hadn't bet a week ago, so the
      // ledger puts him at Ṁ0 then, ahead of her.
      await env.DB.prepare(`update users set created_time = ? where id in (?, ?)`)
        .bind(now - 90 * DAY_MS, alice.id, bob.id)
        .run()
      await env.DB.prepare(
        `update contract_bets
           set created_time = ?, data = json_set(data, '$.createdTime', ?)
         where user_id = ? and created_time = ?`
      )
        .bind(now - 70 * DAY_MS, now - 70 * DAY_MS, alice.id, now - 5 * DAY_MS)
        .run()
      const board = await json<{ entries: { userId: string; rankChange: number | null }[] }>(
        await apiCall(bob, 'club-leaderboard', {})
      )
      const moved = Object.fromEntries(board.entries.map((e) => [e.userId, e.rankChange]))
      expect(moved).toEqual({ [alice.id]: 1, [bob.id]: -3, [admin.id]: null, [moddy.id]: null })
    })

    it('ranks this month in the Member’s timezone, and within a topic', async () => {
      const month = await json<{ since: number }>(
        await apiCall(bob, 'club-leaderboard', { period: 'month', timeZone: 'UTC' })
      )
      const today = new Date(now)
      expect(month.since).toBe(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
      await json(await apiCall(bob, 'club-leaderboard', { timeZone: 'Mars/Olympus' }), 400)

      await seed('groups', {
        id: 'g-past',
        slug: 'past',
        name: 'Past',
        privacy_status: 'public',
        creator_id: bob.id,
      })
      await seed('group_contracts', { group_id: 'g-past', contract_id: 'resolved' })
      const topic = await json<{ entries: { userId: string; score: number; hasBets: boolean }[] }>(
        await apiCall(bob, 'club-leaderboard', { topicId: 'g-past' })
      )
      expect(topic.entries[0]).toMatchObject({ userId: alice.id, score: 10, hasBets: true })
      // Only Members who bet on the topic's markets are ranked in it.
      expect(topic.entries.find((e) => e.userId === bob.id)).toBeUndefined()
      // A topic ranks all time only, by Betting profit only.
      await json(
        await apiCall(bob, 'club-leaderboard', { topicId: 'g-past', period: 'month' }),
        400
      )
      await json(
        await apiCall(bob, 'club-leaderboard', { topicId: 'g-past', kind: 'total-gain' }),
        400
      )

      // A request names its month, so a cached board can't outlive it.
      const named = await json<{ since: number }>(
        await apiCall(bob, 'club-leaderboard', {
          period: 'month',
          month: '2026-02',
          timeZone: 'UTC',
        })
      )
      expect(named.since).toBe(Date.UTC(2026, 1, 1))
      const next = new Date(now)
      const future = `${next.getUTCFullYear() + 1}-01`
      await json(
        await apiCall(bob, 'club-leaderboard', { period: 'month', month: future, timeZone: 'UTC' }),
        400
      )
      await json(await apiCall(bob, 'club-leaderboard', { month: '2026-02' }), 400)
    })

    it('has only a mana leaderboard', async () => {
      await json(await apiCall(bob, 'leaderboard', { kind: 'profit', token: 'CASH' }), 400)
      expect(
        await json(await apiCall(bob, 'leaderboard', { kind: 'volume', token: 'MANA' }))
      ).toEqual([{ userId: alice.id, score: 12 }])
    })
  })

  describe('leaving', () => {
    it('asks for the username before deactivating', async () => {
      await json(await apiCall(bob, 'me/delete', { username: 'alice' }), 400)
    })

    it('deactivates the User, signing them out everywhere', async () => {
      await json(await apiCall(bob, 'me/delete', { username: 'bob' }))
      const row = await one<{ deactivated_time: number | null }>(
        `select deactivated_time from users where id = ?`,
        bob.id
      )
      expect(row.deactivated_time).toEqual(expect.any(Number))
      expect(
        (
          await one<{ n: number }>(
            `select count(*) as n from auth_session where user_id = ?`,
            bob.id
          )
        ).n
      ).toBe(0)
      await json(await apiCall(bob, 'me'), 401)

      // No sign-in code goes out to a deactivated User.
      const { before } = await requestCode('bob@example.test')
      await settle()
      expect(codesFor('bob@example.test')).toHaveLength(before)

      // Their profile stays.
      expect((await json(await apiCall(alice, 'user/by-id/:id', { id: bob.id }))).username).toBe(
        'bob'
      )
    })
  })
})
