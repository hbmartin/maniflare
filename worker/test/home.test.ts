import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { MarketCardPage } from 'common/api/market-card'
import type { MarketRowDetails } from 'common/api/market-row'
import type { ClubBadges } from 'common/club-badges'
import type { HomeSummary, NeedsYou } from 'common/home'
import { instanceTimezone } from 'common/instance-timezone'
import { getQuestWeekStart } from 'common/quest'
import { startOfDayMs } from 'common/streak-snapshot'
import type { User } from 'common/user'
import { calendarDay } from 'common/util/dates'
import type { Welcome } from 'common/welcome'
import { monthDay } from 'api/club-badges'
import { forgetClubStandings } from 'shared/club-standings'
import { creatorOf, DAY_MS, HOUR_MS, seedBet, seedMarket, seedMetric } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, seed, type Member } from './helpers'

// Home through the Worker: Needs you, Your line with the Get started
// checklist, and what each row of the list shows. The steps share one
// database and run in order.

const now = Date.now()

beforeAll(captureLogs)

describe('home', () => {
  let alice: Member
  let bob: Member
  let carol: Member
  let dan: Member
  let creator: User

  beforeAll(async () => {
    await operatorMember()
    alice = await member('homealice', { startingMana: 1000 })
    bob = await member('homebob', { startingMana: 1000 })
    carol = await member('homecarol', { startingMana: 1000 })
    dan = await member('homedan', { startingMana: 1000 })
    creator = creatorOf(alice, 'Alice Liddell')
    const market = (id: string, props?: Parameters<typeof seedMarket>[2]) =>
      seedMarket(creator, id, props)

    await market('waiting', { closeTime: now - DAY_MS })
    await market('closed-poll', {
      outcomeType: 'POLL',
      answers: ['Yes', 'No'],
      voterVisibility: 'everyone',
      pollType: 'single',
      closeTime: now - DAY_MS,
    })
    await market('soon', { closeTime: now + 2 * DAY_MS })
    await market('later', { closeTime: now + 14 * DAY_MS })
    await market('settled', {
      closeTime: now - 2 * DAY_MS,
      data: { resolution: 'YES', resolutionTime: now - DAY_MS, isResolved: true },
    })

    await seedBet(bob, 'soon')
    await seedMetric(bob, 'soon', { lastBetTime: now - HOUR_MS })
    await seedMetric(alice, 'soon', {
      hasYesShares: false,
      hasNoShares: true,
      totalShares: { NO: 80 },
      lastBetTime: now - 2 * HOUR_MS,
    })
    await seedMetric(bob, 'later')
    await seedMetric(bob, 'settled', { payout: 150, profit: 50 })
    await seedMetric(alice, 'settled', { payout: 110, profit: 10 })
    await seed('contract_comments', [
      {
        contract_id: 'soon',
        comment_id: 'c1',
        data: { id: 'c1', userId: alice.id, createdTime: now },
      },
      {
        contract_id: 'soon',
        comment_id: 'c2',
        data: { id: 'c2', userId: alice.id, createdTime: now, hidden: true },
      },
    ])
    await seed('user_contract_views', {
      user_id: bob.id,
      contract_id: 'later',
      page_views: 1,
      last_page_view_ts: now - HOUR_MS,
    })
  })

  it('lists what needs the Member: markets to resolve and positions closing soon', async () => {
    const mine = await json<NeedsYou>(await apiCall(alice, 'home-needs-you'))
    // A closed poll has no one to resolve it.
    expect(mine.toResolve.map((m) => m.id)).toEqual(['waiting'])
    expect(mine.toResolve[0]).toMatchObject({
      slug: 'waiting',
      creatorUsername: 'homealice',
      waiting: 0,
    })
    // Alice holds NO on the market closing soon, but no YES position elsewhere.
    expect(mine.closingSoon.map((m) => m.id)).toEqual(['soon'])

    const bobs = await json<NeedsYou>(await apiCall(bob, 'home-needs-you'))
    expect(bobs.toResolve).toEqual([])
    // Not the market closing in two weeks.
    expect(bobs.closingSoon.map((m) => m.id)).toEqual(['soon'])
    // 150 YES shares at a 50% chance are worth 75, for 100 spent.
    expect(bobs.closingSoon[0].position).toEqual({ value: 75, profit: -25, outcome: 'YES' })
  })

  it('reads a page of rows with their bettors, comments, views and the caller’s position', async () => {
    const ids = ['soon', 'later', 'settled', 'waiting']
    const { rows, heldIds, details } = await json<{
      rows: { id: string }[]
      heldIds: string[]
      details: MarketRowDetails[]
    }>(await apiCall(bob, 'market-row-snapshots', { ids }))
    expect(rows.map((r) => r.id).sort()).toEqual([...ids].sort())
    expect(heldIds.sort()).toEqual(['later', 'settled', 'soon'])
    const byId = Object.fromEntries(details.map((d) => [d.id, d]))

    // The latest bettor first, ringed in the side they hold.
    expect(byId.soon.bettors).toEqual([
      { id: bob.id, name: 'homebob', side: 'YES' },
      { id: alice.id, name: 'homealice', side: 'NO' },
    ])
    expect(byId.soon.comments).toBe(1)
    expect(byId.soon.seen).toBe(false)
    expect(byId.later.seen).toBe(true)
    expect(byId.soon.position).toEqual({ value: 75, profit: -25, outcome: 'YES' })
    expect(byId.waiting).toMatchObject({ comments: 0, bettors: [] })
    expect(byId.waiting.position).toBeUndefined()
    // Resolved: the caller's result as resolution left it, what they put in
    // (for Called it), and the biggest winner.
    expect(byId.settled.position).toEqual({
      value: 150,
      profit: 50,
      invested: 100,
      outcome: 'YES',
    })
    expect(byId.settled.winner).toEqual({ id: bob.id, name: 'homebob', profit: 50 })

    // A creator has seen their own markets.
    const alices = await json<{ details: MarketRowDetails[] }>(
      await apiCall(alice, 'market-row-snapshots', { ids })
    )
    expect(alices.details.every((d) => d.seen)).toBe(true)
  })

  it('hydrates eligible cards in request order with only the caller’s Position', async () => {
    await seedMarket(creator, 'card-unlisted', { visibility: 'unlisted' })
    await seedMarket(creator, 'card-deleted', { data: { deleted: true } })
    const params = {
      mode: 'ids',
      ids: ['settled', 'card-unlisted', 'soon', 'soon', 'card-deleted'],
    }
    const read = async (who: Member) =>
      json<MarketCardPage>(await apiCall(who, 'market-cards', params))
    const result = await read(bob)
    expect(result.cards.map((c) => c.market.id)).toEqual(['settled', 'soon'])
    expect(result.missingIds).toEqual(['card-unlisted', 'card-deleted'])
    expect(result.cards[0]).toMatchObject({
      market: { creatorId: alice.id, value: { kind: 'label', text: 'YES' } },
      details: { winner: { profit: 50 }, position: { value: 150 } },
      holding: true,
    })
    expect(result.cards[1].details.position?.outcome).toBe('YES')
    const own = await read(alice)
    expect(own.missingIds).toEqual(['card-deleted'])
    expect(own.cards[2].details.position?.outcome).toBe('NO')
    expect((await apiCall(null, 'market-cards', params)).status).toBe(401)
    expect(
      (await apiCall(bob, 'market-cards', { mode: 'ids', ids: Array(41).fill('soon') })).status
    ).toBe(400)
  })

  it('counts as waiting the Members who still hold shares', async () => {
    // Carol still holds shares in the market Alice must resolve; Dan sold his.
    await seedMetric(carol, 'waiting')
    await seedMetric(dan, 'waiting', { hasShares: false, hasYesShares: false, totalShares: {} })
    const mine = await json<NeedsYou>(await apiCall(alice, 'home-needs-you'))
    expect(mine.toResolve.map((m) => [m.id, m.waiting])).toEqual([['waiting', 1]])
  })

  it('sums up the Member’s day and week, streak and first steps', async () => {
    const timeZone = 'UTC'
    const dayStart = startOfDayMs(new Date(), timeZone)
    const weekStart = getQuestWeekStart(new Date(), timeZone)
    await seed('user_portfolio_history', [
      {
        user_id: bob.id,
        ts: weekStart - HOUR_MS,
        balance: 900,
        investment_value: 0,
        total_deposits: 1000,
        loan_total: 0,
      },
      {
        user_id: bob.id,
        ts: dayStart - 60_000,
        balance: 1000,
        investment_value: 0,
        total_deposits: 1000,
        loan_total: 0,
      },
    ])
    await env.DB.prepare(
      `update users set data = json_set(data, '$.currentBettingStreak', 3, '$.lastBetTime', ?)
      where id = ?`
    )
      .bind(now, bob.id)
      .run()

    const summary = await json<HomeSummary>(await apiCall(bob, 'home-summary', { timeZone }))
    expect(summary.netWorth).toBeGreaterThan(0)
    // This week started from a Betting profit of −100 (when it began before today).
    expect(Math.round(summary.thisWeek - summary.today)).toBe(
      weekStart < dayStart - 60_000 ? 100 : 0
    )
    expect(summary.streak).toBe(3)
    expect(summary.streakToday).toBe(true)
    // Only Admins invite under the default policy.
    expect(summary.checklist).toEqual({ bet: true, comment: false, create: false, invite: null })

    const alices = await json<HomeSummary>(await apiCall(alice, 'home-summary', { timeZone }))
    expect(alices.streak).toBe(0)
    expect(alices.checklist).toMatchObject({ bet: false, comment: true, create: true })
  })

  it('offers the invite step when the policy lets Members invite', async () => {
    const operator = await operatorMember()
    await json(await apiCall(operator, 'admin-update-invitation-settings', { policy: 'users' }))
    const summary = await json<HomeSummary>(
      await apiCall(bob, 'home-summary', { timeZone: 'Not/AZone' })
    )
    expect(summary.checklist.invite).toBe(false)
  })

  it('leaves out the steps an active ban blocks', async () => {
    const ban = (type: string, endTime: number | null) =>
      env.DB.prepare(`insert into user_bans (user_id, ban_type, end_time) values (?, ?, ?)`)
        .bind(bob.id, type, endTime)
        .run()
    // An expired ban blocks nothing.
    await ban('trading', now - HOUR_MS)
    const before = await json<HomeSummary>(await apiCall(bob, 'home-summary', { timeZone: 'UTC' }))
    expect(before.checklist).toEqual({ bet: true, comment: false, create: false, invite: false })

    await ban('posting', null)
    await ban('marketControl', now + DAY_MS)
    try {
      const summary = await json<HomeSummary>(
        await apiCall(bob, 'home-summary', { timeZone: 'UTC' })
      )
      // Posting blocks Comment and Invite; market control blocks Create.
      expect(summary.checklist).toEqual({ bet: true, comment: null, create: null, invite: null })
      await ban('trading', null)
      const trading = await json<HomeSummary>(
        await apiCall(bob, 'home-summary', { timeZone: 'UTC' })
      )
      expect(trading.checklist.bet).toBeNull()
    } finally {
      await env.DB.prepare('delete from user_bans where user_id = ?').bind(bob.id).run()
    }
  })

  it('ranks the week from its start, so history doesn’t win the crown', async () => {
    const weekStart = getQuestWeekStart(new Date(), instanceTimezone())
    // A Member who bet long before the week and is far ahead for all time,
    // with no snapshot from the week's start: the Leaderboard leaves them
    // unranked, and so do the badges.
    const veteran = await member('homeveteran', { startingMana: 1000 })
    await seedBet(veteran, 'later', { createdTime: weekStart - 30 * DAY_MS })
    await env.DB.prepare('update users set created_time = ?, balance = 500000 where id = ?')
      .bind(weekStart - 40 * DAY_MS, veteran.id)
      .run()
    forgetClubStandings()
    const badges = await json<ClubBadges>(await apiCall(alice, 'club-badges', {}))
    expect(badges.crown?.id).not.toBe(veteran.id)
    expect(badges.spoon?.id).not.toBe(veteran.id)
  })

  it('crowns the week’s top earner and names today’s birthdays', async () => {
    const today = monthDay(new Date(), instanceTimezone())
    await json(await apiCall(carol, 'me/update', { birthday: today }))
    await json(await apiCall(dan, 'me/update', { birthday: today === '01-01' ? '01-02' : '01-01' }))
    await json(await apiCall(dan, 'me/update', { birthday: 'tomorrow' }), 400)
    const badges = await json<ClubBadges>(await apiCall(alice, 'club-badges', {}))
    expect(badges.birthdays).toEqual([{ id: carol.id, username: carol.username }])
    // The day it counted, for the page to tell when the badges are a day old.
    // The day it counted ends within a day, and the next one begins then.
    const zone = instanceTimezone()
    expect(badges.dayEndsIn).toBeGreaterThan(0)
    expect(badges.dayEndsIn).toBeLessThanOrEqual(25 * 3_600_000)
    expect(calendarDay(Date.now() + badges.dayEndsIn, zone)).not.toBe(calendarDay(Date.now(), zone))
    if (badges.crown) expect(badges.crown.profit).toBeGreaterThan(0)
    if (badges.spoon) expect(badges.spoon.profit).toBeLessThan(0)
    expect(badges.crown?.id).not.toBe(badges.spoon?.id ?? '')
  })

  it('names the Members here now: none, with no socket open', async () => {
    expect(await json(await apiCall(alice, 'club-presence', {}))).toEqual({ userIds: [] })
  })
})

describe('welcome', () => {
  let newcomer: Member

  beforeAll(async () => {
    newcomer = await member('welcomenew', { startingMana: 750 })
    const host = creatorOf(await operatorMember(), 'Operator')
    // Bettors who aren't Members: a bet only counts its bettor.
    const bettor = (n: number) => ({ id: `welcome-bettor-${n}`, username: '', cookie: '' })
    const betOn = async (id: string, bettors: number, ago = HOUR_MS) => {
      for (let n = 0; n < bettors; n++) await seedBet(bettor(n), id, { createdTime: now - ago - n })
    }

    await seedMarket(host, 'welcome-busy')
    await betOn('welcome-busy', 3)
    // More bettors once, but none this week.
    await seedMarket(host, 'welcome-quiet', { data: { uniqueBettorCount: 40 } })
    await betOn('welcome-quiet', 5, 10 * DAY_MS)
    // Busier, but not an open yes-or-no Market anyone can find.
    await seedMarket(host, 'welcome-choice', {
      outcomeType: 'MULTIPLE_CHOICE',
      answers: ['Red', 'Blue'],
      addAnswersMode: 'DISABLED',
      shouldAnswersSumToOne: true,
    })
    await betOn('welcome-choice', 5)
    await seedMarket(host, 'welcome-closing', { closeTime: now + 5 * 60_000 })
    await betOn('welcome-closing', 5)
    await seedMarket(host, 'welcome-unlisted', { visibility: 'unlisted' })
    await betOn('welcome-unlisted', 5)
  })

  it('gives the Invitation’s starting mana and the busiest open yes-or-no market', async () => {
    const welcome = await json<Welcome>(await apiCall(newcomer, 'welcome'))
    expect(welcome).toEqual({
      startingMana: 750,
      market: {
        id: 'welcome-busy',
        slug: 'welcome-busy',
        creatorUsername: 'operator',
        question: 'Will welcome-busy happen?',
        prob: 0.5,
        traders: 0,
      },
    })
  })

  it('is shown until the Member finishes or skips it', async () => {
    expect((await json<User>(await apiCall(newcomer, 'me'))).shouldShowWelcome).toBe(true)
    await json(await apiCall(newcomer, 'me/update', { shouldShowWelcome: false }))
    expect((await json<User>(await apiCall(newcomer, 'me'))).shouldShowWelcome).toBe(false)
  })
})
