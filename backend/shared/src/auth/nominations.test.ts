import { describe, it, expect, vi } from 'vitest'

import { APIError } from 'common/api/utils'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'
import { deactivateUser } from './deactivation'
import { updateInvitationSettings } from './invitation-settings'
import { NEUTRAL_REFUSAL, createInvitation } from './invitations'
import {
  approveNomination,
  createNomination,
  declineNomination,
  listMyNominations,
  withdrawNomination,
} from './nominations'

// options.ts loads better-auth, which these tests do without.
vi.mock('./options', () => ({ OTP_TTL_SECONDS: 10 * 60 }))

const describeSqlite = sqliteAvailable ? describe : describe.skip

const refusal = (status: number, message: string) =>
  expect.objectContaining({ code: status, message })

describeSqlite('Nominations', () => {
  const setup = () => {
    const t = testDatabase()
    const now = Date.now()
    for (const id of ['admin', 'nominator', 'member']) {
      t.insert('users', {
        id,
        username: id,
        role: id === 'admin' ? 'admin' : null,
        data: {},
      })
      t.insert('auth_user', {
        id,
        name: id,
        email: `${id}@example.test`,
        created_at: now,
        updated_at: now,
      })
    }
    return t
  }

  it('approves into an Invitation in the nominator’s name, once', async () => {
    const t = setup()
    const nomination = await createNomination(
      t.db,
      'nominator',
      'New@Example.test'
    )
    expect(nomination).toMatchObject({
      email: 'new@example.test',
      nominatedById: 'nominator',
      decision: null,
    })

    await updateInvitationSettings(t.db, { startingMana: 250 })
    const invitation = await approveNomination(t.db, nomination.id, 'admin')
    expect(invitation).toMatchObject({
      email: 'new@example.test',
      invitedById: 'nominator',
      startingMana: 250,
      role: null,
    })
    expect(
      t.query(
        `select decision, decided_by_id, invitation_id from invitation_nominations`
      )
    ).toEqual([
      {
        decision: 'approved',
        decided_by_id: 'admin',
        invitation_id: invitation.id,
      },
    ])
    // The approved one is listed as the Invitation it became.
    expect(await listMyNominations(t.db, 'nominator')).toEqual([])

    await expect(
      approveNomination(t.db, nomination.id, 'admin')
    ).rejects.toEqual(refusal(403, 'Only a pending nomination can be approved'))
    expect(t.query(`select id from invitations`)).toHaveLength(1)
  })

  it('refuses emails that have an account, an Invitation or a Nomination, neutrally', async () => {
    const t = setup()
    await expect(
      createNomination(t.db, 'nominator', 'member@example.test')
    ).rejects.toEqual(refusal(403, NEUTRAL_REFUSAL))

    await createInvitation(t.db, 'admin', {
      email: 'invited@example.test',
      startingMana: 1000,
    })
    await expect(
      createNomination(t.db, 'nominator', 'invited@example.test')
    ).rejects.toEqual(refusal(403, NEUTRAL_REFUSAL))

    await createNomination(t.db, 'nominator', 'twice@example.test')
    await expect(
      createNomination(t.db, 'member', 'twice@example.test')
    ).rejects.toEqual(refusal(403, 'That email has already been nominated'))
  })

  it('won’t approve when the email got an Invitation meanwhile', async () => {
    const t = setup()
    const nomination = await createNomination(
      t.db,
      'nominator',
      'raced@example.test'
    )
    await createInvitation(t.db, 'admin', {
      email: 'raced@example.test',
      startingMana: 1000,
    })
    await expect(
      approveNomination(t.db, nomination.id, 'admin')
    ).rejects.toEqual(
      refusal(403, 'That email already has a pending invitation')
    )
    expect(t.query(`select decision from invitation_nominations`)).toEqual([
      { decision: null },
    ])
  })

  it.each(['invitation', 'nomination'] as const)(
    'enforces active membership for a %s in the write batch',
    async (kind) => {
      const t = setup()
      const email = 'new@example.test'
      const batch = t.d1.batch
      vi.spyOn(t.d1, 'batch').mockImplementationOnce((statements) => {
        t.sqlite.exec(
          "update users set deactivated_time = 1 where id = 'nominator'"
        )
        return batch(statements)
      })

      const created =
        kind === 'invitation'
          ? createInvitation(t.db, 'nominator', { email })
          : createNomination(t.db, 'nominator', email)
      await expect(created).rejects.toMatchObject({ code: 403 })
      expect(t.query('select id from invitations')).toEqual([])
      expect(t.query('select id from invitation_nominations')).toEqual([])
    }
  )

  it('enforces recipient eligibility in the nomination batch', async () => {
    const t = setup()
    const email = 'new@example.test'
    const batch = t.d1.batch
    vi.spyOn(t.d1, 'batch').mockImplementationOnce((statements) => {
      t.insert('invitations', { email, starting_mana: 100 })
      return batch(statements)
    })

    await expect(createNomination(t.db, 'nominator', email)).rejects.toEqual(
      refusal(403, NEUTRAL_REFUSAL)
    )
    expect(t.query('select id from invitation_nominations')).toEqual([])
  })

  it('checks the site invitation mode and reads starting Mana at commit', async () => {
    const t = setup()
    await updateInvitationSettings(t.db, { policy: 'users', startingMana: 100 })
    const batch = t.d1.batch
    const spy = vi.spyOn(t.d1, 'batch')
    spy.mockImplementationOnce((statements) => {
      t.sqlite.exec(
        "update instance_settings set invitation_policy = 'approval'"
      )
      return batch(statements)
    })
    const props = { email: 'new@example.test' }
    const actor = { expectedMode: 'direct' as const }
    await expect(
      createInvitation(t.db, 'nominator', props, actor)
    ).rejects.toMatchObject({ code: 409 })
    expect(t.query('select id from invitations')).toEqual([])

    await updateInvitationSettings(t.db, { policy: 'users' })
    spy.mockImplementationOnce((statements) => {
      t.sqlite.exec('update instance_settings set starting_mana = 12.345')
      return batch(statements)
    })
    await expect(
      createInvitation(t.db, 'nominator', props, actor)
    ).resolves.toMatchObject({ startingMana: 12.345 })
  })

  it('refuses approval while the nominator is deactivated', async () => {
    const t = setup()
    const nomination = await createNomination(
      t.db,
      'nominator',
      'new@example.test'
    )
    t.sqlite.exec(
      "update users set deactivated_time = 1 where id = 'nominator'"
    )
    await expect(
      approveNomination(t.db, nomination.id, 'admin')
    ).rejects.toMatchObject({ code: 403 })
    expect(t.query('select id from invitations')).toEqual([])
  })

  it('lets only the nominator withdraw, and a declined email be nominated again', async () => {
    const t = setup()
    const first = await createNomination(
      t.db,
      'nominator',
      'again@example.test'
    )
    await expect(withdrawNomination(t.db, first.id, 'member')).rejects.toEqual(
      refusal(404, 'Nomination not found')
    )
    await expect(
      withdrawNomination(t.db, first.id, 'nominator')
    ).resolves.toMatchObject({ decision: 'withdrawn', decidedById: null })

    const second = await createNomination(t.db, 'member', 'again@example.test')
    await expect(
      declineNomination(t.db, second.id, 'admin')
    ).resolves.toMatchObject({ decision: 'declined', decidedById: 'admin' })
    await expect(
      declineNomination(t.db, second.id, 'admin')
    ).rejects.toBeInstanceOf(APIError)
    await expect(
      createNomination(t.db, 'nominator', 'again@example.test')
    ).resolves.toMatchObject({ decision: null })
  })

  it('lapses a deactivated User’s pending Invitations and Nominations', async () => {
    const t = setup()
    const pending = await createInvitation(t.db, 'nominator', {
      email: 'pending@example.test',
      startingMana: 1000,
    })
    const other = await createInvitation(t.db, 'admin', {
      email: 'other@example.test',
      startingMana: 1000,
    })
    const nomination = await createNomination(
      t.db,
      'nominator',
      'nominee@example.test'
    )

    const env = {
      KV: { delete: vi.fn().mockResolvedValue(undefined) },
      REALTIME: {
        get: () => ({ disconnectUser: vi.fn().mockResolvedValue(undefined) }),
        idFromName: vi.fn(),
      },
    } as unknown as Parameters<typeof deactivateUser>[1]
    await t.run(() => deactivateUser(t.db, env, 'nominator'))

    const revoked = t.query<{ id: string; revoked_time: number | null }>(
      `select id, revoked_time from invitations order by id`
    )
    expect(revoked.find((r) => r.id === pending.id)?.revoked_time).toEqual(
      expect.any(Number)
    )
    expect(revoked.find((r) => r.id === other.id)?.revoked_time).toBeNull()
    expect(
      t.query(
        `select decision from invitation_nominations where id = '${nomination.id}'`
      )
    ).toEqual([{ decision: 'withdrawn' }])
  })

  it('releases the delivery hold of an approval that could not be read back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = setup()
    const nomination = await createNomination(
      t.db,
      'nominator',
      'new@example.test'
    )
    vi.spyOn(t.db, 'oneOrNone').mockRejectedValueOnce(
      new Error('D1 is unavailable')
    )
    await expect(
      approveNomination(t.db, nomination.id, 'admin', crypto.randomUUID())
    ).rejects.toThrow('D1 is unavailable')
    expect(
      t.query(
        `select delivery_attempt_token from invitations
         where email = 'new@example.test'`
      )
    ).toEqual([{ delivery_attempt_token: null }])
    vi.restoreAllMocks()
  })
})
