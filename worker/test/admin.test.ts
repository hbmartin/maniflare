import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { UserBan } from 'common/user'
import { DAY_MS, setStoredMarketToken } from './fixtures'
import {
  apiCall,
  captureLogs,
  json,
  member,
  operatorMember,
  seed,
  signIn,
  type Member,
} from './helpers'

// The admin domain through the Worker: roles, Deactivation, mana grants,
// bans and Mod alerts, user lookup, and the trading switches. The steps
// share one database and run in order.

const one = async <T = any>(sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<T>()) as T

beforeAll(captureLogs)

describe('admin', () => {
  let operator: Member // the only Admin, until carol joins
  let alice: Member // a plain User
  let bob: Member // made a Mod
  let carol: Member // made an Admin, then steps down
  let dave: Member // deactivated, then reactivated
  let erin: Member // banned
  let frank: Member // super-banned

  const balance = (who: Member) =>
    one<{ balance: number }>(`select balance from users where id = ?`, who.id).then(
      (r) => r.balance
    )

  beforeAll(async () => {
    operator = await operatorMember()
    alice = await member('alice')
    bob = await member('bob')
    carol = await member('carol')
    dave = await member('dave')
    erin = await member('erin')
    frank = await member('frank', { startingMana: 1000 })
  })

  describe('roles', () => {
    const setRole = (who: Member, target: Member, role: string | null) =>
      apiCall(who, 'admin-set-user-role', { userId: target.id, role })

    it('lets an Admin make a User a Mod or an Admin', async () => {
      expect(await json(await setRole(operator, bob, 'mod'))).toEqual({
        role: 'mod',
      })
      expect((await json(await apiCall(bob, 'me'))).role).toBe('mod')
      await json(await setRole(bob, alice, 'mod'), 403)
      await json(
        await apiCall(operator, 'admin-set-user-role', {
          userId: 'nobody',
          role: 'mod',
        }),
        404
      )
    })

    it('keeps at least one Admin', async () => {
      await json(await setRole(operator, operator, null), 403)
      await json(await setRole(operator, carol, 'admin'))
      await json(await setRole(carol, carol, null))
      expect((await json(await apiCall(carol, 'me'))).role).toBeUndefined()
      // The only Admin can't leave either.
      await json(await apiCall(operator, 'me/delete', { username: 'operator' }), 403)
    })
  })

  describe('Deactivation', () => {
    const deactivate = (who: Member, target: Member) =>
      apiCall(who, 'admin-deactivate-user', { userId: target.id })

    it('signs a User out everywhere and keeps them out', async () => {
      await json(await deactivate(bob, dave), 403)
      await json(await deactivate(operator, operator), 400)
      await json(await deactivate(operator, dave))
      await json(await apiCall(dave, 'me'), 401)
      expect(
        (
          await one<{ n: number }>(
            `select count(*) as n from auth_session where user_id = ?`,
            dave.id
          )
        ).n
      ).toBe(0)
      // An Admin has to lose the role first.
      await json(await setRoleAdmin(alice))
      await json(await deactivate(operator, alice), 403)
      await json(
        await apiCall(operator, 'admin-set-user-role', {
          userId: alice.id,
          role: null,
        })
      )
    })

    it('lets a reactivated User sign in again', async () => {
      await json(await apiCall(alice, 'admin-reactivate-user', { userId: dave.id }), 403)
      await json(await apiCall(operator, 'admin-reactivate-user', { userId: dave.id }))
      dave = { ...dave, cookie: await signIn('dave@example.test') }
      expect((await json(await apiCall(dave, 'me'))).id).toBe(dave.id)
    })

    const setRoleAdmin = (target: Member) =>
      apiCall(operator, 'admin-set-user-role', {
        userId: target.id,
        role: 'admin',
      })
  })

  describe('mana grants', () => {
    it('pays a User from the bank, with the message', async () => {
      const before = await balance(alice)
      const { txnId } = await json(
        await apiCall(operator, 'admin-grant-mana', {
          userId: alice.id,
          amount: 250,
          message: 'Thanks for the bug report',
        })
      )
      expect(await balance(alice)).toBe(before + 250)
      const txn = await one<{
        category: string
        from_id: string
        data: string
      }>(`select category, from_id, data from txns where id = ?`, txnId)
      expect(txn).toMatchObject({ category: 'ADMIN_REWARD', from_id: 'BANK' })
      expect(JSON.parse(txn.data)).toEqual({
        data: { grantedBy: operator.id },
        description: 'Thanks for the bug report',
      })
      await json(await apiCall(bob, 'admin-grant-mana', { userId: bob.id, amount: 10 }), 403)
      await json(
        await apiCall(operator, 'admin-grant-mana', {
          userId: alice.id,
          amount: -5,
        }),
        400
      )
    })
  })

  describe('bans', () => {
    const ban = (who: Member, target: Member, props: Record<string, unknown>) =>
      apiCall(who, 'ban-user', { userId: target.id, ...props })
    const bansOf = (who: Member, target: Member) =>
      apiCall(who, 'get-user-bans', { userId: target.id })
        .then((r) => json(r))
        .then((r) => r.bans as UserBan[])

    it('lets a Mod ban a User, for a while or for good', async () => {
      const until = Date.now() + 3 * DAY_MS
      await json(await ban(alice, erin, { bans: { posting: true } }), 403)
      await json(await ban(bob, operator, { bans: { posting: true } }), 403)
      await json(
        await ban(bob, erin, {
          bans: { posting: true, trading: true },
          unbanTimes: { posting: until },
          reason: 'Spam',
        })
      )
      const bans = await bansOf(bob, erin)
      expect(bans.map((b) => [b.ban_type, b.end_time, b.created_by]).sort()).toEqual([
        ['posting', until, bob.id],
        ['trading', null, bob.id],
      ])
      expect(bans[0].created_at).toEqual(expect.any(Number))
      // The User sees the reasons but not who; others see neither.
      expect((await bansOf(erin, erin))[0]).toMatchObject({
        reason: 'Spam',
        created_by: null,
      })
      expect((await bansOf(alice, erin))[0].reason).toBeNull()
      const erinData = await one<{ data: string }>(`select data from users where id = ?`, erin.id)
      expect(JSON.parse(erinData.data).canChangeUsername).toBe(false)
    })

    it('sends Mod alerts, and lifts bans', async () => {
      await json(await ban(bob, erin, { modAlert: { message: 'Be kind' } }))
      await json(await ban(bob, erin, { bans: { posting: false } }))
      expect(
        (await bansOf(bob, erin))
          .filter((b) => !b.ended_at)
          .map((b) => b.ban_type)
          .sort()
      ).toEqual(['modAlert', 'trading'])
      await json(await ban(bob, erin, { removeAllBans: true }))
      // Ended bans stay listed, with when; the alert stays active.
      const active = (await bansOf(bob, erin)).filter((b) => !b.ended_at)
      expect(active.map((b) => b.ban_type)).toEqual(['modAlert'])
    })

    it('super-bans a User and cancels their supported markets', async () => {
      const createMarket = async (description: string) => {
        const { id } = await json<{ id: string }>(
          await apiCall(frank, 'market', {
            question: `Will this ${description} market resolve?`,
            outcomeType: 'BINARY',
            initialProb: 50,
            liquidityTier: 100,
          })
        )
        return id
      }
      const cash = await createMarket('cash')
      const mana = await createMarket('explicit Mana')
      const older = await createMarket('older')
      await setStoredMarketToken(cash, 'CASH')
      await setStoredMarketToken(older, undefined)

      await seed('contract_comments', {
        contract_id: 'mkt',
        comment_id: 'spam',
        data: {
          id: 'spam',
          contractId: 'mkt',
          userId: frank.id,
          createdTime: Date.now(),
          commentType: 'contract',
          content: { type: 'doc', content: [] },
          visibility: 'public',
        },
      })
      await json(await apiCall(alice, 'super-ban-user', { userId: frank.id }), 403)
      await json(await apiCall(bob, 'super-ban-user', { userId: frank.id }))
      const active = (await bansOf(bob, frank)).filter((b) => !b.ended_at)
      expect(active.map((b) => b.ban_type).sort()).toEqual(['marketControl', 'posting', 'trading'])
      expect(active.every((ban) => ban.end_time === null)).toBe(true)
      const market = async (id: string) => {
        const row = await one<{ data: string }>('select data from contracts where id = ?', id)
        return JSON.parse(row.data)
      }
      expect(await market(cash)).toMatchObject({ visibility: 'unlisted', isResolved: false })
      for (const id of [mana, older]) {
        expect(await market(id)).toMatchObject({
          visibility: 'unlisted',
          isResolved: true,
          resolution: 'CANCEL',
        })
      }
      expect(
        await one<{ count: number }>(
          "select count(*) as count from txns where from_id = ? and category = 'CONTRACT_RESOLUTION_PAYOUT'",
          cash
        )
      ).toEqual({ count: 0 })

      const comment = await one<{ data: string }>(
        `select data from contract_comments where comment_id = 'spam'`
      )
      expect(JSON.parse(comment.data)).toMatchObject({
        deleted: true,
        deleterId: bob.id,
        deletedTime: expect.any(Number),
      })
    })
  })

  describe('finding Users', () => {
    it("shows an Admin a User's emails, profile and Invitation", async () => {
      const info = await json(await apiCall(operator, 'get-user-info', { userId: alice.id }))
      expect(info).toMatchObject({
        user: { id: alice.id, username: 'alice' },
        signInEmail: 'alice@example.test',
        role: null,
        deactivatedTime: null,
        invitation: {
          email: 'alice@example.test',
          role: null,
          acceptedTime: expect.any(Number),
          invitedBy: { id: operator.id, username: 'operator' },
        },
      })
      expect(info.invitation.startingMana).toBeGreaterThan(0)
      // The Operator joined on the Invitation INITIAL_ADMIN_EMAILS made.
      const own = await json(await apiCall(operator, 'get-user-info', { userId: operator.id }))
      expect(own).toMatchObject({ role: 'admin', invitation: { role: 'admin', invitedBy: null } })
      await json(await apiCall(operator, 'get-user-info', { userId: 'nobody' }), 404)
      await json(await apiCall(bob, 'get-user-info', { userId: alice.id }), 403)
    })

    it('searches Users by email', async () => {
      const found = await json(
        await apiCall(operator, 'admin-search-users-by-email', {
          email: 'ALICE@example',
        })
      )
      expect(found.map((f: { user: { id: string } }) => f.user.id)).toEqual([alice.id])
      expect(found[0].matchedEmail).toBe('alice@example.test')
      // LIKE wildcards are literal.
      expect(
        await json(await apiCall(operator, 'admin-search-users-by-email', { email: '%' }))
      ).toEqual([])
      await json(await apiCall(bob, 'admin-search-users-by-email', { email: 'alice' }), 403)
    })
  })

  describe('transactions', () => {
    it("lets an Admin read one Member's transactions, by kind and date", async () => {
      const ids = (rows: { id: string }[]) => rows.map((r) => r.id)
      const txns = (props: Record<string, unknown>) =>
        apiCall(operator, 'txns', props).then((r) => json<{ id: string; category: string }[]>(r))
      const start = Date.now() - 1
      const { txnId: granted } = await json(
        await apiCall(operator, 'admin-grant-mana', { userId: frank.id, amount: 5 })
      )
      // Mana the Member sent counts as theirs too.
      await seed('txns', {
        id: 'frank-sent',
        created_time: start - DAY_MS,
        from_id: frank.id,
        from_type: 'USER',
        to_id: alice.id,
        to_type: 'USER',
        amount: 3,
        category: 'MANA_PAYMENT',
        data: {},
      })
      const mine = ids(await txns({ userId: frank.id }))
      expect(mine).toEqual(expect.arrayContaining([granted, 'frank-sent']))
      expect(mine.indexOf(granted)).toBeLessThan(mine.indexOf('frank-sent'))
      const grants = await txns({ userId: frank.id, category: 'ADMIN_REWARD' })
      expect(ids(grants)).toContain(granted)
      expect(grants.every((t) => t.category === 'ADMIN_REWARD')).toBe(true)
      expect(ids(await txns({ userId: frank.id, after: start }))).toEqual([granted])
      expect(ids(await txns({ userId: frank.id, before: start }))).toContain('frank-sent')
      expect(ids(await txns({ userId: frank.id, before: start }))).not.toContain(granted)
      expect(ids(await txns({ userId: alice.id }))).not.toContain(granted)
    })
  })

  describe('trading switches', () => {
    it('turns trading and loans off and on', async () => {
      const status = () => apiCall(operator, 'get-system-trading-status', {}).then((r) => json(r))
      const toggle = (token: string) =>
        apiCall(operator, 'toggle-system-trading-status', { token }).then((r) => json(r))
      expect(await status()).toEqual({ MANA: true, LOAN: true })
      expect(await toggle('LOAN')).toEqual({ status: false })
      expect(await status()).toEqual({ MANA: true, LOAN: false })
      expect(await toggle('LOAN')).toEqual({ status: true })
      await json(await apiCall(bob, 'toggle-system-trading-status', { token: 'MANA' }), 403)
    })

    it('lets only an Admin refresh every client', async () => {
      await json(await apiCall(operator, 'refresh-all-clients', {}))
      await json(await apiCall(bob, 'refresh-all-clients', {}), 403)
    })
  })
})
