import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  apiCall,
  call,
  captureLogs,
  codesFor,
  json,
  logsOf,
  member,
  operatorMember,
  requestCode,
  settle,
  signIn,
  verify,
  type Member,
} from './helpers'

// The Invitation policy (ADR 0006), end to end: Admins only, any User, and
// any User through Nominations an Admin approves; Mods invite under every
// policy. The policy is the instance's, so the steps share one database (a
// file of their own) and run in order.

const NEUTRAL = 'That email already has an account or an invitation'

const notification = (userId: string, id: string) =>
  env.DB.prepare(
    `select json_extract(data, '$.reason') as reason from user_notifications
     where user_id = ? and notification_id = ?`
  )
    .bind(userId, id)
    .first<{ reason: string }>()

const refusal = async (response: Response, status: number) =>
  (await json<{ message: string }>(response, status)).message

beforeAll(captureLogs)

describe('invitation policy', () => {
  let operator: Member
  let alice: Member
  let bea: Member
  let mona: Member

  const setPolicy = async (
    props: { policy?: string; startingMana?: number },
    who: Member = operator
  ) => apiCall(who, 'admin-update-invitation-settings', props)

  const invite = (who: Member, email: string) =>
    apiCall(who, 'create-invitation', { email })

  beforeAll(async () => {
    operator = await operatorMember()
    alice = await member('Alice')
    bea = await member('Bea')
    mona = await member('Mona', { role: 'mod' })
  })

  describe('Admins only, the default', () => {
    it('reads the default settings', async () => {
      expect(
        await json(await apiCall(alice, 'get-invitation-settings'))
      ).toEqual({ policy: 'admins', startingMana: 1000 })
    })

    it('refuses Users, and lets only Admins change the settings', async () => {
      expect(
        await refusal(await invite(alice, 'friend@example.test'), 403)
      ).toBe('Only Admins can invite people here')
      await json(await setPolicy({ policy: 'users' }, alice), 403)
      await json(await setPolicy({ policy: 'users' }, mona), 403)
    })

    it('lets a Mod invite directly, with the starting Mana and no role', async () => {
      const created = await json(await invite(mona, 'modfriend@example.test'))
      expect(created).toMatchObject({
        kind: 'invitation',
        invitation: {
          email: 'modfriend@example.test',
          startingMana: 1000,
          role: null,
          invitedById: mona.id,
          deliveryStatus: 'logged',
        },
      })
      expect(logsOf('invitation').at(-1)).toMatchObject({
        email: 'modfriend@example.test',
        inviterName: 'mona',
      })
    })
  })

  describe('any User', () => {
    let friendInvitationId: string

    it('lets an Admin open inviting and set its starting Mana', async () => {
      expect(
        await json(await setPolicy({ policy: 'users', startingMana: 250 }))
      ).toEqual({ policy: 'users', startingMana: 250 })
    })

    it('makes a User’s Invitation with the instance’s amount, and no other', async () => {
      await json(
        await apiCall(alice, 'create-invitation', {
          email: 'friend@example.test',
          startingMana: 1_000_000,
        }),
        400
      )
      const { invitation } = await json(
        await invite(alice, 'Friend@Example.test')
      )
      expect(invitation).toMatchObject({
        email: 'friend@example.test',
        startingMana: 250,
        role: null,
        invitedById: alice.id,
      })
      friendInvitationId = invitation.id
    })

    it('refuses taken emails with one neutral answer', async () => {
      await env.DB.prepare(`update users set deactivated_time = ? where id = ?`)
        .bind(Date.now(), bea.id)
        .run()
      try {
        for (const email of [
          'mona@example.test', // a User
          'bea@example.test', // a deactivated User
          'friend@example.test', // a pending Invitation
        ])
          expect(await refusal(await invite(alice, email), 403)).toBe(NEUTRAL)
      } finally {
        await env.DB.prepare(
          `update users set deactivated_time = null where id = ?`
        )
          .bind(bea.id)
          .run()
      }
      // An Admin still hears which it is.
      expect(
        await refusal(
          await apiCall(operator, 'admin-create-invitation', {
            email: 'friend@example.test',
          }),
          403
        )
      ).toBe('That email already has a pending invitation')
    })

    it('needs a session and no posting Ban', async () => {
      const { key } = await json(
        await call('/api/auth/api-key/create', {
          cookie: alice.cookie,
          body: { name: 'scripts' },
        })
      )
      await json(
        await call('/api/create-invitation', {
          headers: { authorization: `Key ${key}` },
          body: { email: 'scripted@example.test' },
        }),
        403
      )

      await env.DB.prepare(
        `insert into user_bans (user_id, ban_type, reason) values (?, 'posting', 'Test')`
      )
        .bind(alice.id)
        .run()
      try {
        await json(await invite(alice, 'banned@example.test'), 403)
      } finally {
        await env.DB.prepare(`delete from user_bans where user_id = ?`)
          .bind(alice.id)
          .run()
      }
    })

    it('starts the invitee with that Mana and tells the inviter they joined', async () => {
      const cookie = await signIn('friend@example.test')
      const { user } = await json(
        await call('/api/createuser', { cookie, body: { username: 'Friend' } })
      )
      expect(user.balance).toBe(250)
      await vi.waitFor(
        async () =>
          expect(
            await notification(alice.id, `${friendInvitationId}-joined`)
          ).toEqual({ reason: 'invitee_joined' }),
        { timeout: 2000 }
      )
    })

    it('lets a User revoke only their own, and invite a revoked email again', async () => {
      const { invitation } = await json(
        await invite(alice, 'gone@example.test')
      )
      await json(
        await apiCall(bea, 'revoke-my-invitation', { id: invitation.id }),
        404
      )
      expect(
        await json(
          await apiCall(alice, 'revoke-my-invitation', { id: invitation.id })
        )
      ).toMatchObject({ revokedTime: expect.any(Number) })
      await json(await invite(alice, 'gone@example.test'))

      const mine = await json(await apiCall(alice, 'my-invitations'))
      expect(mine.settings).toEqual({ policy: 'users', startingMana: 250 })
      expect(mine.invitations.map((i: { email: string }) => i.email)).toEqual(
        expect.arrayContaining([
          'friend@example.test',
          'gone@example.test',
          'gone@example.test',
        ])
      )
    })
  })

  describe('any User, with an Admin’s approval', () => {
    let nominationId: string

    it('makes a Nomination, which lets no one sign in', async () => {
      await json(await setPolicy({ policy: 'approval' }))
      const created = await json(await invite(alice, 'nominee@example.test'))
      expect(created).toMatchObject({
        kind: 'nomination',
        nomination: {
          email: 'nominee@example.test',
          nominatedById: alice.id,
          decision: null,
        },
      })
      nominationId = created.nomination.id

      const { before } = await requestCode('nominee@example.test')
      await settle()
      expect(codesFor('nominee@example.test')).toHaveLength(before)
      await json(await verify('nominee@example.test', '000000'), 400)
    })

    it('tells the Admins', async () => {
      await vi.waitFor(
        async () =>
          expect(
            await notification(operator.id, `${nominationId}-nominated`)
          ).toEqual({ reason: 'invitation_nominated' }),
        { timeout: 2000 }
      )
      expect(await notification(alice.id, `${nominationId}-nominated`)).toBe(
        null
      )
    })

    it('takes one Nomination per email', async () => {
      expect(
        await refusal(await invite(bea, 'nominee@example.test'), 403)
      ).toBe('That email has already been nominated')
    })

    it('lets only Admins decide, once, and approval invites in the nominator’s name', async () => {
      await json(
        await apiCall(alice, 'admin-decide-nomination', {
          id: nominationId,
          decision: 'approved',
        }),
        403
      )
      const decided = await json(
        await apiCall(operator, 'admin-decide-nomination', {
          id: nominationId,
          decision: 'approved',
        })
      )
      expect(decided).toMatchObject({
        nomination: { decision: 'approved', decidedById: operator.id },
        invitation: {
          email: 'nominee@example.test',
          invitedById: alice.id,
          startingMana: 250,
          role: null,
          deliveryStatus: 'logged',
        },
      })
      expect(
        await refusal(
          await apiCall(operator, 'admin-decide-nomination', {
            id: nominationId,
            decision: 'declined',
          }),
          403
        )
      ).toBe('Only a pending nomination can be changed')

      await signIn('nominee@example.test')
    })

    it('lets a declined email be nominated again, and only the nominator withdraw', async () => {
      const first = await json(await invite(alice, 'maybe@example.test'))
      await json(
        await apiCall(operator, 'admin-decide-nomination', {
          id: first.nomination.id,
          decision: 'declined',
        })
      )
      const again = await json(await invite(alice, 'maybe@example.test'))
      await json(
        await apiCall(bea, 'withdraw-nomination', { id: again.nomination.id }),
        404
      )
      expect(
        await json(
          await apiCall(alice, 'withdraw-nomination', {
            id: again.nomination.id,
          })
        )
      ).toMatchObject({ decision: 'withdrawn' })
    })

    it('still lets a Mod invite directly', async () => {
      expect(
        await json(await invite(mona, 'modpick@example.test'))
      ).toMatchObject({ kind: 'invitation' })
    })

    it('keeps pending Nominations for the Admins after the policy changes', async () => {
      const pending = await json(await invite(alice, 'later@example.test'))
      await json(await setPolicy({ policy: 'admins' }))
      await json(await invite(alice, 'other@example.test'), 403)
      expect(
        await json(
          await apiCall(operator, 'admin-decide-nomination', {
            id: pending.nomination.id,
            decision: 'approved',
          })
        )
      ).toMatchObject({ nomination: { decision: 'approved' } })
    })
  })

  it('revokes and withdraws what a deactivated User asked for', async () => {
    await json(await setPolicy({ policy: 'users' }))
    const { invitation } = await json(
      await invite(bea, 'beafriend@example.test')
    )
    await json(await setPolicy({ policy: 'approval' }))
    const { nomination } = await json(await invite(bea, 'beapick@example.test'))

    await json(
      await apiCall(operator, 'admin-deactivate-user', { userId: bea.id })
    )
    const invitations = await json(await apiCall(operator, 'admin-invitations'))
    expect(
      invitations.find((i: { id: string }) => i.id === invitation.id)
    ).toMatchObject({ revokedTime: expect.any(Number) })
    const nominations = await json(await apiCall(operator, 'admin-nominations'))
    expect(
      nominations.find((n: { id: string }) => n.id === nomination.id)
    ).toMatchObject({ decision: 'withdrawn' })
  })
})
