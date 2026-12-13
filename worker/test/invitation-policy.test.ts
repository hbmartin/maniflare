import { env } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'

import type { InviteMode } from 'common/invitation'
import { DAY_MS } from 'common/util/time'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  apiCall,
  call,
  captureLogs,
  codesFor,
  json,
  logsOf,
  ORIGIN,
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

  const invite = (
    who: Member,
    email: string,
    expectedMode: NonNullable<InviteMode> = 'direct'
  ) => apiCall(who, 'create-invitation', { email, expectedMode })

  const refusedAudit = async (email: string) =>
    env.DB.prepare(
      `select user_id from audit_events
       where name = 'invitation refused' and json_extract(data, '$.email') = ?`
    )
      .bind(email)
      .first<{ user_id: string }>()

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
      expect(await refusedAudit('friend@example.test')).toEqual({
        user_id: alice.id,
      })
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
        inviterUsername: mona.username,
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
          expectedMode: 'direct',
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

    it('refuses occupied emails with one neutral answer during a cooldown', async () => {
      const emails = [
        'mona@example.test', // a User
        'bea@example.test', // a deactivated User
        'modfriend@example.test', // a pending Invitation from Mona
      ]
      const historyIds = emails.map((_, index) => `cooldown-history-${index}`)
      const now = Date.now()
      await env.DB.batch([
        env.DB.prepare(
          'update users set deactivated_time = ? where id = ?'
        ).bind(now, bea.id),
        ...emails.map((email, index) =>
          env.DB.prepare(
            `insert into invitations
              (id, email, starting_mana, invited_by_id, revoked_time, last_sent_time)
             values (?, ?, 0, ?, ?, ?)`
          ).bind(historyIds[index], email, alice.id, now, now)
        ),
      ])
      try {
        for (const email of emails)
          expect(await refusal(await invite(alice, email), 403)).toBe(NEUTRAL)
      } finally {
        await env.DB.batch([
          env.DB.prepare(
            'update users set deactivated_time = null where id = ?'
          ).bind(bea.id),
          ...historyIds.map((id) =>
            env.DB.prepare('delete from invitations where id = ?').bind(id)
          ),
        ])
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
          body: { email: 'scripted@example.test', expectedMode: 'direct' },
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
        for (const email of ['scripted@example.test', 'banned@example.test'])
          expect(await refusedAudit(email)).toEqual({ user_id: alice.id })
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
      await json(
        await apiCall(alice, 'resend-my-invitation', {
          id: friendInvitationId,
        }),
        403
      )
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

      // Revoking doesn't skip the cooldown of the email just sent.
      const deliveries = () =>
        logsOf('invitation').filter(
          ({ email }) => email === 'gone@example.test'
        ).length
      expect(deliveries()).toBe(1)
      await expect(
        json(await invite(alice, 'gone@example.test'), 429)
      ).resolves.toMatchObject({ details: { retryAt: expect.any(Number) } })
      expect(deliveries()).toBe(1)
      expect(
        await env.DB.prepare(
          'select count(*) as n from invitations where email = ?'
        )
          .bind('gone@example.test')
          .first('n')
      ).toBe(1)
      expect(await refusedAudit('gone@example.test')).toEqual({
        user_id: alice.id,
      })
      await env.DB.prepare(
        'update invitations set last_delivery_attempt_time = 1 where id = ?'
      )
        .bind(invitation.id)
        .run()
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

    it('lets an Admin invite a revoked email again at once', async () => {
      const email = 'dropped@example.test'
      const { invitation } = await json(await invite(operator, email, 'admin'))
      await json(
        await apiCall(operator, 'admin-revoke-invitation', {
          id: invitation.id,
        })
      )
      await expect(
        json(await invite(operator, email, 'admin'))
      ).resolves.toMatchObject({
        invitation: { email, invitedById: operator.id },
      })
    })
  })

  describe('any User, with an Admin’s approval', () => {
    let nominationId: string

    it('makes a Nomination, which lets no one sign in', async () => {
      await json(await setPolicy({ policy: 'approval' }))
      const created = await json(
        await invite(alice, 'nominee@example.test', 'nominate')
      )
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
        await refusal(
          await invite(bea, 'nominee@example.test', 'nominate'),
          403
        )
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

      expect(logsOf('invitation').at(-1)).toMatchObject({
        email: 'nominee@example.test',
        inviterUsername: alice.username,
      })

      const invitationId = decided.invitation.id
      const resend = () =>
        apiCall(alice, 'resend-my-invitation', { id: invitationId })
      await json(await resend(), 429)
      await env.DB.prepare(
        'update invitations set last_delivery_attempt_time = 1 where id = ?'
      )
        .bind(invitationId)
        .run()
      await expect(json(await resend())).resolves.toMatchObject({
        id: invitationId,
        invitedById: alice.id,
        deliveryStatus: 'logged',
      })

      await signIn('nominee@example.test')
    })

    it('lets a declined email be nominated again, and only the nominator withdraw', async () => {
      const first = await json(
        await invite(alice, 'maybe@example.test', 'nominate')
      )
      await json(
        await apiCall(operator, 'admin-decide-nomination', {
          id: first.nomination.id,
          decision: 'declined',
        })
      )
      const again = await json(
        await invite(alice, 'maybe@example.test', 'nominate')
      )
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
      const pending = await json(
        await invite(alice, 'later@example.test', 'nominate')
      )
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

  it('confirms the expected mode before creating or sending', async () => {
    const email = 'changed@example.test'
    const messageCount = logsOf('invitation').length
    await json(await setPolicy({ policy: 'approval' }))
    await expect(json(await invite(alice, email), 409)).resolves.toMatchObject({
      details: { invitationModeChanged: true },
    })
    await json(await setPolicy({ policy: 'users' }))
    await json(await invite(alice, email, 'nominate'), 409)
    expect(logsOf('invitation')).toHaveLength(messageCount)
    const mine = await json(await apiCall(alice, 'my-invitations'))
    expect(mine.invitations).not.toContainEqual(
      expect.objectContaining({ email })
    )
    expect(mine.nominations).not.toContainEqual(
      expect.objectContaining({ email })
    )
    await json(await invite(alice, email))
  })

  it('rejects non-finite settings without changing the last saved amount', async () => {
    await json(await setPolicy({ startingMana: 0.125 }))
    await json(
      await exports.default.fetch(
        new Request(ORIGIN + '/api/admin-update-invitation-settings', {
          method: 'POST',
          headers: {
            cookie: operator.cookie,
            'content-type': 'application/json',
          },
          body: '{"startingMana":1e400}',
        })
      ),
      400
    )
    expect(
      await json(await apiCall(alice, 'get-invitation-settings'))
    ).toMatchObject({
      startingMana: 0.125,
    })
  })

  it('lets an Invitation owner re-send after the cooldown while policy allows it', async () => {
    await json(await setPolicy({ policy: 'users' }))
    const email = 'resend@example.test'
    const {
      invitation: { id },
    } = await json(await invite(alice, email))
    const resend = (member: Member) =>
      apiCall(member, 'resend-my-invitation', { id })
    await json(await resend(bea), 404)
    await expect(json(await resend(alice), 429)).resolves.toMatchObject({
      details: { retryAt: expect.any(Number) },
    })
    const { key } = await json(
      await call('/api/auth/api-key/create', {
        cookie: alice.cookie,
        body: { name: 'resend' },
      })
    )
    await json(
      await call('/api/resend-my-invitation', {
        headers: { authorization: `Key ${key}` },
        body: { id },
      }),
      403
    )
    await env.DB.prepare(
      "insert into user_bans (user_id, ban_type) values (?, 'posting')"
    )
      .bind(alice.id)
      .run()
    try {
      await json(await resend(alice), 403)
    } finally {
      await env.DB.prepare('delete from user_bans where user_id = ?')
        .bind(alice.id)
        .run()
    }

    const setTimes = (lastAttempt: number, lastSent: number | null) =>
      env.DB.prepare(
        `update invitations
         set last_delivery_attempt_time = ?, last_sent_time = ? where id = ?`
      )
        .bind(lastAttempt, lastSent, id)
        .run()
    const sentTo = () =>
      logsOf('invitation').filter(
        (entry) => (entry as { email?: string }).email === email
      )

    // Once only Admins may invite, the cooldown no longer matters.
    await json(await setPolicy({ policy: 'admins' }))
    await setTimes(1, null)
    await expect(refusal(await resend(alice), 403)).resolves.toBe(
      'Only Admins can invite people here'
    )
    expect(sentTo()).toHaveLength(1)

    // An existing direct Invitation remains valid under approval.
    await json(await setPolicy({ policy: 'approval' }))
    const results = await Promise.all([resend(alice), resend(alice)])
    const [sent, blocked] = results.map((res) => res.status).sort()
    expect(sent).toBe(200)
    expect([409, 429]).toContain(blocked)
    expect(sentTo()).toHaveLength(2)

    // A delivered email holds the next one back for a day.
    const sentAt = Date.now()
    await setTimes(1, sentAt)
    await expect(json(await resend(alice), 429)).resolves.toMatchObject({
      details: { retryAt: sentAt + 24 * 60 * 60_000 },
    })
    expect(sentTo()).toHaveLength(2)

    await env.DB.prepare(
      'update invitations set delivery_attempt_token = ? where id = ?'
    )
      .bind('unsettled-attempt', id)
      .run()
    await setTimes(1, null)
    await expect(refusal(await resend(alice), 409)).resolves.toContain(
      'Ask an Admin'
    )
    expect(sentTo()).toHaveLength(2)

    await json(await apiCall(alice, 'revoke-my-invitation', { id }))
    await json(await resend(alice), 403)
  })

  it('returns the self-serve deadline after a log-only Admin takeover', async () => {
    await json(await setPolicy({ policy: 'users' }))
    const {
      invitation: { id },
    } = await json(await invite(alice, 'takeover@example.test'))
    const resend = () => apiCall(alice, 'resend-my-invitation', { id })
    await env.DB.prepare(
      'update invitations set delivery_attempt_token = ? where id = ?'
    )
      .bind('unresolved-attempt', id)
      .run()
    await json(await resend(), 409)
    await expect(
      json(await apiCall(operator, 'admin-send-invitation', { id }))
    ).resolves.toMatchObject({ deliveryStatus: 'logged', lastSentTime: null })

    const settled = await env.DB.prepare(
      `select delivery_attempt_token as token, last_delivery_attempt_time as lastAttempt,
         delivery_retry_not_before_at as retryAt from invitations where id = ?`
    )
      .bind(id)
      .first<{ token: string | null; lastAttempt: number; retryAt: number }>()
    expect(settled).toMatchObject({
      token: null,
      retryAt: settled!.lastAttempt + DAY_MS,
    })
    await expect(json(await resend(), 429)).resolves.toMatchObject({
      details: { retryAt: settled!.retryAt },
    })

    await env.DB.prepare(
      `update invitations set last_delivery_attempt_time = 1, delivery_retry_not_before_at = 1
       where id = ?`
    )
      .bind(id)
      .run()
    await expect(json(await resend())).resolves.toMatchObject({
      deliveryStatus: 'logged',
    })
  })

  it('revokes and withdraws what a deactivated User asked for', async () => {
    await json(await setPolicy({ policy: 'users' }))
    const { invitation } = await json(
      await invite(bea, 'beafriend@example.test')
    )
    await json(await setPolicy({ policy: 'approval' }))
    const { nomination } = await json(
      await invite(bea, 'beapick@example.test', 'nominate')
    )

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
